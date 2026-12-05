from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import html
import json
import os
import re
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import cv2
import httpx
import numpy as np
import psutil
from guessit import guessit
from PIL import Image, ImageOps
from PIL.ExifTags import TAGS
from pillow_heif import register_heif_opener

from config import (
    ADULT_KEYWORDS,
    ANIME_KEYWORDS,
    DEFAULT_MOVIE_FOLDER_KEYWORDS,
    IGNORED_DIR_NAMES,
    LIVE_PHOTO_MAX_DURATION,
    MOVIE_EXTENSIONS,
    MOVIE_MIN_DURATION_SECONDS,
    MOVIE_MIN_FILE_SIZE_BYTES,
    MOVIE_POSTERS_DIR,
    PHOTO_EXTENSIONS,
    THUMBS_DIR,
    VAULT_THUMBS_DIR,
    VIDEO_EXTENSIONS,
)
from database import db_session, get_setting
from vault_manager import hide_media_item_on_disk

register_heif_opener()

_scan_lock = threading.Lock()
_cancel_scan_event = threading.Event()
_scan_state: Dict[str, Any] = {
    "scanning": False,
    "stopping": False,
    "mode": "idle",
    "current_path": "",
    "scanned_files": 0,
    "new_media": 0,
    "new_movies": 0,
    "last_completed_at": None,
    "last_summary": None,
    "last_error": None,
}


def get_scan_status() -> Dict[str, Any]:
    return dict(_scan_state)


def request_scan_stop() -> Dict[str, Any]:
    _cancel_scan_event.set()
    if _scan_state["scanning"]:
        _scan_state["stopping"] = True
    return dict(_scan_state)


def _strip_html(text: str) -> str:
    clean = re.sub(r"<[^>]+>", " ", text or "")
    return html.unescape(re.sub(r"\s+", " ", clean)).strip()


def _get_excluded_prefixes() -> List[str]:
    prefixes: List[str] = []
    with db_session() as conn:
        for r in conn.execute("SELECT path FROM excluded_folders").fetchall():
            prefixes.append(str(Path(r["path"]).resolve()).lower())
        for r in conn.execute("SELECT path FROM watched_folders WHERE is_private = 1").fetchall():
            prefixes.append(str(Path(r["path"]).resolve()).lower())
    return prefixes


def is_path_excluded(path: Path, excluded_prefixes: Optional[List[str]] = None) -> bool:
    prefixes = excluded_prefixes if excluded_prefixes is not None else _get_excluded_prefixes()
    resolved_lower = str(path.resolve()).lower()
    for pref in prefixes:
        if resolved_lower == pref or resolved_lower.startswith(pref + os.sep) or resolved_lower.startswith(pref + "/"):
            return True
    return False


def is_adult_filename_or_folder(path: Path) -> bool:
    text = f"{path.parent.name} {path.stem}".lower()
    tokens = set(re.split(r"[^a-z0-9+]+", text))
    if tokens & ADULT_KEYWORDS:
        return True
    for kw in ADULT_KEYWORDS:
        if len(kw) >= 5 and kw in text:
            return True
    return False


def is_anime_path(path: Path) -> bool:
    parts_text = " ".join(p.lower() for p in path.parts[-4:])
    tokens = set(re.split(r"[^a-z0-9+-]+", parts_text))
    if tokens & ANIME_KEYWORDS:
        return True
    for kw in ANIME_KEYWORDS:
        if len(kw) >= 4 and kw in parts_text:
            return True
    return False


