
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import uuid
import zipfile
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote, unquote, urlencode

import psutil
from fastapi import BackgroundTasks, FastAPI, File, Form, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from starlette.background import BackgroundTask
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener
from pydantic import BaseModel

import ai_engine
import backup_takeout
import documents_manager
import media_extras
import push_service
import scanner
import vault_manager
import watch_extras
from config import (
    BASE_DIR,
    DATA_DIR,
    FACES_DIR,
    MOVIE_POSTERS_DIR,
    PHOTO_EXTENSIONS,
    STATIC_DIR,
    TEMP_CHUNKS_DIR,
    THUMBS_DIR,
    VIDEO_EXTENSIONS,
)
from database import (
    db_session,
    get_all_settings,
    get_setting,
    init_db,
    rows_to_dicts,
    set_setting,
)

register_heif_opener()

AUTOSTART_REG_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
AUTOSTART_VALUE_NAME = "LuminaVault"
VALID_STORAGE_TEMPLATES = {"flat", "year", "year_month", "year_date"}

_phone_presence: Dict[str, Any] = {
    "last_seen_epoch": 0.0,
    "device_name": "",
}
_upload_activity: Dict[str, Any] = {
    "active": False,
    "filename": "",
    "session_count": 0,
    "last_upload_epoch": 0.0,
}
_sync_session: Dict[str, Any] = {
    "stage": "idle",
    "message": "Ready to sync",
    "last_filename": "",
    "current_file_size": 0,
    "received_bytes": 0,
    "session_uploaded": 0,
    "session_skipped": 0,
    "started_epoch": 0.0,
    "updated_epoch": 0.0,
    "last_error": None,
    "recent_uploads": [],
}
_tailscale_cache: Dict[str, Any] = {
    "checked_at": 0.0,
    "data": {
        "installed": False,
        "running": False,
        "tailscale_url": "",
        "self_ip": "",
        "self_name": "",
        "serve_enabled": False,
        "phone_peer_online": False,
        "phone_peer_name": None,
        "phone_peer_ip": None,
        "peers": [],
    },
}

_hls_lock = threading.Lock()
_hls_sessions: Dict[str, Dict[str, Any]] = {}
_nvenc_available: Optional[bool] = None
_ffmpeg_lock = threading.Lock()
_cached_ffmpeg_bin: Optional[str] = None
_attempted_ffmpeg_bootstrap = False


def _decode_header(val: Optional[str], replace_plus: bool = False) -> str:
    if not val:
        return ""
    decoded = unquote(val)
    if replace_plus:
        decoded = decoded.replace("+", " ")
    return decoded.strip()


def _clean_label(val: Optional[str], fallback: str = "My iPhone") -> str:
    decoded = _decode_header(val, replace_plus=True)
    return decoded or fallback


def _clean_device_name(val: Optional[str]) -> Optional[str]:
    if not val:
        return None
    cleaned = _decode_header(val, replace_plus=True)
    if not cleaned or cleaned.lower() in ("localhost", "127.0.0.1", "::1", "device"):
        return None
    return cleaned


def _fmt_bytes(num_bytes: int) -> str:
    if not num_bytes or num_bytes <= 0:
        return "0 MB"
    gb = num_bytes / (1024 ** 3)
    if gb >= 1.0:
        return f"{gb:.2f} GB"
    mb = num_bytes / (1024 ** 2)
    if mb >= 1.0:
        return f"{mb:.1f} MB"
    kb = num_bytes / 1024.0
    return f"{max(1, int(kb))} KB"


def _normalize_ts_minute(raw_ts: Optional[str]) -> Optional[str]:
    if not raw_ts:
        return None
    s = raw_ts.strip().replace(" ", "T")
    if len(s) >= 16 and s[4] == "-" and s[7] == "-" and s[10] == "T" and s[13] == ":":
        return s[:16]
    return None


def _resolve_upload_dest_dir(base_folder_dir: Path, taken_at: Optional[str] = None) -> Path:
    template = get_setting("storage_template", "flat") or "flat"
    if template not in VALID_STORAGE_TEMPLATES or template == "flat":
        base_folder_dir.mkdir(parents=True, exist_ok=True)
        return base_folder_dir

    dt: Optional[datetime] = None
    if taken_at:
        clean_ts = taken_at.strip().replace("Z", "")
        for fmt in ("%Y-%m-%dT%H:%M:%S", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d"):
            try:
                dt = datetime.strptime(clean_ts[:19], fmt)
                break
            except Exception:
                continue
        if dt is None:
            try:
                dt = datetime.fromisoformat(clean_ts)
            except Exception:
                dt = None
    if dt is None:
        dt = datetime.now()

    if template == "year":
        dest_dir = base_folder_dir / dt.strftime("%Y")
    elif template == "year_month":
        dest_dir = base_folder_dir / dt.strftime("%Y") / dt.strftime("%m")
    else:
        dest_dir = base_folder_dir / dt.strftime("%Y") / dt.strftime("%Y-%m-%d")

    dest_dir.mkdir(parents=True, exist_ok=True)
    return dest_dir


def _touch_sync_session(
    stage: str,
    message: str,
    filename: str = "",
    file_size: Optional[int] = None,
    received_bytes: Optional[int] = None,
    uploaded_inc: int = 0,
    skipped_inc: int = 0,
    reset_counts: bool = False,
    error: Optional[str] = None,
) -> None:
    now = time.time()
    if reset_counts or (now - _sync_session["updated_epoch"] > 90.0):
        _sync_session["session_uploaded"] = 0
        _sync_session["session_skipped"] = 0
        _sync_session["started_epoch"] = now
    _sync_session["stage"] = stage
    _sync_session["message"] = message
    if filename:
        _sync_session["last_filename"] = filename
    if file_size is not None:
        _sync_session["current_file_size"] = int(file_size)
    if received_bytes is not None:
        _sync_session["received_bytes"] = int(received_bytes)
    _sync_session["session_uploaded"] += uploaded_inc
    _sync_session["session_skipped"] += skipped_inc
    _sync_session["updated_epoch"] = now
    _sync_session["last_error"] = error


def _find_existing_backed_up_on_disk(
    conn,
    file_hash: Optional[str],
    filename: str,
    file_size: int,
) -> bool:
    """
    Checks whether a file truly exists on PC disk before treating an incoming upload as a duplicate.
    If stale DB rows exist for a deleted file, removes them so re-backup succeeds cleanly.
    """
    if file_hash:
        for r in conn.execute(
            "SELECT id, current_path, thumb_path FROM media_items WHERE file_hash = ?",
            (file_hash,),
        ).fetchall():
            if r["current_path"] and os.path.exists(r["current_path"]):
                return True
            if r["thumb_path"]:
                Path(r["thumb_path"]).unlink(missing_ok=True)
            conn.execute("DELETE FROM media_items WHERE id = ?", (r["id"],))

    if filename and file_size > 0:
        for r in conn.execute(
            "SELECT id, current_path, thumb_path FROM media_items WHERE filename = ? AND file_size = ?",
            (filename, file_size),
        ).fetchall():
            if r["current_path"] and os.path.exists(r["current_path"]):
                return True
            if r["thumb_path"]:
                Path(r["thumb_path"]).unlink(missing_ok=True)
            conn.execute("DELETE FROM media_items WHERE id = ?", (r["id"],))

    if file_hash:
        for hr in conn.execute(
            "SELECT id, target_path FROM sync_history WHERE file_hash = ?",
            (file_hash,),
        ).fetchall():
            if hr["target_path"] and os.path.exists(hr["target_path"]):
                return True
            conn.execute("DELETE FROM sync_history WHERE id = ?", (hr["id"],))

    if filename and file_size > 0:
        for hr in conn.execute(
            "SELECT id, target_path FROM sync_history WHERE filename = ? AND file_size = ?",
            (filename, file_size),
        ).fetchall():
            if hr["target_path"] and os.path.exists(hr["target_path"]):
                return True
            conn.execute("DELETE FROM sync_history WHERE id = ?", (hr["id"],))

    return False


def _merge_plus_encoded_phone_folders() -> None:
    cur_folder = _clean_label(get_setting("default_upload_folder", "iPhone"))
    set_setting("default_upload_folder", cur_folder)

    with db_session() as conn:
        dirty_labels = conn.execute(
            "SELECT DISTINCT source_label FROM media_items WHERE source_label LIKE '%+%' OR source_label LIKE '%\\%20%'"
        ).fetchall()
        for row in dirty_labels:
            old_lbl = row["source_label"]
            new_lbl = _clean_label(old_lbl, old_lbl)
            if new_lbl and new_lbl != old_lbl:
                conn.execute(
                    "UPDATE media_items SET source_label = ? WHERE source_label = ?",
                    (new_lbl, old_lbl),
                )

        for wf in conn.execute(
            "SELECT id, label FROM watched_folders WHERE label LIKE '%+%' OR label LIKE '%\\%20%'"
        ).fetchall():
            new_lbl = _clean_label(wf["label"], wf["label"])
            conn.execute("UPDATE watched_folders SET label = ? WHERE id = ?", (new_lbl, wf["id"]))

        conn.execute(
            "UPDATE sync_history SET device_name = REPLACE(device_name, '+', ' ') WHERE device_name LIKE '%+%'"
        )
        dirty_ps = conn.execute(
            "SELECT device_name, folder_name, phone_total, synced_count, pending_count FROM phone_sync_state WHERE device_name LIKE '%+%' OR folder_name LIKE '%+%' OR device_name LIKE '%\\%20%' OR folder_name LIKE '%\\%20%'"
        ).fetchall()
        for ps in dirty_ps:
            clean_dev = _clean_label(ps["device_name"], ps["device_name"])
            clean_fld = _clean_label(ps["folder_name"], ps["folder_name"])
            conn.execute("DELETE FROM phone_sync_state WHERE device_name = ?", (ps["device_name"],))
            conn.execute(
                """
                INSERT INTO phone_sync_state (device_name, folder_name, phone_total, synced_count, pending_count, reported_at)
                VALUES (?, ?, ?, ?, ?, datetime('now'))
                ON CONFLICT(device_name) DO UPDATE SET
                    folder_name = excluded.folder_name,
                    phone_total = MAX(phone_sync_state.phone_total, excluded.phone_total),
                    synced_count = COALESCE(excluded.synced_count, phone_sync_state.synced_count),
                    pending_count = COALESCE(excluded.pending_count, phone_sync_state.pending_count)
                """,
                (clean_dev, clean_fld, ps["phone_total"], ps["synced_count"], ps["pending_count"]),
            )


def _pick_largest_drive() -> str:
    best_mount = "C:\\"
    best_free = -1
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in part.opts.lower() or not part.fstype:
            continue
        try:
            free = psutil.disk_usage(part.mountpoint).free
            if free > best_free:
                best_free = free
                best_mount = part.mountpoint
        except Exception:
            continue
    return best_mount


def _is_autostart_enabled() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, AUTOSTART_REG_PATH, 0, winreg.KEY_READ) as k:
            winreg.QueryValueEx(k, AUTOSTART_VALUE_NAME)
            return True
    except Exception:
        return False


def _set_autostart_enabled(enabled: bool) -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, AUTOSTART_REG_PATH) as k:
            if enabled:
                py_exe = Path(sys.executable)
                pythonw = py_exe.with_name("pythonw.exe")
                launcher = str(pythonw if pythonw.exists() else py_exe)
                tray_script = str((BASE_DIR / "tray.py").resolve())
                winreg.SetValueEx(k, AUTOSTART_VALUE_NAME, 0, winreg.REG_SZ, f'"{launcher}" "{tray_script}" --silent')
            else:
                try:
                    winreg.DeleteValue(k, AUTOSTART_VALUE_NAME)
                except FileNotFoundError:
                    pass
        return True
    except Exception:
        return False


