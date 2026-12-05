import io
import json
import math
import re
import secrets
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import httpx
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from PIL import Image, ImageEnhance, ImageOps

from database import db_session, rows_to_dicts
import vault_manager

_ph = PasswordHasher()
_geocode_cache: Dict[Tuple[float, float], str] = {}


# ---------------- 1. Automatic Photo Stacking (Burst, RAW+JPEG & Edits) ----------------
def compute_and_assign_stacks() -> int:
    """Groups RAW+JPEG pairs and burst shots (same folder + minute or _E/_edited stem) into stacks."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, filename, original_path, taken_at, media_type
            FROM media_items
            WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL
            ORDER BY COALESCE(taken_at, created_at) ASC, id ASC
            """
        ).fetchall()

        stem_groups: Dict[Tuple[str, str], List[int]] = {}
        burst_groups: Dict[Tuple[str, str], List[int]] = {}

        for r in rows:
            p = Path(r["original_path"])
            parent_dir = str(p.parent).lower()
            stem = re.sub(r"(_edit|_edited|\(\d+\))$", "", p.stem, flags=re.I).lower()
            stem_groups.setdefault((parent_dir, stem), []).append(r["id"])

            if r["taken_at"] and r["media_type"] == "photo":
                ts_sec = r["taken_at"][:19]  # YYYY-MM-DDTHH:MM:SS
                burst_groups.setdefault((parent_dir, ts_sec), []).append(r["id"])

        conn.execute("UPDATE media_items SET stack_id = NULL WHERE stack_id IS NOT NULL")
        assigned = 0

        for (_, stem), ids in stem_groups.items():
            if len(ids) > 1:
                sid = f"pair_{ids[0]}"
                ph_str = ",".join("?" * len(ids))
                conn.execute(f"UPDATE media_items SET stack_id = ? WHERE id IN ({ph_str})", [sid] + ids)
                assigned += 1

        for (_, ts_sec), ids in burst_groups.items():
            if len(ids) > 1:
                sid = f"burst_{ids[0]}"
                ph_str = ",".join("?" * len(ids))
                conn.execute(
                    f"UPDATE media_items SET stack_id = COALESCE(stack_id, ?) WHERE id IN ({ph_str})",
                    [sid] + ids,
                )
                assigned += 1

    return assigned


# ---------------- 2. Virtual Albums & Conditional Smart Albums ----------------
def _build_smart_album_sql(rules: Dict[str, Any]) -> Tuple[str, List[Any]]:
    clauses = ["m.is_private = 0", "m.is_live_companion = 0", "m.deleted_at IS NULL"]
    params: List[Any] = []
    join_sql = ""

    if rules.get("media_type") in ("photo", "video"):
        clauses.append("m.media_type = ?")
        params.append(rules["media_type"])
    if rules.get("person_id"):
        join_sql = "JOIN faces f ON f.media_id = m.id"
        clauses.append("f.person_id = ?")
        params.append(int(rules["person_id"]))
    if rules.get("year"):
        clauses.append("substr(m.taken_at, 1, 4) = ?")
        params.append(str(rules["year"]))
    if rules.get("min_size_mb"):
        clauses.append("m.file_size >= ?")
        params.append(int(float(rules["min_size_mb"]) * 1024 * 1024))
    if rules.get("location_query"):
        clauses.append("m.location_name LIKE ?")
        params.append(f"%{rules['location_query'].strip()}%")
    if rules.get("query"):
        q = f"%{rules['query'].strip()}%"
        clauses.append("(m.filename LIKE ? OR m.ai_caption LIKE ? OR m.ocr_text LIKE ? OR m.source_label LIKE ?)")
        params.extend([q, q, q, q])

    return f"FROM media_items m {join_sql} WHERE " + " AND ".join(clauses), params