def compute_file_hash(file_path: Path) -> str:
    size = file_path.stat().st_size
    h = hashlib.sha256()
    if size <= 80 * 1024 * 1024:
        with open(file_path, "rb") as f:
            while chunk := f.read(1024 * 1024):
                h.update(chunk)
        return h.hexdigest()

    h.update(str(size).encode("utf-8"))
    chunk_size = 2 * 1024 * 1024
    with open(file_path, "rb") as f:
        h.update(f.read(chunk_size))
        if size > chunk_size * 2:
            f.seek(size // 2)
            h.update(f.read(chunk_size))
        if size > chunk_size:
            f.seek(max(0, size - chunk_size))
            h.update(f.read(chunk_size))
    return f"fast_{h.hexdigest()}"


def _compute_phash_and_blur(pil_rgb: Image.Image) -> Tuple[str, float]:
    """Computes 64-bit dHash hex string and Laplacian variance blur score."""
    try:
        small = pil_rgb.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
        arr = np.asarray(small, dtype=np.int16)
        diff = arr[:, 1:] > arr[:, :-1]
        bits = 0
        for val in diff.flatten():
            bits = (bits << 1) | int(bool(val))
        phash_hex = f"{bits:016x}"

        blur_img = pil_rgb.convert("L")
        if max(blur_img.size) > 640:
            blur_img.thumbnail((640, 640), Image.Resampling.BILINEAR)
        gray = np.asarray(blur_img, dtype=np.uint8)
        blur_var = float(cv2.Laplacian(gray, cv2.CV_64F).var())
        return phash_hex, round(blur_var, 2)
    except Exception:
        return "", 100.0


def _get_drive_root(path: Path) -> str:
    resolved = path.resolve()
    if resolved.drive:
        return resolved.drive + "\\"
    return str(resolved.anchor) or "C:\\"


def _load_known_paths() -> Tuple[Set[str], Set[str]]:
    known_media: Set[str] = set()
    known_movies: Set[str] = set()
    with db_session() as conn:
        for r in conn.execute("SELECT current_path, original_path FROM media_items").fetchall():
            if r["current_path"]:
                known_media.add(r["current_path"].lower())
            if r["original_path"]:
                known_media.add(r["original_path"].lower())
        for r in conn.execute("SELECT current_path, original_path FROM movies").fetchall():
            if r["current_path"]:
                known_movies.add(r["current_path"].lower())
            if r["original_path"]:
                known_movies.add(r["original_path"].lower())
    return known_media, known_movies


def reconcile_missing_files_on_disk(
    folder_name: Optional[str] = None,
    force_all: bool = False,
) -> Dict[str, Any]:
    """
    Verifies whether indexed media and sync history entries actually exist on PC disk.
    Removes ghost records when a backup folder or file has been deleted (or drive lost with force_all=True),
    and updates phone_sync_state so sync percentages reflect real files on disk.
    """
    removed_media = 0
    removed_history = 0
    affected_sources: Set[str] = set()
    if folder_name:
        affected_sources.add(folder_name)

    with db_session() as conn:
        if folder_name:
            rows = conn.execute(
                """
                SELECT id, filename, file_size, file_hash, current_path, drive_root,
                       thumb_path, source_label, is_live_companion
                FROM media_items
                WHERE source_label = ?
                """,
                (folder_name,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT id, filename, file_size, file_hash, current_path, drive_root,
                       thumb_path, source_label, is_live_companion
                FROM media_items
                """
            ).fetchall()

        drive_exists_cache: Dict[str, bool] = {}

        def _drive_ready(drv: Optional[str]) -> bool:
            if force_all:
                return True
            key = drv or ""
            if not key:
                return True
            if key not in drive_exists_cache:
                drive_exists_cache[key] = os.path.exists(key)
            return drive_exists_cache[key]

        missing_ids: List[int] = []
        for r in rows:
            cur_path = r["current_path"] or ""
            if cur_path and os.path.exists(cur_path):
                continue
            if not _drive_ready(r["drive_root"]):
                continue

            missing_ids.append(r["id"])
            if r["source_label"]:
                affected_sources.add(r["source_label"])
            if r["thumb_path"]:
                Path(r["thumb_path"]).unlink(missing_ok=True)

        chunk_size = 400
        for i in range(0, len(missing_ids), chunk_size):
            batch = missing_ids[i : i + chunk_size]
            ph = ",".join("?" * len(batch))
            for fr in conn.execute(
                f"SELECT crop_path FROM faces WHERE media_id IN ({ph})",
                batch,
            ).fetchall():
                if fr["crop_path"]:
                    Path(fr["crop_path"]).unlink(missing_ok=True)
            conn.execute(f"DELETE FROM media_items WHERE id IN ({ph})", batch)
            removed_media += len(batch)

        if missing_ids:
            conn.execute(
                "DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL)"
            )

        active_hashes = {
            r["file_hash"]
            for r in conn.execute("SELECT file_hash FROM media_items WHERE file_hash IS NOT NULL").fetchall()
            if r["file_hash"]
        }

        # Prune sync_history rows whose target_path no longer exists on disk (and aren't active in Private Vault)
        hist_rows = conn.execute("SELECT id, file_hash, target_path FROM sync_history").fetchall()
        missing_hist_ids: List[int] = []
        for hr in hist_rows:
            tpath = hr["target_path"] or ""
            if tpath and os.path.exists(tpath):
                continue
            fhash = hr["file_hash"]
            if fhash and fhash in active_hashes:
                continue
            drv = _get_drive_root(Path(tpath)) if tpath else ""
            if not _drive_ready(drv):
                continue
            missing_hist_ids.append(hr["id"])

        for i in range(0, len(missing_hist_ids), chunk_size):
            batch = missing_hist_ids[i : i + chunk_size]
            ph = ",".join("?" * len(batch))
            conn.execute(f"DELETE FROM sync_history WHERE id IN ({ph})", batch)
            removed_history += len(batch)

        # Clean orphaned sync_aliases whose hash is no longer on disk
        conn.execute(
            """
            DELETE FROM sync_aliases
            WHERE file_hash NOT IN (SELECT file_hash FROM media_items WHERE file_hash IS NOT NULL)
              AND file_hash NOT IN (SELECT file_hash FROM sync_history WHERE file_hash IS NOT NULL)
            """
        )

        # Recalculate phone_sync_state counts for affected folders (or all if global check)
        if not folder_name:
            for ps in conn.execute("SELECT folder_name FROM phone_sync_state").fetchall():
                if ps["folder_name"]:
                    affected_sources.add(ps["folder_name"])

        for src_label in affected_sources:
            remaining_in_db = conn.execute(
                "SELECT COUNT(*) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL AND source_label = ?",
                (src_label,),
            ).fetchone()[0]
            ps_rows = conn.execute(
                "SELECT device_name, phone_total FROM phone_sync_state WHERE folder_name = ? OR device_name = ?",
                (src_label, src_label),
            ).fetchall()
            for ps in ps_rows:
                p_total = int(ps["phone_total"] or 0)
                new_synced = min(p_total, remaining_in_db) if p_total > 0 else remaining_in_db
                new_pending = max(0, p_total - new_synced) if p_total > 0 else 0
                conn.execute(
                    """
                    UPDATE phone_sync_state
                    SET synced_count = ?, pending_count = ?, reported_at = datetime('now')
                    WHERE device_name = ?
                    """,
                    (new_synced, new_pending, ps["device_name"]),
                )

        remaining_total = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL"
        ).fetchone()[0]

    return {
        "removed_media": removed_media,
        "removed_history": removed_history,
        "remaining_media": remaining_total,
    }


def _dms_to_decimal(dms: Any, ref: Optional[str]) -> Optional[float]:
    try:
        vals = [float(x) for x in dms]
        if len(vals) < 3:
            return None
        deg = vals[0] + (vals[1] / 60.0) + (vals[2] / 3600.0)
        if ref and str(ref).upper().startswith(("S", "W")):
            deg = -abs(deg)
        if not (-180.0 <= deg <= 180.0) or deg == 0.0:
            return None
        return round(deg, 6)
    except Exception:
        return None


def _extract_gps_from_exif(exif_raw: Any) -> Tuple[Optional[float], Optional[float]]:
    if not exif_raw:
        return None, None
    try:
        gps_ifd = exif_raw.get_ifd(0x8825)
        if not gps_ifd:
            return None, None
        lat_ref = gps_ifd.get(1)
        lat_dms = gps_ifd.get(2)
        lon_ref = gps_ifd.get(3)
        lon_dms = gps_ifd.get(4)
        lat = _dms_to_decimal(lat_dms, lat_ref) if lat_dms else None
        lon = _dms_to_decimal(lon_dms, lon_ref) if lon_dms else None
        if lat is not None and lon is not None and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
            return lat, lon
    except Exception:
        pass
    return None, None


def _extract_photo_metadata(file_path: Path, thumb_dest_dir: Path, unique_tag: str) -> Dict[str, Any]:
    meta: Dict[str, Any] = {
        "width": 0,
        "height": 0,
        "taken_at": None,
        "camera_model": None,
        "latitude": None,
        "longitude": None,
        "thumb_path": None,
        "phash": "",
        "blur_score": 100.0,
        "is_panorama": 0,
        "is_360": 0,
    }
    try:
        with Image.open(file_path) as img:
            exif_raw = None
            try:
                exif_raw = img.getexif()
            except Exception:
                exif_raw = None

            if exif_raw:
                exif_map = {TAGS.get(k, k): v for k, v in exif_raw.items()}
                dt_str = exif_map.get("DateTimeOriginal") or exif_map.get("DateTime")
                if isinstance(dt_str, str):
                    try:
                        parsed_dt = datetime.strptime(dt_str.strip()[:19], "%Y:%m:%d %H:%M:%S")
                        meta["taken_at"] = parsed_dt.isoformat()
                    except Exception:
                        pass
                make = str(exif_map.get("Make") or "").strip()
                model = str(exif_map.get("Model") or "").strip()
                if model:
                    meta["camera_model"] = model if make.lower() in model.lower() else f"{make} {model}".strip()
                lat, lon = _extract_gps_from_exif(exif_raw)
                meta["latitude"] = lat
                meta["longitude"] = lon

            xmp_raw = str(img.info.get("xmp") or img.info.get("XML:com.adobe.xmp") or "")
            transposed = ImageOps.exif_transpose(img)
            w, h = transposed.size
            meta["width"], meta["height"] = w, h

            if w > 0 and h > 0:
                if "equirectangular" in xmp_raw.lower() or (w >= 2000 and abs((w / h) - 2.0) <= 0.05):
                    meta["is_360"] = 1
                if w >= h * 2.2 or h >= w * 2.2:
                    meta["is_panorama"] = 1

            rgb = transposed.convert("RGB")
            phash_hex, blur_val = _compute_phash_and_blur(rgb)
            meta["phash"] = phash_hex
            meta["blur_score"] = blur_val

            rgb.thumbnail((440, 440), Image.Resampling.LANCZOS)
            thumb_file = thumb_dest_dir / f"{unique_tag}.webp"
            rgb.save(thumb_file, format="WEBP", quality=82)
            meta["thumb_path"] = str(thumb_file)
    except Exception:
        pass

    if not meta["taken_at"]:
        try:
            mtime = file_path.stat().st_mtime
            meta["taken_at"] = datetime.fromtimestamp(mtime).isoformat()
        except Exception:
            meta["taken_at"] = datetime.now().isoformat()

    return meta


def backfill_phash_and_blur(limit: int = 300) -> int:
    """Computes pHash and blur_score for existing photos that don't have a pHash yet."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, current_path, thumb_path, width, height
            FROM media_items
            WHERE media_type = 'photo' AND is_private = 0 AND is_live_companion = 0
              AND (phash IS NULL OR phash = '')
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    updated = 0
    for r in rows:
        src = Path(r["current_path"]) if r["current_path"] and Path(r["current_path"]).exists() else (
            Path(r["thumb_path"]) if r["thumb_path"] and Path(r["thumb_path"]).exists() else None
        )
        if not src:
            continue
        try:
            with Image.open(src) as img:
                rgb = ImageOps.exif_transpose(img).convert("RGB")
                phash_hex, blur_val = _compute_phash_and_blur(rgb)
                w, h = r["width"] or 0, r["height"] or 0
                is_pano = 1 if (w > 0 and h > 0 and (w >= h * 2.2 or h >= w * 2.2)) else 0
                is_360 = 1 if (w >= 2000 and h > 0 and abs((w / h) - 2.0) <= 0.05) else 0
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE media_items
                    SET phash = ?, blur_score = ?, is_panorama = MAX(is_panorama, ?), is_360 = MAX(is_360, ?)
                    WHERE id = ?
                    """,
                    (phash_hex, blur_val, is_pano, is_360, r["id"]),
                )
            updated += 1
        except Exception:
            continue
    return updated


def _extract_video_metadata(file_path: Path, thumb_dest_dir: Optional[Path], unique_tag: str) -> Dict[str, Any]:
    meta: Dict[str, Any] = {
        "width": 0,
        "height": 0,
        "duration": 0.0,
        "taken_at": None,
        "thumb_path": None,
    }
    cap = cv2.VideoCapture(str(file_path))
    if cap.isOpened():
        try:
            w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
            h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
            fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
            frames = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
            duration = (frames / fps) if (fps > 0 and frames > 0) else 0.0
            meta["width"] = w
            meta["height"] = h
            meta["duration"] = round(duration, 2)

            if thumb_dest_dir is not None:
                target_frame = int(frames * 0.15) if frames > 10 else 0
                if target_frame > 0:
                    cap.set(cv2.CAP_PROP_POS_FRAMES, target_frame)
                ok, frame = cap.read()
                if ok and frame is not None:
                    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    pil_img = Image.fromarray(rgb)
                    pil_img.thumbnail((440, 440), Image.Resampling.LANCZOS)
                    thumb_file = thumb_dest_dir / f"{unique_tag}.webp"
                    pil_img.save(thumb_file, format="WEBP", quality=82)
                    meta["thumb_path"] = str(thumb_file)
        finally:
            cap.release()

    try:
        mtime = file_path.stat().st_mtime
        meta["taken_at"] = datetime.fromtimestamp(mtime).isoformat()
    except Exception:
        meta["taken_at"] = datetime.now().isoformat()

    return meta


def _capture_movie_frame_poster(movie_id: int, file_path: Path) -> Optional[str]:
    """Captures a clean frame from the video file itself when no online poster is available."""
    if not file_path.exists():
        return None
    out_file = MOVIE_POSTERS_DIR / f"movie_{movie_id}.jpg"
    if out_file.exists():
        return f"/movie_posters/{out_file.name}"

    cap = cv2.VideoCapture(str(file_path))
    if not cap.isOpened():
        return None
    try:
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        for frac in (0.18, 0.30, 0.08):
            if total_frames > 15:
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(total_frames * frac))
            ok, frame = cap.read()
            if ok and frame is not None and float(frame.mean()) > 12.0:
                rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                pil_img = Image.fromarray(rgb)
                pil_img.thumbnail((720, 720), Image.Resampling.LANCZOS)
                pil_img.save(out_file, format="JPEG", quality=86)
                return f"/movie_posters/{out_file.name}"
    except Exception:
        return None
    finally:
        cap.release()
    return None


def _parse_video_entry(file_path: Path) -> Dict[str, Any]:
    """Uses guessit + folder context (e.g. 'Season 1', 'Anime') to classify Movie vs TV Series vs Anime."""
    filename = file_path.name
    parent_name = file_path.parent.name
    grandparent_name = file_path.parent.parent.name if file_path.parent.parent else ""
    combined_hint = f"{grandparent_name}/{parent_name}/{filename}"

    try:
        info = guessit(combined_hint)
    except Exception:
        info = {}

    anime_detected = is_anime_path(file_path)
    is_episode = info.get("type") == "episode" or info.get("episode") is not None
    season = info.get("season")
    episode = info.get("episode")
    if isinstance(episode, list):
        episode = episode[0] if episode else None
    if isinstance(season, list):
        season = season[0] if season else None

    if not is_episode:
        m = re.search(r"[sS](\d{1,2})[eE](\d{1,3})|\b(\d{1,2})[xX](\d{1,3})\b", filename)
        if m:
            is_episode = True
            season = int(m.group(1) or m.group(3))
            episode = int(m.group(2) or m.group(4))
        elif re.search(r"\bseason\s*\d+\b", parent_name, re.I):
            is_episode = True
            sm = re.search(r"(\d+)", parent_name)
            season = int(sm.group(1)) if sm else 1
            em = re.search(r"\b(?:ep|episode|e)?\s*(\d{1,3})\b", file_path.stem, re.I)
            episode = int(em.group(1)) if em else None
        elif anime_detected:
            clean_stem = re.sub(r"\[[^\]]+\]", " ", file_path.stem)
            am = re.search(
                r"(?:-\s*|ep\.?\s*|episode\s*|e)(\d{1,3})(?:\s|v\d|\.|_|$)",
                clean_stem,
                re.I,
            ) or re.search(r"(?:^|\s)(\d{1,3})(?:\s|v\d|\.)", clean_stem)
            if am:
                is_episode = True
                season = 1
                episode = int(am.group(1))

    title = str(info.get("title") or "").strip()
    generic_names = {"season", "series", "torrent", "torrents", "movies", "anime", "animes"}
    if not title or title.lower() in generic_names:
        if is_episode and re.search(r"season", parent_name, re.I) and grandparent_name:
            title = re.sub(r"[._]+", " ", grandparent_name).strip()
        elif anime_detected and parent_name.lower() not in generic_names:
            title = re.sub(r"\[[^\]]+\]", "", parent_name).replace(".", " ").replace("_", " ").strip()
        else:
            stem = re.sub(r"\[[^\]]+\]", "", file_path.stem)
            stem = re.sub(r"[._]+", " ", stem)
            stem = re.sub(r"[sS]\d{1,2}[eE]\d{1,3}.*", "", stem).strip()
            title = stem or file_path.stem

    year = info.get("year")
    if isinstance(year, list):
        year = year[0] if year else None

    ep_title = str(info.get("episode_title") or "").strip() or None

    if anime_detected:
        media_kind = "anime"
    elif is_episode:
        media_kind = "series"
    else:
        media_kind = "movie"

    return {
        "media_kind": media_kind,
        "clean_title": title,
        "series_title": title if (is_episode or anime_detected) else None,
        "season_number": int(season) if (is_episode and season is not None) else (1 if (is_episode or anime_detected) else None),
        "episode_number": int(episode) if (is_episode and episode is not None) else None,
        "episode_title": ep_title,
        "release_year": int(year) if year else None,
    }


def _tmdb_request(client: httpx.Client, endpoint: str, api_key: str, params: Optional[Dict[str, Any]] = None) -> Optional[Dict[str, Any]]:
    """Supports BOTH TMDB v3 API Key and TMDB v4 Bearer Read Access Token."""
    token = api_key.strip()
    if not token:
        return None
    req_params = dict(params or {})
    headers: Dict[str, str] = {}
    if token.startswith("eyJ") or len(token) > 45:
        headers["Authorization"] = f"Bearer {token}"
    else:
        req_params["api_key"] = token

    res = client.get(f"https://api.themoviedb.org/3/{endpoint.lstrip('/')}", params=req_params, headers=headers)
    if res.status_code == 200:
        return res.json()
    return None


def _fetch_anime_jikan_free(movie_id: int, series_title: str) -> bool:
    """100% Free MyAnimeList lookup via Jikan API (no API key needed)."""
    try:
        time.sleep(0.35)
        with httpx.Client(timeout=12.0) as client:
            res = client.get(
                "https://api.jikan.moe/v4/anime",
                params={"q": series_title, "limit": 3},
            )
            if res.status_code != 200:
                return False
            data = res.json().get("data") or []
            if not data:
                return False
            top = data[0]
            images = (top.get("images") or {}).get("jpg") or {}
            poster = images.get("large_image_url") or images.get("image_url")
            official_name = top.get("title_english") or top.get("title") or series_title
            overview = top.get("synopsis") or ""
            genres = [g["name"] for g in (top.get("genres") or []) if g.get("name")]
            rating = float(top.get("score") or 0.0)
            rel_yr = top.get("year")
            if not rel_yr:
                aired_from = ((top.get("aired") or {}).get("from")) or ""
                if len(aired_from) >= 4 and aired_from[:4].isdigit():
                    rel_yr = int(aired_from[:4])

            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE movies
                    SET tmdb_id = COALESCE(tmdb_id, ?), title = ?, series_title = ?,
                        overview = ?, poster_url = COALESCE(?, poster_url),
                        backdrop_url = COALESCE(backdrop_url, ?),
                        genres_json = ?, rating = ?, release_year = COALESCE(release_year, ?)
                    WHERE id = ?
                    """,
                    (
                        top.get("mal_id"),
                        official_name,
                        official_name,
                        overview,
                        poster,
                        poster,
                        json.dumps(genres),
                        round(rating, 1),
                        rel_yr,
                        movie_id,
                    ),
                )
            return bool(poster)
    except Exception:
        return False


def _fetch_series_tvmaze(
    movie_id: int,
    series_title: str,
    season_num: Optional[int],
    episode_num: Optional[int],
) -> bool:
    """100% Free TVMaze lookup (no API key needed) for Series poster, overview, genres, rating & episode titles."""
    try:
        with httpx.Client(timeout=12.0) as client:
            res = client.get(
                "https://api.tvmaze.com/singlesearch/shows",
                params={"q": series_title, "embed": "episodes"},
            )
            if res.status_code != 200:
                return False
            show = res.json()
            official_name = show.get("name") or series_title
            img = show.get("image") or {}
            poster = img.get("original") or img.get("medium")
            overview = _strip_html(show.get("summary") or "")
            genres = show.get("genres") or []
            rating = float(((show.get("rating") or {}).get("average")) or 0.0)
            premiered = show.get("premiered") or ""
            rel_yr = int(premiered[:4]) if len(premiered) >= 4 and premiered[:4].isdigit() else None
            runtime = int(show.get("averageRuntime") or show.get("runtime") or 0)

            ep_title = None
            episodes = (show.get("_embedded") or {}).get("episodes") or []
            if season_num is not None and episode_num is not None:
                for ep in episodes:
                    if ep.get("season") == season_num and ep.get("number") == episode_num:
                        ep_title = ep.get("name")
                        if ep.get("runtime"):
                            runtime = int(ep["runtime"])
                        break

            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE movies
                    SET tmdb_id = ?, title = ?, series_title = ?, episode_title = COALESCE(?, episode_title),
                        overview = ?, poster_url = ?, backdrop_url = COALESCE(backdrop_url, ?),
                        genres_json = ?, rating = ?, runtime = ?, release_year = COALESCE(release_year, ?)
                    WHERE id = ?
                    """,
                    (
                        show.get("id"),
                        official_name,
                        official_name,
                        ep_title,
                        overview,
                        poster,
                        poster,
                        json.dumps(genres),
                        round(rating, 1),
                        runtime,
                        rel_yr,
                        movie_id,
                    ),
                )
            return bool(poster)
    except Exception:
        return False


def _fetch_movie_itunes_free(movie_id: int, clean_title: str, release_year: Optional[int]) -> bool:
    """100% Free iTunes Search API fallback (no API key needed) for Movie posters & metadata."""
    try:
        term = f"{clean_title} {release_year}" if release_year else clean_title
        with httpx.Client(timeout=12.0) as client:
            res = client.get(
                "https://itunes.apple.com/search",
                params={"term": term, "media": "movie", "entity": "movie", "limit": 5},
            )
            if res.status_code != 200:
                return False
            results = res.json().get("results") or []
            if not results and release_year:
                res = client.get(
                    "https://itunes.apple.com/search",
                    params={"term": clean_title, "media": "movie", "entity": "movie", "limit": 5},
                )
                results = res.json().get("results") or []
            if not results:
                return False

            top = results[0]
            art = top.get("artworkUrl100") or top.get("artworkUrl60") or ""
            if art:
                art = art.replace("http://", "https://").replace("100x100bb", "600x600bb")
            rel = top.get("releaseDate") or ""
            yr = int(rel[:4]) if len(rel) >= 4 and rel[:4].isdigit() else release_year
            runtime = int((top.get("trackTimeMillis") or 0) / 60000)
            genres = [top["primaryGenreName"]] if top.get("primaryGenreName") else []

            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE movies
                    SET tmdb_id = COALESCE(tmdb_id, ?), title = ?, overview = ?, poster_url = ?,
                        backdrop_url = COALESCE(backdrop_url, ?), genres_json = ?,
                        runtime = COALESCE(NULLIF(runtime, 0), ?), release_year = COALESCE(release_year, ?)
                    WHERE id = ?
                    """,
                    (
                        top.get("trackId"),
                        top.get("trackName") or clean_title,
                        top.get("longDescription") or top.get("shortDescription") or "",
                        art or None,
                        art or None,
                        json.dumps(genres),
                        runtime,
                        yr,
                        movie_id,
                    ),
                )
            return bool(art)
    except Exception:
        return False


def fetch_online_metadata(
    movie_id: int,
    parsed: Dict[str, Any],
    api_key: str = "",
    file_path: Optional[Path] = None,
) -> bool:
    clean_title = parsed["clean_title"]
    release_year = parsed.get("release_year")
    media_kind = parsed.get("media_kind", "movie")
    got_poster = False

    if media_kind == "anime":
        if api_key.strip():
            try:
                with httpx.Client(timeout=12.0) as client:
                    search = _tmdb_request(client, "search/tv", api_key, {"query": clean_title})
                    results = (search or {}).get("results") or []
                    if results:
                        top = results[0]
                        det = _tmdb_request(client, f"tv/{top['id']}", api_key, {"append_to_response": "credits"}) or top
                        poster = f"https://image.tmdb.org/t/p/w500{det['poster_path']}" if det.get("poster_path") else None
                        backdrop = f"https://image.tmdb.org/t/p/w1280{det['backdrop_path']}" if det.get("backdrop_path") else None
                        genres = [g["name"] for g in (det.get("genres") or [])]
                        official = det.get("name") or clean_title
                        with db_session() as conn:
                            conn.execute(
                                """
                                UPDATE movies
                                SET tmdb_id = ?, title = ?, series_title = ?, overview = ?, poster_url = ?,
                                    backdrop_url = ?, genres_json = ?, rating = ?
                                WHERE id = ?
                                """,
                                (
                                    top["id"],
                                    official,
                                    official,
                                    det.get("overview") or "",
                                    poster,
                                    backdrop,
                                    json.dumps(genres),
                                    round(float(det.get("vote_average") or 0.0), 1),
                                    movie_id,
                                ),
                            )
                        got_poster = bool(poster)
            except Exception:
                pass
        if not got_poster:
            got_poster = _fetch_anime_jikan_free(movie_id, parsed.get("series_title") or clean_title)
        if not got_poster:
            got_poster = _fetch_series_tvmaze(
                movie_id,
                parsed.get("series_title") or clean_title,
                parsed.get("season_number"),
                parsed.get("episode_number"),
            )

    elif media_kind == "series":
        if api_key.strip():
            try:
                with httpx.Client(timeout=12.0) as client:
                    search = _tmdb_request(client, "search/tv", api_key, {"query": clean_title})
                    results = (search or {}).get("results") or []
                    if results:
                        top = results[0]
                        tmdb_id = top["id"]
                        det = _tmdb_request(client, f"tv/{tmdb_id}", api_key, {"append_to_response": "credits"}) or top
                        poster = f"https://image.tmdb.org/t/p/w500{det['poster_path']}" if det.get("poster_path") else None
                        backdrop = f"https://image.tmdb.org/t/p/w1280{det['backdrop_path']}" if det.get("backdrop_path") else None
                        genres = [g["name"] for g in (det.get("genres") or [])]
                        cast = [
                            {
                                "name": c.get("name"),
                                "character": c.get("character"),
                                "profile": f"https://image.tmdb.org/t/p/w185{c['profile_path']}" if c.get("profile_path") else None,
                            }
                            for c in ((det.get("credits") or {}).get("cast") or [])[:8]
                        ]
                        official = det.get("name") or clean_title
                        with db_session() as conn:
                            conn.execute(
                                """
                                UPDATE movies
                                SET tmdb_id = ?, title = ?, series_title = ?, overview = ?, poster_url = ?,
                                    backdrop_url = ?, genres_json = ?, rating = ?, cast_json = ?
                                WHERE id = ?
                                """,
                                (
                                    tmdb_id,
                                    official,
                                    official,
                                    det.get("overview") or "",
                                    poster,
                                    backdrop,
                                    json.dumps(genres),
                                    round(float(det.get("vote_average") or 0.0), 1),
                                    json.dumps(cast),
                                    movie_id,
                                ),
                            )
                        got_poster = bool(poster)
            except Exception:
                pass
        if not got_poster:
            got_poster = _fetch_series_tvmaze(
                movie_id,
                parsed.get("series_title") or clean_title,
                parsed.get("season_number"),
                parsed.get("episode_number"),
            )

    else:
        if api_key.strip():
            try:
                params: Dict[str, Any] = {"query": clean_title}
                if release_year:
                    params["year"] = release_year
                with httpx.Client(timeout=12.0) as client:
                    search = _tmdb_request(client, "search/movie", api_key, params)
                    results = (search or {}).get("results") or []
                    if not results and release_year:
                        params.pop("year", None)
                        search = _tmdb_request(client, "search/movie", api_key, params)
                        results = (search or {}).get("results") or []
                    if results:
                        top = results[0]
                        tmdb_id = top["id"]
                        detail = _tmdb_request(client, f"movie/{tmdb_id}", api_key, {"append_to_response": "credits"}) or top
                        poster = f"https://image.tmdb.org/t/p/w500{detail['poster_path']}" if detail.get("poster_path") else None
                        backdrop = f"https://image.tmdb.org/t/p/w1280{detail['backdrop_path']}" if detail.get("backdrop_path") else None
                        genres = [g["name"] for g in (detail.get("genres") or [])]
                        cast = [
                            {
                                "name": c.get("name"),
                                "character": c.get("character"),
                                "profile": f"https://image.tmdb.org/t/p/w185{c['profile_path']}" if c.get("profile_path") else None,
                            }
                            for c in ((detail.get("credits") or {}).get("cast") or [])[:8]
                        ]
                        rel_date = detail.get("release_date") or ""
                        rel_yr = int(rel_date[:4]) if len(rel_date) >= 4 and rel_date[:4].isdigit() else release_year

                        with db_session() as conn:
                            conn.execute(
                                """
                                UPDATE movies
                                SET tmdb_id = ?, title = ?, overview = ?, poster_url = ?, backdrop_url = ?,
                                    genres_json = ?, rating = ?, runtime = ?, cast_json = ?, release_year = ?
                                WHERE id = ?
                                """,
                                (
                                    tmdb_id,
                                    detail.get("title") or clean_title,
                                    detail.get("overview") or "",
                                    poster,
                                    backdrop,
                                    json.dumps(genres),
                                    round(float(detail.get("vote_average") or 0.0), 1),
                                    int(detail.get("runtime") or 0),
                                    json.dumps(cast),
                                    rel_yr,
                                    movie_id,
                                ),
                            )
                        got_poster = bool(poster)
            except Exception:
                pass
        if not got_poster:
            got_poster = _fetch_movie_itunes_free(movie_id, clean_title, release_year)

    if not got_poster and file_path is not None:
        frame_url = _capture_movie_frame_poster(movie_id, file_path)
        if frame_url:
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE movies
                    SET poster_url = COALESCE(poster_url, ?),
                        backdrop_url = COALESCE(backdrop_url, ?)
                    WHERE id = ?
                    """,
                    (frame_url, frame_url, movie_id),
                )
            return True

    return got_poster


def _pair_live_photo(conn, file_path: Path, media_id: int, media_type: str, duration: float) -> None:
    """Fast O(1) stem-filtered pairing for iPhone Live Photos (.HEIC/.JPG + short .MOV/.MP4)."""
    stem_dir = str(file_path.parent.resolve()).lower()
    stem_name = file_path.stem.lower()
    like_pattern = f"{stem_name}.%"

    if media_type == "photo":
        rows = conn.execute(
            """
            SELECT id, current_path, duration
            FROM media_items
            WHERE media_type = 'video'
              AND is_private = 0
              AND duration <= ?
              AND LOWER(filename) LIKE ?
            """,
            (LIVE_PHOTO_MAX_DURATION, like_pattern),
        ).fetchall()
        for r in rows:
            vp = Path(r["current_path"])
            if str(vp.parent.resolve()).lower() == stem_dir and vp.stem.lower() == stem_name:
                conn.execute("UPDATE media_items SET live_video_path = ? WHERE id = ?", (str(vp), media_id))
                conn.execute(
                    "UPDATE media_items SET is_live_companion = 1, ai_processed = 1 WHERE id = ?",
                    (r["id"],),
                )
                break
    elif media_type == "video" and 0 < duration <= LIVE_PHOTO_MAX_DURATION:
        rows = conn.execute(
            """
            SELECT id, current_path
            FROM media_items
            WHERE media_type = 'photo'
              AND is_private = 0
              AND LOWER(filename) LIKE ?
            """,
            (like_pattern,),
        ).fetchall()
        for r in rows:
            pp = Path(r["current_path"])
            if str(pp.parent.resolve()).lower() == stem_dir and pp.stem.lower() == stem_name:
                conn.execute("UPDATE media_items SET live_video_path = ? WHERE id = ?", (str(file_path.resolve()), r["id"]))
                conn.execute(
                    "UPDATE media_items SET is_live_companion = 1, ai_processed = 1 WHERE id = ?",
                    (media_id,),
                )
                break


def index_single_media_file(
    file_path: Path,
    source_folder_id: Optional[int],
    source_label: str,
    is_private: bool = False,
    hide_on_disk: bool = False,
    camera_override: Optional[str] = None,
    taken_at_override: Optional[str] = None,
    skip_db_check: bool = False,
) -> Optional[int]:
    if not file_path.exists() or not file_path.is_file():
        return None
    if not is_private and is_path_excluded(file_path):
        return None

    ext = file_path.suffix.lower()
    if ext in PHOTO_EXTENSIONS:
        media_type = "photo"
    elif ext in VIDEO_EXTENSIONS:
        media_type = "video"
    else:
        return None

    resolved_str = str(file_path.resolve())
    with db_session() as conn:
        existing_rows = conn.execute(
            "SELECT id, current_path, original_path, thumb_path FROM media_items WHERE current_path = ? OR original_path = ?",
            (resolved_str, resolved_str),
        ).fetchall()
        for ex in existing_rows:
            if ex["current_path"] and os.path.exists(ex["current_path"]):
                # If the file already exists at this exact path and wasn't newly replaced, skip re-indexing
                if not skip_db_check and ex["current_path"].lower() == resolved_str.lower():
                    return None
                if skip_db_check:
                    return None
            else:
                if ex["thumb_path"]:
                    Path(ex["thumb_path"]).unlink(missing_ok=True)
                conn.execute("DELETE FROM media_items WHERE id = ?", (ex["id"],))

    file_size = file_path.stat().st_size
    if file_size == 0:
        return None

    file_hash = compute_file_hash(file_path)
    unique_tag = f"{file_hash[:16]}_{int(datetime.now().timestamp() * 1000) % 100000}"
    thumb_dir = VAULT_THUMBS_DIR if is_private else THUMBS_DIR

    if media_type == "photo":
        meta = _extract_photo_metadata(file_path, thumb_dir, unique_tag)
    else:
        meta = _extract_video_metadata(file_path, thumb_dir, unique_tag)

    clean_taken_at = taken_at_override.rstrip("Z") if taken_at_override else None
    taken_at = clean_taken_at or meta.get("taken_at")
    camera_model = camera_override or meta.get("camera_model")
    drive_root = _get_drive_root(file_path)

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO media_items (
                file_hash, phash, filename, original_path, current_path, drive_root,
                source_folder_id, source_label, media_type, file_size,
                width, height, duration, taken_at, camera_model, latitude, longitude, thumb_path,
                blur_score, is_panorama, is_360,
                is_private, is_hidden_on_disk, vault_review_status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
            """,
            (
                file_hash,
                meta.get("phash", ""),
                file_path.name,
                resolved_str,
                resolved_str,
                drive_root,
                source_folder_id,
                source_label,
                media_type,
                file_size,
                meta.get("width", 0),
                meta.get("height", 0),
                meta.get("duration", 0.0),
                taken_at,
                camera_model,
                meta.get("latitude"),
                meta.get("longitude"),
                meta.get("thumb_path"),
                meta.get("blur_score", 100.0),
                meta.get("is_panorama", 0),
                meta.get("is_360", 0),
                1 if is_private else 0,
                "confirmed_private" if is_private else "none",
            ),
        )
        media_id = cur.lastrowid
        if not is_private:
            _pair_live_photo(conn, file_path, media_id, media_type, float(meta.get("duration", 0.0)))

    if is_private and hide_on_disk:
        hide_media_item_on_disk(media_id, "confirmed_private")

    return media_id


