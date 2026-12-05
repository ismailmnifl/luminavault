import json
import os
import shutil
import sqlite3
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from config import DATA_DIR, DB_PATH, PHOTO_EXTENSIONS, VIDEO_EXTENSIONS
from database import db_session, get_setting, set_setting
import scanner

_backup_lock = threading.Lock()
_scheduler_started = False


def get_backup_dir() -> Path:
    custom = get_setting("db_backup_dir", "") or ""
    if custom and Path(custom).parent.exists():
        d = Path(custom)
    else:
        d = DATA_DIR / "backups"
    d.mkdir(parents=True, exist_ok=True)
    return d


def create_db_backup_snapshot(reason: str = "manual") -> Dict[str, Any]:
    """Creates a safe online SQLite backup of luminavault.db + vapid_private.pem."""
    with _backup_lock:
        backup_dir = get_backup_dir()
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        snap_dir = backup_dir / f"snapshot_{stamp}_{reason}"
        snap_dir.mkdir(parents=True, exist_ok=True)

        dest_db = snap_dir / "luminavault.db"
        src_conn = sqlite3.connect(str(DB_PATH), timeout=30.0)
        dst_conn = sqlite3.connect(str(dest_db))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()

        vapid_pem = DATA_DIR / "vapid_private.pem"
        if vapid_pem.exists():
            shutil.copy2(str(vapid_pem), str(snap_dir / "vapid_private.pem"))

        set_setting("last_db_backup_at", datetime.now().isoformat())
        _prune_old_backups(backup_dir, keep=14)

        total_size = sum(f.stat().st_size for f in snap_dir.iterdir() if f.is_file())
        return {
            "snapshot": snap_dir.name,
            "path": str(snap_dir),
            "size_bytes": total_size,
            "created_at": datetime.now().isoformat(),
        }


def _prune_old_backups(backup_dir: Path, keep: int = 14) -> None:
    snaps = sorted(
        [d for d in backup_dir.iterdir() if d.is_dir() and d.name.startswith("snapshot_")],
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )
    for old in snaps[keep:]:
        shutil.rmtree(old, ignore_errors=True)


def list_db_backups() -> List[Dict[str, Any]]:
    backup_dir = get_backup_dir()
    if not backup_dir.exists():
        return []
    out = []
    for d in sorted(
        [x for x in backup_dir.iterdir() if x.is_dir() and x.name.startswith("snapshot_")],
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    ):
        size = sum(f.stat().st_size for f in d.iterdir() if f.is_file())
        out.append(
            {
                "name": d.name,
                "path": str(d),
                "size_bytes": size,
                "created_at": datetime.fromtimestamp(d.stat().st_mtime).isoformat(),
            }
        )
    return out


def start_backup_scheduler() -> None:
    global _scheduler_started
    if _scheduler_started:
        return
    _scheduler_started = True

    def _loop():
        while True:
            time.sleep(3600)  # Check hourly
            try:
                freq = get_setting("db_backup_schedule", "daily") or "daily"
                if freq == "off":
                    continue
                last_raw = get_setting("last_db_backup_at")
                interval_hours = 24 if freq == "daily" else 168
                due = True
                if last_raw:
                    try:
                        elapsed = (datetime.now() - datetime.fromisoformat(last_raw)).total_seconds()
                        due = elapsed >= interval_hours * 3600
                    except Exception:
                        due = True
                if due:
                    create_db_backup_snapshot(reason="auto")
            except Exception:
                pass

    t = threading.Thread(target=_loop, daemon=True)
    t.start()


def _find_takeout_json(media_path: Path) -> Optional[Path]:
    """Finds Google Takeout sidecar JSON (supports both .json and .supplemental-metadata.json)."""
    candidates = [
        Path(str(media_path) + ".json"),
        Path(str(media_path) + ".supplemental-metadata.json"),
        media_path.with_suffix(".json"),
    ]
    if len(media_path.name) > 46:
        candidates.append(media_path.parent / (media_path.name[:46] + ".json"))
    for c in candidates:
        if c.exists() and c.is_file():
            return c
    return None


def _parse_takeout_sidecar(json_path: Path) -> Dict[str, Any]:
    result: Dict[str, Any] = {"taken_at": None, "latitude": None, "longitude": None, "description": None}
    try:
        data = json.loads(json_path.read_text(encoding="utf-8", errors="ignore"))
        ts = (
            (data.get("photoTakenTime") or {}).get("timestamp")
            or (data.get("creationTime") or {}).get("timestamp")
        )
        if ts:
            try:
                result["taken_at"] = datetime.fromtimestamp(int(ts)).isoformat()
            except Exception:
                pass

        geo = data.get("geoDataExif") or data.get("geoData") or {}
        lat = float(geo.get("latitude") or 0.0)
        lon = float(geo.get("longitude") or 0.0)
        if lat != 0.0 and lon != 0.0 and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0:
            result["latitude"] = round(lat, 6)
            result["longitude"] = round(lon, 6)

        desc = (data.get("description") or "").strip()
        if desc:
            result["description"] = desc
    except Exception:
        pass
    return result


def import_takeout_or_icloud_folder(folder_path: str, label: str = "Google Takeout") -> Dict[str, Any]:
    """
    Walks a Google Takeout or iCloud Photos Export folder, indexes media,
    and merges JSON sidecar timestamps, GPS coordinates, and captions.
    """
    root = Path(folder_path).resolve()
    if not root.exists() or not root.is_dir():
        raise ValueError("Selected import folder does not exist.")

    with db_session() as conn:
        wf = conn.execute("SELECT id FROM watched_folders WHERE path = ?", (str(root),)).fetchone()
        if wf:
            folder_id = wf["id"]
        else:
            cur = conn.execute(
                "INSERT INTO watched_folders (path, label, folder_type) VALUES (?, ?, 'media')",
                (str(root), label.strip() or "Google Takeout"),
            )
            folder_id = cur.lastrowid

    imported = 0
    sidecars_merged = 0
    skipped = 0

    for dirpath, _, filenames in os.walk(root):
        for fname in filenames:
            fpath = Path(dirpath) / fname
            ext = fpath.suffix.lower()
            if ext not in PHOTO_EXTENSIONS and ext not in VIDEO_EXTENSIONS:
                continue

            sidecar = _find_takeout_json(fpath)
            meta = _parse_takeout_sidecar(sidecar) if sidecar else {}

            mid = scanner.index_single_media_file(
                fpath,
                source_folder_id=folder_id,
                source_label=label.strip() or "Google Takeout",
                taken_at_override=meta.get("taken_at"),
            )
            if mid:
                imported += 1
                if sidecar:
                    sidecars_merged += 1
                    with db_session() as conn:
                        conn.execute(
                            """
                            UPDATE media_items
                            SET taken_at = COALESCE(?, taken_at),
                                latitude = COALESCE(?, latitude),
                                longitude = COALESCE(?, longitude),
                                ai_caption = COALESCE(?, ai_caption)
                            WHERE id = ?
                            """,
                            (
                                meta.get("taken_at"),
                                meta.get("latitude"),
                                meta.get("longitude"),
                                meta.get("description"),
                                mid,
                            ),
                        )
            else:
                skipped += 1

    return {
        "imported": imported,
        "sidecars_merged": sidecars_merged,
        "skipped": skipped,
        "folder": str(root),
    }