def _get_tailscale_info() -> Dict[str, Any]:
    now = time.time()
    if now - _tailscale_cache["checked_at"] < 5.0:
        return _tailscale_cache["data"]

    result: Dict[str, Any] = {
        "installed": bool(shutil.which("tailscale")),
        "running": False,
        "tailscale_url": "",
        "self_ip": "",
        "self_name": "",
        "serve_enabled": False,
        "phone_peer_online": False,
        "phone_peer_name": None,
        "phone_peer_ip": None,
        "peers": [],
    }
    if result["installed"]:
        try:
            proc = subprocess.run(
                ["tailscale", "status", "--json"],
                capture_output=True,
                text=True,
                timeout=2.5,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if proc.returncode == 0 and proc.stdout:
                data = json.loads(proc.stdout)
                self_node = data.get("Self") or {}
                self_dns = (self_node.get("DNSName") or "").rstrip(".")
                self_ips = self_node.get("TailscaleIPs") or []
                result["running"] = (data.get("BackendState") or "") == "Running"
                result["self_name"] = self_node.get("HostName") or socket.gethostname()
                result["self_ip"] = self_ips[0] if self_ips else ""
                if self_dns:
                    result["tailscale_url"] = f"https://{self_dns}"

                peers_list = []
                for p in (data.get("Peer") or {}).values():
                    p_ips = p.get("TailscaleIPs") or []
                    p_os = (p.get("OS") or "").lower()
                    raw_host = _clean_device_name(p.get("HostName"))
                    p_item = {
                        "name": raw_host or "iPhone",
                        "os": p.get("OS") or "",
                        "ip": p_ips[0] if p_ips else "",
                        "online": bool(p.get("Online")),
                    }
                    peers_list.append(p_item)
                    if p_os == "ios":
                        if raw_host:
                            result["phone_peer_name"] = raw_host
                        result["phone_peer_ip"] = p_item["ip"]
                        if p_item["online"]:
                            result["phone_peer_online"] = True
                result["peers"] = peers_list

            serve_proc = subprocess.run(
                ["tailscale", "serve", "status", "--json"],
                capture_output=True,
                text=True,
                timeout=2.0,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if serve_proc.returncode == 0 and serve_proc.stdout.strip() not in ("", "{}"):
                result["serve_enabled"] = True
        except Exception:
            pass

    _tailscale_cache["checked_at"] = now
    _tailscale_cache["data"] = result
    return result


def _cleanup_vault_decrypted_temps(max_age_seconds: int = 3600) -> None:
    try:
        if not TEMP_CHUNKS_DIR.exists():
            return
        now = time.time()
        for f in TEMP_CHUNKS_DIR.glob("vdec_*"):
            if f.is_file() and (max_age_seconds == 0 or (now - f.stat().st_mtime) > max_age_seconds):
                f.unlink(missing_ok=True)
    except Exception:
        pass


def _unlink_quiet(path: Optional[Path]) -> None:
    try:
        if path:
            Path(path).unlink(missing_ok=True)
    except Exception:
        pass


# ---------------- Brute-force guard (vault / app-lock / share passwords) ----------------
_RATE_LOCK = threading.Lock()
_RATE_STATE: Dict[str, Dict[str, float]] = {}
_RATE_WINDOW = 15 * 60
_RATE_MAX_FAILS = 6
_RATE_LOCKOUT = 15 * 60


def _rate_key(request: Request, scope: str) -> str:
    host = request.client.host if request.client else "unknown"
    return f"{scope}:{host}"


def _rate_check(key: str) -> None:
    now = time.time()
    with _RATE_LOCK:
        state = _RATE_STATE.get(key)
        if not state:
            return
        locked_until = state.get("locked_until", 0)
        if locked_until > now:
            retry_after = max(1, int(locked_until - now) + 1)
            raise HTTPException(
                status_code=429,
                detail="Too many failed attempts. Please wait and try again.",
                headers={"Retry-After": str(retry_after)},
            )
        if now - state.get("first", now) > _RATE_WINDOW:
            _RATE_STATE.pop(key, None)


def _rate_fail(key: str) -> None:
    now = time.time()
    with _RATE_LOCK:
        state = _RATE_STATE.get(key)
        if not state or now - state.get("first", now) > _RATE_WINDOW:
            state = {"first": now, "count": 0, "locked_until": 0}
        state["count"] = state.get("count", 0) + 1
        if state["count"] >= _RATE_MAX_FAILS:
            state["count"] = 0
            state["first"] = now
            state["locked_until"] = now + _RATE_LOCKOUT
        _RATE_STATE[key] = state
        # Bound memory growth from unique client keys.
        if len(_RATE_STATE) > 4096:
            for stale in [k for k, v in _RATE_STATE.items() if now - v.get("first", now) > _RATE_WINDOW]:
                _RATE_STATE.pop(stale, None)


def _rate_ok(key: str) -> None:
    with _RATE_LOCK:
        _RATE_STATE.pop(key, None)


def _stop_hls_session(session_id: str) -> bool:
    with _hls_lock:
        info = _hls_sessions.pop(session_id, None)
    if not info:
        return False
    proc = info.get("proc")
    if proc and proc.poll() is None:
        try:
            proc.terminate()
            proc.wait(timeout=2)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass
    shutil.rmtree(info["dir"], ignore_errors=True)
    temp_dec = info.get("temp_dec_file")
    if temp_dec:
        Path(temp_dec).unlink(missing_ok=True)
    return True


def _cleanup_old_hls_sessions() -> None:
    now = time.time()
    with _hls_lock:
        expired = [sid for sid, info in _hls_sessions.items() if now - info["created_at"] > 3600]
    for sid in expired:
        _stop_hls_session(sid)
    _cleanup_vault_decrypted_temps(max_age_seconds=3600)


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    _merge_plus_encoded_phone_folders()
    _cleanup_vault_decrypted_temps(max_age_seconds=0)
    push_service.ensure_vapid_keys()
    backup_takeout.start_backup_scheduler()

    if not get_setting("default_upload_folder"):
        set_setting("default_upload_folder", "iPhone")
    if not get_setting("default_upload_drive"):
        set_setting("default_upload_drive", _pick_largest_drive())
    if not get_setting("storage_template"):
        set_setting("storage_template", "flat")
    if not get_setting("pwa_url"):
        set_setting("pwa_url", "luminavault://pair")
    if not get_setting("api_pairing_key"):
        set_setting("api_pairing_key", secrets.token_urlsafe(16))
    if get_setting("show_timeline_grouping") is None:
        set_setting("show_timeline_grouping", "1")
    if get_setting("show_memories") is None:
        set_setting("show_memories", "1")
    if get_setting("db_backup_schedule") is None:
        set_setting("db_backup_schedule", "daily")

    # Purge >30-day expired media & document trash items automatically on startup
    try:
        expired_ids = media_extras.purge_expired_trash(days=30)
        if expired_ids:
            delete_media_items(MediaDeleteReq(ids=expired_ids, delete_from_disk=True))
    except Exception:
        pass

    try:
        expired_doc_ids = documents_manager.purge_expired_doc_trash(days=30)
        if expired_doc_ids:
            delete_documents_api(DocDeleteReq(ids=expired_doc_ids, delete_from_disk=True))
    except Exception:
        pass

    try:
        push_service.send_push_to_all(
            title="LuminaVault PC Online",
            body=f"{socket.gethostname()} is awake and ready to sync your photos & videos.",
            url="/",
            tag="pc-online",
        )
    except Exception:
        pass
    yield
    with _hls_lock:
        sids = list(_hls_sessions.keys())
    for sid in sids:
        _stop_hls_session(sid)
    _cleanup_vault_decrypted_temps(max_age_seconds=0)


app = FastAPI(title="LuminaVault API", version="2.4.0", lifespan=lifespan)

_cors_origins = [
    origin.strip()
    for origin in os.environ.get(
        "LUMINAVAULT_CORS_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8000,http://127.0.0.1:8000",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    # The dashboard is normally served same-origin by this app, so cross-origin
    # access is only needed by the local Vite dev server. Never allow "*" here:
    # any website the user visits could otherwise read this API's responses.
    allow_origin_regex=r"^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def optional_api_key_guard(request: Request, call_next):
    if request.method == "OPTIONS":
        return await call_next(request)

    path = request.url.path
    is_public_share = path.startswith("/api/share/")
    if path.startswith("/api/") and not path.startswith("/api/hls/") and not is_public_share and get_setting("require_api_key", "0") == "1":
        client_host = request.client.host if request.client else ""
        is_proxied_remote = bool(
            request.headers.get("tailscale-user-login") or request.headers.get("x-forwarded-for")
        )
        if client_host not in ("127.0.0.1", "::1", "localhost") or is_proxied_remote:
            expected = get_setting("api_pairing_key", "")
            provided = request.headers.get("X-API-Key") or request.query_params.get("key") or ""
            if expected and not hmac.compare_digest(provided, expected):
                if path.startswith("/api/sync/"):
                    _sync_session["last_error"] = "Blocked (401): Missing X-API-Key header"
                    _sync_session["updated_epoch"] = time.time()
                return Response(
                    content=json.dumps({"detail": "Pairing key required. Re-scan the PC QR code."}),
                    status_code=401,
                    media_type="application/json",
                )
    return await call_next(request)


app.mount("/thumbs", StaticFiles(directory=str(THUMBS_DIR)), name="thumbs")
app.mount("/faces", StaticFiles(directory=str(FACES_DIR)), name="faces")
app.mount("/movie_posters", StaticFiles(directory=str(MOVIE_POSTERS_DIR)), name="movie_posters")


# ---------------- Pydantic Request Models ----------------
class FolderCreateReq(BaseModel):
    path: str
    label: Optional[str] = None
    folder_type: str = "media"
    hide_on_disk: bool = True


class ExcludedFolderReq(BaseModel):
    path: str
    label: Optional[str] = None
    create_if_missing: bool = False


class MkdirReq(BaseModel):
    parent_path: str
    folder_name: str


class MediaDeleteReq(BaseModel):
    ids: List[int]
    delete_from_disk: bool = False


class MediaIdsReq(BaseModel):
    ids: List[int]


class BulkMetadataReq(BaseModel):
    ids: List[int]
    taken_at: Optional[str] = None
    latitude: Optional[float] = None
    longitude: Optional[float] = None
    location_name: Optional[str] = None


class PhotoEditReq(BaseModel):
    rotate: int = 0
    flip_h: bool = False
    brightness: float = 1.0
    contrast: float = 1.0
    saturation: float = 1.0
    grayscale: bool = False
    crop: Optional[Dict[str, float]] = None


class AlbumCreateReq(BaseModel):
    name: str
    description: str = ""
    is_smart: bool = False
    rules: Optional[Dict[str, Any]] = None


class AlbumItemsReq(BaseModel):
    media_ids: List[int]


class WorkflowCreateReq(BaseModel):
    name: str
    trigger_type: str = "on_index"
    condition: Dict[str, Any] = {}
    action: Dict[str, Any] = {}


class ShareCreateReq(BaseModel):
    title: str = "Shared Media"
    album_id: Optional[int] = None
    media_ids: Optional[List[int]] = None
    password: Optional[str] = None
    expires_hours: int = 72
    is_photo_request: bool = False
    target_folder: Optional[str] = None


class ProfileCreateReq(BaseModel):
    name: str
    avatar_color: str = "#3B82F6"
    partner_share_person_ids: Optional[List[int]] = None


class PinSetReq(BaseModel):
    new_pin: str
    current_pin: Optional[str] = None


class DecoyPinReq(BaseModel):
    decoy_pin: Optional[str] = None
    current_pin: str


class VaultEncryptionReq(BaseModel):
    enabled: bool


class PinUnlockReq(BaseModel):
    pin: str


class AppLockSetReq(BaseModel):
    enabled: bool
    pin: Optional[str] = None
    current_pin: Optional[str] = None


class AppLockVerifyReq(BaseModel):
    pin: str


class PrivacyToggleReq(BaseModel):
    make_private: bool
    hide_on_disk: bool = True


class DiskVisibilityReq(BaseModel):
    show_on_disk: bool


class ReviewReq(BaseModel):
    decision: str


class PersonRenameReq(BaseModel):
    name: str


class PersonCoverReq(BaseModel):
    media_id: int


class ManualFaceTagReq(BaseModel):
    media_id: int
    bbox: Optional[List[int]] = None


class PersonMergeReq(BaseModel):
    source_id: int
    target_id: int


class SyncCheckItem(BaseModel):
    client_id: str
    filename: str
    file_size: int
    file_hash: Optional[str] = None
    taken_at: Optional[str] = None


class SyncCheckReq(BaseModel):
    items: List[SyncCheckItem]


class SyncVerifyReq(BaseModel):
    folder_name: Optional[str] = None
    force_all: bool = True


class SyncResetReq(BaseModel):
    folder_name: Optional[str] = None


class SyncMetadataItem(BaseModel):
    filename: str
    file_size: int = 0
    file_hash: Optional[str] = None
    albums: List[str] = []
    is_favorite: bool = False


class SyncMetadataReq(BaseModel):
    items: List[SyncMetadataItem]


class PhoneReportReq(BaseModel):
    device_name: Optional[str] = None
    folder_name: Optional[str] = None
    phone_total: int
    synced_count: Optional[int] = None
    pending_count: Optional[int] = None
    phone_photos_count: Optional[int] = None
    phone_videos_count: Optional[int] = None
    phone_photos_bytes: Optional[int] = None
    phone_videos_bytes: Optional[int] = None
    phone_total_bytes: Optional[int] = None
    device_total_bytes: Optional[int] = None
    device_free_bytes: Optional[int] = None


class SyncConfigReq(BaseModel):
    drive: str
    folder_name: str
    storage_template: Optional[str] = None


class LargeVideoItem(BaseModel):
    filename: str
    file_size: int = 0


class LargeVideosReportReq(BaseModel):
    device_name: Optional[str] = None
    items: Optional[List[LargeVideoItem]] = None
    filename: Optional[str] = None
    file_size: Optional[int] = 0
    names_text: Optional[str] = None
    replace: bool = False


class TakeoutImportReq(BaseModel):
    folder_path: str
    label: str = "Google Takeout"


class SettingsUpdateReq(BaseModel):
    tmdb_api_key: Optional[str] = None
    theme: Optional[str] = None
    default_upload_drive: Optional[str] = None
    default_upload_folder: Optional[str] = None
    storage_template: Optional[str] = None
    phone_display_name: Optional[str] = None
    pwa_url: Optional[str] = None
    autostart: Optional[bool] = None
    require_api_key: Optional[bool] = None
    show_timeline_grouping: Optional[bool] = None
    show_memories: Optional[bool] = None
    ollama_url: Optional[str] = None
    ollama_model: Optional[str] = None
    db_backup_schedule: Optional[str] = None
    db_backup_dir: Optional[str] = None
    hw_accel: Optional[str] = None


class PushSubReq(BaseModel):
    endpoint: str
    p256dh: str
    auth: str
    device_name: str = "My iPhone"


class ScourMoviesReq(BaseModel):
    drives: Optional[List[str]] = None


class MovieKindReq(BaseModel):
    media_kind: str
    series_title: Optional[str] = None


class MovieExcludeReq(BaseModel):
    movie_id: Optional[int] = None
    path: Optional[str] = None


class MovieProgressReq(BaseModel):
    progress: float
    duration: Optional[float] = None
    completed: Optional[bool] = None
    profile_id: Optional[int] = None


class MovieIntroReq(BaseModel):
    intro_start: float
    intro_end: float


class SyncPlayCreateReq(BaseModel):
    movie_id: int
    host_name: str = "Host"


class SyncPlayUpdateReq(BaseModel):
    playing: bool
    position: float
    participant: Optional[str] = None


class DocIdsReq(BaseModel):
    ids: List[int]


class DocDeleteReq(BaseModel):
    ids: List[int]
    delete_from_disk: bool = False


class DocScourReq(BaseModel):
    drives: Optional[List[str]] = None
    paths: Optional[List[str]] = None


class DocConfigReq(BaseModel):
    drive: str
    folder_name: str
    excluded_extensions: Optional[List[str]] = None
    enabled_categories: Optional[List[str]] = None


# ---------------- Helper Functions ----------------
def _require_vault_token(x_vault_token: Optional[str], token_query: Optional[str] = None) -> str:
    tok = x_vault_token or token_query
    if not vault_manager.verify_vault_token(tok):
        raise HTTPException(status_code=401, detail="Private Vault is locked. Enter PIN to unlock.")
    return tok  # type: ignore


def _find_subtitle_file(video_path: Path) -> Optional[Path]:
    if not video_path.exists():
        return None
    stem = video_path.stem
    parent = video_path.parent
    candidates = [
        parent / f"{stem}.vtt",
        parent / f"{stem}.srt",
        parent / f"{stem}.en.srt",
        parent / f"{stem}.eng.srt",
        parent / "Subs" / f"{stem}.srt",
        parent / "Subtitles" / f"{stem}.srt",
    ]
    for c in candidates:
        if c.exists() and c.is_file():
            return c
    return None


def _format_media_row(row: Dict[str, Any], vault_token: Optional[str] = None) -> Dict[str, Any]:
    thumb_name = Path(row["thumb_path"]).name if row.get("thumb_path") else None
    has_live = bool(row.get("live_video_path")) and Path(row["live_video_path"]).exists()
    edit_params = None
    if row.get("edit_params_json"):
        try:
            edit_params = json.loads(row["edit_params_json"])
        except Exception:
            edit_params = None

    if row["is_private"]:
        thumb_url = f"/api/vault/thumb/{row['id']}?token={vault_token or ''}" if thumb_name else None
        file_url = f"/api/vault/file/{row['id']}?token={vault_token or ''}"
        live_url = None
        edited_url = None
    else:
        thumb_url = f"/thumbs/{thumb_name}" if thumb_name else None
        file_url = f"/api/media/{row['id']}/file"
        live_url = f"/api/media/{row['id']}/live" if has_live else None
        edited_url = f"/api/media/{row['id']}/edited" if edit_params else None

    return {
        "id": row["id"],
        "filename": row["filename"],
        "source_label": _clean_label(row["source_label"], row["source_label"]),
        "source_folder_id": row["source_folder_id"],
        "media_type": row["media_type"],
        "file_size": row["file_size"],
        "width": row["width"],
        "height": row["height"],
        "duration": row["duration"],
        "taken_at": row["taken_at"],
        "camera_model": row["camera_model"],
        "latitude": row.get("latitude"),
        "longitude": row.get("longitude"),
        "location_name": row.get("location_name"),
        "ai_caption": row.get("ai_caption"),
        "ocr_text": row.get("ocr_text"),
        "blur_score": row.get("blur_score"),
        "nsfw_score": row["nsfw_score"],
        "ai_processed": bool(row.get("ai_processed", 0)),
        "is_private": bool(row["is_private"]),
        "is_hidden_on_disk": bool(row["is_hidden_on_disk"]),
        "is_encrypted": bool(row.get("is_encrypted", 0)),
        "is_archived": bool(row.get("is_archived", 0)),
        "is_favorite": bool(row.get("is_favorite", 0)),
        "deleted_at": row.get("deleted_at"),
        "stack_id": row.get("stack_id"),
        "edit_params": edit_params,
        "edited_file_url": edited_url,
        "is_panorama": bool(row.get("is_panorama", 0)),
        "is_360": bool(row.get("is_360", 0)),
        "vault_review_status": row["vault_review_status"],
        "original_path": row["original_path"],
        "has_live_video": has_live,
        "live_video_url": live_url,
        "thumb_url": thumb_url,
        "file_url": file_url,
    }


def _format_doc_row(row: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "id": row["id"],
        "filename": row["filename"],
        "source_label": _clean_label(row["source_label"], row["source_label"]),
        "drive_root": row.get("drive_root"),
        "doc_category": row["doc_category"],
        "extension": row["extension"],
        "file_size": row["file_size"],
        "is_favorite": bool(row.get("is_favorite", 0)),
        "is_archived": bool(row.get("is_archived", 0)),
        "deleted_at": row.get("deleted_at"),
        "modified_at": row.get("modified_at"),
        "created_at": row.get("created_at"),
        "original_path": row["original_path"],
        "has_text": bool((row.get("extracted_text") or "").strip()),
        "snippet": (row.get("extracted_text") or "")[:180],
        "file_url": f"/api/documents/{row['id']}/file",
    }


def _scan_ffmpeg_paths() -> Optional[str]:
    found = shutil.which("ffmpeg")
    if found:
        return found

    try:
        import imageio_ffmpeg  # type: ignore

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return str(exe)
    except Exception:
        pass

    candidates = [
        DATA_DIR / "bin" / "ffmpeg.exe",
        BASE_DIR / "ffmpeg.exe",
        Path(r"C:\ffmpeg\bin\ffmpeg.exe"),
        Path(r"C:\Program Files\ffmpeg\bin\ffmpeg.exe"),
        Path(r"C:\ProgramData\chocolatey\bin\ffmpeg.exe"),
        Path.home() / "scoop" / "shims" / "ffmpeg.exe",
        Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Links" / "ffmpeg.exe",
    ]
    for candidate in candidates:
        if candidate.exists():
            return str(candidate)

    winget_pkgs = Path.home() / "AppData" / "Local" / "Microsoft" / "WinGet" / "Packages"
    if winget_pkgs.exists():
        for exe in winget_pkgs.glob("Gyan.FFmpeg*/*/bin/ffmpeg.exe"):
            if exe.exists():
                return str(exe)
        for exe in winget_pkgs.glob("**/ffmpeg.exe"):
            if exe.exists():
                return str(exe)

    return None


def _find_ffmpeg() -> Optional[str]:
    global _cached_ffmpeg_bin, _attempted_ffmpeg_bootstrap
    if _cached_ffmpeg_bin and Path(_cached_ffmpeg_bin).exists():
        return _cached_ffmpeg_bin

    with _ffmpeg_lock:
        if _cached_ffmpeg_bin and Path(_cached_ffmpeg_bin).exists():
            return _cached_ffmpeg_bin

        found = _scan_ffmpeg_paths()
        if found:
            _cached_ffmpeg_bin = found
            return found

        if not _attempted_ffmpeg_bootstrap:
            _attempted_ffmpeg_bootstrap = True
            try:
                subprocess.run(
                    [sys.executable, "-m", "pip", "install", "--quiet", "imageio-ffmpeg"],
                    capture_output=True,
                    timeout=90,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
                )
                found = _scan_ffmpeg_paths()
                if found:
                    _cached_ffmpeg_bin = found
                    return found
            except Exception:
                pass
    return None


def _has_nvenc(ffmpeg_bin: str) -> bool:
    global _nvenc_available
    if _nvenc_available is not None:
        return _nvenc_available
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=3.0,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        _nvenc_available = "h264_nvenc" in (proc.stdout or "")
    except Exception:
        _nvenc_available = False
    return _nvenc_available


def _playlist_has_segment(playlist_path: Path, first_seg: Path) -> bool:
    if not playlist_path.exists() or not first_seg.exists():
        return False
    try:
        if first_seg.stat().st_size <= 0:
            return False
        txt = playlist_path.read_text(encoding="utf-8", errors="ignore")
        return "#EXTINF" in txt
    except Exception:
        return False


def _start_hls_session(
    file_path: Path,
    start_at: float = 0.0,
    mode: str = "auto",
    quality: str = "original",
    hw_accel: Optional[str] = None,
    audio_track: int = 0,
    tone_map: bool = False,
    temp_dec_file: Optional[Path] = None,
) -> Dict[str, str]:
    if not file_path.exists():
        if temp_dec_file:
            temp_dec_file.unlink(missing_ok=True)
        raise HTTPException(status_code=404, detail="Video file not found on disk.")
    ffmpeg_bin = _find_ffmpeg()
    if not ffmpeg_bin:
        if temp_dec_file:
            temp_dec_file.unlink(missing_ok=True)
        raise HTTPException(
            status_code=500,
            detail="FFmpeg could not be found or auto-installed on PC. Run: pip install imageio-ffmpeg",
        )

    _cleanup_old_hls_sessions()
    session_id = secrets.token_urlsafe(18)
    hls_dir = TEMP_CHUNKS_DIR / f"hls_{session_id}"
    hls_dir.mkdir(parents=True, exist_ok=True)
    playlist_path = hls_dir / "index.m3u8"
    seg_pattern = str(hls_dir / "seg_%05d.ts")
    first_seg = hls_dir / "seg_00000.ts"

    chosen_hw = hw_accel or get_setting("hw_accel", "auto") or "auto"
    cmd = watch_extras.build_smart_hls_command(
        ffmpeg_bin=ffmpeg_bin,
        file_path=file_path,
        playlist_path=playlist_path,
        seg_pattern=seg_pattern,
        start_at=start_at,
        mode=mode,
        quality=quality,
        hw_accel=chosen_hw,
        audio_track=audio_track,
        tone_map=tone_map,
    )
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )

    deadline = time.time() + 18.0
    while time.time() < deadline:
        if _playlist_has_segment(playlist_path, first_seg):
            break
        if proc.poll() is not None:
            break
        time.sleep(0.25)

    # Fallback to CPU software transcode if HW/remux fails
    if not _playlist_has_segment(playlist_path, first_seg):
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
                    proc.wait(timeout=2)
        except Exception:
            pass
        fallback_cmd = watch_extras.build_smart_hls_command(
            ffmpeg_bin=ffmpeg_bin,
            file_path=file_path,
            playlist_path=playlist_path,
            seg_pattern=seg_pattern,
            start_at=start_at,
            mode="full_transcode",
            quality=quality,
            hw_accel="cpu",
            audio_track=audio_track,
            tone_map=tone_map,
        )
        proc = subprocess.Popen(
            fallback_cmd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        deadline = time.time() + 18.0
        while time.time() < deadline:
            if _playlist_has_segment(playlist_path, first_seg):
                break
            if proc.poll() is not None:
                break
            time.sleep(0.25)

    if not _playlist_has_segment(playlist_path, first_seg):
        try:
            if proc.poll() is None:
                proc.terminate()
                try:
                    proc.wait(timeout=3)
                except Exception:
                    proc.kill()
                    proc.wait(timeout=2)
        except Exception:
            pass
        shutil.rmtree(hls_dir, ignore_errors=True)
        if temp_dec_file:
            temp_dec_file.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Could not initialize HLS stream for this video.")

    with _hls_lock:
        _hls_sessions[session_id] = {
            "dir": hls_dir,
            "proc": proc,
            "created_at": time.time(),
            "temp_dec_file": temp_dec_file,
        }

    return {"playlist_url": f"/api/hls/{session_id}/index.m3u8"}


def _transcode_video_stream(path: Path, t: float = 0.0, cleanup_path: Optional[Path] = None) -> StreamingResponse:
    ffmpeg_bin = _find_ffmpeg()
    if not ffmpeg_bin:
        if cleanup_path:
            cleanup_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="FFmpeg is not available on PC for transcoding.")

    cmd = [ffmpeg_bin, "-fflags", "+genpts"]
    if t > 0:
        cmd.extend(["-ss", f"{t:.2f}"])
    cmd.extend([
        "-i", str(path),
        "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p",
        "-c:v", "h264_nvenc" if _has_nvenc(ffmpeg_bin) else "libx264",
        "-preset", "p4" if _has_nvenc(ffmpeg_bin) else "veryfast",
        "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "192k", "-ac", "2",
        "-avoid_negative_ts", "make_zero",
        "-movflags", "frag_keyframe+empty_moov+default_base_moof",
        "-f", "mp4", "pipe:1",
    ])
    proc = subprocess.Popen(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
    )

    def iter_stream():
        try:
            while True:
                chunk = proc.stdout.read(65536) if proc.stdout else b""
                if not chunk:
                    break
                yield chunk
        finally:
            try:
                if proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=2)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
            if cleanup_path:
                cleanup_path.unlink(missing_ok=True)

    return StreamingResponse(
        iter_stream(),
        media_type="video/mp4",
        headers={"Accept-Ranges": "none", "Cache-Control": "no-store"},
    )


def _serve_range_file(request: Optional[Request], file_path: Path, media_type: str, download: bool = False):
    file_size = file_path.stat().st_size
    range_header = request.headers.get("range") if request else None
    disp = f'attachment; filename="{file_path.name}"' if download else None

    if request and request.method == "HEAD":
        hdrs = {
            "Accept-Ranges": "bytes",
            "Content-Length": str(file_size),
            "Content-Type": media_type,
        }
        if disp:
            hdrs["Content-Disposition"] = disp
        return Response(status_code=200, headers=hdrs)

    if not range_header or not range_header.lower().startswith("bytes="):
        hdrs = {"Accept-Ranges": "bytes"}
        if disp:
            hdrs["Content-Disposition"] = disp
        return FileResponse(str(file_path), media_type=media_type, headers=hdrs)

    spec = range_header.strip()[6:].split(",")[0].strip()
    if "-" not in spec:
        raise HTTPException(status_code=416, detail="Invalid Range header")

    start_str, end_str = spec.split("-", 1)
    if start_str == "":
        suffix_len = int(end_str) if end_str.isdigit() else 0
        start = max(0, file_size - suffix_len)
        end = file_size - 1
    else:
        start = int(start_str)
        end = int(end_str) if end_str.isdigit() else file_size - 1

    if start >= file_size or start < 0 or end < start:
        return Response(
            status_code=416,
            headers={"Content-Range": f"bytes */{file_size}"},
        )

    end = min(end, file_size - 1)
    length = end - start + 1

    def iter_range():
        chunk_size = 256 * 1024
        with open(file_path, "rb") as f:
            f.seek(start)
            remaining = length
            while remaining > 0:
                data = f.read(min(chunk_size, remaining))
                if not data:
                    break
                remaining -= len(data)
                yield data

    return StreamingResponse(
        iter_range(),
        status_code=206,
        media_type=media_type,
        headers={
            "Content-Range": f"bytes {start}-{end}/{file_size}",
            "Accept-Ranges": "bytes",
            "Content-Length": str(length),
            "Cache-Control": "no-store",
        },
    )


def _serve_media_file(
    file_path: Path,
    web_friendly: bool = False,
    request: Optional[Request] = None,
    download: bool = False,
):
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Media file not found on disk.")

    ext = file_path.suffix.lower()
    clean_ext = ext if ext != ".lvault" else file_path.with_suffix("").suffix.lower()

    if web_friendly and not download and clean_ext in {".heic", ".heif", ".dng", ".tiff", ".tif"}:
        try:
            with Image.open(file_path) as img:
                rgb = ImageOps.exif_transpose(img).convert("RGB")
                buf = io.BytesIO()
                rgb.save(buf, format="JPEG", quality=92)
                buf.seek(0)
                return Response(content=buf.getvalue(), media_type="image/jpeg")
        except Exception:
            pass

    media_types = {
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
        ".heic": "image/heic",
        ".heif": "image/heif",
        ".mp4": "video/mp4",
        ".mov": "video/quicktime",
        ".m4v": "video/mp4",
        ".webm": "video/webm",
        ".mkv": "video/x-matroska",
        ".avi": "video/x-msvideo",
        ".wmv": "video/x-ms-wmv",
        ".ts": "video/mp2t",
    }
    mtype = media_types.get(clean_ext, "application/octet-stream")
    if mtype.startswith("video/") and not download:
        return _serve_range_file(request, file_path, mtype, download=False)
    headers = {"Content-Disposition": f'attachment; filename="{file_path.name}"'} if download else None
    return FileResponse(str(file_path), media_type=mtype, headers=headers)


def _guess_extension_from_bytes(head: bytes, content_type: str = "") -> str:
    ct = (content_type or "").lower()
    if "heic" in ct or "heif" in ct:
        return ".heic"
    if "png" in ct:
        return ".png"
    if "quicktime" in ct:
        return ".mov"
    if "mp4" in ct:
        return ".mp4"
    if head.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if head.startswith(b"\x89PNG"):
        return ".png"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        brand = head[8:12]
        if brand in (b"heic", b"heix", b"mif1", b"msf1"):
            return ".heic"
        if brand in (b"qt  ",):
            return ".mov"
        return ".mp4"
    return ".jpg"


def _compute_bytes_hash(data: bytes) -> str:
    size = len(data)
    h = hashlib.sha256()
    if size <= 80 * 1024 * 1024:
        h.update(data)
        return h.hexdigest()
    h.update(str(size).encode("utf-8"))
    chunk_size = 2 * 1024 * 1024
    h.update(data[:chunk_size])
    if size > chunk_size * 2:
        mid = size // 2
        h.update(data[mid : mid + chunk_size])
    if size > chunk_size:
        h.update(data[max(0, size - chunk_size) :])
    return f"fast_{h.hexdigest()}"


def _path_matches_prefix(path_str: Optional[str], prefix_clean: str, prefix_with_sep: str) -> bool:
    if not path_str:
        return False
    p = path_str.lower()
    return p == prefix_clean or p.startswith(prefix_with_sep)


def _exclude_folder_path(folder_path: Path, label: Optional[str] = None) -> Dict[str, Any]:
    resolved = str(folder_path.resolve())
    clean_label = (label or folder_path.name or resolved).strip()
    prefix_clean = resolved.rstrip("\\/").lower()
    prefix_with_sep = prefix_clean + os.sep

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO excluded_folders (path, label) VALUES (?, ?)
            ON CONFLICT(path) DO UPDATE SET label = excluded.label
            """,
            (resolved, clean_label),
        )
        purged_media = 0
        for row in conn.execute("SELECT id, current_path, original_path, thumb_path FROM media_items").fetchall():
            if _path_matches_prefix(row["current_path"], prefix_clean, prefix_with_sep) or _path_matches_prefix(
                row["original_path"], prefix_clean, prefix_with_sep
            ):
                if row["thumb_path"]:
                    Path(row["thumb_path"]).unlink(missing_ok=True)
                conn.execute("DELETE FROM media_items WHERE id = ?", (row["id"],))
                purged_media += 1

        purged_movies = 0
        for mv in conn.execute("SELECT id, current_path, original_path FROM movies").fetchall():
            if _path_matches_prefix(mv["current_path"], prefix_clean, prefix_with_sep) or _path_matches_prefix(
                mv["original_path"], prefix_clean, prefix_with_sep
            ):
                conn.execute("DELETE FROM movies WHERE id = ?", (mv["id"],))
                purged_movies += 1

        for wf in conn.execute("SELECT id, path FROM watched_folders").fetchall():
            if _path_matches_prefix(wf["path"], prefix_clean, prefix_with_sep):
                conn.execute("DELETE FROM watched_folders WHERE id = ?", (wf["id"],))

        conn.execute(
            "DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL)"
        )

    return {"added": True, "path": resolved, "purged_media": purged_media, "purged_movies": purged_movies}


# ---------------- System, Tailscale, Drives, Stats & QR Info ----------------
@app.get("/api/health")
def health(x_client_device: Optional[str] = Header(None)):
    clean_client = _clean_device_name(x_client_device)
    if clean_client:
        _phone_presence["last_seen_epoch"] = time.time()
        _phone_presence["device_name"] = clean_client

    current_phone = _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    assigned_name = _clean_label(get_setting("phone_display_name", ""), "")

    default_drv = get_setting("default_upload_drive", _pick_largest_drive()) or _pick_largest_drive()
    safe_phone_dir = "".join(c for c in current_phone if c not in '<>:"/\\|?*').strip() or "PhoneBackup"
    backup_dir = Path(default_drv) / "LuminaVaultBackups" / safe_phone_dir
    if os.path.exists(default_drv):
        folder_empty_or_missing = (not backup_dir.exists()) or (next(os.scandir(backup_dir), None) is None)
        if folder_empty_or_missing:
            with db_session() as conn:
                has_stale_pub = conn.execute(
                    "SELECT 1 FROM media_items WHERE is_private = 0 AND deleted_at IS NULL AND source_label = ? LIMIT 1",
                    (current_phone,),
                ).fetchone()
                has_stale_ps = conn.execute(
                    "SELECT 1 FROM phone_sync_state WHERE (folder_name = ? OR device_name = ?) AND COALESCE(synced_count, 0) > 0 LIMIT 1",
                    (current_phone, current_phone),
                ).fetchone()
            if has_stale_pub or has_stale_ps:
                scanner.reconcile_missing_files_on_disk(folder_name=current_phone)

    with db_session() as conn:
        media_count = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND is_archived = 0"
        ).fetchone()[0]
        favorites_count = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND is_archived = 0 AND is_favorite = 1"
        ).fetchone()[0]
        private_count = conn.execute("SELECT COUNT(*) FROM media_items WHERE is_private = 1 AND deleted_at IS NULL").fetchone()[0]
        trash_count = conn.execute("SELECT COUNT(*) FROM media_items WHERE deleted_at IS NOT NULL").fetchone()[0]
        archive_count = conn.execute("SELECT COUNT(*) FROM media_items WHERE is_archived = 1 AND deleted_at IS NULL AND is_private = 0").fetchone()[0]
        documents_count = conn.execute(
            "SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND is_archived = 0"
        ).fetchone()[0]
        movies_count = conn.execute(
            """
            SELECT COUNT(DISTINCT CASE
                WHEN media_kind IN ('series', 'anime') AND series_title IS NOT NULL AND series_title != '' THEN media_kind || ':' || lower(series_title)
                ELSE 'm:' || CAST(id AS TEXT)
            END)
            FROM movies WHERE is_private = 0
            """
        ).fetchone()[0]
        people_count = conn.execute("SELECT COUNT(*) FROM people").fetchone()[0]
        ai_pending = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE ai_processed = 0 AND is_live_companion = 0 AND deleted_at IS NULL"
        ).fetchone()[0]
        phone_count = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL AND source_label = ?",
            (current_phone,),
        ).fetchone()[0]
        phone_live_companions = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_live_companion = 1 AND source_label = ?",
            (current_phone,),
        ).fetchone()[0]
        aliases_count = conn.execute("SELECT COUNT(*) FROM sync_aliases").fetchone()[0]
        phone_ai_done = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND source_label = ? AND ai_processed = 1",
            (current_phone,),
        ).fetchone()[0]
        ps_row = conn.execute(
            """
            SELECT device_name, phone_total, synced_count, pending_count, reported_at
            FROM phone_sync_state
            WHERE folder_name = ? OR device_name = ?
            ORDER BY reported_at DESC LIMIT 1
            """,
            (current_phone, current_phone),
        ).fetchone()

    reported_total = int(ps_row["phone_total"]) if ps_row else None
    reported_synced = int(ps_row["synced_count"]) if (ps_row and ps_row["synced_count"] is not None) else None
    reported_pending = int(ps_row["pending_count"]) if (ps_row and ps_row["pending_count"] is not None) else None
    reported_at = ps_row["reported_at"] if ps_row else None

    if reported_synced is not None and reported_pending is not None:
        backed_up_total = reported_synced
        remaining = reported_pending
        if reported_total is None or reported_total == 0:
            reported_total = backed_up_total + remaining
    elif reported_total is not None:
        backed_up_total = min(reported_total, phone_count)
        remaining = max(0, reported_total - backed_up_total)
    else:
        backed_up_total = phone_count
        remaining = None

    now = time.time()
    ts_info = _get_tailscale_info()
    ios_active = (now - _phone_presence["last_seen_epoch"]) < 35.0
    phone_live = ios_active or ts_info["phone_peer_online"]
    upload_live = (now - _upload_activity["last_upload_epoch"]) < 15.0
    sync_active = (now - _sync_session["updated_epoch"]) < 60.0 and _sync_session["stage"] != "idle"

    live_dev_name = _clean_device_name(_phone_presence.get("device_name"))
    ps_dev_name = _clean_device_name(ps_row["device_name"]) if ps_row else None
    ts_peer_name = _clean_device_name(ts_info.get("phone_peer_name"))
    resolved_phone_name = assigned_name or live_dev_name or ps_dev_name or ts_peer_name or current_phone

    ai_status = ai_engine.get_ai_status()
    ai_status["pending_queue"] = ai_pending

    return {
        "status": "online",
        "hostname": socket.gethostname(),
        "data_dir": str(DATA_DIR),
        "current_phone_folder": current_phone,
        "counts": {
            "media": media_count,
            "favorites": favorites_count,
            "private": private_count,
            "trash": trash_count,
            "archive": archive_count,
            "documents": documents_count,
            "movies": movies_count,
            "people": people_count,
            "current_phone": phone_count,
            "current_phone_ai_done": phone_ai_done,
        },
        "phone_sync": {
            "folder_name": current_phone,
            "synced_count": phone_count,
            "duplicates_backed_up": aliases_count,
            "live_companions": phone_live_companions,
            "total_backed_up": backed_up_total,
            "phone_total": reported_total,
            "phone_synced": reported_synced,
            "remaining": remaining,
            "reported_at": reported_at,
        },
        "upload_activity": {
            "active": upload_live,
            "filename": _upload_activity["filename"] if upload_live else "",
            "session_count": _upload_activity["session_count"] if upload_live else 0,
        },
        "sync_session": {
            "active": sync_active,
            "stage": _sync_session["stage"] if sync_active else "idle",
            "message": _sync_session["message"] if sync_active else (
                f"{remaining:,} remaining to sync" if remaining is not None and remaining > 0 else (
                    "100% Backed Up" if reported_total else "Ready to sync"
                )
            ),
            "last_filename": _sync_session["last_filename"],
            "current_file_size": _sync_session["current_file_size"],
            "received_bytes": _sync_session["received_bytes"],
            "session_uploaded": _sync_session["session_uploaded"],
            "session_skipped": _sync_session["session_skipped"],
            "seconds_ago": int(now - _sync_session["updated_epoch"]) if _sync_session["updated_epoch"] > 0 else None,
            "last_error": _sync_session["last_error"],
            "recent_uploads": _sync_session["recent_uploads"][:6],
        },
        "phone": {
            "live": phone_live,
            "pwa_active": ios_active,
            "tailscale_online": ts_info["phone_peer_online"],
            "name": resolved_phone_name,
        },
        "tailscale": ts_info,
        "tailscale_url": ts_info["tailscale_url"],
        "ai": ai_status,
        "scanner": scanner.get_scan_status(),
    }


@app.get("/api/stats")
def get_storage_and_library_stats():
    current_phone = _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    assigned_name = _clean_label(get_setting("phone_display_name", ""), "")

    with db_session() as conn:
        pub_photos = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND media_type = 'photo'"
        ).fetchone()
        pub_videos = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND media_type = 'video'"
        ).fetchone()
        live_comp = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_live_companion = 1"
        ).fetchone()
        priv_stats = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_private = 1 AND deleted_at IS NULL"
        ).fetchone()
        mov_stats = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM movies WHERE is_private = 0 AND media_kind = 'movie'"
        ).fetchone()
        ser_stats = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM movies WHERE is_private = 0 AND media_kind = 'series'"
        ).fetchone()
        ani_stats = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM movies WHERE is_private = 0 AND media_kind = 'anime'"
        ).fetchone()

        ai_done = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE ai_processed = 1 AND is_live_companion = 0 AND deleted_at IS NULL"
        ).fetchone()[0]
        ai_pending = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE ai_processed = 0 AND is_live_companion = 0 AND deleted_at IS NULL"
        ).fetchone()[0]
        people_count = conn.execute("SELECT COUNT(*) FROM people").fetchone()[0]
        gps_count = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_private = 0 AND deleted_at IS NULL AND latitude IS NOT NULL AND longitude IS NOT NULL"
        ).fetchone()[0]

        src_rows = conn.execute(
            """
            SELECT source_label,
                   SUM(CASE WHEN media_type = 'photo' AND is_live_companion = 0 THEN 1 ELSE 0 END) AS photo_count,
                   SUM(CASE WHEN media_type = 'video' AND is_live_companion = 0 THEN 1 ELSE 0 END) AS video_count,
                   SUM(CASE WHEN is_live_companion = 0 THEN 1 ELSE 0 END) AS total_count,
                   COALESCE(SUM(file_size), 0) AS total_bytes
            FROM media_items
            WHERE is_private = 0 AND deleted_at IS NULL
            GROUP BY source_label
            ORDER BY total_bytes DESC
            """
        ).fetchall()

        drv_rows = conn.execute(
            "SELECT drive_root, COALESCE(SUM(file_size), 0) AS media_bytes FROM media_items GROUP BY drive_root"
        ).fetchall()
        drv_map = {str(r["drive_root"]).upper(): int(r["media_bytes"] or 0) for r in drv_rows}

        ps_row = conn.execute(
            """
            SELECT * FROM phone_sync_state
            WHERE folder_name = ? OR device_name = ?
            ORDER BY reported_at DESC LIMIT 1
            """,
            (current_phone, current_phone),
        ).fetchone()
        if not ps_row:
            ps_row = conn.execute("SELECT * FROM phone_sync_state ORDER BY reported_at DESC LIMIT 1").fetchone()

        fb_photos = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL AND media_type = 'photo' AND source_label = ?",
            (current_phone,),
        ).fetchone()
        fb_videos = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(file_size), 0) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL AND media_type = 'video' AND source_label = ?",
            (current_phone,),
        ).fetchone()

    merged_sources: Dict[str, Dict[str, Any]] = {}
    for r in src_rows:
        lbl = _clean_label(r["source_label"], r["source_label"])
        if lbl not in merged_sources:
            merged_sources[lbl] = {
                "source_label": lbl,
                "photo_count": 0,
                "video_count": 0,
                "total_count": 0,
                "total_bytes": 0,
            }
        merged_sources[lbl]["photo_count"] += int(r["photo_count"] or 0)
        merged_sources[lbl]["video_count"] += int(r["video_count"] or 0)
        merged_sources[lbl]["total_count"] += int(r["total_count"] or 0)
        merged_sources[lbl]["total_bytes"] += int(r["total_bytes"] or 0)

    by_source = sorted(merged_sources.values(), key=lambda x: -x["total_bytes"])

    drives_stats = []
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in part.opts.lower() or not part.fstype:
            continue
        try:
            usage = psutil.disk_usage(part.mountpoint)
            drives_stats.append(
                {
                    "mountpoint": part.mountpoint,
                    "total_gb": round(usage.total / (1024**3), 1),
                    "free_gb": round(usage.free / (1024**3), 1),
                    "used_percent": usage.percent,
                    "media_bytes": drv_map.get(part.mountpoint.upper(), 0),
                }
            )
        except Exception:
            continue

    photos_bytes = int(pub_photos[1] or 0)
    videos_bytes = int(pub_videos[1] or 0)
    live_bytes = int(live_comp[1] or 0)
    private_bytes = int(priv_stats[1] or 0)
    movies_bytes = int(mov_stats[1] or 0) + int(ser_stats[1] or 0) + int(ani_stats[1] or 0)
    total_media_bytes = photos_bytes + videos_bytes + live_bytes + private_bytes

    fb_p_count = int(fb_photos[0] or 0)
    fb_p_bytes = int(fb_photos[1] or 0)
    fb_v_count = int(fb_videos[0] or 0)
    fb_v_bytes = int(fb_videos[1] or 0)
    fb_total_count = fb_p_count + fb_v_count
    fb_total_bytes = fb_p_bytes + fb_v_bytes

    phone_dict = None
    if ps_row:
        live_p_count = ps_row["phone_photos_count"]
        live_v_count = ps_row["phone_videos_count"]
        live_p_bytes = ps_row["phone_photos_bytes"]
        live_v_bytes = ps_row["phone_videos_bytes"]
        live_total_bytes = ps_row["phone_total_bytes"]

        has_live_media_breakdown = (
            (live_p_bytes is not None and live_p_bytes > 0)
            or (live_v_bytes is not None and live_v_bytes > 0)
        )

        eff_p_count = int(live_p_count) if (has_live_media_breakdown and live_p_count is not None) else fb_p_count
        eff_v_count = int(live_v_count) if (has_live_media_breakdown and live_v_count is not None) else fb_v_count
        eff_p_bytes = int(live_p_bytes) if (has_live_media_breakdown and live_p_bytes is not None) else fb_p_bytes
        eff_v_bytes = int(live_v_bytes) if (has_live_media_breakdown and live_v_bytes is not None) else fb_v_bytes
        eff_total_bytes = int(live_total_bytes) if (has_live_media_breakdown and live_total_bytes is not None) else fb_total_bytes

        phone_dict = {
            "device_name": assigned_name or _clean_device_name(ps_row["device_name"]) or current_phone,
            "folder_name": ps_row["folder_name"],
            "phone_total": int(ps_row["phone_total"] or fb_total_count),
            "synced_count": int(ps_row["synced_count"] or fb_total_count) if ps_row["synced_count"] is not None else fb_total_count,
            "pending_count": int(ps_row["pending_count"] or 0) if ps_row["pending_count"] is not None else 0,
            "photos_count": eff_p_count,
            "videos_count": eff_v_count,
            "photos_bytes": eff_p_bytes,
            "videos_bytes": eff_v_bytes,
            "total_bytes": eff_total_bytes,
            "device_total_bytes": int(ps_row["device_total_bytes"] or 0) if ps_row["device_total_bytes"] is not None else None,
            "device_free_bytes": int(ps_row["device_free_bytes"] or 0) if ps_row["device_free_bytes"] is not None else None,
            "reported_at": ps_row["reported_at"],
        }
    elif fb_total_count > 0:
        phone_dict = {
            "device_name": assigned_name or current_phone,
            "folder_name": current_phone,
            "phone_total": fb_total_count,
            "synced_count": fb_total_count,
            "pending_count": 0,
            "photos_count": fb_p_count,
            "videos_count": fb_v_count,
            "photos_bytes": fb_p_bytes,
            "videos_bytes": fb_v_bytes,
            "total_bytes": fb_total_bytes,
            "device_total_bytes": None,
            "device_free_bytes": None,
            "reported_at": None,
        }

    return {
        "pc": {
            "photos_count": int(pub_photos[0] or 0),
            "photos_bytes": photos_bytes,
            "videos_count": int(pub_videos[0] or 0),
            "videos_bytes": videos_bytes,
            "live_companions_count": int(live_comp[0] or 0),
            "live_companions_bytes": live_bytes,
            "private_count": int(priv_stats[0] or 0),
            "private_bytes": private_bytes,
            "movies_count": int(mov_stats[0] or 0),
            "series_episodes_count": int(ser_stats[0] or 0),
            "anime_episodes_count": int(ani_stats[0] or 0),
            "watch_bytes": movies_bytes,
            "total_media_bytes": total_media_bytes,
            "grand_total_bytes": total_media_bytes + movies_bytes,
            "ai_indexed_count": int(ai_done or 0),
            "ai_pending_count": int(ai_pending or 0),
            "people_count": int(people_count or 0),
            "gps_count": int(gps_count or 0),
            "by_source": by_source,
            "drives": drives_stats,
        },
        "phone": phone_dict,
    }


@app.get("/api/qr-info")
def get_qr_info():
    ts_info = _get_tailscale_info()
    pc_url = ts_info["tailscale_url"] or f"http://{socket.gethostbyname(socket.gethostname())}:8000"
    pairing_scheme = (get_setting("pwa_url", "luminavault://pair") or "luminavault://pair").rstrip("/")
    drive = get_setting("default_upload_drive", _pick_largest_drive()) or _pick_largest_drive()
    folder = _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    pairing_key = get_setting("api_pairing_key", "") or ""

    qs_dict = {"connect": pc_url, "drive": drive, "folder": folder, "device": folder}
    if pairing_key:
        qs_dict["key"] = pairing_key
    qs = urlencode(qs_dict, quote_via=quote)
    return {
        "pc_url": pc_url,
        "tailscale_ready": bool(ts_info["tailscale_url"]),
        "tailscale": ts_info,
        "pwa_url": pairing_scheme,
        "drive": drive,
        "folder": folder,
        "pairing_key": pairing_key,
        "require_api_key": get_setting("require_api_key", "0") == "1",
        "qr_url": f"luminavault://pair?{qs}",
    }


@app.get("/api/drives")
def list_drives():
    drives = []
    for part in psutil.disk_partitions(all=False):
        if "cdrom" in part.opts.lower() or not part.fstype:
            continue
        try:
            usage = psutil.disk_usage(part.mountpoint)
            drives.append(
                {
                    "mountpoint": part.mountpoint,
                    "fstype": part.fstype,
                    "total_gb": round(usage.total / (1024**3), 1),
                    "free_gb": round(usage.free / (1024**3), 1),
                    "used_percent": usage.percent,
                }
            )
        except Exception:
            continue
    return {"drives": drives}


@app.get("/api/fs/browse")
def browse_directory(path: str = Query(...)):
    target = Path(path)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=404, detail="Directory does not exist.")
    dirs = []
    try:
        for entry in sorted(target.iterdir(), key=lambda p: p.name.lower()):
            if entry.is_dir() and not entry.name.startswith(".") and not entry.name.startswith("$"):
                dirs.append({"name": entry.name, "path": str(entry)})
    except PermissionError:
        pass
    parent = str(target.parent) if target.parent != target else None
    return {"current": str(target), "parent": parent, "directories": dirs}


@app.post("/api/fs/mkdir")
def create_directory(req: MkdirReq):
    parent = Path(req.parent_path)
    if not parent.exists() or not parent.is_dir():
        raise HTTPException(status_code=400, detail="Parent directory does not exist.")
    safe_name = "".join(c for c in req.folder_name.strip() if c not in '<>:"/\\|?*').strip()
    if not safe_name:
        raise HTTPException(status_code=400, detail="Invalid folder name.")
    new_dir = parent / safe_name
    new_dir.mkdir(parents=True, exist_ok=True)
    return {"path": str(new_dir.resolve()), "name": safe_name}


@app.get("/api/settings")
def get_settings_api():
    raw = get_all_settings()
    default_drv = _pick_largest_drive()
    tmpl = raw.get("storage_template", "flat")
    if tmpl not in VALID_STORAGE_TEMPLATES:
        tmpl = "flat"
    return {
        "tmdb_api_key_set": bool(raw.get("tmdb_api_key")),
        "tmdb_api_key": raw.get("tmdb_api_key", ""),
        "theme": raw.get("theme", "dark"),
        "default_upload_drive": raw.get("default_upload_drive", default_drv),
        "default_upload_folder": _clean_label(raw.get("default_upload_folder", "iPhone"), "iPhone"),
        "storage_template": tmpl,
        "phone_display_name": _clean_label(raw.get("phone_display_name", ""), ""),
        "pwa_url": raw.get("pwa_url", "luminavault://pair"),
        "autostart": _is_autostart_enabled(),
        "require_api_key": raw.get("require_api_key", "0") == "1",
        "api_pairing_key": raw.get("api_pairing_key", ""),
        "show_timeline_grouping": raw.get("show_timeline_grouping", "1") == "1",
        "show_memories": raw.get("show_memories", "1") == "1",
        "ollama_url": raw.get("ollama_url", ""),
        "ollama_model": raw.get("ollama_model", ""),
        "db_backup_schedule": raw.get("db_backup_schedule", "daily"),
        "db_backup_dir": raw.get("db_backup_dir", str(backup_takeout.get_backup_dir())),
        "last_db_backup_at": raw.get("last_db_backup_at", ""),
        "hw_accel": raw.get("hw_accel", "auto"),
        "data_dir": str(DATA_DIR),
    }


@app.post("/api/settings")
def update_settings_api(req: SettingsUpdateReq, background_tasks: BackgroundTasks):
    if req.tmdb_api_key is not None:
        set_setting("tmdb_api_key", req.tmdb_api_key.strip())
        if req.tmdb_api_key.strip():
            background_tasks.add_task(scanner.reclassify_and_fetch_all_movies)
    if req.theme in ("dark", "light"):
        set_setting("theme", req.theme)
    if req.default_upload_drive is not None:
        set_setting("default_upload_drive", req.default_upload_drive)
    if req.default_upload_folder is not None:
        set_setting("default_upload_folder", _clean_label(req.default_upload_folder, "iPhone"))
    if req.storage_template is not None and req.storage_template in VALID_STORAGE_TEMPLATES:
        set_setting("storage_template", req.storage_template)
    if req.phone_display_name is not None:
        set_setting("phone_display_name", _clean_label(req.phone_display_name, ""))
    if req.pwa_url is not None and req.pwa_url.strip():
        set_setting("pwa_url", req.pwa_url.strip().rstrip("/"))
    if req.autostart is not None:
        _set_autostart_enabled(req.autostart)
    if req.require_api_key is not None:
        set_setting("require_api_key", "1" if req.require_api_key else "0")
    if req.show_timeline_grouping is not None:
        set_setting("show_timeline_grouping", "1" if req.show_timeline_grouping else "0")
    if req.show_memories is not None:
        set_setting("show_memories", "1" if req.show_memories else "0")
    if req.ollama_url is not None:
        set_setting("ollama_url", req.ollama_url.strip())
    if req.ollama_model is not None:
        set_setting("ollama_model", req.ollama_model.strip())
    if req.db_backup_schedule in ("off", "daily", "weekly"):
        set_setting("db_backup_schedule", req.db_backup_schedule)
    if req.db_backup_dir is not None:
        set_setting("db_backup_dir", req.db_backup_dir.strip())
    if req.hw_accel in ("auto", "nvenc", "qsv", "amf", "cpu"):
        set_setting("hw_accel", req.hw_accel)
    return get_settings_api()


# ---------------- Automatic DB Backups & Google Takeout Importer ----------------
@app.get("/api/backups")
def list_backups_api():
    return {
        "backups": backup_takeout.list_db_backups(),
        "backup_dir": str(backup_takeout.get_backup_dir()),
        "schedule": get_setting("db_backup_schedule", "daily"),
        "last_backup_at": get_setting("last_db_backup_at"),
    }


@app.post("/api/backups/create")
def create_backup_api():
    return backup_takeout.create_db_backup_snapshot(reason="manual")


@app.post("/api/import/takeout")
def import_takeout_api(req: TakeoutImportReq):
    try:
        return backup_takeout.import_takeout_or_icloud_folder(req.folder_path, req.label)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------------- Excluded (Adult / Hidden) Folders ----------------
@app.get("/api/excluded-folders")
def list_excluded_folders():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM excluded_folders ORDER BY created_at DESC").fetchall()
    return {"folders": rows_to_dicts(rows)}


@app.post("/api/excluded-folders")
def add_excluded_folder(req: ExcludedFolderReq):
    target = Path(req.path)
    if req.create_if_missing and not target.exists():
        target.mkdir(parents=True, exist_ok=True)
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail="Folder does not exist. Enable 'Create if missing' or select a valid folder.")
    return _exclude_folder_path(target, req.label)


@app.delete("/api/excluded-folders/{folder_id}")
def delete_excluded_folder(folder_id: int):
    with db_session() as conn:
        conn.execute("DELETE FROM excluded_folders WHERE id = ?", (folder_id,))
    return {"deleted": True}


# ---------------- Watched Folders & Scanning ----------------
@app.get("/api/folders")
def list_folders():
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT wf.*,
                   (SELECT COUNT(*) FROM media_items m WHERE m.source_folder_id = wf.id AND m.deleted_at IS NULL) AS item_count
            FROM watched_folders wf
            ORDER BY wf.created_at DESC
            """
        ).fetchall()
    return {"folders": rows_to_dicts(rows)}


@app.post("/api/folders")
def add_folder(req: FolderCreateReq, background_tasks: BackgroundTasks):
    target = Path(req.path).resolve()
    if not target.exists() or not target.is_dir():
        raise HTTPException(status_code=400, detail="Selected folder path does not exist on PC.")

    label = (req.label or target.name or str(target)).strip()
    is_private = 1 if req.folder_type == "private" else 0
    hidden_on_disk = 1 if (is_private and req.hide_on_disk) else 0

    with db_session() as conn:
        existing = conn.execute("SELECT id FROM watched_folders WHERE path = ?", (str(target),)).fetchone()
        if existing:
            folder_id = existing["id"]
        else:
            cur = conn.execute(
                """
                INSERT INTO watched_folders (path, label, folder_type, is_private, hidden_on_disk)
                VALUES (?, ?, ?, ?, ?)
                """,
                (str(target), label, req.folder_type, is_private, hidden_on_disk),
            )
            folder_id = cur.lastrowid

    background_tasks.add_task(scanner.scan_watched_folder, folder_id)
    return {"id": folder_id, "label": label, "status": "scanning_started"}


@app.delete("/api/folders/{folder_id}")
def remove_folder(folder_id: int, remove_media: bool = Query(False)):
    removed_items = 0
    with db_session() as conn:
        if remove_media:
            rows = conn.execute(
                "SELECT id, thumb_path FROM media_items WHERE source_folder_id = ?",
                (folder_id,),
            ).fetchall()
            for r in rows:
                if r["thumb_path"]:
                    Path(r["thumb_path"]).unlink(missing_ok=True)
                removed_items += 1
            conn.execute("DELETE FROM media_items WHERE source_folder_id = ?", (folder_id,))
            conn.execute(
                "DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL)"
            )
        conn.execute("DELETE FROM watched_folders WHERE id = ?", (folder_id,))
    return {"deleted": True, "removed_items": removed_items}


@app.post("/api/folders/{folder_id}/scan")
def trigger_folder_scan(folder_id: int, background_tasks: BackgroundTasks):
    background_tasks.add_task(scanner.scan_watched_folder, folder_id)
    return {"status": "scanning_started"}


@app.post("/api/scan-all")
def trigger_scan_all(background_tasks: BackgroundTasks):
    background_tasks.add_task(scanner.scan_all_watched_folders)
    return {"status": "scan_all_started"}


@app.post("/api/scan-stop")
def stop_scan_api():
    return scanner.request_scan_stop()


# ---------------- Photos, Videos, Memories, Places, Trips, Cleanup, Duplicates, Stacks, Favorites & Albums ----------------
@app.get("/api/sources")
def list_sources():
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT source_label, COUNT(*) as count
            FROM media_items
            WHERE is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL AND is_archived = 0
            GROUP BY source_label
            ORDER BY count DESC
            """
        ).fetchall()
    merged: Dict[str, int] = {}
    for r in rows:
        lbl = _clean_label(r["source_label"], r["source_label"])
        merged[lbl] = merged.get(lbl, 0) + int(r["count"])
    sources = [{"source_label": k, "count": v} for k, v in sorted(merged.items(), key=lambda x: -x[1])]
    return {"sources": sources}


@app.get("/api/memories")
def get_on_this_day_memories(limit: int = Query(30, ge=1, le=100)):
    now = datetime.now()
    mm_dd = now.strftime("%m-%d")
    current_year = str(now.year)
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT * FROM media_items
            WHERE is_private = 0
              AND is_live_companion = 0
              AND deleted_at IS NULL
              AND is_archived = 0
              AND taken_at IS NOT NULL
              AND substr(taken_at, 6, 5) = ?
              AND substr(taken_at, 1, 4) < ?
            ORDER BY taken_at DESC
            LIMIT ?
            """,
            (mm_dd, current_year, limit),
        ).fetchall()
    items = [_format_media_row(dict(r)) for r in rows]
    return {"items": items, "date_label": now.strftime("%B %d")}