def _index_movie_file(file_path: Path, is_private: bool = False, skip_db_check: bool = False) -> Optional[int]:
    if is_path_excluded(file_path) or is_adult_filename_or_folder(file_path):
        return None

    resolved_str = str(file_path.resolve())
    if not skip_db_check:
        with db_session() as conn:
            existing = conn.execute(
                "SELECT id FROM movies WHERE current_path = ? OR original_path = ?",
                (resolved_str, resolved_str),
            ).fetchone()
            if existing:
                return None

    file_size = file_path.stat().st_size
    if file_size < 15 * 1024 * 1024:
        return None

    meta = _extract_video_metadata(file_path, None, "")
    parsed = _parse_video_entry(file_path)
    file_hash = compute_file_hash(file_path)

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO movies (
                file_hash, filename, original_path, current_path, file_size,
                duration, clean_title, release_year, title,
                media_kind, series_title, season_number, episode_number, episode_title,
                is_private
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                file_hash,
                file_path.name,
                resolved_str,
                resolved_str,
                file_size,
                meta.get("duration", 0.0),
                parsed["clean_title"],
                parsed.get("release_year"),
                parsed["clean_title"],
                parsed["media_kind"],
                parsed.get("series_title"),
                parsed.get("season_number"),
                parsed.get("episode_number"),
                parsed.get("episode_title"),
                1 if is_private else 0,
            ),
        )
        movie_id = cur.lastrowid

    api_key = get_setting("tmdb_api_key", "") or ""
    fetch_online_metadata(movie_id, parsed, api_key, file_path=file_path)
    return movie_id