def list_albums() -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM albums ORDER BY created_at DESC").fetchall()
        albums = []
        for r in rows:
            d = dict(r)
            d["is_smart"] = bool(d["is_smart"])
            rules = json.loads(d.get("rules_json") or "{}")
            d["rules"] = rules
            if d["is_smart"]:
                from_sql, params = _build_smart_album_sql(rules)
                d["item_count"] = conn.execute(f"SELECT COUNT(DISTINCT m.id) {from_sql}", params).fetchone()[0]
                cov = conn.execute(
                    f"SELECT m.thumb_path {from_sql} ORDER BY COALESCE(m.taken_at, m.created_at) DESC LIMIT 1",
                    params,
                ).fetchone()
            else:
                d["item_count"] = conn.execute(
                    """
                    SELECT COUNT(*) FROM album_items ai
                    JOIN media_items m ON m.id = ai.media_id
                    WHERE ai.album_id = ? AND m.is_private = 0 AND m.deleted_at IS NULL
                    """,
                    (d["id"],),
                ).fetchone()[0]
                cov = conn.execute(
                    """
                    SELECT m.thumb_path FROM album_items ai
                    JOIN media_items m ON m.id = ai.media_id
                    WHERE ai.album_id = ? AND m.is_private = 0 AND m.deleted_at IS NULL
                    ORDER BY ai.added_at DESC LIMIT 1
                    """,
                    (d["id"],),
                ).fetchone()
            tname = Path(cov["thumb_path"]).name if (cov and cov["thumb_path"]) else None
            d["cover_url"] = f"/thumbs/{tname}" if tname else None
            albums.append(d)
    return albums