@app.get("/api/places")
def get_places_media(limit: int = Query(500, ge=1, le=2000)):
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT * FROM media_items
            WHERE is_private = 0
              AND is_live_companion = 0
              AND deleted_at IS NULL
              AND latitude IS NOT NULL
              AND longitude IS NOT NULL
            ORDER BY COALESCE(taken_at, created_at) DESC
            LIMIT ?
            """,
            (limit,),
        ).fetchall()
    items = [_format_media_row(dict(r)) for r in rows]
    return {"items": items, "total": len(items)}


@app.post("/api/places/geocode")
def backfill_places_geocode(limit: int = Query(40, ge=1, le=200)):
    updated = media_extras.backfill_location_names(limit=limit)
    return {"updated": updated}


@app.get("/api/trips")
def get_trips_api():
    return {"trips": media_extras.build_trip_memories()}


@app.get("/api/year-in-review")
def get_year_in_review_api(year: Optional[int] = Query(None)):
    return media_extras.build_year_in_review(year=year)


@app.get("/api/media/duplicates")
def list_duplicate_media():
    groups = scanner.find_duplicate_media()
    total_reclaimable = sum(g["reclaimable_bytes"] for g in groups)
    return {"groups": groups, "total_reclaimable_bytes": total_reclaimable}


@app.get("/api/media/similar")
def list_similar_media(max_distance: int = Query(8, ge=1, le=18)):
    scanner.backfill_phash_and_blur(limit=250)
    groups = media_extras.find_perceptual_similar_groups(max_distance=max_distance)
    return {"groups": groups}


@app.post("/api/media/stacks/rebuild")
def rebuild_stacks_api():
    count = media_extras.compute_and_assign_stacks()
    return {"stacks_created": count}


@app.post("/api/media/favorite")
def favorite_media_api(req: MediaIdsReq, favorite: bool = Query(True)):
    if not req.ids:
        return {"updated": 0, "favorite": favorite}
    ph_str = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(
            f"UPDATE media_items SET is_favorite = ? WHERE id IN ({ph_str})",
            [1 if favorite else 0] + req.ids,
        )
        updated = cur.rowcount
    return {"updated": updated, "favorite": favorite}


@app.post("/api/media/archive")
def archive_media_api(req: MediaIdsReq, archived: bool = Query(True)):
    updated = media_extras.set_archive_status(req.ids, archived)
    return {"updated": updated, "archived": archived}


@app.post("/api/media/trash")
def trash_media_api(req: MediaIdsReq):
    updated = media_extras.soft_delete_to_trash(req.ids)
    return {"trashed": updated}


@app.post("/api/media/restore")
def restore_media_api(req: MediaIdsReq):
    updated = media_extras.restore_from_trash(req.ids)
    return {"restored": updated}


@app.post("/api/media/trash/empty")
def empty_trash_api():
    with db_session() as conn:
        rows = conn.execute("SELECT id FROM media_items WHERE deleted_at IS NOT NULL").fetchall()
    ids = [r["id"] for r in rows]
    if not ids:
        return {"deleted": 0}
    return delete_media_items(MediaDeleteReq(ids=ids, delete_from_disk=True))


@app.post("/api/media/upload")
async def upload_media_from_pc_browser(
    background_tasks: BackgroundTasks,
    files: List[UploadFile] = File(...),
    folder_name: Optional[str] = Form(None),
):
    default_drv = _pick_largest_drive()
    chosen_drive = str(get_setting("default_upload_drive", default_drv) or default_drv)
    chosen_folder = _clean_label(folder_name or "PC Uploads", "PC Uploads")
    safe_folder = "".join(c for c in chosen_folder if c not in '<>:"/\\|?*').strip() or "PC Uploads"

    base_folder_dir = Path(chosen_drive) / "LuminaVaultBackups" / safe_folder
    base_folder_dir.mkdir(parents=True, exist_ok=True)
    dest_dir = _resolve_upload_dest_dir(base_folder_dir, None)

    uploaded = []
    for f in files:
        orig_name = Path(f.filename or f"upload_{uuid.uuid4().hex[:6]}.jpg").name
        orig_name = "".join(c for c in orig_name if c not in '<>:"/\\|?*').strip() or f"upload_{uuid.uuid4().hex[:6]}.jpg"
        dest_path = dest_dir / orig_name
        if dest_path.exists():
            dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"
        raw = await f.read()
        if not raw:
            continue
        dest_path.write_bytes(raw)
        res = _finalize_uploaded_file(dest_path, base_folder_dir, safe_folder, "PC Browser", None, background_tasks)
        uploaded.append(res)

    return {"uploaded": len(uploaded), "items": uploaded, "destination": str(dest_dir)}


@app.post("/api/media/download-zip")
def download_media_zip(req: MediaIdsReq):
    if not req.ids:
        raise HTTPException(status_code=400, detail="No media IDs provided.")
    ph_str = ",".join("?" * len(req.ids))
    with db_session() as conn:
        rows = conn.execute(
            f"SELECT filename, current_path FROM media_items WHERE id IN ({ph_str}) AND is_private = 0",
            req.ids,
        ).fetchall()

    buf = io.BytesIO()
    used_names: Dict[str, int] = {}
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for r in rows:
            p = Path(r["current_path"])
            if not p.exists():
                continue
            name = r["filename"] or p.name
            if name in used_names:
                used_names[name] += 1
                stem, ext = os.path.splitext(name)
                name = f"{stem}_{used_names[name]}{ext}"
            else:
                used_names[name] = 0
            zf.write(str(p), arcname=name)

    buf.seek(0)
    return StreamingResponse(
        buf,
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="LuminaVault_Export.zip"'},
    )


@app.post("/api/media/bulk-metadata")
def bulk_metadata_api(req: BulkMetadataReq):
    if not req.ids:
        return {"updated": 0}
    loc = req.location_name
    if not loc and req.latitude is not None and req.longitude is not None:
        loc = media_extras.reverse_geocode_coords(req.latitude, req.longitude)

    ph_str = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(
            f"""
            UPDATE media_items
            SET taken_at = COALESCE(?, taken_at),
                latitude = COALESCE(?, latitude),
                longitude = COALESCE(?, longitude),
                location_name = COALESCE(?, location_name)
            WHERE id IN ({ph_str})
            """,
            [req.taken_at, req.latitude, req.longitude, loc] + req.ids,
        )
        return {"updated": cur.rowcount}


@app.post("/api/media/{media_id}/edit")
def save_photo_edit_api(media_id: int, req: PhotoEditReq):
    with db_session() as conn:
        conn.execute(
            "UPDATE media_items SET edit_params_json = ? WHERE id = ?",
            (json.dumps(req.model_dump()), media_id),
        )
    return {"saved": True, "edited_file_url": f"/api/media/{media_id}/edited"}


@app.get("/api/media/{media_id}/edited")
def stream_edited_photo_api(media_id: int):
    with db_session() as conn:
        row = conn.execute(
            "SELECT current_path, edit_params_json, is_private FROM media_items WHERE id = ?",
            (media_id,),
        ).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Media not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="File not found on disk.")
    if not row["edit_params_json"]:
        return _serve_media_file(path, web_friendly=True)
    params = json.loads(row["edit_params_json"])
    img_bytes = media_extras.render_edited_image_bytes(path, params)
    return Response(content=img_bytes, media_type="image/jpeg", headers={"Cache-Control": "no-store"})


@app.get("/api/media/cleanup-categories")
def list_cleanup_categories(
    category: str = Query("screenshots"),
    limit: int = Query(250, ge=1, le=600),
):
    with db_session() as conn:
        base_filter = "is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL"
        screenshots_where = f"""
            {base_filter} AND (
                lower(filename) LIKE '%screenshot%'
                OR lower(filename) LIKE '%screen_shot%'
                OR lower(filename) LIKE '%screen shot%'
                OR lower(original_path) LIKE '%screenshot%'
                OR lower(filename) LIKE 'img_%.png'
            )
        """
        low_res_where = f"""
            {base_filter} AND media_type = 'photo' AND (
                (width > 0 AND height > 0 AND (width < 480 OR height < 480 OR (width * height) < 300000))
                OR (file_size > 0 AND file_size < 45000)
            )
        """
        blurry_where = f"""
            {base_filter} AND media_type = 'photo' AND blur_score IS NOT NULL AND blur_score < 28.0
        """

        screenshots_count = conn.execute(f"SELECT COUNT(*) FROM media_items WHERE {screenshots_where}").fetchone()[0]
        low_res_count = conn.execute(f"SELECT COUNT(*) FROM media_items WHERE {low_res_where}").fetchone()[0]
        blurry_count = conn.execute(f"SELECT COUNT(*) FROM media_items WHERE {blurry_where}").fetchone()[0]

        all_non_private = conn.execute(
            f"""
            SELECT * FROM media_items
            WHERE {base_filter}
            ORDER BY COALESCE(taken_at, created_at) DESC
            """
        ).fetchall()

        damaged_rows = []
        for mr in all_non_private:
            cur_path = mr["current_path"]
            missing_on_disk = not cur_path or not Path(cur_path).exists()
            missing_thumb = not mr["thumb_path"] or not Path(mr["thumb_path"]).exists()
            bad_dims = mr["media_type"] == "photo" and ((mr["width"] or 0) <= 0 or (mr["height"] or 0) <= 0)
            if missing_on_disk or (mr["file_size"] or 0) <= 0 or missing_thumb or bad_dims:
                damaged_rows.append(mr)

        damaged_count = len(damaged_rows)

        face_rows = conn.execute(
            """
            SELECT f.media_id, f.bbox_json
            FROM faces f
            JOIN media_items m ON m.id = f.media_id
            WHERE m.is_private = 0 AND m.is_live_companion = 0 AND m.deleted_at IS NULL
            ORDER BY f.media_id DESC
            """
        ).fetchall()

        bad_face_media_ids: List[int] = []
        seen_face_media = set()
        for fr in face_rows:
            mid = fr["media_id"]
            if mid in seen_face_media:
                continue
            try:
                box = json.loads(fr["bbox_json"])
                if len(box) >= 4:
                    x1, y1, x2, y2 = [float(v) for v in box[:4]]
                    fw = max(0.0, x2 - x1)
                    fh = max(0.0, y2 - y1)
                    ratio = (fw / fh) if fh > 0 else 99.0
                    is_tiny = fw < 44 or fh < 44
                    is_skewed = ratio > 2.1 or ratio < 0.45
                    is_edge_clipped = (x1 <= 2 or y1 <= 2) and (fw < 80 or fh < 80)
                    if is_tiny or is_skewed or is_edge_clipped:
                        seen_face_media.add(mid)
                        bad_face_media_ids.append(mid)
            except Exception:
                continue

        bad_faces_count = len(bad_face_media_ids)

        selected_rows = []
        if category == "screenshots":
            selected_rows = conn.execute(
                f"SELECT * FROM media_items WHERE {screenshots_where} ORDER BY COALESCE(taken_at, created_at) DESC LIMIT ?",
                (limit,),
            ).fetchall()
        elif category == "low_res":
            selected_rows = conn.execute(
                f"SELECT * FROM media_items WHERE {low_res_where} ORDER BY file_size ASC LIMIT ?",
                (limit,),
            ).fetchall()
        elif category == "blurry":
            selected_rows = conn.execute(
                f"SELECT * FROM media_items WHERE {blurry_where} ORDER BY blur_score ASC LIMIT ?",
                (limit,),
            ).fetchall()
        elif category == "damaged":
            selected_rows = damaged_rows[:limit]
        elif category == "bad_faces":
            target_ids = bad_face_media_ids[:limit]
            if target_ids:
                placeholders = ",".join("?" * len(target_ids))
                selected_rows = conn.execute(
                    f"SELECT * FROM media_items WHERE id IN ({placeholders}) ORDER BY COALESCE(taken_at, created_at) DESC",
                    target_ids,
                ).fetchall()

    return {
        "counts": {
            "screenshots": screenshots_count,
            "low_res": low_res_count,
            "blurry": blurry_count,
            "damaged": damaged_count,
            "bad_faces": bad_faces_count,
        },
        "category": category,
        "items": [_format_media_row(dict(r)) for r in selected_rows],
    }


@app.get("/api/media")
def list_media(
    media_type: str = Query("all"),
    source_label: Optional[str] = Query(None),
    person_id: Optional[int] = Query(None),
    q: Optional[str] = Query(None),
    semantic: bool = Query(False),
    sort: str = Query("newest"),
    view: str = Query("library"),
    stack_id: Optional[str] = Query(None),
    media_ids: Optional[str] = Query(None),
    profile_id: Optional[int] = Query(None),
    limit: int = Query(120, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    if q and semantic:
        matches = ai_engine.semantic_search(q, include_private=False, limit=limit)
        if not matches:
            return {"items": [], "total": 0, "mode": "semantic"}
        ordered_ids = [m[0] for m in matches]
        score_map = {m[0]: m[1] for m in matches}
        placeholders = ",".join("?" * len(ordered_ids))
        with db_session() as conn:
            rows = conn.execute(
                f"SELECT * FROM media_items WHERE id IN ({placeholders}) AND is_private = 0 AND is_live_companion = 0 AND deleted_at IS NULL",
                ordered_ids,
            ).fetchall()
        row_map = {r["id"]: dict(r) for r in rows}
        items = []
        for mid in ordered_ids:
            if mid in row_map:
                formatted = _format_media_row(row_map[mid])
                formatted["score"] = round(score_map[mid], 3)
                items.append(formatted)
        return {"items": items, "total": len(items), "mode": "semantic"}

    clauses = ["m.is_private = 0", "m.is_live_companion = 0"]
    if view == "trash":
        clauses.append("m.deleted_at IS NOT NULL")
    elif view == "archive":
        clauses.append("m.deleted_at IS NULL")
        clauses.append("m.is_archived = 1")
    elif view == "favorites":
        clauses.append("m.deleted_at IS NULL")
        clauses.append("m.is_archived = 0")
        clauses.append("m.is_favorite = 1")
    else:
        clauses.append("m.deleted_at IS NULL")
        clauses.append("m.is_archived = 0")

    params: List[Any] = []
    join_sql = ""

    if media_ids:
        parsed_ids = [int(x) for x in media_ids.split(",") if x.strip().isdigit()]
        if parsed_ids:
            ph = ",".join("?" * len(parsed_ids))
            clauses.append(f"m.id IN ({ph})")
            params.extend(parsed_ids)

    if media_type in ("photo", "video"):
        clauses.append("m.media_type = ?")
        params.append(media_type)
    if source_label and source_label != "All":
        clean_src = _clean_label(source_label, source_label)
        clauses.append("m.source_label = ?")
        params.append(clean_src)
    if person_id is not None:
        join_sql = "JOIN faces f ON f.media_id = m.id"
        clauses.append("f.person_id = ?")
        params.append(person_id)
    if stack_id:
        clauses.append("m.stack_id = ?")
        params.append(stack_id)
    if q:
        clauses.append("(m.filename LIKE ? OR m.source_label LIKE ? OR m.camera_model LIKE ? OR m.location_name LIKE ? OR m.ai_caption LIKE ? OR m.ocr_text LIKE ?)")
        like = f"%{q.strip()}%"
        params.extend([like, like, like, like, like, like])

    if profile_id and profile_id > 1:
        with db_session() as conn:
            prof = conn.execute(
                "SELECT partner_share_person_ids FROM user_profiles WHERE id = ?",
                (profile_id,),
            ).fetchone()
        if prof and prof["partner_share_person_ids"]:
            try:
                shared_pids = [int(x) for x in json.loads(prof["partner_share_person_ids"])]
            except Exception:
                shared_pids = []
            if shared_pids:
                ph_pids = ",".join("?" * len(shared_pids))
                clauses.append(
                    f"(m.profile_id = ? OR m.id IN (SELECT media_id FROM faces WHERE person_id IN ({ph_pids})))"
                )
                params.append(profile_id)
                params.extend(shared_pids)

    order_map = {
        "newest": "COALESCE(m.taken_at, m.created_at) DESC, m.id DESC",
        "oldest": "COALESCE(m.taken_at, m.created_at) ASC, m.id ASC",
        "largest": "m.file_size DESC, m.id DESC",
        "smallest": "m.file_size ASC, m.id ASC",
    }
    order_sql = "m.created_at DESC, m.id DESC" if view == "recent" else order_map.get(sort, order_map["newest"])

    where_sql = " AND ".join(clauses)
    with db_session() as conn:
        total = conn.execute(
            f"SELECT COUNT(DISTINCT m.id) FROM media_items m {join_sql} WHERE {where_sql}",
            params,
        ).fetchone()[0]
        rows = conn.execute(
            f"""
            SELECT DISTINCT m.*
            FROM media_items m
            {join_sql}
            WHERE {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            params + [limit, offset],
        ).fetchall()

    return {
        "items": [_format_media_row(dict(r)) for r in rows],
        "total": total,
        "mode": "filter",
    }