def _scan_folder_internal(
    folder_id: int,
    known_media: Set[str],
    known_movies: Set[str],
    excluded_prefixes: List[str],
) -> Dict[str, int]:
    with db_session() as conn:
        folder = conn.execute("SELECT * FROM watched_folders WHERE id = ?", (folder_id,)).fetchone()
        if not folder:
            return {"new_media": 0, "new_movies": 0}

    root_path = Path(folder["path"])
    if not root_path.exists():
        return {"new_media": 0, "new_movies": 0}

    new_media = 0
    new_movies = 0
    folder_type = folder["folder_type"]
    is_private = bool(folder["is_private"])
    hidden_on_disk = bool(folder["hidden_on_disk"])

    for dirpath, dirnames, filenames in os.walk(root_path):
        if _cancel_scan_event.is_set():
            break
        dirnames[:] = [
            d for d in dirnames
            if d.lower() not in IGNORED_DIR_NAMES
            and (is_private or not is_path_excluded(Path(dirpath) / d, excluded_prefixes))
        ]
        for fname in filenames:
            if _cancel_scan_event.is_set():
                break
            fpath = Path(dirpath) / fname
            _scan_state["current_path"] = str(fpath)
            _scan_state["scanned_files"] += 1
            ext = fpath.suffix.lower()
            norm = str(fpath.resolve()).lower()

            if folder_type == "movie":
                if ext in MOVIE_EXTENSIONS and "sample" not in fname.lower():
                    if norm in known_movies:
                        continue
                    if _index_movie_file(fpath, is_private=is_private, skip_db_check=True):
                        known_movies.add(norm)
                        new_movies += 1
                        _scan_state["new_movies"] += 1
            else:
                if ext in PHOTO_EXTENSIONS or ext in VIDEO_EXTENSIONS:
                    if norm in known_media:
                        continue
                    mid = index_single_media_file(
                        fpath,
                        source_folder_id=folder["id"],
                        source_label=folder["label"],
                        is_private=is_private,
                        hide_on_disk=hidden_on_disk,
                        skip_db_check=True,
                    )
                    if mid:
                        known_media.add(norm)
                        new_media += 1
                        _scan_state["new_media"] += 1

    with db_session() as conn:
        conn.execute(
            "UPDATE watched_folders SET last_scanned_at = datetime('now') WHERE id = ?",
            (folder_id,),
        )

    return {"new_media": new_media, "new_movies": new_movies}


