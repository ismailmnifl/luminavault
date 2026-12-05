import hashlib
import os
import re
import threading
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

import psutil

from config import IGNORED_DIR_NAMES
from database import db_session

DOC_CATEGORY_EXTENSIONS: Dict[str, Set[str]] = {
    "pdf": {".pdf"},
    "word": {".doc", ".docx", ".odt", ".rtf", ".pages"},
    "spreadsheet": {".xls", ".xlsx", ".ods", ".csv", ".tsv", ".numbers"},
    "presentation": {".ppt", ".pptx", ".odp", ".key"},
    "text": {
        ".txt", ".md", ".markdown", ".log", ".json", ".xml",
        ".yaml", ".yml", ".ini", ".conf",
    },
    "ebook": {".epub", ".mobi"},
    "archive": {".zip", ".rar", ".7z", ".tar", ".gz"},
}

ALL_DOC_EXTENSIONS: Set[str] = {
    ext for exts in DOC_CATEGORY_EXTENSIONS.values() for ext in exts
}

EXT_TO_CATEGORY: Dict[str, str] = {
    ext: cat for cat, exts in DOC_CATEGORY_EXTENSIONS.items() for ext in exts
}

EXTRA_DOC_IGNORED_DIRS = IGNORED_DIR_NAMES | {
    "venv", ".venv", "env", "site-packages", "dist", "build",
    "luminavault", "temp_chunks", "thumbs", "vault_thumbs",
    "faces", "movie_posters", "ai_models", "cache", "logs",
    "$windows.~bt", "recovery", "perflogs", "msocache",
}

_doc_scan_lock = threading.Lock()
_cancel_doc_scan = threading.Event()
_doc_scan_state: Dict[str, Any] = {
    "scanning": False,
    "scanned_files": 0,
    "new_docs": 0,
    "current_path": "",
    "last_completed_at": None,
    "last_error": None,
}


def get_doc_scan_status() -> Dict[str, Any]:
    return dict(_doc_scan_state)


def request_doc_scan_stop() -> Dict[str, Any]:
    _cancel_doc_scan.set()
    return dict(_doc_scan_state)


def _compute_doc_hash(file_path: Path) -> str:
    size = file_path.stat().st_size
    h = hashlib.sha256()
    if size <= 40 * 1024 * 1024:
        with open(file_path, "rb") as f:
            while chunk := f.read(1024 * 1024):
                h.update(chunk)
        return h.hexdigest()
    h.update(str(size).encode("utf-8"))
    with open(file_path, "rb") as f:
        h.update(f.read(2 * 1024 * 1024))
        f.seek(max(0, size - 2 * 1024 * 1024))
        h.update(f.read(2 * 1024 * 1024))
    return f"fast_{h.hexdigest()}"


def _extract_document_text(file_path: Path, ext: str) -> str:
    """Lightweight text extraction for search using Python stdlib (+ pypdf if installed)."""
    try:
        if ext in DOC_CATEGORY_EXTENSIONS["text"] or ext in {".csv", ".tsv"}:
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                return f.read(48_000).strip()

        if ext in {".docx", ".pptx", ".xlsx", ".odt", ".odp", ".ods", ".epub"}:
            chunks: List[str] = []
            with zipfile.ZipFile(file_path, "r") as zf:
                for name in zf.namelist():
                    if name.endswith(".xml") or name.endswith(".xhtml") or name.endswith(".html"):
                        if any(
                            k in name
                            for k in ("document.xml", "sharedStrings.xml", "slide", "content.xml", "text")
                        ):
                            raw = zf.read(name)
                            try:
                                root = ET.fromstring(raw)
                                text = " ".join(t.strip() for t in root.itertext() if t and t.strip())
                                if text:
                                    chunks.append(text)
                            except Exception:
                                plain = re.sub(r"<[^>]+>", " ", raw.decode("utf-8", errors="ignore"))
                                chunks.append(plain)
                            if sum(len(c) for c in chunks) > 48_000:
                                break
            return re.sub(r"\s+", " ", " ".join(chunks)).strip()[:48_000]

        if ext == ".pdf":
            try:
                from pypdf import PdfReader  # type: ignore

                reader = PdfReader(str(file_path))
                parts = []
                for page in reader.pages[:25]:
                    txt = page.extract_text() or ""
                    if txt.strip():
                        parts.append(txt.strip())
                return "\n".join(parts)[:48_000]
            except Exception:
                return ""
    except Exception:
        return ""
    return ""


def _get_excluded_prefixes() -> List[str]:
    prefixes: List[str] = []
    with db_session() as conn:
        for r in conn.execute("SELECT path FROM excluded_folders").fetchall():
            prefixes.append(str(Path(r["path"]).resolve()).lower())
        for r in conn.execute("SELECT path FROM watched_folders WHERE is_private = 1").fetchall():
            prefixes.append(str(Path(r["path"]).resolve()).lower())
    return prefixes


def _is_excluded(path: Path, prefixes: List[str]) -> bool:
    p = str(path.resolve()).lower()
    return any(p == pref or p.startswith(pref + os.sep) or p.startswith(pref + "/") for pref in prefixes)


