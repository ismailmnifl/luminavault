import base64
import ctypes
import hashlib
import os
import secrets
import shutil
import time
from pathlib import Path
from typing import Dict, Optional, Tuple
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from config import VAULT_STORE_FOLDER, VAULT_THUMBS_DIR, THUMBS_DIR, TEMP_CHUNKS_DIR
from database import db_session, get_setting, set_setting

ph = PasswordHasher()

# In-memory vault session tokens: token -> {"exp": float, "is_decoy": bool, "key": Optional[bytes]}
_ACTIVE_VAULT_SESSIONS: Dict[str, Dict] = {}
_LAST_MASTER_KEY: Optional[bytes] = None
VAULT_SESSION_TTL_SECONDS = 900  # 15 minutes auto-lock

ENC_MAGIC = b"LVENC1"
FILE_ATTRIBUTE_HIDDEN = 0x02
FILE_ATTRIBUTE_SYSTEM = 0x04
FILE_ATTRIBUTE_NORMAL = 0x80


def _set_windows_hidden(path: Path, hidden: bool) -> None:
    if os.name != "nt" or not path.exists():
        return
    try:
        attrs = (FILE_ATTRIBUTE_HIDDEN | FILE_ATTRIBUTE_SYSTEM) if hidden else FILE_ATTRIBUTE_NORMAL
        ctypes.windll.kernel32.SetFileAttributesW(str(path), attrs)
    except Exception:
        pass


def _is_under_folder(file_path: Path, folder_path: Path) -> bool:
    fp = str(file_path.resolve()).lower()
    dp = str(folder_path.resolve()).lower()
    return fp == dp or fp.startswith(dp + os.sep) or fp.startswith(dp + "/")


def _get_vault_dir_for_drive(drive_root: str) -> Path:
    root = Path(drive_root)
    vault_dir = root / VAULT_STORE_FOLDER
    if not vault_dir.exists():
        vault_dir.mkdir(parents=True, exist_ok=True)
    _set_windows_hidden(vault_dir, True)
    return vault_dir


def _cleanup_expired_sessions() -> None:
    now = time.time()
    expired = [tok for tok, info in _ACTIVE_VAULT_SESSIONS.items() if info["exp"] < now]
    for tok in expired:
        _ACTIVE_VAULT_SESSIONS.pop(tok, None)


def _get_or_create_enc_salt() -> bytes:
    raw = get_setting("vault_enc_salt")
    if raw:
        try:
            return base64.b64decode(raw)
        except Exception:
            pass
    salt = os.urandom(16)
    set_setting("vault_enc_salt", base64.b64encode(salt).decode("ascii"))
    return salt


def _derive_aes_key(pin: str) -> bytes:
    salt = _get_or_create_enc_salt()
    return hashlib.pbkdf2_hmac("sha256", pin.strip().encode("utf-8"), salt, 120_000, dklen=32)


def is_encryption_enabled() -> bool:
    return get_setting("vault_encrypt_files", "0") == "1"


def set_encryption_enabled(enabled: bool) -> None:
    set_setting("vault_encrypt_files", "1" if enabled else "0")


def encrypt_file_bytes(raw_bytes: bytes, key: bytes) -> bytes:
    if raw_bytes.startswith(ENC_MAGIC):
        return raw_bytes
    nonce = os.urandom(12)
    aes = AESGCM(key)
    ct = aes.encrypt(nonce, raw_bytes, None)
    return ENC_MAGIC + nonce + ct


def decrypt_file_bytes(enc_bytes: bytes, key: bytes) -> bytes:
    if not enc_bytes.startswith(ENC_MAGIC):
        return enc_bytes
    nonce = enc_bytes[len(ENC_MAGIC) : len(ENC_MAGIC) + 12]
    ct = enc_bytes[len(ENC_MAGIC) + 12 :]
    aes = AESGCM(key)
    return aes.decrypt(nonce, ct, None)