def scan_watched_folder(folder_id: int) -> Dict[str, int]:
    with _scan_lock:
        _cancel_scan_event.clear()
        _scan_state.update(
            {
                "scanning": True,
                "stopping": False,
                "mode": "folder",
                "scanned_files": 0,
                "new_media": 0,
                "new_movies": 0,
                "last_error": None,
            }
        )
        try:
            folder_label = None
            with db_session() as conn:
                row = conn.execute("SELECT label FROM watched_folders WHERE id = ?", (folder_id,)).fetchone()
                if row:
                    folder_label = row["label"]
            reconcile_missing_files_on_disk(folder_name=folder_label)

            known_media, known_movies = _load_known_paths()
            excluded_prefixes = _get_excluded_prefixes()
            res = _scan_folder_internal(folder_id, known_media, known_movies, excluded_prefixes)
            now_iso = datetime.now().isoformat()
            stopped = _cancel_scan_event.is_set()
            _scan_state["last_completed_at"] = now_iso
            _scan_state["last_summary"] = {
                "checked": _scan_state["scanned_files"],
                "new_media": res["new_media"],
                "new_movies": res["new_movies"],
                "up_to_date": not stopped and res["new_media"] == 0 and res["new_movies"] == 0,
                "stopped": stopped,
                "finished_at": now_iso,
            }
            return res
        except Exception as exc:
            _scan_state["last_error"] = str(exc)
            return {"new_media": 0, "new_movies": 0}
        finally:
            _scan_state["scanning"] = False
            _scan_state["stopping"] = False
            _scan_state["mode"] = "idle"
            _scan_state["current_path"] = ""