def create_album(name: str, description: str = "", is_smart: bool = False, rules: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    with db_session() as conn:
        cur = conn.execute(
            "INSERT INTO albums (name, description, is_smart, rules_json) VALUES (?, ?, ?, ?)",
            (name.strip(), description.strip(), 1 if is_smart else 0, json.dumps(rules or {})),
        )
        aid = cur.lastrowid
    return {"id": aid, "name": name.strip(), "is_smart": is_smart}


def get_album_media_rows(album_id: int, limit: int = 300) -> Optional[Tuple[Dict[str, Any], List[Dict[str, Any]]]]:
    with db_session() as conn:
        alb = conn.execute("SELECT * FROM albums WHERE id = ?", (album_id,)).fetchone()
        if not alb:
            return None
        d = dict(alb)
        d["is_smart"] = bool(d["is_smart"])
        rules = json.loads(d.get("rules_json") or "{}")
        d["rules"] = rules
        if d["is_smart"]:
            from_sql, params = _build_smart_album_sql(rules)
            rows = conn.execute(
                f"SELECT DISTINCT m.* {from_sql} ORDER BY COALESCE(m.taken_at, m.created_at) DESC LIMIT ?",
                params + [limit],
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT m.* FROM album_items ai
                JOIN media_items m ON m.id = ai.media_id
                WHERE ai.album_id = ? AND m.is_private = 0 AND m.deleted_at IS NULL
                ORDER BY COALESCE(m.taken_at, m.created_at) DESC
                LIMIT ?
                """,
                (album_id, limit),
            ).fetchall()
    return d, [dict(r) for r in rows]


# ---------------- 3. Archive & Soft-Delete Trash Bin (30-Day Recovery) ----------------
def set_archive_status(ids: List[int], archived: bool) -> int:
    if not ids:
        return 0
    ph_str = ",".join("?" * len(ids))
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE media_items SET is_archived = ? WHERE id IN ({ph_str})",
            [1 if archived else 0] + ids,
        )
        return cur.rowcount


def soft_delete_to_trash(ids: List[int]) -> int:
    if not ids:
        return 0
    now_iso = datetime.now().isoformat()
    ph_str = ",".join("?" * len(ids))
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE media_items SET deleted_at = ? WHERE id IN ({ph_str})",
            [now_iso] + ids,
        )
        return cur.rowcount


def restore_from_trash(ids: List[int]) -> int:
    if not ids:
        return 0
    ph_str = ",".join("?" * len(ids))
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE media_items SET deleted_at = NULL WHERE id IN ({ph_str})",
            ids,
        )
        return cur.rowcount


def purge_expired_trash(days: int = 30) -> List[int]:
    cutoff = (datetime.now() - timedelta(days=days)).isoformat()
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id FROM media_items WHERE deleted_at IS NOT NULL AND deleted_at < ?",
            (cutoff,),
        ).fetchall()
        return [r["id"] for r in rows]


# ---------------- 4. Non-Destructive Photo Editor ----------------
def render_edited_image_bytes(file_path: Path, edit_params: Dict[str, Any]) -> bytes:
    with Image.open(file_path) as img:
        out = ImageOps.exif_transpose(img).convert("RGB")

        rotate_deg = int(edit_params.get("rotate", 0) or 0) % 360
        if rotate_deg:
            out = out.rotate(-rotate_deg, expand=True)

        if edit_params.get("flip_h"):
            out = ImageOps.mirror(out)

        crop = edit_params.get("crop")
        if isinstance(crop, dict):
            w, h = out.size
            x = max(0.0, min(1.0, float(crop.get("x", 0))))
            y = max(0.0, min(1.0, float(crop.get("y", 0))))
            cw = max(0.05, min(1.0 - x, float(crop.get("w", 1))))
            ch = max(0.05, min(1.0 - y, float(crop.get("h", 1))))
            out = out.crop((int(x * w), int(y * h), int((x + cw) * w), int((y + ch) * h)))

        brightness = float(edit_params.get("brightness", 1.0) or 1.0)
        contrast = float(edit_params.get("contrast", 1.0) or 1.0)
        saturation = float(edit_params.get("saturation", 1.0) or 1.0)

        if abs(brightness - 1.0) > 0.01:
            out = ImageEnhance.Brightness(out).enhance(brightness)
        if abs(contrast - 1.0) > 0.01:
            out = ImageEnhance.Contrast(out).enhance(contrast)
        if abs(saturation - 1.0) > 0.01:
            out = ImageEnhance.Color(out).enhance(saturation)

        if edit_params.get("grayscale"):
            out = ImageOps.grayscale(out).convert("RGB")

        buf = io.BytesIO()
        out.save(buf, format="JPEG", quality=92)
        return buf.getvalue()


# ---------------- 5. Reverse Geocoding, Trips & Year-in-Review ----------------
def reverse_geocode_coords(lat: float, lon: float) -> Optional[str]:
    key = (round(lat, 2), round(lon, 2))
    if key in _geocode_cache:
        return _geocode_cache[key]
    try:
        with httpx.Client(timeout=5.0, headers={"User-Agent": "LuminaVault/2.0"}) as client:
            res = client.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"lat": lat, "lon": lon, "format": "jsonv2", "zoom": 10},
            )
            if res.status_code == 200:
                addr = res.json().get("address") or {}
                city = addr.get("city") or addr.get("town") or addr.get("village") or addr.get("state") or ""
                country = addr.get("country") or ""
                label = ", ".join([x for x in (city, country) if x])
                if label:
                    _geocode_cache[key] = label
                    return label
    except Exception:
        pass
    return None


def backfill_location_names(limit: int = 40) -> int:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, latitude, longitude FROM media_items
            WHERE is_private = 0 AND latitude IS NOT NULL AND longitude IS NOT NULL
              AND (location_name IS NULL OR location_name = '')
            LIMIT ?
            """,
            (limit,),
        ).fetchall()

    updated = 0
    for r in rows:
        loc = reverse_geocode_coords(float(r["latitude"]), float(r["longitude"]))
        if loc:
            with db_session() as conn:
                conn.execute("UPDATE media_items SET location_name = ? WHERE id = ?", (loc, r["id"]))
            updated += 1
    return updated


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def build_trip_memories(min_photos: int = 4) -> List[Dict[str, Any]]:
    """Clusters GPS + date-contiguous photos into Trip Memories."""
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, filename, taken_at, latitude, longitude, location_name, thumb_path
            FROM media_items
            WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL
              AND latitude IS NOT NULL AND longitude IS NOT NULL AND taken_at IS NOT NULL
            ORDER BY taken_at ASC
            """
        ).fetchall()

    if not rows:
        return []

    trips: List[List[Any]] = []
    cur: List[Any] = [rows[0]]

    for r in rows[1:]:
        prev = cur[-1]
        try:
            dt1 = datetime.fromisoformat(prev["taken_at"][:19])
            dt2 = datetime.fromisoformat(r["taken_at"][:19])
            gap_days = abs((dt2 - dt1).total_seconds()) / 86400.0
        except Exception:
            gap_days = 99
        dist_km = _haversine_km(prev["latitude"], prev["longitude"], r["latitude"], r["longitude"])
        if gap_days <= 3.0 and dist_km <= 250.0:
            cur.append(r)
        else:
            if len(cur) >= min_photos:
                trips.append(cur)
            cur = [r]

    if len(cur) >= min_photos:
        trips.append(cur)

    result = []
    for idx, grp in enumerate(reversed(trips)):
        start_dt = grp[0]["taken_at"][:10]
        end_dt = grp[-1]["taken_at"][:10]
        loc = next((x["location_name"] for x in grp if x["location_name"]), None)
        if not loc:
            loc = reverse_geocode_coords(grp[0]["latitude"], grp[0]["longitude"]) or "Trip"
        cover = Path(grp[0]["thumb_path"]).name if grp[0]["thumb_path"] else None
        result.append(
            {
                "id": f"trip_{idx}_{start_dt}",
                "title": f"{loc} ({start_dt[:4]})",
                "location": loc,
                "start_date": start_dt,
                "end_date": end_dt,
                "count": len(grp),
                "cover_url": f"/thumbs/{cover}" if cover else None,
                "media_ids": [x["id"] for x in grp],
            }
        )
    return result


def build_year_in_review(year: Optional[int] = None) -> Dict[str, Any]:
    target_year = str(year or datetime.now().year)
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, filename, media_type, taken_at, location_name, thumb_path, file_size
            FROM media_items
            WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL
              AND substr(taken_at, 1, 4) = ?
            ORDER BY taken_at ASC
            """,
            (target_year,),
        ).fetchall()

        top_people = conn.execute(
            """
            SELECT p.id, p.name, COUNT(DISTINCT f.media_id) as cnt
            FROM people p
            JOIN faces f ON f.person_id = p.id
            JOIN media_items m ON m.id = f.media_id
            WHERE m.is_private = 0 AND m.deleted_at IS NULL AND substr(m.taken_at, 1, 4) = ?
            GROUP BY p.id
            ORDER BY cnt DESC
            LIMIT 5
            """,
            (target_year,),
        ).fetchall()

    places = sorted({r["location_name"] for r in rows if r["location_name"]})
    step = max(1, len(rows) // 24)
    highlights = []
    for r in rows[::step][:24]:
        tname = Path(r["thumb_path"]).name if r["thumb_path"] else None
        highlights.append(
            {
                "id": r["id"],
                "filename": r["filename"],
                "media_type": r["media_type"],
                "taken_at": r["taken_at"],
                "thumb_url": f"/thumbs/{tname}" if tname else None,
            }
        )

    return {
        "year": int(target_year),
        "total_items": len(rows),
        "photos_count": sum(1 for r in rows if r["media_type"] == "photo"),
        "videos_count": sum(1 for r in rows if r["media_type"] == "video"),
        "places": places[:12],
        "top_people": [dict(p) for p in top_people],
        "highlights": highlights,
    }


# ---------------- 6. Perceptual Similar Photos (pHash) ----------------
def _hamming_hex(h1: str, h2: str) -> int:
    try:
        return bin(int(h1, 16) ^ int(h2, 16)).count("1")
    except Exception:
        return 999


def find_perceptual_similar_groups(max_distance: int = 8, limit_groups: int = 60) -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT id, filename, phash, file_size, blur_score, thumb_path, taken_at, source_label
            FROM media_items
            WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL
              AND phash IS NOT NULL AND phash != ''
            ORDER BY COALESCE(taken_at, created_at) DESC
            LIMIT 2500
            """
        ).fetchall()

    used = set()
    groups = []
    items = [dict(r) for r in rows]

    for i, a in enumerate(items):
        if a["id"] in used:
            continue
        grp = [a]
        for b in items[i + 1 : i + 120]:
            if b["id"] in used:
                continue
            if _hamming_hex(a["phash"], b["phash"]) <= max_distance:
                grp.append(b)
        if len(grp) > 1:
            grp.sort(key=lambda x: (-(x.get("blur_score") or 0.0), -(x.get("file_size") or 0)))
            for g in grp:
                used.add(g["id"])
            formatted = []
            for g in grp:
                tname = Path(g["thumb_path"]).name if g.get("thumb_path") else None
                formatted.append(
                    {
                        "id": g["id"],
                        "filename": g["filename"],
                        "file_size": g["file_size"],
                        "blur_score": round(float(g.get("blur_score") or 0.0), 1),
                        "thumb_url": f"/thumbs/{tname}" if tname else None,
                        "source_label": g["source_label"],
                    }
                )
            groups.append({"group_id": f"sim_{a['id']}", "count": len(formatted), "items": formatted})
            if len(groups) >= limit_groups:
                break

    return groups


# ---------------- 7. Automation Workflows ----------------
def evaluate_workflows_for_media(media_id: int) -> None:
    with db_session() as conn:
        rules = conn.execute("SELECT * FROM automation_rules WHERE enabled = 1").fetchall()
        if not rules:
            return
        item = conn.execute("SELECT * FROM media_items WHERE id = ?", (media_id,)).fetchone()
        if not item:
            return

    for rule in rules:
        try:
            cond = json.loads(rule["condition_json"] or "{}")
            act = json.loads(rule["action_json"] or "{}")

            if cond.get("media_type") and item["media_type"] != cond["media_type"]:
                continue
            if cond.get("source_label") and (item["source_label"] or "").lower() != cond["source_label"].lower():
                continue
            if cond.get("filename_contains") and cond["filename_contains"].lower() not in item["filename"].lower():
                continue
            if cond.get("caption_contains") and cond["caption_contains"].lower() not in (item["ai_caption"] or "").lower():
                continue

            action_type = act.get("type")
            if action_type == "archive":
                set_archive_status([media_id], True)
            elif action_type == "move_to_vault" and vault_manager.has_pin():
                vault_manager.hide_media_item_on_disk(media_id, "confirmed_private")
            elif action_type == "add_to_album" and act.get("album_id"):
                with db_session() as conn:
                    conn.execute(
                        "INSERT OR IGNORE INTO album_items (album_id, media_id) VALUES (?, ?)",
                        (int(act["album_id"]), media_id),
                    )
        except Exception:
            continue


# ---------------- 8. Temporary Share Links & Photo Requests ----------------
def create_share_link(
    title: str,
    album_id: Optional[int] = None,
    media_ids: Optional[List[int]] = None,
    password: Optional[str] = None,
    expires_hours: int = 72,
    is_photo_request: bool = False,
    target_folder: Optional[str] = None,
) -> Dict[str, Any]:
    token = secrets.token_urlsafe(16)
    pw_hash = _ph.hash(password.strip()) if (password and password.strip()) else None
    exp_iso = (datetime.now() + timedelta(hours=max(1, expires_hours))).isoformat()
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO share_links (token, title, album_id, media_ids_json, password_hash, expires_at, is_photo_request, target_folder)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                token,
                title.strip() or "Shared Media",
                album_id,
                json.dumps(media_ids or []),
                pw_hash,
                exp_iso,
                1 if is_photo_request else 0,
                target_folder,
            ),
        )
    return {"token": token, "expires_at": exp_iso, "is_photo_request": is_photo_request}


def verify_share_access(token: str, password: Optional[str] = None) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT * FROM share_links WHERE token = ?", (token,)).fetchone()
    if not row:
        raise ValueError("Share link not found.")
    if row["expires_at"] and datetime.now() > datetime.fromisoformat(row["expires_at"]):
        raise ValueError("This share link has expired.")
    if row["password_hash"]:
        if not password:
            return {"locked": True, "title": row["title"], "is_photo_request": bool(row["is_photo_request"])}
        try:
            _ph.verify(row["password_hash"], password)
        except VerifyMismatchError:
            raise ValueError("Incorrect share password.")

    return {"locked": False, "link": dict(row)}


# ---------------- 9. Multi-User Family Profiles & Partner Sharing ----------------
def list_profiles() -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT id, name, avatar_color, is_admin, partner_share_person_ids, created_at FROM user_profiles ORDER BY id ASC").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["is_admin"] = bool(d["is_admin"])
        d["partner_share_person_ids"] = json.loads(d.pop("partner_share_person_ids") or "[]")
        out.append(d)
    return out