def read_vault_file_decrypted(file_path: Path, token: Optional[str] = None) -> bytes:
    data = file_path.read_bytes()
    if not data.startswith(ENC_MAGIC):
        return data
    key = get_session_key(token) or _LAST_MASTER_KEY
    if not key:
        raise ValueError("Vault encryption key unavailable. Unlock vault with PIN.")
    return decrypt_file_bytes(data, key)


def decrypt_vault_file_to_temp(file_path: Path, token: Optional[str] = None) -> Path:
    """
    Decrypts an AES-256-GCM vault file to a temporary file with its original media extension
    so HTTP Range requests and FFmpeg HLS can stream/seek without holding the video in RAM.
    """
    raw = read_vault_file_decrypted(file_path, token)
    clean_ext = file_path.with_suffix("").suffix.lower() if file_path.suffix.lower() == ".lvault" else file_path.suffix.lower()
    if not clean_ext:
        clean_ext = ".mp4"
    TEMP_CHUNKS_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = TEMP_CHUNKS_DIR / f"vdec_{secrets.token_hex(8)}{clean_ext}"
    tmp_path.write_bytes(raw)
    del raw
    return tmp_path


def has_pin() -> bool:
    return bool(get_setting("vault_pin_hash"))


def has_decoy_pin() -> bool:
    return bool(get_setting("vault_decoy_pin_hash"))


def set_pin(new_pin: str, current_pin: Optional[str] = None) -> Tuple[bool, str]:
    global _LAST_MASTER_KEY
    clean_pin = new_pin.strip()
    if not clean_pin.isdigit() or not (4 <= len(clean_pin) <= 8):
        return False, "PIN must be 4 to 8 digits."

    existing_hash = get_setting("vault_pin_hash")
    if existing_hash:
        if not current_pin:
            return False, "Current PIN is required."
        try:
            ph.verify(existing_hash, current_pin.strip())
        except VerifyMismatchError:
            return False, "Current PIN is incorrect."

    set_setting("vault_pin_hash", ph.hash(clean_pin))
    _LAST_MASTER_KEY = _derive_aes_key(clean_pin)
    return True, "PIN updated."


def set_decoy_pin(decoy_pin: Optional[str], current_pin: str) -> Tuple[bool, str]:
    existing_hash = get_setting("vault_pin_hash")
    if not existing_hash:
        return False, "Create a primary Vault PIN first."
    try:
        ph.verify(existing_hash, current_pin.strip())
    except VerifyMismatchError:
        return False, "Primary PIN is incorrect."

    if not decoy_pin or not decoy_pin.strip():
        set_setting("vault_decoy_pin_hash", "")
        return True, "Decoy PIN cleared."

    clean_decoy = decoy_pin.strip()
    if not clean_decoy.isdigit() or not (4 <= len(clean_decoy) <= 8):
        return False, "Decoy PIN must be 4 to 8 digits."
    if clean_decoy == current_pin.strip():
        return False, "Decoy PIN must be different from your primary PIN."

    set_setting("vault_decoy_pin_hash", ph.hash(clean_decoy))
    return True, "Decoy PIN saved."


def unlock_vault(pin: str) -> Optional[str]:
    global _LAST_MASTER_KEY
    _cleanup_expired_sessions()
    clean = pin.strip()

    existing_hash = get_setting("vault_pin_hash")
    if existing_hash:
        try:
            ph.verify(existing_hash, clean)
            key = _derive_aes_key(clean)
            _LAST_MASTER_KEY = key
            token = secrets.token_urlsafe(32)
            _ACTIVE_VAULT_SESSIONS[token] = {
                "exp": time.time() + VAULT_SESSION_TTL_SECONDS,
                "is_decoy": False,
                "key": key,
            }
            return token
        except VerifyMismatchError:
            pass

    decoy_hash = get_setting("vault_decoy_pin_hash")
    if decoy_hash:
        try:
            ph.verify(decoy_hash, clean)
            token = secrets.token_urlsafe(32)
            _ACTIVE_VAULT_SESSIONS[token] = {
                "exp": time.time() + VAULT_SESSION_TTL_SECONDS,
                "is_decoy": True,
                "key": None,
            }
            return token
        except VerifyMismatchError:
            pass

    return None


