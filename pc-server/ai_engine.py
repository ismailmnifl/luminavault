import base64
import contextlib
import gc
import io
import json
import logging
import os
import tempfile
import threading
import warnings
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import cv2
import httpx
import numpy as np
import torch
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener
from sklearn.cluster import DBSCAN

from config import (
    FACES_DIR,
    FACE_CLUSTER_EPS,
    FACE_CLUSTER_MIN_SAMPLES,
    NSFW_AUTO_HIDE_THRESHOLD,
    NSFW_REVIEW_THRESHOLD,
)
from database import db_session, get_setting
from vault_manager import hide_media_item_on_disk, _move_thumb_to_vault
import media_extras

# Silence noisy insightface / onnxruntime / torch FutureWarning logs
os.environ.setdefault("ORT_LOGGING_LEVEL", "3")
warnings.filterwarnings("ignore", category=FutureWarning)
warnings.filterwarnings("ignore", category=UserWarning, module="onnxruntime")
for _noisy in ("insightface", "onnxruntime", "albumentations"):
    logging.getLogger(_noisy).setLevel(logging.ERROR)

register_heif_opener()

_ai_lock = threading.Lock()
_clip_text_lock = threading.Lock()
_clip_text_cache: Dict[str, Any] = {"model": None, "tokenizer": None}
_ocr_engine: Any = None
_ocr_checked = False

_ai_state: Dict[str, Any] = {
    "running": False,
    "paused": False,
    "stage": "idle",
    "processed": 0,
    "total": 0,
    "session_done": 0,
    "last_error": None,
}

EXPLICIT_LABELS = {
    "FEMALE_GENITALIA_EXPOSED": 1.0,
    "MALE_GENITALIA_EXPOSED": 1.0,
    "ANUS_EXPOSED": 1.0,
    "FEMALE_BREAST_EXPOSED": 0.90,
    "BUTTOCKS_EXPOSED": 0.72,
    "FEMALE_GENITALIA_COVERED": 0.45,
    "MALE_BREAST_EXPOSED": 0.0,
}


def get_ai_status() -> Dict[str, Any]:
    return dict(_ai_state)


def set_ai_paused(paused: bool) -> None:
    _ai_state["paused"] = paused


def _clear_vram() -> None:
    gc.collect()
    if torch.cuda.is_available():
        try:
            torch.cuda.empty_cache()
        except Exception:
            pass


def _load_rgb_image(path: str, max_side: int = 1024) -> Optional[Image.Image]:
    try:
        img = Image.open(path)
        img = ImageOps.exif_transpose(img).convert("RGB")
        if max(img.size) > max_side:
            img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
        return img
    except Exception:
        return None


def _sample_video_frames(video_path: str, num_frames: int = 4) -> List[Image.Image]:
    frames: List[Image.Image] = []
    cap = cv2.VideoCapture(video_path)
    if not cap.isOpened():
        return frames
    try:
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        if total_frames <= 0:
            ok, frame = cap.read()
            if ok:
                frames.append(Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)))
            return frames

        indices = np.linspace(
            max(0, int(total_frames * 0.08)),
            max(0, int(total_frames * 0.90)),
            num=min(num_frames, max(1, total_frames)),
            dtype=int,
        )
        for idx in indices:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(idx))
            ok, frame = cap.read()
            if ok:
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                pil_img = Image.fromarray(rgb)
                pil_img.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
                frames.append(pil_img)
    finally:
        cap.release()
    return frames


def _extract_ocr_text(pil_img: Image.Image) -> str:
    """Optional local OCR via rapidocr_onnxruntime or pytesseract if installed."""
    global _ocr_engine, _ocr_checked
    if not _ocr_checked:
        _ocr_checked = True
        try:
            from rapidocr_onnxruntime import RapidOCR  # type: ignore

            _ocr_engine = ("rapidocr", RapidOCR())
        except Exception:
            try:
                import pytesseract  # type: ignore

                _ocr_engine = ("tesseract", pytesseract)
            except Exception:
                _ocr_engine = None

    if not _ocr_engine:
        return ""

    kind, engine = _ocr_engine
    try:
        if kind == "rapidocr":
            arr = np.array(pil_img)
            res, _ = engine(arr)
            if res:
                return " ".join(line[1] for line in res if len(line) >= 2).strip()[:1000]
        elif kind == "tesseract":
            return (engine.image_to_string(pil_img) or "").strip()[:1000]
    except Exception:
        pass
    return ""