def index_single_document(
    file_path: Path,
    source_folder_id: Optional[int] = None,
    source_label: Optional[str] = None,
) -> Optional[int]:
    if not file_path.exists() or not file_path.is_file():
        return None
    ext = file_path.suffix.lower()
    if ext not in ALL_DOC_EXTENSIONS:
        return None

    try:
        fsize = file_path.stat().st_size
        mtime = datetime.fromtimestamp(file_path.stat().st_mtime).isoformat()
    except Exception:
        return None

    if fsize <= 0:
        return None

    resolved_str = str(file_path.resolve())
    drive_root = (
        (file_path.resolve().drive + "\\")
        if file_path.resolve().drive
        else (str(file_path.resolve().anchor) or "C:\\")
    )
    category = EXT_TO_CATEGORY.get(ext, "other")
    label = (source_label or file_path.parent.name or "Documents").strip()

    with db_session() as conn:
        existing = conn.execute(
            "SELECT id FROM documents WHERE current_path = ? OR original_path = ?",
            (resolved_str, resolved_str),
        ).fetchone()
        if existing:
            return existing["id"]

    fhash = _compute_doc_hash(file_path)
    extracted = _extract_document_text(file_path, ext)

    with db_session() as conn:
        cur = conn.execute(
            """
            INSERT INTO documents (
                file_hash, filename, original_path, current_path, drive_root,
                source_folder_id, source_label, doc_category, extension,
                file_size, extracted_text, modified_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                fhash,
                file_path.name,
                resolved_str,
                resolved_str,
                drive_root,
                source_folder_id,
                label,
                category,
                ext.lstrip("."),
                fsize,
                extracted,
                mtime,
            ),
        )
        return cur.lastrowid


def find_duplicate_documents() -> List[Dict[str, Any]]:
    """Finds exact duplicate non-deleted documents using SHA-256 file_hash."""
    groups: List[Dict[str, Any]] = []
    with db_session() as conn:
        dup_hashes = conn.execute(
            """
            SELECT file_hash, COUNT(*) as cnt, MAX(file_size) as file_size
            FROM documents
            WHERE deleted_at IS NULL AND file_hash IS NOT NULL AND file_hash != ''
            GROUP BY file_hash
            HAVING cnt > 1
            ORDER BY file_size DESC
            """
        ).fetchall()

        for dh in dup_hashes:
            rows = conn.execute(
                """
                SELECT id, filename, current_path, source_label, file_size, extension, modified_at
                FROM documents
                WHERE file_hash = ? AND deleted_at IS NULL
                ORDER BY id ASC
                """,
                (dh["file_hash"],),
            ).fetchall()
            items = [dict(r) for r in rows]
            if len(items) > 1:
                groups.append(
                    {
                        "file_hash": dh["file_hash"],
                        "file_size": int(dh["file_size"] or 0),
                        "count": len(items),
                        "reclaimable_bytes": int(dh["file_size"] or 0) * (len(items) - 1),
                        "items": items,
                    }
                )
    return groups


def purge_expired_doc_trash(days: int = 30) -> List[int]:
    """Returns document IDs that have been in Trash longer than `days` days."""
    cutoff = (datetime.now() - timedelta(days=days)).isoformat()
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ?",
            (cutoff,),
        ).fetchall()
        return [r["id"] for r in rows]


def scour_pc_for_documents(drives: Optional[List[str]] = None) -> Dict[str, Any]:
    with _doc_scan_lock:
        _cancel_doc_scan.clear()
        _doc_scan_state.update(
            {
                "scanning": True,
                "scanned_files": 0,
                "new_docs": 0,
                "current_path": "",
                "last_error": None,
            }
        )
        try:
            excluded = _get_excluded_prefixes()
            with db_session() as conn:
                known_paths = {
                    r["current_path"].lower()
                    for r in conn.execute("SELECT current_path FROM documents").fetchall()
                    if r["current_path"]
                }

            roots: List[Path] = []
            if drives:
                roots = [Path(d) for d in drives if Path(d).exists()]
            else:
                for part in psutil.disk_partitions(all=False):
                    if "cdrom" in part.opts.lower() or not part.fstype:
                        continue
                    roots.append(Path(part.mountpoint))

            for root in roots:
                if _cancel_doc_scan.is_set():
                    break
                for dirpath, dirnames, filenames in os.walk(root):
                    if _cancel_doc_scan.is_set():
                        break
                    dirnames[:] = [
                        d
                        for d in dirnames
                        if d.lower() not in EXTRA_DOC_IGNORED_DIRS
                        and not d.startswith(".")
                        and not _is_excluded(Path(dirpath) / d, excluded)
                    ]
                    for fname in filenames:
                        if _cancel_doc_scan.is_set():
                            break
                        ext = Path(fname).suffix.lower()
                        if ext not in ALL_DOC_EXTENSIONS:
                            continue
                        fpath = Path(dirpath) / fname
                        _doc_scan_state["scanned_files"] += 1
                        _doc_scan_state["current_path"] = str(fpath)
                        norm = str(fpath.resolve()).lower()
                        if norm in known_paths:
                            continue
                        if index_single_document(fpath):
                            known_paths.add(norm)
                            _doc_scan_state["new_docs"] += 1

            _doc_scan_state["last_completed_at"] = datetime.now().isoformat()
            return dict(_doc_scan_state)
        except Exception as exc:
            _doc_scan_state["last_error"] = str(exc)
            return dict(_doc_scan_state)
        finally:
            _doc_scan_state["scanning"] = False
            _doc_scan_state["current_path"] = ""