def verify_vault_token(token: Optional[str]) -> bool:
    if not token:
        return False
    _cleanup_expired_sessions()
    info = _ACTIVE_VAULT_SESSIONS.get(token)
    if not info or info["exp"] < time.time():
        return False
    info["exp"] = time.time() + VAULT_SESSION_TTL_SECONDS
    return True


def is_decoy_token(token: Optional[str]) -> bool:
    if not token:
        return False
    info = _ACTIVE_VAULT_SESSIONS.get(token)
    return bool(info and info.get("is_decoy"))


def get_session_key(token: Optional[str]) -> Optional[bytes]:
    if not token:
        return None
    info = _ACTIVE_VAULT_SESSIONS.get(token)
    return info.get("key") if info else None


def lock_vault(token: Optional[str]) -> None:
    global _LAST_MASTER_KEY
    if token:
        _ACTIVE_VAULT_SESSIONS.pop(token, None)
    if not _ACTIVE_VAULT_SESSIONS:
        _LAST_MASTER_KEY = None


def _move_thumb_to_vault(thumb_path: Optional[str]) -> Optional[str]:
    if not thumb_path:
        return None
    src = Path(thumb_path)
    if not src.exists():
        return thumb_path
    if VAULT_THUMBS_DIR in src.parents:
        return str(src)
    dst = VAULT_THUMBS_DIR / src.name
    try:
        shutil.move(str(src), str(dst))
        return str(dst)
    except Exception:
        return thumb_path


def _move_thumb_to_public(thumb_path: Optional[str]) -> Optional[str]:
    if not thumb_path:
        return None
    src = Path(thumb_path)
    if not src.exists():
        return thumb_path
    if THUMBS_DIR in src.parents:
        return str(src)
    dst = THUMBS_DIR / src.name
    try:
        shutil.move(str(src), str(dst))
        return str(dst)
    except Exception:
        return thumb_path


def hide_media_item_on_disk(
    media_id: int,
    review_status: str = "confirmed_private",
    encrypt: Optional[bool] = None,
) -> bool:
    """Moves file into <drive>/.LuminaVaultStore with Windows hidden+system flags and optional AES-256-GCM encryption."""
    with db_session() as conn:
        row = conn.execute(
            "SELECT id, original_path, current_path, drive_root, thumb_path, is_hidden_on_disk, is_encrypted FROM media_items WHERE id = ?",
            (media_id,),
        ).fetchone()
        if not row:
            return False

        current = Path(row["current_path"])
        new_thumb = _move_thumb_to_vault(row["thumb_path"])
        new_path_str = str(current)
        hidden_flag = row["is_hidden_on_disk"]
        enc_flag = row["is_encrypted"] if "is_encrypted" in row.keys() else 0

        if current.exists() and VAULT_STORE_FOLDER not in current.parts:
            vault_dir = _get_vault_dir_for_drive(row["drive_root"])
            ext = current.suffix
            target = vault_dir / f"m_{media_id}_{secrets.token_hex(4)}{ext}.lvault"
            shutil.move(str(current), str(target))
            _set_windows_hidden(target, True)
            new_path_str = str(target)
            hidden_flag = 1
            current = target
        elif VAULT_STORE_FOLDER in current.parts and current.exists():
            _set_windows_hidden(current, True)
            hidden_flag = 1

        should_encrypt = is_encryption_enabled() if encrypt is None else encrypt
        if should_encrypt and current.exists() and _LAST_MASTER_KEY and not enc_flag:
            try:
                fsize = current.stat().st_size
                if fsize <= 250 * 1024 * 1024:
                    raw = current.read_bytes()
                    enc = encrypt_file_bytes(raw, _LAST_MASTER_KEY)
                    current.write_bytes(enc)
                    enc_flag = 1
            except Exception:
                pass

        conn.execute(
            """
            UPDATE media_items
            SET current_path = ?, thumb_path = ?, is_private = 1,
                is_hidden_on_disk = ?, is_encrypted = ?, vault_review_status = ?
            WHERE id = ?
            """,
            (new_path_str, new_thumb, hidden_flag, enc_flag, review_status, media_id),
        )
        return True