def scan_all_watched_folders() -> Dict[str, Any]:
    with _scan_lock:
        _cancel_scan_event.clear()
        _scan_state.update(
            {
                "scanning": True,
                "stopping": False,
                "mode": "folders",
                "scanned_files": 0,
                "new_media": 0,
                "new_movies": 0,
                "last_error": None,
            }
        )
        try:
            reconcile_missing_files_on_disk()
            known_media, known_movies = _load_known_paths()
            excluded_prefixes = _get_excluded_prefixes()
            with db_session() as conn:
                folders = conn.execute("SELECT id FROM watched_folders").fetchall()
            for f in folders:
                if _cancel_scan_event.is_set():
                    break
                _scan_folder_internal(f["id"], known_media, known_movies, excluded_prefixes)
            now_iso = datetime.now().isoformat()
            stopped = _cancel_scan_event.is_set()
            _scan_state["last_completed_at"] = now_iso
            _scan_state["last_summary"] = {
                "checked": _scan_state["scanned_files"],
                "new_media": _scan_state["new_media"],
                "new_movies": _scan_state["new_movies"],
                "up_to_date": not stopped and _scan_state["new_media"] == 0 and _scan_state["new_movies"] == 0,
                "stopped": stopped,
                "finished_at": now_iso,
            }
            return dict(_scan_state)
        except Exception as exc:
            _scan_state["last_error"] = str(exc)
            return dict(_scan_state)
        finally:
            _scan_state["scanning"] = False
            _scan_state["stopping"] = False
            _scan_state["mode"] = "idle"
            _scan_state["current_path"] = ""