@app.post("/api/media/{media_id}/reveal")
def reveal_media_in_explorer(media_id: int):
    with db_session() as conn:
        row = conn.execute("SELECT current_path FROM media_items WHERE id = ?", (media_id,)).fetchone()
    if not row or not row["current_path"]:
        raise HTTPException(status_code=404, detail="Media item not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="File no longer exists at that path on disk.")
    if os.name == "nt":
        subprocess.Popen(["explorer", "/select,", str(path)])
    return {"opened": True, "path": str(path)}


@app.post("/api/media/delete")
def delete_media_items(req: MediaDeleteReq):
    if not req.ids:
        return {"deleted": 0}

    deleted = 0
    affected_sources = set()
    chunk_size = 400
    with db_session() as conn:
        for i in range(0, len(req.ids), chunk_size):
            batch_ids = req.ids[i : i + chunk_size]
            placeholders = ",".join("?" * len(batch_ids))
            rows = conn.execute(
                f"""
                SELECT id, filename, file_size, file_hash, current_path,
                       thumb_path, live_video_path, source_label, is_live_companion
                FROM media_items
                WHERE id IN ({placeholders})
                """,
                batch_ids,
            ).fetchall()

            face_rows = conn.execute(
                f"SELECT crop_path FROM faces WHERE media_id IN ({placeholders})",
                batch_ids,
            ).fetchall()

            for r in rows:
                if r["source_label"] and r["is_live_companion"] == 0:
                    affected_sources.add(r["source_label"])
                if r["thumb_path"]:
                    Path(r["thumb_path"]).unlink(missing_ok=True)
                if req.delete_from_disk and r["current_path"]:
                    Path(r["current_path"]).unlink(missing_ok=True)
                    if r["live_video_path"]:
                        Path(r["live_video_path"]).unlink(missing_ok=True)
                    if r["file_hash"]:
                        conn.execute("DELETE FROM sync_history WHERE file_hash = ?", (r["file_hash"],))
                        conn.execute("DELETE FROM sync_aliases WHERE file_hash = ?", (r["file_hash"],))
                    conn.execute(
                        "DELETE FROM sync_history WHERE filename = ? AND file_size = ?",
                        (r["filename"], r["file_size"]),
                    )
                    conn.execute("DELETE FROM sync_aliases WHERE filename = ?", (r["filename"],))
                deleted += 1

            for fr in face_rows:
                if fr["crop_path"]:
                    Path(fr["crop_path"]).unlink(missing_ok=True)

            conn.execute(f"DELETE FROM media_items WHERE id IN ({placeholders})", batch_ids)

        conn.execute(
            "DELETE FROM people WHERE id NOT IN (SELECT DISTINCT person_id FROM faces WHERE person_id IS NOT NULL)"
        )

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
                if req.delete_from_disk and p_total > 0:
                    new_pending = max(0, p_total - new_synced)
                    conn.execute(
                        """
                        UPDATE phone_sync_state
                        SET synced_count = ?, pending_count = ?, reported_at = datetime('now')
                        WHERE device_name = ?
                        """,
                        (new_synced, new_pending, ps["device_name"]),
                    )
                else:
                    conn.execute(
                        """
                        UPDATE phone_sync_state
                        SET synced_count = ?, reported_at = datetime('now')
                        WHERE device_name = ?
                        """,
                        (new_synced, ps["device_name"]),
                    )

    return {"deleted": deleted, "deleted_from_disk": req.delete_from_disk}


@app.api_route("/api/media/{media_id}/file", methods=["GET", "HEAD"])
def stream_public_media(
    request: Request,
    media_id: int,
    web: bool = Query(False),
    transcode: bool = Query(False),
    download: bool = Query(False),
    t: float = Query(0.0, ge=0.0),
):
    with db_session() as conn:
        row = conn.execute(
            "SELECT current_path, is_private, media_type FROM media_items WHERE id = ?", (media_id,)
        ).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Media not available.")
    path = Path(row["current_path"])
    if transcode and row["media_type"] == "video":
        if not path.exists():
            raise HTTPException(status_code=404, detail="Media file not found on disk.")
        return _transcode_video_stream(path, t=t)
    return _serve_media_file(path, web_friendly=web, request=request, download=download)


@app.post("/api/media/{media_id}/hls")
def start_public_media_hls(media_id: int, t: float = Query(0.0, ge=0.0)):
    with db_session() as conn:
        row = conn.execute(
            "SELECT current_path, is_private, media_type FROM media_items WHERE id = ?", (media_id,)
        ).fetchone()
    if not row or row["is_private"] == 1 or row["media_type"] != "video":
        raise HTTPException(status_code=404, detail="Video not available.")
    return _start_hls_session(Path(row["current_path"]), start_at=t)


@app.api_route("/api/media/{media_id}/live", methods=["GET", "HEAD"])
def stream_live_photo_video(request: Request, media_id: int):
    with db_session() as conn:
        row = conn.execute(
            "SELECT live_video_path, is_private FROM media_items WHERE id = ?", (media_id,)
        ).fetchone()
    if not row or row["is_private"] == 1 or not row["live_video_path"]:
        raise HTTPException(status_code=404, detail="Live photo clip not found.")
    return _serve_media_file(Path(row["live_video_path"]), web_friendly=False, request=request)


# ---------------- Virtual & Smart Albums ----------------
@app.get("/api/albums")
def list_albums_api():
    return {"albums": media_extras.list_albums()}


@app.post("/api/albums")
def create_album_api(req: AlbumCreateReq):
    if not req.name.strip():
        raise HTTPException(status_code=400, detail="Album name is required.")
    return media_extras.create_album(req.name, req.description, req.is_smart, req.rules)


@app.get("/api/albums/{album_id}/media")
def get_album_media_api(album_id: int, limit: int = Query(300, ge=1, le=600)):
    res = media_extras.get_album_media_rows(album_id, limit=limit)
    if not res:
        raise HTTPException(status_code=404, detail="Album not found.")
    album, rows = res
    return {"album": album, "items": [_format_media_row(r) for r in rows]}


@app.post("/api/albums/{album_id}/items")
def add_album_items_api(album_id: int, req: AlbumItemsReq):
    with db_session() as conn:
        for mid in req.media_ids:
            conn.execute("INSERT OR IGNORE INTO album_items (album_id, media_id) VALUES (?, ?)", (album_id, mid))
    return {"added": len(req.media_ids)}


@app.delete("/api/albums/{album_id}")
def delete_album_api(album_id: int):
    with db_session() as conn:
        conn.execute("DELETE FROM albums WHERE id = ?", (album_id,))
    return {"deleted": True}


# ---------------- People ----------------
@app.get("/api/people")
def list_people():
    with db_session() as conn:
        rows = conn.execute(
            """
            SELECT p.id, p.name, p.is_named,
                   COUNT(DISTINCT f.media_id) AS photo_count,
                   fc.crop_path AS cover_crop_path
            FROM people p
            JOIN faces f ON f.person_id = p.id
            JOIN media_items m ON m.id = f.media_id AND m.is_private = 0 AND m.deleted_at IS NULL
            LEFT JOIN faces fc ON fc.id = p.cover_face_id
            GROUP BY p.id
            ORDER BY p.is_named DESC, photo_count DESC
            """
        ).fetchall()

    people = []
    for r in rows:
        crop = Path(r["cover_crop_path"]).name if r["cover_crop_path"] else None
        people.append(
            {
                "id": r["id"],
                "name": r["name"],
                "is_named": bool(r["is_named"]),
                "photo_count": r["photo_count"],
                "avatar_url": f"/faces/{crop}" if crop else None,
            }
        )
    return {"people": people}


@app.patch("/api/people/{person_id}")
def rename_person(person_id: int, req: PersonRenameReq):
    clean = req.name.strip()
    if not clean:
        raise HTTPException(status_code=400, detail="Name cannot be empty.")
    with db_session() as conn:
        conn.execute("UPDATE people SET name = ?, is_named = 1 WHERE id = ?", (clean, person_id))
    return {"id": person_id, "name": clean}


@app.patch("/api/people/{person_id}/cover")
def set_person_cover_api(person_id: int, req: PersonCoverReq):
    with db_session() as conn:
        face = conn.execute(
            "SELECT id FROM faces WHERE person_id = ? AND media_id = ? LIMIT 1",
            (person_id, req.media_id),
        ).fetchone()
        if not face:
            raise HTTPException(status_code=404, detail="Face not found in this photo for this person.")
        conn.execute("UPDATE people SET cover_face_id = ? WHERE id = ?", (face["id"], person_id))
    return {"updated": True}


@app.post("/api/people/{person_id}/tag-face")
def manual_tag_face_api(person_id: int, req: ManualFaceTagReq):
    with db_session() as conn:
        media = conn.execute("SELECT thumb_path FROM media_items WHERE id = ?", (req.media_id,)).fetchone()
        if not media:
            raise HTTPException(status_code=404, detail="Media not found.")
        bbox = json.dumps(req.bbox or [0, 0, 100, 100])
        conn.execute(
            "INSERT INTO faces (media_id, person_id, bbox_json, embedding, crop_path) VALUES (?, ?, ?, ?, ?)",
            (req.media_id, person_id, bbox, b"\x00" * 512 * 4, media["thumb_path"] or ""),
        )
    return {"tagged": True}


@app.post("/api/people/merge")
def merge_people(req: PersonMergeReq):
    if req.source_id == req.target_id:
        raise HTTPException(status_code=400, detail="Choose two different people to merge.")
    with db_session() as conn:
        conn.execute("UPDATE faces SET person_id = ? WHERE person_id = ?", (req.target_id, req.source_id))
        conn.execute("DELETE FROM people WHERE id = ?", (req.source_id,))
    return {"merged": True, "target_id": req.target_id}


class PeopleRemoveReq(BaseModel):
    ids: List[int]


@app.post("/api/people/remove-clusters")
def remove_people_clusters(req: PeopleRemoveReq):
    ids = [int(i) for i in req.ids if i]
    if not ids:
        return {"removed": 0}
    placeholders = ",".join("?" for _ in ids)
    with db_session() as conn:
        conn.execute(f"DELETE FROM faces WHERE person_id IN ({placeholders})", ids)
        conn.execute(f"DELETE FROM people WHERE id IN ({placeholders})", ids)
    return {"removed": len(ids)}


@app.post("/api/people/{person_id}/delete-media")
def delete_person_media(person_id: int, delete_from_disk: bool = Query(False)):
    with db_session() as conn:
        rows = conn.execute(
            "SELECT DISTINCT media_id FROM faces WHERE person_id = ?",
            (person_id,),
        ).fetchall()
    ids = [r["media_id"] for r in rows]
    if not ids:
        return {"deleted": 0}
    return delete_media_items(MediaDeleteReq(ids=ids, delete_from_disk=delete_from_disk))


# ---------------- Automation Workflows ----------------
@app.get("/api/workflows")
def list_workflows_api():
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM automation_rules ORDER BY id DESC").fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["enabled"] = bool(d["enabled"])
        d["condition"] = json.loads(d.pop("condition_json") or "{}")
        d["action"] = json.loads(d.pop("action_json") or "{}")
        out.append(d)
    return {"workflows": out}


@app.post("/api/workflows")
def create_workflow_api(req: WorkflowCreateReq):
    with db_session() as conn:
        cur = conn.execute(
            "INSERT INTO automation_rules (name, trigger_type, condition_json, action_json) VALUES (?, ?, ?, ?)",
            (req.name.strip() or "Rule", req.trigger_type, json.dumps(req.condition), json.dumps(req.action)),
        )
        return {"id": cur.lastrowid}


@app.delete("/api/workflows/{rule_id}")
def delete_workflow_api(rule_id: int):
    with db_session() as conn:
        conn.execute("DELETE FROM automation_rules WHERE id = ?", (rule_id,))
    return {"deleted": True}


# ---------------- Temporary Share Links & Photo Requests ----------------
@app.get("/api/shares")
def list_shares_api():
    with db_session() as conn:
        rows = conn.execute("SELECT id, token, title, album_id, expires_at, is_photo_request, target_folder, upload_count, created_at FROM share_links ORDER BY id DESC").fetchall()
    return {"shares": rows_to_dicts(rows)}


@app.post("/api/shares")
def create_share_api(req: ShareCreateReq):
    return media_extras.create_share_link(
        title=req.title,
        album_id=req.album_id,
        media_ids=req.media_ids,
        password=req.password,
        expires_hours=req.expires_hours,
        is_photo_request=req.is_photo_request,
        target_folder=req.target_folder,
    )


@app.delete("/api/shares/{share_id}")
def delete_share_api(share_id: int):
    with db_session() as conn:
        conn.execute("DELETE FROM share_links WHERE id = ?", (share_id,))
    return {"deleted": True}


@app.get("/api/share/{token}")
def access_share_api(token: str, request: Request, password: Optional[str] = Query(None)):
    rkey = _rate_key(request, "share-access")
    _rate_check(rkey)
    try:
        res = media_extras.verify_share_access(token, password)
    except ValueError as exc:
        if "password" in str(exc).lower():
            _rate_fail(rkey)
        raise HTTPException(status_code=403, detail=str(exc))

    if not res.get("locked"):
        _rate_ok(rkey)

    if res.get("locked"):
        return res

    link = res["link"]
    items = []
    if link.get("album_id"):
        alb_res = media_extras.get_album_media_rows(link["album_id"])
        if alb_res:
            items = [_format_media_row(r) for r in alb_res[1]]
    else:
        mids = json.loads(link.get("media_ids_json") or "[]")
        if mids:
            ph_str = ",".join("?" * len(mids))
            with db_session() as conn:
                rows = conn.execute(f"SELECT * FROM media_items WHERE id IN ({ph_str}) AND is_private = 0 AND deleted_at IS NULL", mids).fetchall()
            items = [_format_media_row(dict(r)) for r in rows]

    return {
        "locked": False,
        "title": link["title"],
        "is_photo_request": bool(link["is_photo_request"]),
        "upload_count": link["upload_count"],
        "items": items,
    }


_SHARE_UPLOAD_EXTS = {
    ".jpg", ".jpeg", ".png", ".heic", ".heif", ".webp", ".gif", ".bmp", ".tif", ".tiff",
    ".mp4", ".mov", ".m4v", ".webm",
}


@app.post("/api/share/{token}/upload")
async def upload_to_photo_request(
    token: str,
    request: Request,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    password: Optional[str] = Form(None),
):
    rkey = _rate_key(request, "share-upload")
    _rate_check(rkey)
    try:
        res = media_extras.verify_share_access(token, password)
    except ValueError as exc:
        if "password" in str(exc).lower():
            _rate_fail(rkey)
        raise HTTPException(status_code=403, detail=str(exc))
    if res.get("locked"):
        raise HTTPException(status_code=401, detail="Password required.")
    _rate_ok(rkey)
    link = res["link"]
    if not link.get("is_photo_request"):
        raise HTTPException(status_code=400, detail="This link does not accept uploads.")

    default_drv = get_setting("default_upload_drive", _pick_largest_drive()) or _pick_largest_drive()
    folder_name = link.get("target_folder") or f"Guest_{link['title'][:20]}"
    safe_folder = "".join(c for c in folder_name if c not in '<>:"/\\|?*').strip() or "GuestUploads"
    dest_dir = Path(default_drv) / "LuminaVaultBackups" / safe_folder
    dest_dir.mkdir(parents=True, exist_ok=True)

    orig_name = Path(file.filename or f"guest_{uuid.uuid4().hex[:6]}.jpg").name
    if Path(orig_name).suffix.lower() not in _SHARE_UPLOAD_EXTS:
        raise HTTPException(status_code=400, detail="Unsupported file type.")
    dest_path = dest_dir / orig_name
    if dest_path.exists():
        dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"

    try:
        max_mb = int(get_setting("share_upload_max_mb", "1024") or 1024)
    except Exception:
        max_mb = 1024
    max_bytes = max(1, max_mb) * 1024 * 1024

    # Stream to disk in 1 MB chunks instead of buffering the whole file in RAM.
    total = 0
    try:
        with open(dest_path, "wb") as fh:
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_bytes:
                    raise HTTPException(status_code=413, detail=f"File exceeds the {max_mb} MB limit.")
                fh.write(chunk)
        if total == 0:
            raise HTTPException(status_code=400, detail="Empty upload.")
    except HTTPException:
        dest_path.unlink(missing_ok=True)
        raise
    except Exception:
        dest_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail="Upload failed while saving the file.")

    _finalize_uploaded_file(dest_path, dest_dir, safe_folder, "Guest Share", None, background_tasks)
    with db_session() as conn:
        conn.execute("UPDATE share_links SET upload_count = upload_count + 1 WHERE token = ?", (token,))
    return {"uploaded": True, "filename": dest_path.name}