def reveal_media_item_on_disk(media_id: int, keep_in_private_vault: bool = True) -> bool:
    """Restores a hidden file (and decrypts if encrypted) back to its original Explorer folder."""
    with db_session() as conn:
        row = conn.execute(
            "SELECT id, original_path, current_path, thumb_path, is_encrypted FROM media_items WHERE id = ?",
            (media_id,),
        ).fetchone()
        if not row:
            return False

        current = Path(row["current_path"])
        original = Path(row["original_path"])
        restored_path = str(current)
        enc_flag = row["is_encrypted"] if "is_encrypted" in row.keys() else 0

        def _has_enc_magic(p: Path) -> bool:
            try:
                with open(p, "rb") as f:
                    return f.read(6) == ENC_MAGIC
            except Exception:
                return False

        if current.exists() and (enc_flag or _has_enc_magic(current)):
            if _LAST_MASTER_KEY:
                try:
                    raw = read_vault_file_decrypted(current)
                    current.write_bytes(raw)
                    enc_flag = 0
                except Exception:
                    pass

        if current.exists() and VAULT_STORE_FOLDER in current.parts:
            original.parent.mkdir(parents=True, exist_ok=True)
            target = original
            if target.exists():
                target = original.parent / f"{original.stem}_restored_{media_id}{original.suffix}"
            _set_windows_hidden(current, False)
            shutil.move(str(current), str(target))
            restored_path = str(target)

        new_thumb = row["thumb_path"]
        is_private = 1 if keep_in_private_vault else 0
        review_status = "confirmed_private" if keep_in_private_vault else "approved_safe"
        if not keep_in_private_vault:
            new_thumb = _move_thumb_to_public(row["thumb_path"])

        conn.execute(
            """
            UPDATE media_items
            SET current_path = ?, thumb_path = ?, is_private = ?,
                is_hidden_on_disk = 0, is_encrypted = ?, vault_review_status = ?
            WHERE id = ?
            """,
            (restored_path, new_thumb, is_private, enc_flag, review_status, media_id),
        )
        return True


def toggle_folder_privacy(folder_id: int, make_private: bool, hide_on_disk: bool = True) -> Dict[str, int]:
    """Marks/unmarks an entire folder as Private and hides/restores its files on disk."""
    affected = 0
    with db_session() as conn:
        folder = conn.execute("SELECT * FROM watched_folders WHERE id = ?", (folder_id,)).fetchone()
        if not folder:
            return {"affected": 0}

        media_rows = conn.execute(
            "SELECT id FROM media_items WHERE source_folder_id = ?", (folder_id,)
        ).fetchall()

        conn.execute(
            "UPDATE watched_folders SET is_private = ?, hidden_on_disk = ? WHERE id = ?",
            (1 if make_private else 0, 1 if (make_private and hide_on_disk) else 0, folder_id),
        )

    for row in media_rows:
        if make_private and hide_on_disk:
            if hide_media_item_on_disk(row["id"], "confirmed_private"):
                affected += 1
        elif make_private and not hide_on_disk:
            if reveal_media_item_on_disk(row["id"], keep_in_private_vault=True):
                affected += 1
        else:
            if reveal_media_item_on_disk(row["id"], keep_in_private_vault=False):
                affected += 1

    with db_session() as conn:
        folder_path = Path(folder["path"])
        movies = conn.execute("SELECT id, original_path, current_path FROM movies").fetchall()
        for mv in movies:
            if _is_under_folder(Path(mv["original_path"]), folder_path):
                if make_private and hide_on_disk:
                    _hide_movie_row(conn, mv["id"])
                elif make_private and not hide_on_disk:
                    _reveal_movie_row(conn, mv["id"], keep_private=True)
                else:
                    _reveal_movie_row(conn, mv["id"], keep_private=False)

    return {"affected": affected}