def scour_pc_for_movies(drives: Optional[List[str]] = None) -> Dict[str, Any]:
    with _scan_lock:
        _cancel_scan_event.clear()
        _scan_state.update(
            {
                "scanning": True,
                "stopping": False,
                "mode": "movies_scour",
                "scanned_files": 0,
                "new_media": 0,
                "new_movies": 0,
                "last_error": None,
            }
        )
        try:
            _, known_movies = _load_known_paths()
            excluded_prefixes = _get_excluded_prefixes()
            target_roots: List[Path] = []
            if drives:
                target_roots = [Path(d) for d in drives if Path(d).exists()]
            else:
                for part in psutil.disk_partitions(all=False):
                    if "cdrom" in part.opts.lower() or not part.fstype:
                        continue
                    target_roots.append(Path(part.mountpoint))

            for root in target_roots:
                if _cancel_scan_event.is_set():
                    break
                for dirpath, dirnames, filenames in os.walk(root):
                    if _cancel_scan_event.is_set():
                        break
                    dirnames[:] = [
                        d for d in dirnames
                        if d.lower() not in IGNORED_DIR_NAMES
                        and not d.startswith(".")
                        and not is_path_excluded(Path(dirpath) / d, excluded_prefixes)
                        and not is_adult_filename_or_folder(Path(dirpath) / d)
                    ]
                    dir_lower = Path(dirpath).name.lower()
                    parent_lower = Path(dirpath).parent.name.lower()
                    in_movie_folder = any(
                        kw in dir_lower or kw in parent_lower for kw in DEFAULT_MOVIE_FOLDER_KEYWORDS
                    )

                    for fname in filenames:
                        if _cancel_scan_event.is_set():
                            break
                        ext = Path(fname).suffix.lower()
                        if ext not in MOVIE_EXTENSIONS or "sample" in fname.lower():
                            continue
                        fpath = Path(dirpath) / fname
                        _scan_state["scanned_files"] += 1
                        _scan_state["current_path"] = str(fpath)
                        norm = str(fpath.resolve()).lower()
                        if norm in known_movies:
                            continue
                        if is_adult_filename_or_folder(fpath):
                            continue
                        try:
                            fsize = fpath.stat().st_size
                        except Exception:
                            continue

                        if in_movie_folder and fsize >= 80 * 1024 * 1024:
                            if _index_movie_file(fpath, skip_db_check=True):
                                known_movies.add(norm)
                                _scan_state["new_movies"] += 1
                        elif fsize >= MOVIE_MIN_FILE_SIZE_BYTES:
                            meta = _extract_video_metadata(fpath, None, "")
                            if meta.get("duration", 0) >= MOVIE_MIN_DURATION_SECONDS:
                                if _index_movie_file(fpath, skip_db_check=True):
                                    known_movies.add(norm)
                                    _scan_state["new_movies"] += 1

            now_iso = datetime.now().isoformat()
            stopped = _cancel_scan_event.is_set()
            _scan_state["last_completed_at"] = now_iso
            _scan_state["last_summary"] = {
                "checked": _scan_state["scanned_files"],
                "new_media": 0,
                "new_movies": _scan_state["new_movies"],
                "up_to_date": not stopped and _scan_state["new_movies"] == 0,
                "stopped": stopped,
                "finished_at": now_iso,
            }
            return dict(_scan_state)
        except Exception as exc:
            _scan_state["last_error"] = str(exc)
            return dict(_scan_state)
        finally:
            _scan_state["scanning"] = False
            _scan_state["stopping"] = False
            _scan_state["mode"] = "idle"
            _scan_state["current_path"] = ""