# ---------------- Multi-User Family Profiles ----------------
@app.get("/api/profiles")
def list_profiles_api():
    return {"profiles": media_extras.list_profiles()}


@app.post("/api/profiles")
def create_profile_api(req: ProfileCreateReq):
    with db_session() as conn:
        cur = conn.execute(
            "INSERT INTO user_profiles (name, avatar_color, partner_share_person_ids) VALUES (?, ?, ?)",
            (req.name.strip() or "Family Member", req.avatar_color, json.dumps(req.partner_share_person_ids or [])),
        )
        return {"id": cur.lastrowid}


@app.delete("/api/profiles/{profile_id}")
def delete_profile_api(profile_id: int):
    if profile_id == 1:
        raise HTTPException(status_code=400, detail="Cannot delete primary Owner profile.")
    with db_session() as conn:
        conn.execute("DELETE FROM user_profiles WHERE id = ?", (profile_id,))
    return {"deleted": True}


# ---------------- AI Control ----------------
@app.get("/api/ai/status")
def get_ai_status_api():
    with db_session() as conn:
        pending = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE ai_processed = 0 AND is_live_companion = 0 AND deleted_at IS NULL"
        ).fetchone()[0]
    status = ai_engine.get_ai_status()
    status["pending_queue"] = pending
    return status


@app.post("/api/ai/run")
def run_ai_api(background_tasks: BackgroundTasks, batch: int = Query(100), continuous: bool = Query(True)):
    ai_engine.set_ai_paused(False)
    background_tasks.add_task(ai_engine.run_ai_pipeline, batch, continuous)
    return {"status": "ai_started"}


@app.post("/api/ai/pause")
def pause_ai_api():
    ai_engine.set_ai_paused(True)
    return {"status": "pausing"}


@app.post("/api/ai/recluster")
def recluster_people_api():
    groups = ai_engine.recluster_faces()
    return {"groups_created": groups}


# ---------------- Documents Library & Backup ----------------
@app.get("/api/documents/status")
def get_documents_status_api():
    with db_session() as conn:
        total = conn.execute("SELECT COUNT(*) FROM documents WHERE deleted_at IS NULL AND is_archived = 0").fetchone()[0]
        by_cat = conn.execute(
            """
            SELECT doc_category, COUNT(*) AS cnt, COALESCE(SUM(file_size), 0) AS bytes
            FROM documents WHERE deleted_at IS NULL AND is_archived = 0
            GROUP BY doc_category
            """
        ).fetchall()
    st = documents_manager.get_doc_scan_status()
    st["total"] = total
    st["categories"] = {r["doc_category"]: {"count": r["cnt"], "bytes": r["bytes"]} for r in by_cat}
    return st


@app.get("/api/documents/config")
def get_document_config():
    default_drv = _pick_largest_drive()
    drive = get_setting("doc_upload_drive", get_setting("default_upload_drive", default_drv)) or default_drv
    folder_name = _clean_label(get_setting("doc_upload_folder", "iPhone Documents"), "iPhone Documents")
    dest = str(Path(drive) / "LuminaVaultBackups" / folder_name)
    excluded_exts = sorted(documents_manager.get_excluded_doc_extensions())
    enabled_cats_raw = get_setting("doc_enabled_categories", "")
    try:
        enabled_cats = json.loads(enabled_cats_raw) if enabled_cats_raw else []
    except Exception:
        enabled_cats = []
    return {
        "drive": drive,
        "folder_name": folder_name,
        "destination": dest,
        "excluded_extensions": excluded_exts,
        "enabled_categories": enabled_cats,
    }


@app.post("/api/documents/config")
def save_document_config(req: DocConfigReq):
    drv = (req.drive or "").strip()
    if len(drv) == 2 and drv[1] == ":":
        drv = drv + "\\"
    if not drv or not Path(drv).exists():
        raise HTTPException(status_code=400, detail="Selected drive does not exist on PC.")
    clean_folder = _clean_label(req.folder_name, "iPhone Documents")
    safe_folder = "".join(c for c in clean_folder if c not in '<>:"/\\|?*').strip() or "iPhone Documents"
    set_setting("doc_upload_drive", drv)
    set_setting("doc_upload_folder", safe_folder)
    if req.excluded_extensions is not None:
        cleaned_exts = sorted({str(x).lower().lstrip(".") for x in req.excluded_extensions if str(x).strip()})
        set_setting("doc_excluded_extensions", json.dumps(cleaned_exts))
    if req.enabled_categories is not None:
        cleaned_cats = [str(c).lower().strip() for c in req.enabled_categories if str(c).strip()]
        set_setting("doc_enabled_categories", json.dumps(cleaned_cats))
    return get_document_config()


@app.get("/api/documents/sources")
def list_document_sources():
    doc_folder = _clean_label(get_setting("doc_upload_folder", "iPhone Documents"), "iPhone Documents")
    with db_session() as conn:
        drive_rows = conn.execute(
            """
            SELECT UPPER(drive_root) AS drive_root, COUNT(*) AS count
            FROM documents
            WHERE deleted_at IS NULL AND is_archived = 0
            GROUP BY UPPER(drive_root)
            ORDER BY count DESC
            """
        ).fetchall()
        path_rows = conn.execute(
            """
            SELECT current_path, source_label
            FROM documents
            WHERE deleted_at IS NULL AND is_archived = 0
            """
        ).fetchall()

    # Only expose clean top-level sources: LuminaVaultBackups/<folder>, Phone Uploads, and Drives (C:\, D:\)
    backup_counts: Dict[str, int] = {}
    for r in path_rows:
        p = str(r["current_path"] or "")
        lbl = _clean_label(r["source_label"] or "", "")
        parts = Path(p).parts
        matched_backup = None
        for idx, part in enumerate(parts):
            if part.lower() == "luminavaultbackups" and idx + 1 < len(parts) - 1:
                matched_backup = parts[idx + 1]
                break
        if matched_backup:
            backup_counts[matched_backup] = backup_counts.get(matched_backup, 0) + 1
        elif lbl == "Phone Uploads" or (doc_folder and lbl == doc_folder):
            backup_counts[lbl] = backup_counts.get(lbl, 0) + 1

    sources: List[Dict[str, Any]] = []
    for k, v in sorted(backup_counts.items(), key=lambda x: -x[1]):
        sources.append({"source_label": k, "count": v})
    for r in drive_rows:
        drv = r["drive_root"]
        if drv:
            sources.append({"source_label": f"Drive {drv[0]}", "count": r["count"]})

    return {
        "sources": sources,
        "drives": [{"drive_root": r["drive_root"], "count": r["count"]} for r in drive_rows if r["drive_root"]],
    }


@app.get("/api/documents/duplicates")
def list_duplicate_documents():
    groups = documents_manager.find_duplicate_documents()
    total_reclaimable = sum(g["reclaimable_bytes"] for g in groups)
    return {"groups": groups, "total_reclaimable_bytes": total_reclaimable}


@app.post("/api/documents/scour")
def scour_documents_api(background_tasks: BackgroundTasks, req: Optional[DocScourReq] = None):
    if documents_manager.get_doc_scan_status().get("scanning"):
        return {"status": "already_scanning"}
    targets = (req.paths or req.drives) if req else None
    background_tasks.add_task(documents_manager.scour_pc_for_documents, targets)
    return {"status": "document_scour_started"}


@app.post("/api/documents/scour/stop")
def stop_scour_documents_api():
    st = documents_manager.request_doc_scan_stop()
    return {"status": "stopping", **st}


@app.get("/api/documents")
def list_documents_api(
    category: str = Query("all"),
    source_label: Optional[str] = Query(None),
    drive_root: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    sort: str = Query("newest"),
    view: str = Query("library"),
    limit: int = Query(150, ge=1, le=500),
    offset: int = Query(0, ge=0),
):
    clauses = []
    params: List[Any] = []
    if view == "trash":
        clauses.append("deleted_at IS NOT NULL")
    elif view == "archive":
        clauses.append("deleted_at IS NULL")
        clauses.append("is_archived = 1")
    elif view == "favorites":
        clauses.append("deleted_at IS NULL")
        clauses.append("is_archived = 0")
        clauses.append("is_favorite = 1")
    elif view == "phone":
        doc_folder = _clean_label(get_setting("doc_upload_folder", "iPhone Documents"), "iPhone Documents")
        clauses.append("deleted_at IS NULL")
        clauses.append("is_archived = 0")
        clauses.append("(source_label = 'Phone Uploads' OR source_label = ? OR LOWER(current_path) LIKE ?)")
        params.extend([doc_folder, f"%\\luminavaultbackups\\{doc_folder.lower()}\\%"])
    else:
        clauses.append("deleted_at IS NULL")
        clauses.append("is_archived = 0")

    excluded_exts = sorted(documents_manager.get_excluded_doc_extensions())
    if excluded_exts:
        placeholders = ",".join("?" for _ in excluded_exts)
        clauses.append(f"LOWER(extension) NOT IN ({placeholders})")
        params.extend(excluded_exts)

    if category and category != "all":
        clauses.append("doc_category = ?")
        params.append(category)
    else:
        enabled_cats_raw = get_setting("doc_enabled_categories", "")
        if enabled_cats_raw:
            try:
                enabled_cats = [str(c).lower().strip() for c in json.loads(enabled_cats_raw) if str(c).strip()]
                if enabled_cats:
                    cat_ph = ",".join("?" for _ in enabled_cats)
                    clauses.append(f"doc_category IN ({cat_ph})")
                    params.extend(enabled_cats)
            except Exception:
                pass
    if drive_root and drive_root.strip():
        drv = drive_root.strip().rstrip("/\\") + "\\"
        clauses.append("UPPER(drive_root) = UPPER(?)")
        params.append(drv)
    if source_label and source_label != "All":
        cleaned_src = _clean_label(source_label, source_label)
        if len(cleaned_src) == 7 and cleaned_src.lower().startswith("drive ") and cleaned_src[-1].isalpha():
            drv = cleaned_src[-1].upper() + ":\\"
            clauses.append("UPPER(drive_root) = UPPER(?)")
            params.append(drv)
        else:
            clauses.append("(source_label = ? OR LOWER(current_path) LIKE ?)")
            params.extend([cleaned_src, f"%\\luminavaultbackups\\{cleaned_src.lower()}\\%"])
    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(filename LIKE ? OR source_label LIKE ? OR extension LIKE ? OR extracted_text LIKE ?)")
        params.extend([like, like, like, like])

    order_map = {
        "newest": "COALESCE(modified_at, created_at) DESC, id DESC",
        "oldest": "COALESCE(modified_at, created_at) ASC, id ASC",
        "largest": "file_size DESC, id DESC",
        "smallest": "file_size ASC, id ASC",
        "name": "lower(filename) ASC, id ASC",
    }
    order_sql = "created_at DESC, id DESC" if view == "recent" else order_map.get(sort, order_map["newest"])
    where_sql = " AND ".join(clauses)

    with db_session() as conn:
        total = conn.execute(f"SELECT COUNT(*) FROM documents WHERE {where_sql}", params).fetchone()[0]
        rows = conn.execute(
            f"SELECT * FROM documents WHERE {where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?",
            params + [limit, offset],
        ).fetchall()

    return {"items": [_format_doc_row(dict(r)) for r in rows], "total": total}


@app.post("/api/documents/upload")
async def upload_documents_api(
    files: List[UploadFile] = File(...),
    folder_name: Optional[str] = Form(None),
    x_folder_name: Optional[str] = Header(None),
    drive: Optional[str] = Form(None),
    x_drive: Optional[str] = Header(None),
):
    default_drv = _pick_largest_drive()
    configured_drv = str(get_setting("doc_upload_drive", get_setting("default_upload_drive", default_drv)) or default_drv)
    configured_folder = _clean_label(get_setting("doc_upload_folder", "iPhone Documents"), "iPhone Documents")
    requested_drv = (drive or x_drive or "").strip()
    if requested_drv and len(requested_drv) == 2 and requested_drv[1] == ":":
        requested_drv = requested_drv + "\\"
    chosen_drive = (
        requested_drv
        if requested_drv and Path(requested_drv).exists()
        else configured_drv
    )
    raw_folder = (folder_name or x_folder_name or "").strip()
    if not raw_folder or raw_folder.lower() == "documents":
        raw_folder = configured_folder
    chosen_folder = _clean_label(raw_folder, configured_folder)
    safe_folder = "".join(c for c in chosen_folder if c not in '<>:"/\\|?*').strip() or configured_folder

    dest_dir = Path(chosen_drive) / "LuminaVaultBackups" / safe_folder
    dest_dir.mkdir(parents=True, exist_ok=True)

    uploaded = []
    for f in files:
        orig_name = Path(f.filename or f"doc_{uuid.uuid4().hex[:6]}.bin").name
        orig_name = "".join(c for c in orig_name if c not in '<>:"/\\|?*').strip() or f"doc_{uuid.uuid4().hex[:6]}.bin"
        raw = await f.read()
        if not raw:
            continue
        dest_path = dest_dir / orig_name
        if dest_path.exists():
            if dest_path.stat().st_size == len(raw):
                doc_id = documents_manager.index_single_document(dest_path, source_label=safe_folder)
                uploaded.append({"id": doc_id, "filename": dest_path.name, "duplicate": True})
                continue
            dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"
        dest_path.write_bytes(raw)
        doc_id = documents_manager.index_single_document(dest_path, source_label=safe_folder)
        uploaded.append({"id": doc_id, "filename": dest_path.name, "duplicate": False})

    return {"uploaded": len(uploaded), "items": uploaded, "destination": str(dest_dir)}