def toggle_folder_disk_visibility(folder_id: int, show_on_disk: bool) -> Dict[str, int]:
    """While folder remains inside PIN-locked Private Vault, toggles whether files are visible on disk."""
    affected = 0
    with db_session() as conn:
        folder = conn.execute("SELECT * FROM watched_folders WHERE id = ?", (folder_id,)).fetchone()
        if not folder:
            return {"affected": 0}
        media_rows = conn.execute(
            "SELECT id FROM media_items WHERE source_folder_id = ? AND is_private = 1",
            (folder_id,),
        ).fetchall()
        conn.execute(
            "UPDATE watched_folders SET hidden_on_disk = ? WHERE id = ?",
            (0 if show_on_disk else 1, folder_id),
        )

    for row in media_rows:
        if show_on_disk:
            if reveal_media_item_on_disk(row["id"], keep_in_private_vault=True):
                affected += 1
        else:
            if hide_media_item_on_disk(row["id"], "confirmed_private"):
                affected += 1

    with db_session() as conn:
        folder_path = Path(folder["path"])
        movies = conn.execute("SELECT id, original_path FROM movies WHERE is_private = 1").fetchall()
        for mv in movies:
            if _is_under_folder(Path(mv["original_path"]), folder_path):
                if show_on_disk:
                    _reveal_movie_row(conn, mv["id"], keep_private=True)
                else:
                    _hide_movie_row(conn, mv["id"])

    return {"affected": affected}


def _hide_movie_row(conn, movie_id: int) -> None:
    mv = conn.execute("SELECT * FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not mv:
        return
    current = Path(mv["current_path"])
    new_path = str(current)
    hidden = mv["is_hidden_on_disk"]
    if current.exists() and VAULT_STORE_FOLDER not in current.parts:
        drive_root = current.drive + "\\" if current.drive else str(current.anchor)
        vault_dir = _get_vault_dir_for_drive(drive_root)
        target = vault_dir / f"mv_{movie_id}_{secrets.token_hex(4)}{current.suffix}.lvault"
        shutil.move(str(current), str(target))
        _set_windows_hidden(target, True)
        new_path = str(target)
        hidden = 1
    conn.execute(
        "UPDATE movies SET current_path = ?, is_private = 1, is_hidden_on_disk = ? WHERE id = ?",
        (new_path, hidden, movie_id),
    )


def _reveal_movie_row(conn, movie_id: int, keep_private: bool) -> None:
    mv = conn.execute("SELECT * FROM movies WHERE id = ?", (movie_id,)).fetchone()
    if not mv:
        return
    current = Path(mv["current_path"])
    original = Path(mv["original_path"])
    restored = str(current)
    if current.exists() and VAULT_STORE_FOLDER in current.parts:
        original.parent.mkdir(parents=True, exist_ok=True)
        target = original if not original.exists() else original.parent / f"{original.stem}_restored_{movie_id}{original.suffix}"
        _set_windows_hidden(current, False)
        shutil.move(str(current), str(target))
        restored = str(target)
    conn.execute(
        "UPDATE movies SET current_path = ?, is_private = ?, is_hidden_on_disk = 0 WHERE id = ?",
        (restored, 1 if keep_private else 0, movie_id),
    )


def review_ai_flagged_item(media_id: int, decision: str) -> bool:
    """
    decision == 'confirm_private' -> hides on disk in Private Vault
    decision == 'mark_safe' -> restores to public gallery & disk
    """
    if decision == "confirm_private":
        return hide_media_item_on_disk(media_id, "confirmed_private")
    elif decision == "mark_safe":
        return reveal_media_item_on_disk(media_id, keep_in_private_vault=False)
    return False