def _refresh_single_movie_task(row_dict: Dict[str, Any], api_key: str) -> bool:
    fpath = Path(row_dict["current_path"])
    parsed = _parse_video_entry(fpath)
    if row_dict.get("manual_kind_override"):
        parsed["media_kind"] = row_dict["media_kind"]
        if parsed["media_kind"] in ("series", "anime") and not parsed.get("series_title"):
            parsed["series_title"] = row_dict.get("series_title") or parsed["clean_title"]

    with db_session() as conn:
        conn.execute(
            """
            UPDATE movies
            SET clean_title = ?, release_year = COALESCE(release_year, ?),
                media_kind = CASE WHEN manual_kind_override = 1 THEN media_kind ELSE ? END,
                series_title = CASE WHEN manual_kind_override = 1 THEN COALESCE(series_title, ?) ELSE ? END,
                season_number = COALESCE(season_number, ?),
                episode_number = COALESCE(episode_number, ?),
                episode_title = COALESCE(episode_title, ?)
            WHERE id = ?
            """,
            (
                parsed["clean_title"],
                parsed.get("release_year"),
                parsed["media_kind"],
                parsed.get("series_title"),
                parsed.get("series_title"),
                parsed.get("season_number"),
                parsed.get("episode_number"),
                parsed.get("episode_title"),
                row_dict["id"],
            ),
        )

    poster = row_dict.get("poster_url") or ""
    if not poster or poster.startswith("/movie_posters/") or parsed["media_kind"] in ("series", "anime"):
        return fetch_online_metadata(row_dict["id"], parsed, api_key, file_path=fpath)
    return False


def reclassify_and_fetch_all_movies() -> Dict[str, int]:
    """Re-parses existing entries, caches show-level metadata so multi-episode shows don't hit API rate limits, and strips excluded/adult matches."""
    api_key = get_setting("tmdb_api_key", "") or ""
    excluded_prefixes = _get_excluded_prefixes()
    updated = 0
    removed = 0

    with db_session() as conn:
        rows = conn.execute(
            "SELECT id, current_path, poster_url, media_kind, series_title, manual_kind_override FROM movies"
        ).fetchall()

    movie_tasks: List[Dict[str, Any]] = []
    show_groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = {}

    for r in rows:
        fpath = Path(r["current_path"])
        if is_path_excluded(fpath, excluded_prefixes) or is_adult_filename_or_folder(fpath):
            with db_session() as conn:
                conn.execute("DELETE FROM movies WHERE id = ?", (r["id"],))
            removed += 1
        else:
            d = dict(r)
            parsed = _parse_video_entry(fpath)
            kind = d["media_kind"] if d.get("manual_kind_override") else parsed["media_kind"]
            if kind in ("series", "anime"):
                s_title = (d.get("series_title") or parsed.get("series_title") or parsed["clean_title"]).strip().lower()
                show_groups.setdefault((kind, s_title), []).append(d)
            else:
                movie_tasks.append(d)

    for (kind, _), eps in show_groups.items():
        first = eps[0]
        if _refresh_single_movie_task(first, api_key):
            updated += 1
        with db_session() as conn:
            leader = conn.execute(
                "SELECT tmdb_id, title, series_title, overview, poster_url, backdrop_url, genres_json, rating, cast_json, release_year FROM movies WHERE id = ?",
                (first["id"],),
            ).fetchone()
        for sibling in eps[1:]:
            fpath = Path(sibling["current_path"])
            parsed = _parse_video_entry(fpath)
            with db_session() as conn:
                conn.execute(
                    """
                    UPDATE movies
                    SET clean_title = ?,
                        media_kind = CASE WHEN manual_kind_override = 1 THEN media_kind ELSE ? END,
                        tmdb_id = COALESCE(?, tmdb_id),
                        title = COALESCE(?, title),
                        series_title = COALESCE(?, series_title, ?),
                        overview = COALESCE(NULLIF(?, ''), overview),
                        poster_url = COALESCE(?, poster_url),
                        backdrop_url = COALESCE(?, backdrop_url),
                        genres_json = COALESCE(NULLIF(?, '[]'), genres_json),
                        rating = CASE WHEN ? > 0 THEN ? ELSE rating END,
                        cast_json = COALESCE(NULLIF(?, '[]'), cast_json),
                        release_year = COALESCE(?, release_year, ?),
                        season_number = COALESCE(season_number, ?),
                        episode_number = COALESCE(episode_number, ?),
                        episode_title = COALESCE(episode_title, ?)
                    WHERE id = ?
                    """,
                    (
                        parsed["clean_title"],
                        parsed["media_kind"],
                        leader["tmdb_id"] if leader else None,
                        leader["title"] if leader else None,
                        leader["series_title"] if leader else None,
                        parsed.get("series_title"),
                        leader["overview"] if leader else "",
                        leader["poster_url"] if leader else None,
                        leader["backdrop_url"] if leader else None,
                        leader["genres_json"] if leader else "[]",
                        leader["rating"] if leader else 0.0,
                        leader["rating"] if leader else 0.0,
                        leader["cast_json"] if leader else "[]",
                        leader["release_year"] if leader else None,
                        parsed.get("release_year"),
                        parsed.get("season_number"),
                        parsed.get("episode_number"),
                        parsed.get("episode_title"),
                        sibling["id"],
                    ),
                )

    if movie_tasks:
        with ThreadPoolExecutor(max_workers=4) as pool:
            futures = [pool.submit(_refresh_single_movie_task, item, api_key) for item in movie_tasks]
            for fut in as_completed(futures):
                try:
                    if fut.result():
                        updated += 1
                except Exception:
                    pass

    return {"updated": updated, "removed_adult": removed}


def refresh_missing_tmdb_metadata() -> int:
    res = reclassify_and_fetch_all_movies()
    return res["updated"]


def find_duplicate_media() -> List[Dict[str, Any]]:
    """Finds ALL exact duplicate non-private media items using file_hash (no 100-group cap)."""
    groups: List[Dict[str, Any]] = []
    with db_session() as conn:
        dup_hashes = conn.execute(
            """
            SELECT file_hash, COUNT(*) as cnt, MAX(file_size) as file_size
            FROM media_items
            WHERE is_private = 0 AND deleted_at IS NULL AND file_hash IS NOT NULL AND file_hash != ''
            GROUP BY file_hash
            HAVING cnt > 1
            ORDER BY file_size DESC
            """
        ).fetchall()

        for dh in dup_hashes:
            rows = conn.execute(
                """
                SELECT id, filename, current_path, source_label, file_size, thumb_path, taken_at
                FROM media_items
                WHERE file_hash = ? AND is_private = 0 AND deleted_at IS NULL
                ORDER BY id ASC
                """,
                (dh["file_hash"],),
            ).fetchall()
            items = []
            for r in rows:
                d = dict(r)
                tname = Path(d["thumb_path"]).name if d.get("thumb_path") else None
                d["thumb_url"] = f"/thumbs/{tname}" if tname else None
                items.append(d)
            if len(items) > 1:
                groups.append(
                    {
                        "file_hash": dh["file_hash"],
                        "file_size": dh["file_size"],
                        "count": len(items),
                        "reclaimable_bytes": int(dh["file_size"]) * (len(items) - 1),
                        "items": items,
                    }
                )
    return groups