@app.api_route("/api/documents/{doc_id}/file", methods=["GET", "HEAD"])
def stream_document_file(doc_id: int, download: bool = Query(False)):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, filename FROM documents WHERE id = ?", (doc_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Document not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Document file missing on disk.")

    ext = path.suffix.lower()
    mime_map = {
        ".pdf": "application/pdf",
        ".txt": "text/plain; charset=utf-8",
        ".md": "text/plain; charset=utf-8",
        ".log": "text/plain; charset=utf-8",
        ".csv": "text/csv; charset=utf-8",
        ".json": "application/json; charset=utf-8",
        ".xml": "application/xml; charset=utf-8",
        ".doc": "application/msword",
        ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ".xls": "application/vnd.ms-excel",
        ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ".ppt": "application/vnd.ms-powerpoint",
        ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        ".zip": "application/zip",
    }
    mtype = mime_map.get(ext, "application/octet-stream")
    disp = "attachment" if download else "inline"
    return FileResponse(
        str(path),
        media_type=mtype,
        headers={"Content-Disposition": f'{disp}; filename="{row["filename"]}"'},
    )


@app.get("/api/documents/{doc_id}/preview")
def preview_document_api(doc_id: int):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, filename FROM documents WHERE id = ?", (doc_id,)).fetchone()
    if not row or not row["current_path"]:
        raise HTTPException(status_code=404, detail="Document not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Document file missing on disk.")
    return documents_manager.build_document_preview(path)