def _generate_ollama_caption(pil_img: Image.Image) -> str:
    """Optional local Vision LLM captioning via Ollama (e.g., llava, qwen2.5vl)."""
    ollama_url = (get_setting("ollama_url", "") or "").strip().rstrip("/")
    ollama_model = (get_setting("ollama_model", "") or "").strip()
    if not ollama_url or not ollama_model:
        return ""

    try:
        copy = pil_img.copy()
        copy.thumbnail((640, 640), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        copy.save(buf, format="JPEG", quality=82)
        b64 = base64.b64encode(buf.getvalue()).decode("ascii")

        with httpx.Client(timeout=25.0) as client:
            res = client.post(
                f"{ollama_url}/api/generate",
                json={
                    "model": ollama_model,
                    "prompt": "Describe this photo in 1-2 concise sentences including objects, setting, and any visible text.",
                    "images": [b64],
                    "stream": False,
                },
            )
            if res.status_code == 200:
                return (res.json().get("response") or "").strip()[:600]
    except Exception:
        pass
    return ""


def _load_clip(force_device: Optional[str] = None):
    import open_clip

    device = force_device or ("cuda" if torch.cuda.is_available() else "cpu")
    model, _, preprocess = open_clip.create_model_and_transforms(
        "ViT-B-32", pretrained="laion2b_s34b_b79k", device=device
    )
    tokenizer = open_clip.get_tokenizer("ViT-B-32")
    model.eval()
    return model, preprocess, tokenizer, device


def _get_cached_text_encoder():
    """Keeps lightweight CLIP model on CPU RAM (0 VRAM) for instant <30ms semantic searches."""
    with _clip_text_lock:
        if _clip_text_cache["model"] is None:
            model, _, tokenizer, _ = _load_clip(force_device="cpu")
            _clip_text_cache["model"] = model
            _clip_text_cache["tokenizer"] = tokenizer
        return _clip_text_cache["model"], _clip_text_cache["tokenizer"]


def semantic_search(query: str, include_private: bool = False, limit: int = 120) -> List[Tuple[int, float]]:
    clean_q = query.strip()
    if not clean_q:
        return []

    with db_session() as conn:
        sql = """
            SELECT id, clip_embedding, ai_caption, ocr_text, location_name, filename
            FROM media_items
            WHERE deleted_at IS NULL AND (clip_embedding IS NOT NULL OR ai_caption IS NOT NULL OR ocr_text IS NOT NULL OR location_name IS NOT NULL)
        """
        if not include_private:
            sql += " AND is_private = 0"
        rows = conn.execute(sql).fetchall()

    if not rows:
        return []

    q_lower = clean_q.lower()
    text_boost_scores: Dict[int, float] = {}
    clip_ids = []
    matrix = []

    prompts = [
        f"a photo of {clean_q}",
        f"a close-up photo of {clean_q}",
        f"a clear picture of {clean_q}",
        f"an image showing {clean_q}",
    ]

    model, tokenizer = _get_cached_text_encoder()
    tokens = tokenizer(prompts)
    with _clip_text_lock, torch.no_grad():
        text_feats = model.encode_text(tokens)
        text_feats = text_feats / text_feats.norm(dim=-1, keepdim=True)
        mean_feat = text_feats.mean(dim=0)
        mean_feat = mean_feat / mean_feat.norm(dim=-1, keepdim=True)
        q_vec = mean_feat.detach().cpu().numpy().astype(np.float32)

    for row in rows:
        haystack = " ".join(
            [
                row["ai_caption"] or "",
                row["ocr_text"] or "",
                row["location_name"] or "",
                row["filename"] or "",
            ]
        ).lower()
        if q_lower in haystack:
            text_boost_scores[row["id"]] = 0.45

        if row["clip_embedding"] is not None:
            vec = np.frombuffer(row["clip_embedding"], dtype=np.float32)
            if vec.shape[0] == q_vec.shape[0]:
                clip_ids.append(row["id"])
                matrix.append(vec)

    combined: Dict[int, float] = dict(text_boost_scores)
    if matrix:
        mat = np.vstack(matrix)
        scores = mat @ q_vec
        order = np.argsort(scores)[::-1][:limit]
        if len(order) > 0:
            top_score = float(scores[order[0]])
            if top_score >= 0.225:
                cutoff = max(0.245, top_score * 0.82)
                for i in order:
                    sc = float(scores[i])
                    if sc >= cutoff:
                        mid = clip_ids[i]
                        combined[mid] = max(combined.get(mid, 0.0), sc) + (0.15 if mid in text_boost_scores else 0.0)

    ranked = sorted(combined.items(), key=lambda x: -x[1])
    return ranked[:limit]


def _process_single_batch(pending: List[Any], run_cluster: bool = True) -> None:
    _ai_state["total"] = len(pending)

    # ---- STAGE 1: CLIP Embeddings + Optional OCR & Ollama Captions ----
    _ai_state["stage"] = "semantic_indexing"
    _ai_state["processed"] = 0
    with _ai_lock:
        model, preprocess, _, device = _load_clip()
        try:
            for idx, item in enumerate(pending):
                if _ai_state["paused"]:
                    return
                if item["clip_embedding"] is not None:
                    _ai_state["processed"] = idx + 1
                    continue

                img = None
                if item["media_type"] == "photo":
                    img = _load_rgb_image(item["current_path"], max_side=512)
                elif item["thumb_path"] and Path(item["thumb_path"]).exists():
                    img = _load_rgb_image(item["thumb_path"], max_side=512)

                if img is not None:
                    tensor = preprocess(img).unsqueeze(0).to(device)
                    with torch.no_grad():
                        feat = model.encode_image(tensor)
                        feat = feat / feat.norm(dim=-1, keepdim=True)
                        vec_bytes = feat.squeeze(0).detach().cpu().numpy().astype(np.float32).tobytes()

                    ocr_txt = _extract_ocr_text(img) if item["media_type"] == "photo" else ""
                    caption_txt = _generate_ollama_caption(img) if item["media_type"] == "photo" else ""

                    with db_session() as conn:
                        conn.execute(
                            """
                            UPDATE media_items
                            SET clip_embedding = ?,
                                ocr_text = CASE WHEN ? != '' THEN ? ELSE ocr_text END,
                                ai_caption = CASE WHEN ? != '' THEN ? ELSE ai_caption END
                            WHERE id = ?
                            """,
                            (vec_bytes, ocr_txt, ocr_txt, caption_txt, caption_txt, item["id"]),
                        )
                _ai_state["processed"] = idx + 1
        finally:
            del model
            _clear_vram()

    if _ai_state["paused"]:
        return

    # ---- STAGE 2: NSFW Adult Detection ----
    _ai_state["stage"] = "privacy_scan"
    _ai_state["processed"] = 0
    try:
        from nudenet import NudeDetector

        with _ai_lock:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                detector = NudeDetector()
            try:
                for idx, item in enumerate(pending):
                    if _ai_state["paused"]:
                        return
                    if item["is_private"] == 1:
                        _ai_state["processed"] = idx + 1
                        continue

                    max_score = 0.0
                    test_images: List[Image.Image] = []
                    if item["media_type"] == "photo":
                        loaded = _load_rgb_image(item["current_path"], max_side=720)
                        if loaded:
                            test_images.append(loaded)
                    else:
                        test_images = _sample_video_frames(item["current_path"], num_frames=4)

                    for frame_img in test_images:
                        with tempfile.NamedTemporaryFile(suffix=".jpg", delete=False) as tmp:
                            tmp_path = tmp.name
                        try:
                            frame_img.save(tmp_path, format="JPEG", quality=85)
                            detections = detector.detect(tmp_path)
                            for det in detections:
                                label = det.get("class", "")
                                conf = float(det.get("score", 0.0))
                                weight = EXPLICIT_LABELS.get(label, 0.0)
                                weighted = conf * weight
                                if weighted > max_score:
                                    max_score = weighted
                        finally:
                            Path(tmp_path).unlink(missing_ok=True)

                    with db_session() as conn:
                        conn.execute(
                            "UPDATE media_items SET nsfw_score = ? WHERE id = ?",
                            (round(max_score, 4), item["id"]),
                        )

                    if max_score >= NSFW_AUTO_HIDE_THRESHOLD:
                        hide_media_item_on_disk(item["id"], review_status="confirmed_private")
                    elif max_score >= NSFW_REVIEW_THRESHOLD:
                        with db_session() as conn:
                            row = conn.execute(
                                "SELECT thumb_path FROM media_items WHERE id = ?", (item["id"],)
                            ).fetchone()
                            v_thumb = _move_thumb_to_vault(row["thumb_path"]) if row else None
                            conn.execute(
                                """
                                UPDATE media_items
                                SET is_private = 1, thumb_path = ?, vault_review_status = 'pending'
                                WHERE id = ?
                                """,
                                (v_thumb, item["id"]),
                            )
                    _ai_state["processed"] = idx + 1
            finally:
                del detector
                _clear_vram()
    except Exception as exc:
        _ai_state["last_error"] = f"NSFW detector warning: {exc}"

    if _ai_state["paused"]:
        return

    # ---- STAGE 3: Face Detection (InsightFace) ----
    _ai_state["stage"] = "face_recognition"
    _ai_state["processed"] = 0
    try:
        from insightface.app import FaceAnalysis
        import onnxruntime as ort

        try:
            ort.set_default_logger_severity(3)
        except Exception:
            pass

        providers = (
            ["CUDAExecutionProvider", "CPUExecutionProvider"]
            if "CUDAExecutionProvider" in ort.get_available_providers()
            else ["CPUExecutionProvider"]
        )

        with _ai_lock:
            with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                face_app = FaceAnalysis(name="buffalo_l", providers=providers)
                face_app.prepare(
                    ctx_id=0 if "CUDAExecutionProvider" in providers else -1,
                    det_size=(640, 640),
                )
            try:
                for idx, item in enumerate(pending):
                    if _ai_state["paused"]:
                        return
                    if item["media_type"] != "photo":
                        with db_session() as conn:
                            conn.execute("UPDATE media_items SET ai_processed = 1 WHERE id = ?", (item["id"],))
                        media_extras.evaluate_workflows_for_media(item["id"])
                        _ai_state["processed"] = idx + 1
                        continue

                    pil_img = _load_rgb_image(item["current_path"], max_side=1280)
                    if pil_img is not None:
                        bgr = cv2.cvtColor(np.array(pil_img), cv2.COLOR_RGB2BGR)
                        detected = face_app.get(bgr)
                        h, w = bgr.shape[:2]
                        with db_session() as conn:
                            for old_crop in conn.execute(
                                "SELECT crop_path FROM faces WHERE media_id = ?", (item["id"],)
                            ).fetchall():
                                if old_crop["crop_path"]:
                                    Path(old_crop["crop_path"]).unlink(missing_ok=True)
                            conn.execute("DELETE FROM faces WHERE media_id = ?", (item["id"],))
                            for f_idx, face in enumerate(detected):
                                emb = face.normed_embedding.astype(np.float32)
                                x1, y1, x2, y2 = [int(v) for v in face.bbox]
                                pad_x = int((x2 - x1) * 0.25)
                                pad_y = int((y2 - y1) * 0.25)
                                cx1, cy1 = max(0, x1 - pad_x), max(0, y1 - pad_y)
                                cx2, cy2 = min(w, x2 + pad_x), min(h, y2 + pad_y)
                                crop = bgr[cy1:cy2, cx1:cx2]
                                crop_path = ""
                                if crop.size > 0:
                                    crop_file = FACES_DIR / f"face_{item['id']}_{f_idx}.jpg"
                                    cv2.imwrite(str(crop_file), crop, [cv2.IMWRITE_JPEG_QUALITY, 88])
                                    crop_path = str(crop_file)

                                conn.execute(
                                    """
                                    INSERT INTO faces (media_id, bbox_json, embedding, crop_path)
                                    VALUES (?, ?, ?, ?)
                                    """,
                                    (
                                        item["id"],
                                        json.dumps([x1, y1, x2, y2]),
                                        emb.tobytes(),
                                        crop_path,
                                    ),
                                )
                            conn.execute("UPDATE media_items SET ai_processed = 1 WHERE id = ?", (item["id"],))
                    else:
                        with db_session() as conn:
                            conn.execute("UPDATE media_items SET ai_processed = 1 WHERE id = ?", (item["id"],))

                    media_extras.evaluate_workflows_for_media(item["id"])
                    _ai_state["processed"] = idx + 1
            finally:
                del face_app
                _clear_vram()

        if run_cluster:
            _ai_state["stage"] = "clustering_people"
            recluster_faces()
    except Exception as exc:
        _ai_state["last_error"] = f"Face recognition warning: {exc}"
        with db_session() as conn:
            for item in pending:
                conn.execute("UPDATE media_items SET ai_processed = 1 WHERE id = ?", (item["id"],))


def run_ai_pipeline(limit_batch: int = 100, continuous: bool = True) -> Dict[str, Any]:
    """
    Processes pending media in 4GB-VRAM-safe chunks until finished or paused.
    """
    if _ai_state["running"]:
        return {"status": "already_running"}

    _ai_state["running"] = True
    _ai_state["last_error"] = None
    _ai_state["session_done"] = 0

    try:
        processed_any = False
        while not _ai_state["paused"]:
            with db_session() as conn:
                pending = conn.execute(
                    """
                    SELECT id, current_path, media_type, thumb_path, is_private, clip_embedding
                    FROM media_items
                    WHERE ai_processed = 0 AND is_live_companion = 0 AND deleted_at IS NULL
                    ORDER BY id DESC
                    LIMIT ?
                    """,
                    (limit_batch,),
                ).fetchall()

            if not pending:
                break

            processed_any = True
            _process_single_batch(pending, run_cluster=False)
            _ai_state["session_done"] += len(pending)

            if not continuous:
                break

        if processed_any and not _ai_state["paused"]:
            _ai_state["stage"] = "clustering_people"
            recluster_faces()

        _ai_state["stage"] = "paused" if _ai_state["paused"] else "idle"
        return {"status": _ai_state["stage"], "processed": _ai_state["session_done"]}
    except Exception as exc:
        _ai_state["last_error"] = str(exc)
        _ai_state["stage"] = "error"
        return {"status": "error", "detail": str(exc)}
    finally:
        _ai_state["running"] = False


def recluster_faces() -> int:
    with db_session() as conn:
        named_people = conn.execute("SELECT id FROM people WHERE is_named = 1").fetchall()
        named_centroids: Dict[int, np.ndarray] = {}
        for person in named_people:
            f_rows = conn.execute(
                "SELECT embedding FROM faces WHERE person_id = ?", (person["id"],)
            ).fetchall()
            if f_rows:
                vecs = [np.frombuffer(r["embedding"], dtype=np.float32) for r in f_rows]
                centroid = np.mean(vecs, axis=0)
                norm = np.linalg.norm(centroid)
                if norm > 0:
                    named_centroids[person["id"]] = centroid / norm

        unassigned = conn.execute(
            """
            SELECT f.id, f.embedding
            FROM faces f
            JOIN media_items m ON f.media_id = m.id
            WHERE m.is_private = 0 AND m.deleted_at IS NULL AND f.person_id IS NULL
            """
        ).fetchall()

        for row in unassigned:
            vec = np.frombuffer(row["embedding"], dtype=np.float32)
            best_pid = None
            best_dist = 999.0
            for pid, centroid in named_centroids.items():
                dist = 1.0 - float(np.dot(vec, centroid))
                if dist < best_dist:
                    best_dist = dist
                    best_pid = pid
            if best_pid is not None and best_dist <= FACE_CLUSTER_EPS:
                conn.execute("UPDATE faces SET person_id = ? WHERE id = ?", (best_pid, row["id"]))

        unnamed_faces = conn.execute(
            """
            SELECT f.id, f.embedding
            FROM faces f
            JOIN media_items m ON f.media_id = m.id
            LEFT JOIN people p ON f.person_id = p.id
            WHERE m.is_private = 0 AND m.deleted_at IS NULL AND (f.person_id IS NULL OR p.is_named = 0)
            """
        ).fetchall()

        if len(unnamed_faces) < FACE_CLUSTER_MIN_SAMPLES:
            return 0

        face_ids = [r["id"] for r in unnamed_faces]
        mat = np.vstack([np.frombuffer(r["embedding"], dtype=np.float32) for r in unnamed_faces])

        conn.execute(
            "UPDATE faces SET person_id = NULL WHERE id IN ({})".format(",".join("?" * len(face_ids))),
            face_ids,
        )
        conn.execute("DELETE FROM people WHERE is_named = 0")

        clustering = DBSCAN(
            eps=FACE_CLUSTER_EPS,
            min_samples=FACE_CLUSTER_MIN_SAMPLES,
            metric="cosine",
        ).fit(mat)

        labels = clustering.labels_
        created_groups = 0
        for cluster_label in set(labels):
            if cluster_label == -1:
                continue
            member_indices = [i for i, lbl in enumerate(labels) if lbl == cluster_label]
            cover_face_id = face_ids[member_indices[0]]
            cur = conn.execute(
                "INSERT INTO people (name, is_named, cover_face_id) VALUES (?, 0, ?)",
                (f"Person {cluster_label + 1}", cover_face_id),
            )
            new_pid = cur.lastrowid
            member_face_ids = [face_ids[i] for i in member_indices]
            conn.execute(
                "UPDATE faces SET person_id = ? WHERE id IN ({})".format(",".join("?" * len(member_face_ids))),
                [new_pid] + member_face_ids,
            )
            created_groups += 1

        return created_groups