@app.post("/api/documents/{doc_id}/reveal")
def reveal_document_in_explorer(doc_id: int):
    with db_session() as conn:
        row = conn.execute("SELECT current_path FROM documents WHERE id = ?", (doc_id,)).fetchone()
    if not row or not row["current_path"]:
        raise HTTPException(status_code=404, detail="Document not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="File no longer exists on disk.")
    if os.name == "nt":
        subprocess.Popen(["explorer", "/select,", str(path)])
    return {"opened": True}


@app.post("/api/documents/favorite")
def favorite_documents_api(req: DocIdsReq, favorite: bool = Query(True)):
    if not req.ids:
        return {"updated": 0}
    ph = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(f"UPDATE documents SET is_favorite = ? WHERE id IN ({ph})", [1 if favorite else 0] + req.ids)
        return {"updated": cur.rowcount, "favorite": favorite}


@app.post("/api/documents/archive")
def archive_documents_api(req: DocIdsReq, archived: bool = Query(True)):
    if not req.ids:
        return {"updated": 0}
    ph = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(f"UPDATE documents SET is_archived = ? WHERE id IN ({ph})", [1 if archived else 0] + req.ids)
        return {"updated": cur.rowcount}


@app.post("/api/documents/trash")
def trash_documents_api(req: DocIdsReq):
    if not req.ids:
        return {"trashed": 0}
    ph = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(f"UPDATE documents SET deleted_at = ? WHERE id IN ({ph})", [datetime.now().isoformat()] + req.ids)
        return {"trashed": cur.rowcount}


@app.post("/api/documents/restore")
def restore_documents_api(req: DocIdsReq):
    if not req.ids:
        return {"restored": 0}
    ph = ",".join("?" * len(req.ids))
    with db_session() as conn:
        cur = conn.execute(f"UPDATE documents SET deleted_at = NULL WHERE id IN ({ph})", req.ids)
        return {"restored": cur.rowcount}


@app.post("/api/documents/delete")
def delete_documents_api(req: DocDeleteReq):
    if not req.ids:
        return {"deleted": 0}
    ph = ",".join("?" * len(req.ids))
    deleted = 0
    with db_session() as conn:
        rows = conn.execute(f"SELECT id, current_path FROM documents WHERE id IN ({ph})", req.ids).fetchall()
        for r in rows:
            if req.delete_from_disk and r["current_path"]:
                Path(r["current_path"]).unlink(missing_ok=True)
            deleted += 1
        conn.execute(f"DELETE FROM documents WHERE id IN ({ph})", req.ids)
    return {"deleted": deleted}


# ---------------- Movies, TV Series & Anime Tab ----------------
def _build_grouped_shows(rows: List[Dict[str, Any]], kind: str) -> List[Dict[str, Any]]:
    groups: Dict[str, Dict[str, Any]] = {}
    for d in rows:
        key = (d.get("series_title") or d.get("title") or d.get("clean_title") or "Unknown").strip()
        norm_key = key.lower()
        if norm_key not in groups:
            groups[norm_key] = {
                "media_kind": kind,
                "series_title": key,
                "primary_id": d["id"],
                "current_path": d["current_path"],
                "poster_url": d.get("poster_url"),
                "backdrop_url": d.get("backdrop_url"),
                "overview": d.get("overview") or "",
                "genres": d["genres"],
                "rating": d.get("rating") or 0.0,
                "release_year": d.get("release_year"),
                "cast": d["cast"],
                "seasons": {},
                "episode_count": 0,
                "ids": [],
            }
        entry = groups[norm_key]
        entry["ids"].append(d["id"])
        if not entry["poster_url"] and d.get("poster_url"):
            entry["poster_url"] = d["poster_url"]
        if not entry["backdrop_url"] and d.get("backdrop_url"):
            entry["backdrop_url"] = d["backdrop_url"]
        if not entry["overview"] and d.get("overview"):
            entry["overview"] = d["overview"]

        s_num = str(d.get("season_number") or 1)
        entry["seasons"].setdefault(s_num, []).append(
            {
                "id": d["id"],
                "episode_number": d.get("episode_number"),
                "episode_title": d.get("episode_title") or d["filename"],
                "filename": d["filename"],
                "duration": d.get("duration") or 0,
                "runtime": d.get("runtime") or 0,
                "watch_progress": d.get("watch_progress") or 0.0,
                "watch_completed": bool(d.get("watch_completed")),
                "intro_start": d.get("intro_start"),
                "intro_end": d.get("intro_end"),
                "has_subtitles": d["has_subtitles"],
                "subtitle_url": d["subtitle_url"],
                "stream_url": d["stream_url"],
                "current_path": d["current_path"],
            }
        )
        entry["episode_count"] += 1

    result = []
    for s in groups.values():
        sorted_seasons = {}
        for s_key in sorted(s["seasons"].keys(), key=lambda x: int(x) if x.isdigit() else 999):
            eps = sorted(
                s["seasons"][s_key],
                key=lambda e: (e["episode_number"] if e["episode_number"] is not None else 9999, e["filename"]),
            )
            sorted_seasons[s_key] = eps
        s["seasons"] = sorted_seasons
        s["season_count"] = len(sorted_seasons)
        result.append(s)
    return result


@app.get("/api/movies")
def list_movies(q: Optional[str] = Query(None), profile_id: Optional[int] = Query(None)):
    with db_session() as conn:
        if q:
            like = f"%{q.strip()}%"
            rows = conn.execute(
                """
                SELECT * FROM movies
                WHERE is_private = 0
                  AND (title LIKE ? OR clean_title LIKE ? OR series_title LIKE ? OR genres_json LIKE ?)
                ORDER BY series_title ASC, season_number ASC, episode_number ASC, rating DESC
                """,
                (like, like, like, like),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM movies
                WHERE is_private = 0
                ORDER BY media_kind ASC, series_title ASC, season_number ASC, episode_number ASC, created_at DESC
                """
            ).fetchall()

        prof_prog_map: Dict[int, Dict[str, Any]] = {}
        if profile_id and profile_id > 1:
            for pr in conn.execute(
                "SELECT movie_id, watch_progress, watch_completed, last_watched_at FROM profile_watch_progress WHERE profile_id = ?",
                (profile_id,),
            ).fetchall():
                prof_prog_map[pr["movie_id"]] = dict(pr)

        cw_rows = conn.execute(
            """
            SELECT * FROM movies
            WHERE is_private = 0 AND watch_progress > 10 AND watch_completed = 0
            ORDER BY last_watched_at DESC
            LIMIT 12
            """
        ).fetchall()

    movies = []
    series_rows = []
    anime_rows = []
    more_items = []

    for r in rows:
        d = dict(r)
        if d["id"] in prof_prog_map:
            d["watch_progress"] = prof_prog_map[d["id"]]["watch_progress"]
            d["watch_completed"] = prof_prog_map[d["id"]]["watch_completed"]
        d["genres"] = json.loads(d.pop("genres_json") or "[]")
        d["cast"] = json.loads(d.pop("cast_json") or "[]")
        d["stream_url"] = f"/api/movies/{d['id']}/stream"
        d["watch_completed"] = bool(d.get("watch_completed"))
        sub_file = _find_subtitle_file(Path(d["current_path"]))
        d["has_subtitles"] = bool(sub_file)
        d["subtitle_url"] = f"/api/movies/{d['id']}/subtitles" if sub_file else None

        kind = d.get("media_kind") or "movie"
        if kind == "anime":
            anime_rows.append(d)
        elif kind == "series":
            series_rows.append(d)
        elif kind in ("podcast", "youtube", "documentary", "other"):
            more_items.append(d)
        else:
            movies.append(d)

    continue_watching = []
    for r in cw_rows:
        d = dict(r)
        sub_file = _find_subtitle_file(Path(d["current_path"]))
        continue_watching.append(
            {
                "id": d["id"],
                "title": d.get("series_title") or d.get("title") or d.get("clean_title"),
                "episode_label": (
                    f"S{d['season_number'] or 1}E{d['episode_number']}"
                    if d.get("episode_number") is not None
                    else d.get("episode_title") or ""
                ),
                "poster_url": d.get("poster_url"),
                "media_kind": d.get("media_kind") or "movie",
                "watch_progress": float(d.get("watch_progress") or 0.0),
                "duration": float(d.get("duration") or 0.0),
                "stream_url": f"/api/movies/{d['id']}/stream",
                "current_path": d.get("current_path") or "",
                "has_subtitles": bool(sub_file),
                "subtitle_url": f"/api/movies/{d['id']}/subtitles" if sub_file else None,
            }
        )

    return {
        "movies": movies,
        "series": _build_grouped_shows(series_rows, "series"),
        "anime": _build_grouped_shows(anime_rows, "anime"),
        "more": more_items,
        "continue_watching": continue_watching,
    }


@app.get("/api/movies/{movie_id}/tracks")
def get_movie_tracks_api(movie_id: int):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, is_private FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Movie not found.")
    return watch_extras.probe_media_tracks(_find_ffmpeg(), Path(row["current_path"]))


@app.post("/api/movies/{movie_id}/intro")
def set_movie_intro_api(movie_id: int, req: MovieIntroReq):
    with db_session() as conn:
        conn.execute(
            "UPDATE movies SET intro_start = ?, intro_end = ? WHERE id = ?",
            (req.intro_start, req.intro_end, movie_id),
        )
    return {"saved": True}


@app.post("/api/syncplay/room")
def create_syncplay_room_api(req: SyncPlayCreateReq):
    return watch_extras.create_syncplay_room(req.movie_id, req.host_name)


@app.get("/api/syncplay/room/{code}")
def get_syncplay_room_api(code: str, participant: Optional[str] = Query(None)):
    room = watch_extras.get_syncplay_room(code, participant)
    if not room:
        raise HTTPException(status_code=404, detail="SyncPlay room not found.")
    return room


@app.post("/api/syncplay/room/{code}")
def update_syncplay_room_api(code: str, req: SyncPlayUpdateReq):
    room = watch_extras.update_syncplay_room(code, req.playing, req.position, req.participant)
    if not room:
        raise HTTPException(status_code=404, detail="SyncPlay room not found.")
    return room


@app.post("/api/movies/scour")
def scour_movies_api(req: ScourMoviesReq, background_tasks: BackgroundTasks):
    background_tasks.add_task(scanner.scour_pc_for_movies, req.drives)
    return {"status": "movie_scour_started"}


@app.post("/api/movies/refresh-tmdb")
def refresh_tmdb_api(background_tasks: BackgroundTasks):
    background_tasks.add_task(scanner.reclassify_and_fetch_all_movies)
    return {"status": "posters_and_series_refresh_started"}


@app.post("/api/movies/{movie_id}/kind")
def set_movie_kind_api(movie_id: int, req: MovieKindReq):
    valid_kinds = ("movie", "series", "anime", "podcast", "youtube", "documentary", "other")
    if req.media_kind not in valid_kinds:
        raise HTTPException(status_code=400, detail=f"media_kind must be one of {valid_kinds}.")
    with db_session() as conn:
        row = conn.execute("SELECT * FROM movies WHERE id = ?", (movie_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Item not found.")

        if req.media_kind in ("series", "anime"):
            series_title = (req.series_title or row["series_title"] or row["title"] or row["clean_title"]).strip()
            if row["series_title"]:
                conn.execute(
                    """
                    UPDATE movies
                    SET media_kind = ?, series_title = ?, manual_kind_override = 1
                    WHERE lower(series_title) = lower(?)
                    """,
                    (req.media_kind, series_title, row["series_title"]),
                )
            else:
                conn.execute(
                    """
                    UPDATE movies
                    SET media_kind = ?, series_title = ?, season_number = COALESCE(season_number, 1), manual_kind_override = 1
                    WHERE id = ?
                    """,
                    (req.media_kind, series_title, movie_id),
                )
        else:
            conn.execute(
                """
                UPDATE movies
                SET media_kind = ?, series_title = NULL, manual_kind_override = 1
                WHERE id = ?
                """,
                (req.media_kind, movie_id),
            )
    return {"updated": True, "media_kind": req.media_kind}


@app.post("/api/movies/exclude-folder")
def exclude_movie_folder_api(req: MovieExcludeReq):
    target_dir: Optional[Path] = None
    if req.movie_id is not None:
        with db_session() as conn:
            row = conn.execute("SELECT current_path FROM movies WHERE id = ?", (req.movie_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Video not found.")
        target_dir = Path(row["current_path"]).parent
    elif req.path:
        p = Path(req.path)
        target_dir = p if p.is_dir() else p.parent

    if not target_dir:
        raise HTTPException(status_code=400, detail="Provide movie_id or path.")
    return _exclude_folder_path(target_dir)


@app.post("/api/movies/{movie_id}/progress")
def save_movie_progress_api(movie_id: int, req: MovieProgressReq):
    dur = req.duration or 0.0
    completed = req.completed if req.completed is not None else (dur > 60 and req.progress >= dur * 0.93)
    with db_session() as conn:
        if req.profile_id and req.profile_id > 1:
            conn.execute(
                """
                INSERT INTO profile_watch_progress (profile_id, movie_id, watch_progress, watch_completed, last_watched_at)
                VALUES (?, ?, ?, ?, datetime('now'))
                ON CONFLICT(profile_id, movie_id) DO UPDATE SET
                    watch_progress = excluded.watch_progress,
                    watch_completed = excluded.watch_completed,
                    last_watched_at = datetime('now')
                """,
                (req.profile_id, movie_id, max(0.0, req.progress), 1 if completed else 0),
            )
        else:
            conn.execute(
                """
                UPDATE movies
                SET watch_progress = ?,
                    duration = CASE WHEN ? > 0 THEN ? ELSE duration END,
                    watch_completed = ?,
                    last_watched_at = datetime('now')
                WHERE id = ?
                """,
                (max(0.0, req.progress), dur, dur, 1 if completed else 0, movie_id),
            )
    return {"saved": True, "completed": completed}


@app.get("/api/movies/{movie_id}/subtitles")
def get_movie_subtitles(movie_id: int, track: Optional[int] = Query(None)):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, is_private FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Subtitles not available.")

    video_path = Path(row["current_path"])
    if track is not None:
        vtt = watch_extras.extract_embedded_subtitle_vtt(_find_ffmpeg(), video_path, sub_index=track)
        if vtt:
            return Response(content=vtt, media_type="text/vtt")

    sub_path = _find_subtitle_file(video_path)
    if not sub_path:
        raise HTTPException(status_code=404, detail="No subtitle file found.")

    raw_text = sub_path.read_text(encoding="utf-8", errors="replace")
    if sub_path.suffix.lower() == ".vtt":
        return Response(content=raw_text, media_type="text/vtt")

    vtt_body = re.sub(r"(\d{2}:\d{2}:\d{2}),(\d{3})", r"\1.\2", raw_text.replace("\r\n", "\n"))
    return Response(content=f"WEBVTT\n\n{vtt_body}", media_type="text/vtt")


@app.api_route("/api/movies/{movie_id}/stream", methods=["GET", "HEAD"])
def stream_movie(request: Request, movie_id: int, transcode: bool = Query(False), t: float = Query(0.0, ge=0.0)):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, is_private FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Movie not found.")

    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Movie file missing on disk.")

    if transcode and _find_ffmpeg():
        return _transcode_video_stream(path, t=t)

    return _serve_media_file(path, web_friendly=False, request=request)


@app.post("/api/movies/{movie_id}/hls")
def start_movie_hls(
    movie_id: int,
    t: float = Query(0.0, ge=0.0),
    mode: str = Query("auto"),
    quality: str = Query("original"),
    hw_accel: Optional[str] = Query(None),
    audio_track: int = Query(0),
    tone_map: bool = Query(False),
):
    with db_session() as conn:
        row = conn.execute("SELECT current_path, is_private FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not row or row["is_private"] == 1:
        raise HTTPException(status_code=404, detail="Movie not found.")
    return _start_hls_session(
        Path(row["current_path"]),
        start_at=t,
        mode=mode,
        quality=quality,
        hw_accel=hw_accel,
        audio_track=audio_track,
        tone_map=tone_map,
    )


@app.get("/api/hls/{session_id}/{file_name}")
def serve_hls_asset(session_id: str, file_name: str):
    with _hls_lock:
        info = _hls_sessions.get(session_id)
    if not info:
        raise HTTPException(status_code=404, detail="HLS session expired.")

    safe_name = Path(file_name).name
    target = info["dir"] / safe_name
    if not target.exists():
        raise HTTPException(status_code=404, detail="HLS segment not ready.")

    if safe_name.endswith(".m3u8"):
        text = target.read_text(encoding="utf-8", errors="replace")
        return Response(
            content=text,
            media_type="application/vnd.apple.mpegurl",
            headers={"Cache-Control": "no-store"},
        )
    return FileResponse(str(target), media_type="video/mp2t", headers={"Cache-Control": "no-store"})


@app.delete("/api/hls/{session_id}")
def stop_hls_session_api(session_id: str):
    stopped = _stop_hls_session(session_id)
    return {"stopped": stopped}


# ---------------- PIN-Locked Private Vault ----------------
@app.get("/api/vault/status")
def vault_status(x_vault_token: Optional[str] = Header(None)):
    with db_session() as conn:
        private_count = conn.execute("SELECT COUNT(*) FROM media_items WHERE is_private = 1 AND deleted_at IS NULL").fetchone()[0]
        pending_count = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_private = 1 AND deleted_at IS NULL AND vault_review_status = 'pending'"
        ).fetchone()[0]
    return {
        "has_pin": vault_manager.has_pin(),
        "has_decoy_pin": vault_manager.has_decoy_pin(),
        "encrypt_files": vault_manager.is_encryption_enabled(),
        "unlocked": vault_manager.verify_vault_token(x_vault_token),
        "private_count": private_count,
        "pending_review_count": pending_count,
    }


@app.post("/api/vault/pin")
def set_vault_pin(req: PinSetReq):
    ok, msg = vault_manager.set_pin(req.new_pin, req.current_pin)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg}


@app.post("/api/vault/decoy-pin")
def set_vault_decoy_pin(req: DecoyPinReq):
    ok, msg = vault_manager.set_decoy_pin(req.decoy_pin, req.current_pin)
    if not ok:
        raise HTTPException(status_code=400, detail=msg)
    return {"message": msg}


@app.post("/api/vault/encryption")
def set_vault_encryption_api(req: VaultEncryptionReq, x_vault_token: Optional[str] = Header(None)):
    if vault_manager.has_pin():
        _require_vault_token(x_vault_token)
    vault_manager.set_encryption_enabled(req.enabled)
    return {"encrypt_files": vault_manager.is_encryption_enabled()}


@app.post("/api/vault/unlock")
def unlock_vault_api(req: PinUnlockReq, request: Request):
    if not vault_manager.has_pin():
        raise HTTPException(status_code=400, detail="Set a PIN first.")
    rkey = _rate_key(request, "vault-unlock")
    _rate_check(rkey)
    token = vault_manager.unlock_vault(req.pin)
    if not token:
        _rate_fail(rkey)
        raise HTTPException(status_code=401, detail="Incorrect PIN.")
    _rate_ok(rkey)
    return {"token": token, "is_decoy": vault_manager.is_decoy_token(token)}


@app.post("/api/vault/lock")
def lock_vault_api(x_vault_token: Optional[str] = Header(None)):
    vault_manager.lock_vault(x_vault_token)
    _cleanup_vault_decrypted_temps(max_age_seconds=0)
    return {"locked": True}


# ---------------- App-Wide PIN Lock ----------------
@app.get("/api/app-lock/status")
def app_lock_status_api():
    enabled = get_setting("app_lock_enabled", "0") == "1"
    pin_hash = get_setting("app_lock_pin_hash", "")
    return {"enabled": bool(enabled and pin_hash), "has_pin": bool(pin_hash)}


@app.post("/api/app-lock/set")
def set_app_lock_api(req: AppLockSetReq):
    currently_enabled = get_setting("app_lock_enabled", "0") == "1"
    existing_hash = get_setting("app_lock_pin_hash", "")

    if currently_enabled and existing_hash:
        if not req.current_pin:
            raise HTTPException(status_code=400, detail="Enter your current App PIN.")
        try:
            vault_manager.ph.verify(existing_hash, req.current_pin.strip())
        except Exception:
            raise HTTPException(status_code=401, detail="Current App PIN is incorrect.")

    if req.enabled:
        clean_pin = (req.pin or "").strip()
        if len(clean_pin) < 4 or len(clean_pin) > 8 or not clean_pin.isdigit():
            raise HTTPException(status_code=400, detail="App PIN must be 4 to 8 digits.")
        set_setting("app_lock_pin_hash", vault_manager.ph.hash(clean_pin))
        set_setting("app_lock_enabled", "1")
        return {"enabled": True, "has_pin": True}
    else:
        set_setting("app_lock_enabled", "0")
        return {"enabled": False, "has_pin": bool(existing_hash)}


@app.post("/api/app-lock/verify")
def verify_app_lock_api(req: AppLockVerifyReq, request: Request):
    existing_hash = get_setting("app_lock_pin_hash", "")
    if not existing_hash:
        return {"valid": True}
    rkey = _rate_key(request, "app-lock")
    _rate_check(rkey)
    try:
        vault_manager.ph.verify(existing_hash, req.pin.strip())
        _rate_ok(rkey)
        return {"valid": True}
    except Exception:
        _rate_fail(rkey)
        raise HTTPException(status_code=401, detail="Incorrect App PIN.")


@app.get("/api/vault/items")
def list_vault_items(x_vault_token: Optional[str] = Header(None)):
    tok = _require_vault_token(x_vault_token)
    if vault_manager.is_decoy_token(tok):
        return {"items": [], "folders": [], "movies": []}

    with db_session() as conn:
        media_rows = conn.execute(
            """
            SELECT * FROM media_items
            WHERE is_private = 1 AND deleted_at IS NULL
            ORDER BY COALESCE(taken_at, created_at) DESC
            """
        ).fetchall()
        private_folders = conn.execute(
            """
            SELECT wf.*,
                   (SELECT COUNT(*) FROM media_items m WHERE m.source_folder_id = wf.id) AS item_count
            FROM watched_folders wf
            WHERE wf.is_private = 1
            ORDER BY wf.label ASC
            """
        ).fetchall()
        private_movies = conn.execute("SELECT * FROM movies WHERE is_private = 1").fetchall()

    return {
        "items": [_format_media_row(dict(r), tok) for r in media_rows],
        "folders": rows_to_dicts(private_folders),
        "movies": rows_to_dicts(private_movies),
    }


@app.get("/api/vault/thumb/{media_id}")
def get_vault_thumb(
    media_id: int,
    x_vault_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
):
    tok = _require_vault_token(x_vault_token, token)
    if vault_manager.is_decoy_token(tok):
        raise HTTPException(status_code=404, detail="Not found.")
    with db_session() as conn:
        row = conn.execute("SELECT thumb_path FROM media_items WHERE id = ? AND is_private = 1", (media_id,)).fetchone()
    if not row or not row["thumb_path"]:
        raise HTTPException(status_code=404, detail="Thumbnail not found.")
    p = Path(row["thumb_path"])
    if not p.exists():
        raise HTTPException(status_code=404, detail="Thumbnail missing.")
    return FileResponse(str(p), media_type="image/webp")


@app.api_route("/api/vault/file/{media_id}", methods=["GET", "HEAD"])
def stream_vault_file(
    request: Request,
    media_id: int,
    x_vault_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    web: bool = Query(False),
    transcode: bool = Query(False),
    t: float = Query(0.0, ge=0.0),
):
    tok = _require_vault_token(x_vault_token, token)
    if vault_manager.is_decoy_token(tok):
        raise HTTPException(status_code=404, detail="Not found.")
    with db_session() as conn:
        row = conn.execute(
            "SELECT current_path, media_type, is_encrypted FROM media_items WHERE id = ? AND is_private = 1",
            (media_id,),
        ).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Vault file not found.")
    path = Path(row["current_path"])
    if not path.exists():
        raise HTTPException(status_code=404, detail="Vault file missing on disk.")

    is_enc = bool(row["is_encrypted"]) if "is_encrypted" in row.keys() else False
    if is_enc:
        try:
            if row["media_type"] == "video":
                dec_path = vault_manager.decrypt_vault_file_to_temp(path, tok)
                if transcode:
                    return _transcode_video_stream(dec_path, t=t, cleanup_path=dec_path)
                response = _serve_media_file(dec_path, web_friendly=False, request=request)
                # Remove the decrypted temp copy once the response has finished streaming.
                response.background = BackgroundTask(_unlink_quiet, dec_path)
                return response

            raw = vault_manager.read_vault_file_decrypted(path, tok)
            clean_ext = path.with_suffix("").suffix.lower() if path.suffix.lower() == ".lvault" else path.suffix.lower()
            if web and clean_ext in {".heic", ".heif", ".dng", ".tiff", ".tif"}:
                with Image.open(io.BytesIO(raw)) as img:
                    rgb = ImageOps.exif_transpose(img).convert("RGB")
                    buf = io.BytesIO()
                    rgb.save(buf, format="JPEG", quality=92)
                    return Response(content=buf.getvalue(), media_type="image/jpeg")
            mime_map = {
                ".jpg": "image/jpeg",
                ".jpeg": "image/jpeg",
                ".png": "image/png",
                ".webp": "image/webp",
                ".gif": "image/gif",
                ".bmp": "image/bmp",
                ".svg": "image/svg+xml",
                ".heic": "image/heic",
                ".heif": "image/heif",
            }
            return Response(
                content=raw,
                media_type=mime_map.get(clean_ext, "application/octet-stream"),
                headers={"Cache-Control": "no-store"},
            )
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Decryption error: {exc}")

    if transcode and row["media_type"] == "video":
        return _transcode_video_stream(path, t=t)
    return _serve_media_file(path, web_friendly=web, request=request)


@app.post("/api/vault/hls/{media_id}")
def start_vault_hls(
    media_id: int,
    x_vault_token: Optional[str] = Header(None),
    token: Optional[str] = Query(None),
    t: float = Query(0.0, ge=0.0),
):
    tok = _require_vault_token(x_vault_token, token)
    if vault_manager.is_decoy_token(tok):
        raise HTTPException(status_code=404, detail="Not found.")
    with db_session() as conn:
        row = conn.execute(
            "SELECT current_path, media_type, is_encrypted FROM media_items WHERE id = ? AND is_private = 1",
            (media_id,),
        ).fetchone()
    if not row or row["media_type"] != "video":
        raise HTTPException(status_code=404, detail="Vault video not found.")
    path = Path(row["current_path"])
    is_enc = bool(row["is_encrypted"]) if "is_encrypted" in row.keys() else False
    if is_enc:
        try:
            dec_path = vault_manager.decrypt_vault_file_to_temp(path, tok)
            return _start_hls_session(dec_path, start_at=t, temp_dec_file=dec_path)
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Decryption error: {exc}")
    return _start_hls_session(path, start_at=t)


@app.post("/api/vault/folder/{folder_id}/privacy")
def set_folder_privacy(folder_id: int, req: PrivacyToggleReq, x_vault_token: Optional[str] = Header(None)):
    if not req.make_private:
        _require_vault_token(x_vault_token)
    elif not vault_manager.has_pin():
        raise HTTPException(status_code=400, detail="Create a Private Vault PIN before hiding folders.")

    return vault_manager.toggle_folder_privacy(folder_id, req.make_private, req.hide_on_disk)


@app.post("/api/vault/folder/{folder_id}/disk-visibility")
def toggle_folder_disk_visibility_api(
    folder_id: int,
    req: DiskVisibilityReq,
    x_vault_token: Optional[str] = Header(None),
):
    _require_vault_token(x_vault_token)
    return vault_manager.toggle_folder_disk_visibility(folder_id, req.show_on_disk)


@app.post("/api/vault/media/{media_id}/hide")
def hide_single_media_api(media_id: int):
    if not vault_manager.has_pin():
        raise HTTPException(status_code=400, detail="Create a Private Vault PIN first.")
    ok = vault_manager.hide_media_item_on_disk(media_id, "confirmed_private")
    return {"hidden": ok}


@app.post("/api/vault/review/{media_id}")
def review_flagged_media(
    media_id: int,
    req: ReviewReq,
    x_vault_token: Optional[str] = Header(None),
):
    _require_vault_token(x_vault_token)
    ok = vault_manager.review_ai_flagged_item(media_id, req.decision)
    if not ok:
        raise HTTPException(status_code=400, detail="Invalid review action.")
    return {"updated": True}


# ---------------- iPhone Native App Sync ----------------
@app.get("/api/sync/config")
def get_sync_config():
    default_drv = _pick_largest_drive()
    tmpl = get_setting("storage_template", "flat") or "flat"
    if tmpl not in VALID_STORAGE_TEMPLATES:
        tmpl = "flat"
    return {
        "drive": get_setting("default_upload_drive", default_drv),
        "folder_name": _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone"),
        "storage_template": tmpl,
    }


@app.post("/api/sync/config")
def save_sync_config(req: SyncConfigReq):
    if not Path(req.drive).exists():
        raise HTTPException(status_code=400, detail="Selected drive does not exist on PC.")
    set_setting("default_upload_drive", req.drive)
    set_setting("default_upload_folder", _clean_label(req.folder_name, "iPhone"))
    if req.storage_template is not None and req.storage_template in VALID_STORAGE_TEMPLATES:
        set_setting("storage_template", req.storage_template)
    return get_sync_config()


@app.post("/api/sync/verify-disk")
def verify_sync_disk(req: Optional[SyncVerifyReq] = None):
    folder = _clean_label(req.folder_name, "") if (req and req.folder_name) else None
    force_all = req.force_all if req else True
    res = scanner.reconcile_missing_files_on_disk(folder_name=folder, force_all=force_all)
    _touch_sync_session(
        stage="idle",
        message=f"Verified PC disk: removed {res['removed_media']} missing record(s)",
        reset_counts=True,
    )
    return {"verified": True, **res}


@app.post("/api/sync/reset")
def reset_sync_state(req: Optional[SyncResetReq] = None):
    folder = _clean_label(req.folder_name, "") if (req and req.folder_name) else None
    res = scanner.reconcile_missing_files_on_disk(folder_name=folder, force_all=True)

    with db_session() as conn:
        if folder:
            conn.execute(
                "DELETE FROM sync_history WHERE device_name = ? OR target_path LIKE ?",
                (folder, f"%\\{folder}\\%"),
            )
            conn.execute("DELETE FROM sync_aliases")
            conn.execute(
                """
                UPDATE phone_sync_state
                SET synced_count = ?, pending_count = CASE WHEN phone_total > ? THEN phone_total - ? ELSE 0 END,
                    reported_at = datetime('now')
                WHERE folder_name = ? OR device_name = ?
                """,
                (res["remaining_media"], res["remaining_media"], res["remaining_media"], folder, folder),
            )
        else:
            conn.execute("DELETE FROM sync_history")
            conn.execute("DELETE FROM sync_aliases")
            conn.execute(
                """
                UPDATE phone_sync_state
                SET synced_count = 0, pending_count = phone_total, reported_at = datetime('now')
                """
            )

    _touch_sync_session(
        stage="idle",
        message="Sync state reset — ready for full re-check & re-backup",
        reset_counts=True,
    )
    return {"reset": True, **res}


@app.post("/api/sync/sync-metadata")
def sync_metadata_from_phone(req: SyncMetadataReq):
    if not req.items:
        return {"synced": 0}
    updated = 0
    with db_session() as conn:
        for item in req.items:
            row = None
            if item.file_hash:
                row = conn.execute(
                    "SELECT id FROM media_items WHERE file_hash = ? AND deleted_at IS NULL LIMIT 1",
                    (item.file_hash,),
                ).fetchone()
            if not row and item.filename:
                if item.file_size > 0:
                    row = conn.execute(
                        "SELECT id FROM media_items WHERE lower(filename) = lower(?) AND file_size = ? AND deleted_at IS NULL LIMIT 1",
                        (item.filename, item.file_size),
                    ).fetchone()
                if not row:
                    row = conn.execute(
                        "SELECT id FROM media_items WHERE lower(filename) = lower(?) AND deleted_at IS NULL LIMIT 1",
                        (item.filename,),
                    ).fetchone()
            if not row:
                continue

            mid = row["id"]
            if item.is_favorite:
                conn.execute("UPDATE media_items SET is_favorite = 1 WHERE id = ?", (mid,))
            for alb_name in item.albums:
                clean_alb = (alb_name or "").strip()
                if not clean_alb:
                    continue
                alb_row = conn.execute(
                    "SELECT id FROM albums WHERE lower(name) = lower(?) AND is_smart = 0 LIMIT 1",
                    (clean_alb,),
                ).fetchone()
                if alb_row:
                    aid = alb_row["id"]
                else:
                    cur = conn.execute(
                        "INSERT INTO albums (name, description, is_smart) VALUES (?, 'Synced from Apple Photos', 0)",
                        (clean_alb,),
                    )
                    aid = cur.lastrowid
                conn.execute("INSERT OR IGNORE INTO album_items (album_id, media_id) VALUES (?, ?)", (aid, mid))
            updated += 1
    return {"synced": updated}


@app.post("/api/sync/phone-report")
def report_phone_total(req: PhoneReportReq, x_client_device: Optional[str] = Header(None)):
    _phone_presence["last_seen_epoch"] = time.time()
    folder_name = _clean_label(req.folder_name or get_setting("default_upload_folder", "iPhone"), "iPhone")
    device_name = (
        _clean_device_name(req.device_name)
        or _clean_device_name(x_client_device)
        or folder_name
    )
    _phone_presence["device_name"] = device_name
    total = max(0, int(req.phone_total))

    _touch_sync_session(
        stage="preparing",
        message=f"Preparing sync — {total:,} items on {device_name}",
        reset_counts=True,
    )

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO phone_sync_state (
                device_name, folder_name, phone_total, synced_count, pending_count,
                phone_photos_count, phone_videos_count, phone_photos_bytes, phone_videos_bytes,
                phone_total_bytes, device_total_bytes, device_free_bytes, reported_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
            ON CONFLICT(device_name) DO UPDATE SET
                folder_name = excluded.folder_name,
                phone_total = excluded.phone_total,
                synced_count = COALESCE(excluded.synced_count, phone_sync_state.synced_count),
                pending_count = COALESCE(excluded.pending_count, phone_sync_state.pending_count),
                phone_photos_count = COALESCE(excluded.phone_photos_count, phone_sync_state.phone_photos_count),
                phone_videos_count = COALESCE(excluded.phone_videos_count, phone_sync_state.phone_videos_count),
                phone_photos_bytes = COALESCE(excluded.phone_photos_bytes, phone_sync_state.phone_photos_bytes),
                phone_videos_bytes = COALESCE(excluded.phone_videos_bytes, phone_sync_state.phone_videos_bytes),
                phone_total_bytes = COALESCE(excluded.phone_total_bytes, phone_sync_state.phone_total_bytes),
                device_total_bytes = COALESCE(excluded.device_total_bytes, phone_sync_state.device_total_bytes),
                device_free_bytes = COALESCE(excluded.device_free_bytes, phone_sync_state.device_free_bytes),
                reported_at = datetime('now')
            """,
            (
                device_name,
                folder_name,
                total,
                req.synced_count,
                req.pending_count,
                req.phone_photos_count,
                req.phone_videos_count,
                req.phone_photos_bytes,
                req.phone_videos_bytes,
                req.phone_total_bytes,
                req.device_total_bytes,
                req.device_free_bytes,
            ),
        )
        synced_db = conn.execute(
            "SELECT COUNT(*) FROM media_items WHERE is_live_companion = 0 AND deleted_at IS NULL AND source_label = ?",
            (folder_name,),
        ).fetchone()[0]
        aliases_count = conn.execute("SELECT COUNT(*) FROM sync_aliases").fetchone()[0]

    backed_up_total = req.synced_count if req.synced_count is not None else min(total, synced_db)
    remaining = req.pending_count if req.pending_count is not None else max(0, total - backed_up_total)

    return {
        "reported": True,
        "device_name": device_name,
        "folder_name": folder_name,
        "phone_total": total,
        "synced_count": synced_db,
        "duplicates_backed_up": aliases_count,
        "total_backed_up": backed_up_total,
        "remaining": remaining,
    }


@app.post("/api/sync/verify-backed-up")
def verify_backed_up_for_cleanup(req: SyncCheckReq):
    verified_ids: List[str] = []
    with db_session() as conn:
        by_hash = {}
        by_name_size = {}
        for r in conn.execute("SELECT file_hash, filename, file_size, current_path FROM media_items WHERE deleted_at IS NULL").fetchall():
            if r["current_path"] and Path(r["current_path"]).exists():
                if r["file_hash"]:
                    by_hash[r["file_hash"]] = True
                if r["filename"]:
                    by_name_size[(r["filename"].lower(), int(r["file_size"] or 0))] = True

    for item in req.items:
        ok = False
        if item.file_hash and item.file_hash in by_hash:
            ok = True
        elif item.file_size > 0 and (item.filename.lower(), int(item.file_size)) in by_name_size:
            ok = True
        if ok:
            verified_ids.append(item.client_id)

    return {"verified_client_ids": verified_ids}


@app.post("/api/sync/large-videos")
def report_large_videos(req: LargeVideosReportReq, x_client_device: Optional[str] = Header(None)):
    _phone_presence["last_seen_epoch"] = time.time()
    device_name = (
        _clean_device_name(req.device_name)
        or _clean_device_name(x_client_device)
        or _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    )

    entries: List[tuple] = []
    if req.items:
        for it in req.items:
            if it.filename and it.filename.strip():
                entries.append((it.filename.strip(), max(0, int(it.file_size or 0))))
    if req.filename and req.filename.strip():
        entries.append((req.filename.strip(), max(0, int(req.file_size or 0))))
    if req.names_text:
        for line in req.names_text.splitlines():
            clean = line.strip()
            if clean:
                entries.append((clean, 0))

    with db_session() as conn:
        if req.replace:
            conn.execute("DELETE FROM phone_large_videos WHERE device_name = ?", (device_name,))
        for fname, fsize in entries:
            conn.execute(
                """
                INSERT INTO phone_large_videos (device_name, filename, file_size, reported_at)
                VALUES (?, ?, ?, datetime('now'))
                ON CONFLICT(device_name, filename) DO UPDATE SET
                    file_size = CASE WHEN excluded.file_size > 0 THEN excluded.file_size ELSE phone_large_videos.file_size END,
                    reported_at = datetime('now')
                """,
                (device_name, fname, fsize),
            )
    return {"recorded": len(entries), "device_name": device_name}


@app.get("/api/sync/large-videos")
def list_large_videos():
    current_phone = _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    with db_session() as conn:
        rows = conn.execute(
            "SELECT * FROM phone_large_videos ORDER BY file_size DESC, reported_at DESC"
        ).fetchall()
        known_names = set()
        known_stems = set()
        active_hashes = set()
        for r in conn.execute(
            "SELECT filename, current_path, file_hash FROM media_items WHERE (source_label = ? OR is_private = 1) AND deleted_at IS NULL",
            (current_phone,),
        ).fetchall():
            if r["current_path"] and os.path.exists(r["current_path"]):
                if r["file_hash"]:
                    active_hashes.add(r["file_hash"])
                if r["filename"]:
                    known_names.add(r["filename"].lower())
                    known_stems.add(Path(r["filename"]).stem.lower())
        for r in conn.execute("SELECT filename, target_path, file_hash FROM sync_history").fetchall():
            if (r["target_path"] and os.path.exists(r["target_path"])) or (r["file_hash"] and r["file_hash"] in active_hashes):
                if r["filename"]:
                    known_names.add(r["filename"].lower())
                    known_stems.add(Path(r["filename"]).stem.lower())
        for r in conn.execute("SELECT filename, stem, file_hash FROM sync_aliases").fetchall():
            if r["file_hash"] in active_hashes:
                if r["filename"]:
                    known_names.add(r["filename"].lower())
                if r["stem"]:
                    known_stems.add(r["stem"].lower())

    items = []
    for r in rows:
        fname = r["filename"]
        stem = Path(fname).stem.lower()
        is_synced = (fname.lower() in known_names) or (len(stem) >= 3 and stem in known_stems)
        items.append(
            {
                "id": r["id"],
                "device_name": r["device_name"],
                "filename": fname,
                "file_size": r["file_size"],
                "reported_at": r["reported_at"],
                "synced": is_synced,
            }
        )

    pending_count = sum(1 for i in items if not i["synced"])
    return {
        "items": items,
        "total": len(items),
        "pending_count": pending_count,
        "synced_count": len(items) - pending_count,
    }


@app.delete("/api/sync/large-videos/{video_id}")
def delete_large_video_entry(video_id: int):
    with db_session() as conn:
        conn.execute("DELETE FROM phone_large_videos WHERE id = ?", (video_id,))
    return {"deleted": True}


@app.get("/api/sync/synced-names")
def get_synced_names(folder_name: Optional[str] = Query(None)):
    _phone_presence["last_seen_epoch"] = time.time()
    target_folder = _clean_label(folder_name or get_setting("default_upload_folder", "iPhone"), "iPhone")

    scanner.reconcile_missing_files_on_disk(folder_name=target_folder)

    names_set = set()
    stems_set = set()
    active_hashes = set()

    def _add_name(fname: Optional[str], stem: Optional[str] = None):
        if fname and fname.strip():
            clean_f = fname.strip()
            names_set.add(clean_f)
            s = (stem or Path(clean_f).stem).strip()
            if len(s) >= 3:
                stems_set.add(s)

    with db_session() as conn:
        for row in conn.execute(
            "SELECT filename, current_path, file_hash FROM media_items WHERE (source_label = ? OR is_private = 1) AND deleted_at IS NULL",
            (target_folder,),
        ).fetchall():
            if row["current_path"] and os.path.exists(row["current_path"]):
                _add_name(row["filename"])
                if row["file_hash"]:
                    active_hashes.add(row["file_hash"])

        for row in conn.execute("SELECT filename, target_path, file_hash FROM sync_history").fetchall():
            if (row["target_path"] and os.path.exists(row["target_path"])) or (row["file_hash"] and row["file_hash"] in active_hashes):
                _add_name(row["filename"])

        for row in conn.execute("SELECT filename, stem, file_hash FROM sync_aliases").fetchall():
            if row["file_hash"] and row["file_hash"] in active_hashes:
                _add_name(row["filename"], row["stem"])

    sorted_names = sorted(names_set)
    sorted_stems = sorted(stems_set)
    wrapped_entries = sorted({f"[{s}]" for s in sorted_stems} | {f"[{n}]" for n in sorted_names})

    _touch_sync_session(
        stage="checking",
        message=f"Verified {len(sorted_names):,} on-disk synced items — checking for missing or new photos...",
    )

    return {
        "folder_name": target_folder,
        "count": len(sorted_names),
        "filenames": sorted_names,
        "stems": sorted_stems,
        "names_text": "\n".join(sorted_names),
        "stems_text": "\n".join(sorted_stems),
        "wrapped_stems_text": "\n".join(wrapped_entries),
    }


@app.post("/api/sync/check")
def sync_check(req: SyncCheckReq, x_client_device: Optional[str] = Header(None)):
    _phone_presence["last_seen_epoch"] = time.time()
    clean_client = _clean_device_name(x_client_device)
    if clean_client:
        _phone_presence["device_name"] = clean_client

    current_phone = _clean_label(get_setting("default_upload_folder", "iPhone"), "iPhone")
    generic_stems = {"image", "photo", "video", "movie", "download", "screenshot", "camera", "trimmed", "img"}

    known_hashes = set()
    known_name_size = set()
    known_ts_name = set()
    known_ts_stem = set()
    known_aliases = set()
    known_stems = set()

    with db_session() as conn:
        for r in conn.execute(
            "SELECT file_hash, filename, file_size, media_type, source_label, is_private, taken_at, current_path FROM media_items WHERE deleted_at IS NULL"
        ).fetchall():
            if not (r["current_path"] and os.path.exists(r["current_path"])):
                continue
            if r["file_hash"]:
                known_hashes.add(r["file_hash"])
            if r["filename"]:
                fname_l = r["filename"].lower()
                fsize = int(r["file_size"] or 0)
                if fsize > 0:
                    known_name_size.add((fname_l, fsize))
                stem_l = Path(r["filename"]).stem.lower()
                ts_min = _normalize_ts_minute(r["taken_at"])
                if ts_min:
                    known_ts_name.add((ts_min, fname_l))
                    if r["media_type"]:
                        known_ts_stem.add((ts_min, stem_l, r["media_type"]))
                if r["source_label"] == current_phone or r["is_private"] == 1 or (
                    len(stem_l) >= 5 and stem_l not in generic_stems
                ):
                    known_stems.add((stem_l, r["media_type"]))
        for r in conn.execute("SELECT file_hash, filename, file_size, target_path FROM sync_history").fetchall():
            on_disk = (r["target_path"] and os.path.exists(r["target_path"])) or (r["file_hash"] and r["file_hash"] in known_hashes)
            if not on_disk:
                continue
            if r["file_hash"]:
                known_hashes.add(r["file_hash"])
            if r["filename"] and int(r["file_size"] or 0) > 0:
                known_name_size.add((r["filename"].lower(), int(r["file_size"])))
        for r in conn.execute("SELECT filename, file_hash FROM sync_aliases").fetchall():
            if r["file_hash"] and r["file_hash"] in known_hashes:
                if r["filename"]:
                    known_aliases.add(r["filename"].lower())

    results = []
    for item in req.items:
        synced = False
        reason = None
        fname_l = item.filename.lower()
        ext = Path(item.filename).suffix.lower()
        stem_lower = Path(item.filename).stem.lower()
        mtype = "photo" if ext in PHOTO_EXTENSIONS else ("video" if ext in VIDEO_EXTENSIONS else None)
        ts_min = _normalize_ts_minute(item.taken_at)

        if item.file_hash and item.file_hash in known_hashes:
            synced = True
            reason = "hash"
        elif item.file_size > 0 and (fname_l, int(item.file_size)) in known_name_size:
            synced = True
            reason = "name_size"
        elif ts_min and (ts_min, fname_l) in known_ts_name:
            synced = True
            reason = "timestamp_name"
        elif ts_min and mtype and (ts_min, stem_lower, mtype) in known_ts_stem:
            synced = True
            reason = "timestamp_stem"
        elif fname_l in known_aliases:
            synced = True
            reason = "alias"
        elif mtype and len(stem_lower) >= 5 and stem_lower not in generic_stems:
            if (stem_lower, mtype) in known_stems:
                synced = True
                reason = "stem"

        results.append({"client_id": item.client_id, "synced": synced, "match_reason": reason})

    synced_count = sum(1 for r in results if r["synced"])
    _touch_sync_session(
        stage="checking",
        message=f"Checked {len(req.items)} selected ({len(req.items) - synced_count} new)",
    )
    return {
        "results": results,
        "synced_count": synced_count,
        "unsynced_count": len(results) - synced_count,
    }


def _finalize_uploaded_file(
    saved_path: Path,
    target_dir: Path,
    folder_name: str,
    device_name: str,
    taken_at: Optional[str],
    background_tasks: BackgroundTasks,
    make_private: bool = False,
) -> Dict[str, Any]:
    now = time.time()
    _phone_presence["last_seen_epoch"] = now
    clean_dev = _clean_device_name(device_name)
    if clean_dev:
        _phone_presence["device_name"] = clean_dev
    if now - _upload_activity["last_upload_epoch"] > 25.0:
        _upload_activity["session_count"] = 0
    _upload_activity["active"] = True
    _upload_activity["filename"] = saved_path.name
    _upload_activity["session_count"] += 1
    _upload_activity["last_upload_epoch"] = now

    fsize = saved_path.stat().st_size

    _touch_sync_session(
        stage="uploading",
        message=f"Saved #{_upload_activity['session_count']}: {saved_path.name} ({_fmt_bytes(fsize)})",
        filename=saved_path.name,
        file_size=fsize,
        received_bytes=fsize,
        uploaded_inc=1,
    )

    with db_session() as conn:
        wf = conn.execute("SELECT id FROM watched_folders WHERE path = ?", (str(target_dir.resolve()),)).fetchone()
        if wf:
            folder_id = wf["id"]
        else:
            cur = conn.execute(
                "INSERT INTO watched_folders (path, label, folder_type) VALUES (?, ?, 'media')",
                (str(target_dir.resolve()), folder_name),
            )
            folder_id = cur.lastrowid

    should_hide = make_private and vault_manager.has_pin()
    media_id = scanner.index_single_media_file(
        saved_path,
        source_folder_id=folder_id,
        source_label=folder_name,
        is_private=should_hide,
        hide_on_disk=should_hide,
        camera_override=device_name,
        taken_at_override=taken_at,
    )
    fhash = scanner.compute_file_hash(saved_path if saved_path.exists() else Path(saved_path)) if saved_path.exists() else None

    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO sync_history (device_name, filename, file_hash, file_size, target_path)
            VALUES (?, ?, ?, ?, ?)
            """,
            (device_name, saved_path.name, fhash, fsize, str(saved_path)),
        )
        if media_id:
            row = conn.execute("SELECT * FROM media_items WHERE id = ?", (media_id,)).fetchone()
            if row:
                if row["is_live_companion"] == 0:
                    conn.execute(
                        """
                        UPDATE phone_sync_state
                        SET synced_count = CASE WHEN synced_count IS NOT NULL THEN synced_count + 1 ELSE NULL END,
                            pending_count = CASE WHEN pending_count IS NOT NULL AND pending_count > 0 THEN pending_count - 1 ELSE pending_count END,
                            reported_at = datetime('now')
                        WHERE folder_name = ? OR device_name = ?
                        """,
                        (folder_name, device_name),
                    )
                if row["is_private"] == 0 and row["is_live_companion"] == 0:
                    formatted = _format_media_row(dict(row))
                    _sync_session["recent_uploads"] = [formatted] + _sync_session["recent_uploads"][:5]

    if not ai_engine.get_ai_status().get("running"):
        background_tasks.add_task(ai_engine.run_ai_pipeline, 10, False)

    return {"synced": True, "media_id": media_id, "filename": saved_path.name, "path": str(saved_path)}


@app.get("/api/sync/stream-status")
def get_stream_status(upload_id: str = Query(...)):
    safe_id = "".join(c for c in upload_id if c.isalnum() or c in "-_")
    session_dir = TEMP_CHUNKS_DIR / f"stream_{safe_id}"
    part_file = session_dir / "data.part"
    meta_file = session_dir / "meta.json"
    if not part_file.exists():
        return {"exists": False, "received": 0, "total": None}
    total = None
    if meta_file.exists():
        try:
            total = json.loads(meta_file.read_text(encoding="utf-8")).get("total_size")
        except Exception:
            pass
    return {"exists": True, "received": part_file.stat().st_size, "total": total}


@app.post("/api/sync/stream")
async def stream_upload_file(
    request: Request,
    background_tasks: BackgroundTasks,
    x_upload_id: str = Header(...),
    x_filename: str = Header(...),
    x_total_size: int = Header(...),
    x_offset: int = Header(0),
    x_client_device: Optional[str] = Header(None),
    x_drive: Optional[str] = Header(None),
    x_folder_name: Optional[str] = Header(None),
    x_taken_at: Optional[str] = Header(None),
    x_make_private: Optional[str] = Header(None),
    x_albums: Optional[str] = Header(None),
    x_is_favorite: Optional[str] = Header(None),
):
    _phone_presence["last_seen_epoch"] = time.time()
    safe_id = "".join(c for c in _decode_header(x_upload_id) if c.isalnum() or c in "-_")
    if not safe_id:
        raise HTTPException(status_code=400, detail="Invalid upload ID.")

    orig_name = Path(_decode_header(x_filename)).name.strip()
    orig_name = "".join(c for c in orig_name if c not in '<>:"/\\|?*').strip() or f"IMG_{int(time.time())}.bin"
    default_drv = _pick_largest_drive()
    chosen_drive = _decode_header(x_drive) or str(get_setting("default_upload_drive", default_drv) or default_drv)
    chosen_folder = _clean_label(x_folder_name or get_setting("default_upload_folder", "iPhone"), "iPhone")
    device_name = _clean_device_name(x_client_device) or chosen_folder
    _phone_presence["device_name"] = device_name
    make_private = (x_make_private or "").strip() == "1"

    safe_folder = "".join(c for c in chosen_folder if c not in '<>:"/\\|?*').strip() or "PhoneBackup"

    session_dir = TEMP_CHUNKS_DIR / f"stream_{safe_id}"
    session_dir.mkdir(parents=True, exist_ok=True)
    part_file = session_dir / "data.part"
    meta_file = session_dir / "meta.json"
    meta_file.write_text(
        json.dumps({"filename": orig_name, "total_size": int(x_total_size)}),
        encoding="utf-8",
    )

    mode = "r+b" if (x_offset > 0 and part_file.exists()) else "wb"
    if mode == "r+b" and part_file.stat().st_size < x_offset:
        raise HTTPException(status_code=409, detail="Offset mismatch; re-check stream-status.")

    _touch_sync_session(
        stage="uploading",
        message=f"Receiving {orig_name} ({_fmt_bytes(x_offset)} / {_fmt_bytes(x_total_size)})",
        filename=orig_name,
        file_size=x_total_size,
        received_bytes=x_offset,
    )

    written_end = x_offset
    last_ui_tick = time.time()
    with open(part_file, mode) as f:
        if mode == "r+b":
            f.seek(x_offset)
        async for chunk in request.stream():
            if not chunk:
                continue
            f.write(chunk)
            written_end += len(chunk)
            now = time.time()
            if now - last_ui_tick >= 0.45:
                last_ui_tick = now
                _phone_presence["last_seen_epoch"] = now
                _touch_sync_session(
                    stage="uploading",
                    message=f"Receiving {orig_name} ({_fmt_bytes(written_end)} / {_fmt_bytes(x_total_size)})",
                    filename=orig_name,
                    file_size=x_total_size,
                    received_bytes=written_end,
                )

    actual_size = part_file.stat().st_size
    if actual_size < x_total_size:
        _touch_sync_session(
            stage="uploading",
            message=f"Buffered {orig_name} ({_fmt_bytes(actual_size)} / {_fmt_bytes(x_total_size)})",
            filename=orig_name,
            file_size=x_total_size,
            received_bytes=actual_size,
        )
        return {"received": actual_size, "complete": False, "synced": False, "filename": orig_name}

    base_folder_dir = Path(chosen_drive) / "LuminaVaultBackups" / safe_folder
    base_folder_dir.mkdir(parents=True, exist_ok=True)
    fhash = scanner.compute_file_hash(part_file)

    with db_session() as conn:
        if _find_existing_backed_up_on_disk(conn, fhash, orig_name, actual_size):
            conn.execute(
                "INSERT OR IGNORE INTO sync_aliases (filename, stem, file_hash) VALUES (?, ?, ?)",
                (orig_name, Path(orig_name).stem, fhash),
            )
            shutil.rmtree(session_dir, ignore_errors=True)
            _touch_sync_session(
                stage="checking",
                message=f"Already backed up (skipped {orig_name})",
                filename=orig_name,
                file_size=x_total_size,
                received_bytes=x_total_size,
                skipped_inc=1,
            )
            return {
                "received": actual_size,
                "complete": True,
                "synced": True,
                "duplicate": True,
                "filename": orig_name,
            }

    dest_dir = _resolve_upload_dest_dir(base_folder_dir, x_taken_at)
    dest_path = dest_dir / orig_name
    if dest_path.exists():
        if dest_path.stat().st_size == actual_size:
            shutil.rmtree(session_dir, ignore_errors=True)
            return {
                "received": actual_size,
                "complete": True,
                "synced": True,
                "duplicate": True,
                "filename": orig_name,
            }
        dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"

    shutil.move(str(part_file), str(dest_path))
    shutil.rmtree(session_dir, ignore_errors=True)

    res = _finalize_uploaded_file(
        dest_path, base_folder_dir, safe_folder, device_name, x_taken_at, background_tasks, make_private=make_private
    )

    if res.get("media_id") and ((x_is_favorite or "").strip() == "1" or x_albums):
        albums_list: List[str] = []
        if x_albums:
            try:
                albums_list = json.loads(_decode_header(x_albums))
            except Exception:
                albums_list = []
        sync_metadata_from_phone(
            SyncMetadataReq(
                items=[
                    SyncMetadataItem(
                        filename=dest_path.name,
                        file_size=actual_size,
                        file_hash=fhash,
                        albums=albums_list if isinstance(albums_list, list) else [],
                        is_favorite=(x_is_favorite or "").strip() == "1",
                    )
                ]
            )
        )

    return {
        "received": actual_size,
        "complete": True,
        "synced": True,
        "duplicate": False,
        "filename": dest_path.name,
        "media_id": res.get("media_id"),
    }


@app.post("/api/sync/upload")
async def upload_media_universal(
    request: Request,
    background_tasks: BackgroundTasks,
    x_client_device: Optional[str] = Header(None),
    x_filename: Optional[str] = Header(None),
    x_taken_at: Optional[str] = Header(None),
    x_drive: Optional[str] = Header(None),
    x_folder_name: Optional[str] = Header(None),
):
    try:
        content_type = (request.headers.get("content-type") or "").lower()
        default_drv = _pick_largest_drive()
        drive = _decode_header(x_drive) or None
        folder_name = _clean_label(x_folder_name, "") if x_folder_name else None
        device_name = _clean_device_name(x_client_device) or "My iPhone"
        taken_at = x_taken_at

        raw_bytes: Optional[bytes] = None
        orig_name = _decode_header(x_filename)

        if "multipart/form-data" in content_type:
            form = await request.form()
            drive = form.get("drive") or drive
            folder_name = _clean_label(str(form.get("folder_name")), "") if form.get("folder_name") else folder_name
            if form.get("device_name"):
                device_name = _clean_device_name(str(form.get("device_name"))) or device_name
            taken_at = form.get("taken_at") or taken_at

            uploaded_obj = form.get("file")
            if not uploaded_obj or not hasattr(uploaded_obj, "read"):
                for _, val in form.items():
                    if hasattr(val, "read"):
                        uploaded_obj = val
                        break

            if not uploaded_obj or not hasattr(uploaded_obj, "read"):
                raise HTTPException(status_code=400, detail="No file found in upload form.")

            orig_name = orig_name or getattr(uploaded_obj, "filename", "") or ""
            raw_bytes = await uploaded_obj.read()
        else:
            raw_bytes = await request.body()
            if not raw_bytes:
                raise HTTPException(status_code=400, detail="Empty upload body.")

        if not orig_name:
            cd = request.headers.get("content-disposition") or ""
            m = re.search(r'filename\*?=(?:UTF-8\'\')?"?([^";]+)"?', cd, re.I)
            if m:
                orig_name = Path(unquote(m.group(1).strip())).name

        clean_orig = Path(orig_name).name.strip() if orig_name else ""
        clean_orig = "".join(c for c in clean_orig if c not in '<>:"/\\|?*').strip()

        if not clean_orig:
            ext = _guess_extension_from_bytes(raw_bytes[:32], content_type)
            orig_name = f"IMG_{int(time.time())}_{uuid.uuid4().hex[:4]}{ext}"
        elif "." not in clean_orig:
            ext = _guess_extension_from_bytes(raw_bytes[:32], content_type)
            orig_name = f"{clean_orig}{ext}"
        else:
            orig_name = clean_orig

        chosen_drive = str(drive or get_setting("default_upload_drive", default_drv) or default_drv)
        chosen_folder = _clean_label(folder_name or get_setting("default_upload_folder", "iPhone"), "iPhone")
        safe_folder = "".join(c for c in chosen_folder if c not in '<>:"/\\|?*').strip() or "PhoneBackup"

        base_folder_dir = Path(chosen_drive) / "LuminaVaultBackups" / safe_folder
        base_folder_dir.mkdir(parents=True, exist_ok=True)

        file_hash = _compute_bytes_hash(raw_bytes)
        with db_session() as conn:
            if _find_existing_backed_up_on_disk(conn, file_hash, orig_name, len(raw_bytes)):
                conn.execute(
                    "INSERT OR IGNORE INTO sync_aliases (filename, stem, file_hash) VALUES (?, ?, ?)",
                    (orig_name, Path(orig_name).stem, file_hash),
                )
                _phone_presence["last_seen_epoch"] = time.time()
                _phone_presence["device_name"] = device_name
                _touch_sync_session(
                    stage="checking",
                    message=f"Already backed up (skipped {orig_name})",
                    filename=orig_name,
                    skipped_inc=1,
                )
                return {"synced": True, "duplicate": True, "filename": orig_name}

        dest_dir = _resolve_upload_dest_dir(base_folder_dir, taken_at)
        dest_path = dest_dir / orig_name
        if dest_path.exists():
            if dest_path.stat().st_size == len(raw_bytes):
                with db_session() as conn:
                    conn.execute(
                        "INSERT OR IGNORE INTO sync_aliases (filename, stem, file_hash) VALUES (?, ?, ?)",
                        (orig_name, Path(orig_name).stem, file_hash),
                    )
                _phone_presence["last_seen_epoch"] = time.time()
                _phone_presence["device_name"] = device_name
                _touch_sync_session(
                    stage="checking",
                    message=f"Already backed up (skipped {orig_name})",
                    filename=orig_name,
                    skipped_inc=1,
                )
                return {"synced": True, "duplicate": True, "filename": orig_name}
            dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"

        dest_path.write_bytes(raw_bytes)
        return _finalize_uploaded_file(dest_path, base_folder_dir, safe_folder, device_name, taken_at, background_tasks)
    except HTTPException as exc:
        _touch_sync_session(stage="checking", message="Upload error", error=str(exc.detail))
        raise
    except Exception as exc:
        _touch_sync_session(stage="checking", message="Upload error", error=str(exc))
        raise HTTPException(status_code=500, detail=str(exc))


@app.post("/api/sync/chunk/init")
def init_chunk_upload(
    filename: str = Form(...),
    total_chunks: int = Form(...),
    file_size: int = Form(0),
    drive: Optional[str] = Form(None),
    folder_name: Optional[str] = Form(None),
):
    _phone_presence["last_seen_epoch"] = time.time()
    upload_id = uuid.uuid4().hex
    session_dir = TEMP_CHUNKS_DIR / upload_id
    session_dir.mkdir(parents=True, exist_ok=True)
    default_drv = _pick_largest_drive()
    clean_name = Path(filename).name
    clean_folder = _clean_label(folder_name or get_setting("default_upload_folder", "iPhone"), "iPhone")
    meta = {
        "filename": clean_name,
        "total_chunks": total_chunks,
        "file_size": int(file_size or 0),
        "received_bytes": 0,
        "drive": drive or get_setting("default_upload_drive", default_drv),
        "folder_name": clean_folder,
    }
    (session_dir / "meta.json").write_text(json.dumps(meta), encoding="utf-8")
    size_label = f" ({_fmt_bytes(file_size)})" if file_size > 0 else ""
    _touch_sync_session(
        stage="uploading",
        message=f"Receiving {clean_name}{size_label}...",
        filename=clean_name,
        file_size=file_size,
        received_bytes=0,
    )
    return {"upload_id": upload_id}


@app.post("/api/sync/chunk/part")
async def upload_chunk_part(
    upload_id: str = Form(...),
    chunk_index: int = Form(...),
    chunk: UploadFile = File(...),
):
    _phone_presence["last_seen_epoch"] = time.time()
    safe_id = "".join(c for c in upload_id if c.isalnum() or c in "-_")
    if not safe_id:
        raise HTTPException(status_code=400, detail="Invalid upload_id.")
    session_dir = TEMP_CHUNKS_DIR / safe_id
    if not session_dir.exists():
        raise HTTPException(status_code=404, detail="Upload session expired.")
    part_path = session_dir / f"part_{chunk_index:06d}"
    with open(part_path, "wb") as f:
        shutil.copyfileobj(chunk.file, f)

    part_size = part_path.stat().st_size
    meta_file = session_dir / "meta.json"
    fname = _sync_session["last_filename"] or "video"
    total_size = _sync_session["current_file_size"]
    total_chunks = 0
    received = _sync_session["received_bytes"] + part_size

    if meta_file.exists():
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
            fname = meta.get("filename", fname)
            total_size = int(meta.get("file_size") or 0)
            total_chunks = int(meta.get("total_chunks") or 0)
            received = int(meta.get("received_bytes") or 0) + part_size
            meta["received_bytes"] = received
            meta_file.write_text(json.dumps(meta), encoding="utf-8")
        except Exception:
            pass

    size_info = f"{_fmt_bytes(received)} / {_fmt_bytes(total_size)}" if total_size > 0 else _fmt_bytes(received)
    chunk_info = f"{chunk_index + 1}/{total_chunks}" if total_chunks > 0 else f"{chunk_index + 1}"
    _touch_sync_session(
        stage="uploading",
        message=f"Receiving {fname} ({size_info}) • chunk {chunk_info}",
        filename=fname,
        file_size=total_size,
        received_bytes=received,
    )
    return {"received": chunk_index}


@app.post("/api/sync/chunk/complete")
def complete_chunk_upload(
    background_tasks: BackgroundTasks,
    upload_id: str = Form(...),
    device_name: str = Form("My iPhone"),
    taken_at: Optional[str] = Form(None),
):
    safe_id = "".join(c for c in upload_id if c.isalnum() or c in "-_")
    if not safe_id:
        raise HTTPException(status_code=400, detail="Invalid upload_id.")
    session_dir = TEMP_CHUNKS_DIR / safe_id
    meta_file = session_dir / "meta.json"
    if not meta_file.exists():
        raise HTTPException(status_code=404, detail="Upload session not found.")

    meta = json.loads(meta_file.read_text(encoding="utf-8"))
    safe_folder = "".join(c for c in _clean_label(meta["folder_name"], "iPhone") if c not in '<>:"/\\|?*').strip() or "PhoneBackup"
    base_folder_dir = Path(meta["drive"]) / "LuminaVaultBackups" / safe_folder
    base_folder_dir.mkdir(parents=True, exist_ok=True)

    dest_dir = _resolve_upload_dest_dir(base_folder_dir, taken_at)
    dest_path = dest_dir / meta["filename"]
    if dest_path.exists():
        dest_path = dest_dir / f"{dest_path.stem}_{uuid.uuid4().hex[:4]}{dest_path.suffix}"

    try:
        with open(dest_path, "wb") as out:
            for idx in range(int(meta["total_chunks"])):
                part = session_dir / f"part_{idx:06d}"
                if not part.exists():
                    raise HTTPException(status_code=400, detail=f"Missing chunk {idx}")
                with open(part, "rb") as src:
                    shutil.copyfileobj(src, out, length=1024 * 1024)
    except Exception:
        dest_path.unlink(missing_ok=True)
        shutil.rmtree(session_dir, ignore_errors=True)
        raise

    shutil.rmtree(session_dir, ignore_errors=True)

    fhash = scanner.compute_file_hash(dest_path)
    clean_dev = _clean_device_name(device_name) or safe_folder
    with db_session() as conn:
        if _find_existing_backed_up_on_disk(conn, fhash, meta["filename"], dest_path.stat().st_size):
            conn.execute(
                "INSERT OR IGNORE INTO sync_aliases (filename, stem, file_hash) VALUES (?, ?, ?)",
                (meta["filename"], Path(meta["filename"]).stem, fhash),
            )
            dest_path.unlink(missing_ok=True)
            _phone_presence["last_seen_epoch"] = time.time()
            _phone_presence["device_name"] = clean_dev
            _touch_sync_session(
                stage="checking",
                message=f"Already backed up (skipped {meta['filename']})",
                filename=meta["filename"],
                skipped_inc=1,
            )
            return {"synced": True, "duplicate": True, "filename": meta["filename"]}

    return _finalize_uploaded_file(dest_path, base_folder_dir, safe_folder, clean_dev, taken_at, background_tasks)


@app.get("/api/sync/stats")
def sync_stats():
    with db_session() as conn:
        total_synced = conn.execute("SELECT COUNT(*) FROM sync_history").fetchone()[0]
        by_device = conn.execute(
            "SELECT device_name, COUNT(*) as count, MAX(synced_at) as last_sync FROM sync_history GROUP BY device_name"
        ).fetchall()
        recent = conn.execute("SELECT * FROM sync_history ORDER BY id DESC LIMIT 20").fetchall()
    return {
        "total_synced": total_synced,
        "by_device": rows_to_dicts(by_device),
        "recent": rows_to_dicts(recent),
    }


# ---------------- Web Push Notifications ----------------
@app.get("/api/push/vapid-key")
def get_vapid_public_key():
    return {"public_key": push_service.ensure_vapid_keys()}


@app.post("/api/push/subscribe")
def subscribe_push(req: PushSubReq):
    _phone_presence["last_seen_epoch"] = time.time()
    clean_dev = _clean_device_name(req.device_name) or "My iPhone"
    _phone_presence["device_name"] = clean_dev
    push_service.save_subscription(req.endpoint, req.p256dh, req.auth, clean_dev)
    return {"subscribed": True}


@app.post("/api/push/test")
def send_test_push():
    return push_service.send_push_to_all(
        title="LuminaVault Sync Ready",
        body="Your Windows PC is connected over Tailscale and ready for backup.",
        url="/",
    )


# ---------------- Serve Built PC Web UI ----------------
if (STATIC_DIR / "index.html").exists():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="ui_assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        static_root = STATIC_DIR.resolve()
        candidate = (STATIC_DIR / full_path).resolve()
        if full_path and candidate.is_relative_to(static_root) and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return HTMLResponse((STATIC_DIR / "index.html").read_text(encoding="utf-8"))

