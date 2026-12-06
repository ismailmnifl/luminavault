import hashlib
import os
import re
import threading
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import psutil

from config import DATA_DIR, IGNORED_DIR_NAMES
from database import db_session

_WIN_REPARSE_MOUNT_POINT = 0xA0000003
_WIN_REPARSE_SYMLINK = 0xA000000C
_WIN_CLOUD_PLACEHOLDER_ATTRS = 0x00400000 | 0x00040000 | 0x00001000

DOC_CATEGORY_EXTENSIONS: Dict[str, Set[str]] = {
    "pdf": {".pdf"},
    "word": {".doc", ".docx", ".odt", ".rtf", ".pages"},
    "spreadsheet": {".xls", ".xlsx", ".ods", ".csv", ".tsv", ".numbers"},
    "presentation": {".ppt", ".pptx", ".odp", ".key"},
    "text": {
        ".txt", ".md", ".markdown", ".log", ".json", ".xml",
        ".yaml", ".yml", ".ini", ".conf",
    },
    "design": {".svg"},
    "ebook": {".epub", ".mobi"},
    "archive": {".zip", ".rar", ".7z", ".tar", ".gz"},
}

DEFAULT_EXCLUDED_DOC_EXTENSIONS: Set[str] = {
    "ini", "yaml", "yml", "json", "md", "markdown", "xml", "conf", "log",
}

ALL_DOC_EXTENSIONS: Set[str] = {
    ext for exts in DOC_CATEGORY_EXTENSIONS.values() for ext in exts
}

EXT_TO_CATEGORY: Dict[str, str] = {
    ext: cat for cat, exts in DOC_CATEGORY_EXTENSIONS.items() for ext in exts
}

# Ignore system junctions, game libraries, and dev caches that trigger WinError 5 or bloat index
EXTRA_DOC_IGNORED_DIRS = IGNORED_DIR_NAMES | {
    "venv", ".venv", "env", "site-packages", "dist", "build",
    "temp_chunks", "thumbs", "vault_thumbs",
    "faces", "movie_posters", "ai_models", "cache", "logs",
    "$windows.~bt", "recovery", "perflogs", "msocache",
    "documents and settings", "all users", "default user",
    "application data", "local settings", "my documents",
    "nethood", "net hood", "printhood", "print hood",
    "recent", "sendto", "start menu", "templates",
    "intel", "nvidia", "amd", "windowsapps", "xboxgames",
    "steamlibrary", "epic games", "riot games", "onedrivetemp",
    "target", ".gradle", ".m2", ".cargo", ".npm", ".nuget",
    "$recycle.bin", "system volume information",
}

_doc_scan_lock = threading.Lock()
_cancel_doc_scan = threading.Event()
_doc_scan_state: Dict[str, Any] = {
    "scanning": False,
    "scanned_files": 0,
    "new_docs": 0,
    "current_path": "",
    "target": "",
    "last_completed_at": None,
    "last_error": None,
}


def get_excluded_doc_extensions() -> Set[str]:
    try:
        import json
        with db_session() as conn:
            row = conn.execute("SELECT value FROM settings WHERE key = 'doc_excluded_extensions'").fetchone()
        if row and row["value"] is not None:
            parsed = json.loads(row["value"])
            if isinstance(parsed, list):
                return {str(x).lower().lstrip(".") for x in parsed if str(x).strip()}
    except Exception:
        pass
    return set(DEFAULT_EXCLUDED_DOC_EXTENSIONS)
def get_doc_scan_status() -> Dict[str, Any]:
    return dict(_doc_scan_state)


def request_doc_scan_stop() -> Dict[str, Any]:
    _cancel_doc_scan.set()
def get_doc_scan_status() -> Dict[str, Any]:
    return dict(_doc_scan_state)


def _is_cloud_placeholder(file_path: Path) -> bool:
    """Detect Windows OneDrive / cloud-only files so reading bytes won't stall on download."""
    if os.name != "nt":
        return False
    try:
        attrs = getattr(os.stat(file_path, follow_symlinks=False), "st_file_attributes", 0)
        return bool(attrs & _WIN_CLOUD_PLACEHOLDER_ATTRS)
    except Exception:
        return False


def _compute_doc_hash(file_path: Path, cloud_placeholder: bool = False) -> str:
    try:
        st = file_path.stat()
        size = st.st_size
        if cloud_placeholder:
            return f"stat_{size}_{int(st.st_mtime)}"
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
    except Exception:
        # Fallback to stat hash if file is locked by Word/OneDrive/System
        try:
            st = file_path.stat()
            return f"stat_{st.st_size}_{int(st.st_mtime)}"
        except Exception:
            return f"name_{file_path.name}"


def _extract_document_text(file_path: Path, ext: str, cloud_placeholder: bool = False) -> str:
    """Lightweight text extraction for search using Python stdlib (+ pypdf if installed)."""
    if cloud_placeholder:
        return ""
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
    try:
        prefixes.append(str(DATA_DIR.resolve()).lower())
    except Exception:
        prefixes.append(str(DATA_DIR).lower())
    with db_session() as conn:
        for r in conn.execute("SELECT path FROM excluded_folders").fetchall():
            try:
                prefixes.append(str(Path(r["path"]).resolve()).lower())
            except Exception:
                prefixes.append(str(r["path"]).lower())
        for r in conn.execute("SELECT path FROM watched_folders WHERE is_private = 1").fetchall():
            try:
                prefixes.append(str(Path(r["path"]).resolve()).lower())
            except Exception:
                prefixes.append(str(r["path"]).lower())
    return prefixes


def _is_reparse_junction_or_symlink(full_path: str) -> bool:
    if os.path.islink(full_path):
        return True
    if os.name == "nt":
        try:
            st = os.stat(full_path, follow_symlinks=False)
            tag = getattr(st, "st_reparse_tag", 0)
            if tag in (_WIN_REPARSE_MOUNT_POINT, _WIN_REPARSE_SYMLINK):
                return True
        except Exception:
            return True
    return False


def _is_excluded_dir(
    dirpath: str,
    d: str,
    excluded_prefixes: List[str],
    visited_dirs: Optional[Set[str]] = None,
) -> bool:
    d_lower = d.lower()
    if d_lower in EXTRA_DOC_IGNORED_DIRS or d.startswith(".") or d.startswith("$"):
        return True
    full_path = os.path.join(dirpath, d)
    try:
        # Stop Windows NTFS junction/symlink loops & permission errors without skipping OneDrive
        if _is_reparse_junction_or_symlink(full_path):
            return True
        p_res = str(Path(full_path).resolve()).lower()
        if visited_dirs is not None and p_res in visited_dirs:
            return True
        for pref in excluded_prefixes:
            if p_res == pref or p_res.startswith(pref + os.sep) or p_res.startswith(pref + "/"):
                return True
    except Exception:
        return True
    return False


def index_single_document(
    file_path: Path,
    source_folder_id: Optional[int] = None,
    source_label: Optional[str] = None,
    skip_db_check: bool = False,
) -> Optional[int]:
    try:
        if not file_path.exists() or not file_path.is_file():
            return None
        ext = file_path.suffix.lower()
        if ext not in ALL_DOC_EXTENSIONS:
            return None
        if ext.lstrip(".") in get_excluded_doc_extensions():
            return None

        st = file_path.stat()
        fsize = st.st_size
        if fsize <= 0:
            return None

        mtime = datetime.fromtimestamp(st.st_mtime).isoformat()
        try:
            resolved_str = str(file_path.resolve())
        except Exception:
            resolved_str = str(file_path)

        drive_str = file_path.drive
        if not drive_str and len(resolved_str) >= 2 and resolved_str[1] == ":":
            drive_str = resolved_str[:2]
        drive_root = (drive_str.upper() + "\\") if drive_str else "C:\\"

        category = EXT_TO_CATEGORY.get(ext, "other")
        default_label = f"Drive {drive_root[0]}"
        parts = [p for p in file_path.parts]
        for idx, part in enumerate(parts):
            if part.lower() == "luminavaultbackups" and idx + 1 < len(parts) - 1:
                default_label = parts[idx + 1]
                break
        label = (source_label or default_label).strip()

        if not skip_db_check:
            with db_session() as conn:
                existing = conn.execute(
                    "SELECT id FROM documents WHERE current_path = ? OR original_path = ?",
                    (resolved_str, resolved_str),
                ).fetchone()
                if existing:
                    return existing["id"]

        cloud_only = _is_cloud_placeholder(file_path)
        fhash = _compute_doc_hash(file_path, cloud_placeholder=cloud_only)
        extracted = _extract_document_text(file_path, ext, cloud_placeholder=cloud_only)

        with db_session() as conn:
            cur = conn.execute(
                """
                INSERT OR IGNORE INTO documents (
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
            if cur.lastrowid:
                return cur.lastrowid
            row = conn.execute(
                "SELECT id FROM documents WHERE current_path = ?",
                (resolved_str,),
            ).fetchone()
            return row["id"] if row else None
    except Exception:
        return None


def find_duplicate_documents() -> List[Dict[str, Any]]:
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
    cutoff = (datetime.now() - timedelta(days=days)).isoformat()
    with db_session() as conn:
        rows = conn.execute(
            "SELECT id FROM documents WHERE deleted_at IS NOT NULL AND deleted_at < ?",
            (cutoff,),
        ).fetchall()
        return [r["id"] for r in rows]


def _normalize_target_path(raw: str) -> Path:
    val = str(raw or "").strip()
    if os.name == "nt" and len(val) == 2 and val[1] == ":":
        val = val + "\\"
    return Path(val)


def _user_priority_dirs() -> List[Path]:
    home = Path.home()
    candidates = [
        home / "Documents",
        home / "Desktop",
        home / "Downloads",
        home / "OneDrive" / "Documents",
        home / "OneDrive" / "Desktop",
        home / "OneDrive" / "Bureau",
        home / "OneDrive",
    ]
    out: List[Path] = []
    seen: Set[str] = set()
    for p in candidates:
        try:
            if p.exists() and p.is_dir():
                key = str(p.resolve()).lower()
                if key not in seen:
                    seen.add(key)
                    out.append(p)
        except Exception:
            continue
    return out


def scour_pc_for_documents(drives: Optional[List[str]] = None) -> Dict[str, Any]:
    with _doc_scan_lock:
        _cancel_doc_scan.clear()
        target_label = ", ".join(drives) if drives else "All PC Drives"
        _doc_scan_state.update(
            {
                "scanning": True,
                "scanned_files": 0,
                "new_docs": 0,
                "current_path": "",
                "target": target_label,
                "last_error": None,
            }
        )
        try:
            excluded = _get_excluded_prefixes()
            with db_session() as conn:
                known_paths: Set[str] = set()
                for r in conn.execute("SELECT current_path, original_path FROM documents").fetchall():
                    if r["current_path"]:
                        known_paths.add(r["current_path"].lower())
                    if r["original_path"]:
                        known_paths.add(r["original_path"].lower())

            roots: List[Path] = []
            if drives:
                requested = [_normalize_target_path(d) for d in drives if _normalize_target_path(d).exists()]
                # If scanning C:\ root explicitly, check user's Documents/Desktop/Downloads first
                has_c_root = any(str(p).upper().rstrip("\\") == "C:" for p in requested)
                if has_c_root:
                    for p in _user_priority_dirs():
                        if str(p).upper().startswith("C:"):
                            roots.append(p)
                roots.extend(requested)
            else:
                drive_roots: List[Path] = []
                for part in psutil.disk_partitions(all=False):
                    if "cdrom" in part.opts.lower() or not part.fstype:
                        continue
                    drive_roots.append(Path(part.mountpoint))
                # Prioritize user folders first, then non-C data drives (D:\, E:\), then rest of C:\
                drive_roots.sort(key=lambda r: 1 if str(r).upper().startswith("C:") else 0)
                roots.extend(_user_priority_dirs())
                roots.extend(drive_roots)

            excluded_exts = get_excluded_doc_extensions()
            visited_dirs: Set[str] = set()

            for root in roots:
                if _cancel_doc_scan.is_set():
                    break
                if not root.exists() or not root.is_dir():
                    continue
                for dirpath, dirnames, filenames in os.walk(str(root)):
                    if _cancel_doc_scan.is_set():
                        break

                    try:
                        resolved_dir = str(Path(dirpath).resolve()).lower()
                    except Exception:
                        resolved_dir = dirpath.lower()
                    if resolved_dir in visited_dirs:
                        dirnames[:] = []
                        continue
                    visited_dirs.add(resolved_dir)

                    # Filter out junction points, hidden folders, already-visited priority dirs, and ignored dirs
                    dirnames[:] = [
                        d for d in dirnames
                        if not _is_excluded_dir(dirpath, d, excluded, visited_dirs)
                    ]

                    for fname in filenames:
                        if _cancel_doc_scan.is_set():
                            break
                        try:
                            fpath = Path(dirpath) / fname
                            ext = fpath.suffix.lower()
                            if ext not in ALL_DOC_EXTENSIONS or ext.lstrip(".") in excluded_exts:
                                continue

                            _doc_scan_state["scanned_files"] += 1
                            _doc_scan_state["current_path"] = str(fpath)

                            try:
                                norm = str(fpath.resolve()).lower()
                            except Exception:
                                norm = str(fpath).lower()

                            if norm in known_paths:
                                continue

                            if index_single_document(fpath, skip_db_check=True):
                                known_paths.add(norm)
                                _doc_scan_state["new_docs"] += 1
                        except Exception:
                            continue

            _doc_scan_state["last_completed_at"] = datetime.now().isoformat()
            _doc_scan_state["scanning"] = False
            _doc_scan_state["current_path"] = ""
            return dict(_doc_scan_state)
        except Exception as exc:
            _doc_scan_state["last_error"] = str(exc)
            _doc_scan_state["scanning"] = False
            _doc_scan_state["current_path"] = ""
            return dict(_doc_scan_state)
        finally:
            _doc_scan_state["scanning"] = False
            _doc_scan_state["current_path"] = ""


def _col_ref_to_index(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _parse_docx_preview(path: Path) -> Dict[str, Any]:
    import xml.etree.ElementTree as ET

    blocks: List[Dict[str, Any]] = []
    with zipfile.ZipFile(path, "r") as zf:
        if "word/document.xml" not in zf.namelist():
            return {"kind": "unsupported", "message": "Empty Word document."}
        root = ET.fromstring(zf.read("word/document.xml"))

    ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
    body = root.find("w:body", ns)
    if body is None:
        return {"kind": "document", "blocks": []}

    for child in body:
        tag = child.tag.split("}")[-1]
        if tag == "p":
            p_style = ""
            p_pr = child.find("w:pPr", ns)
            if p_pr is not None:
                st = p_pr.find("w:pStyle", ns)
                if st is not None:
                    p_style = st.attrib.get(f"{{{ns['w']}}}val", "")
            texts = [t.text for t in child.findall(".//w:t", ns) if t.text]
            line = "".join(texts).strip()
            if line:
                blocks.append({"type": "paragraph", "style": p_style, "text": line})
        elif tag == "tbl":
            rows_data: List[List[str]] = []
            for tr in child.findall("w:tr", ns):
                row_cells: List[str] = []
                for tc in tr.findall("w:tc", ns):
                    cell_texts = [t.text for t in tc.findall(".//w:t", ns) if t.text]
                    row_cells.append(" ".join("".join(cell_texts).split()))
                if row_cells:
                    rows_data.append(row_cells)
            if rows_data:
                blocks.append({"type": "table", "rows": rows_data[:200]})
        if len(blocks) >= 500:
            break

    return {"kind": "document", "blocks": blocks}


def _parse_xlsx_preview(path: Path) -> Dict[str, Any]:
    import xml.etree.ElementTree as ET

    sheets_out: List[Dict[str, Any]] = []
    with zipfile.ZipFile(path, "r") as zf:
        names = set(zf.namelist())
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root:
                parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                shared_strings.append("".join(parts))

        sheet_entries: List[Tuple[str, str]] = []
        if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
            wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
            rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
            rid_to_target: Dict[str, str] = {}
            for rel in rels_root:
                rid = rel.attrib.get("Id")
                target = rel.attrib.get("Target", "")
                if rid and target:
                    clean_target = target.lstrip("/")
                    if not clean_target.startswith("xl/"):
                        clean_target = f"xl/{clean_target}"
                    rid_to_target[rid] = clean_target
            for el in wb_root.iter():
                if el.tag.endswith("}sheet") or el.tag == "sheet":
                    sname = el.attrib.get("name", "Sheet")
                    rid = next((v for k, v in el.attrib.items() if k.endswith("}id") or k == "r:id"), "")
                    target = rid_to_target.get(rid, "")
                    if target in names:
                        sheet_entries.append((sname, target))

        if not sheet_entries:
            ws_files = sorted(n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
            sheet_entries = [(f"Sheet {i + 1}", n) for i, n in enumerate(ws_files)]

        for sname, spath in sheet_entries[:10]:
            ws_root = ET.fromstring(zf.read(spath))
            rows_out: List[List[str]] = []
            max_cols = 0
            for row_el in ws_root.iter():
                if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                    continue
                row_map: Dict[int, str] = {}
                for c_el in row_el:
                    if not (c_el.tag.endswith("}c") or c_el.tag == "c"):
                        continue
                    ref = c_el.attrib.get("r", "")
                    col_idx = _col_ref_to_index(ref) if ref else len(row_map)
                    if col_idx >= 50:
                        continue
                    ctype = c_el.attrib.get("t", "")
                    val = ""
                    v_el = next((ch for ch in c_el if ch.tag.endswith("}v") or ch.tag == "v"), None)
                    is_el = next((ch for ch in c_el if ch.tag.endswith("}is") or ch.tag == "is"), None)
                    if ctype == "s" and v_el is not None and v_el.text is not None:
                        try:
                            val = shared_strings[int(v_el.text)]
                        except Exception:
                            val = v_el.text
                    elif ctype == "inlineStr" and is_el is not None:
                        val = "".join(t.text or "" for t in is_el.iter() if t.tag.endswith("}t") or t.tag == "t")
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    row_map[col_idx] = val
                    max_cols = max(max_cols, col_idx + 1)
                if row_map:
                    row_list = [row_map.get(i, "") for i in range(max_cols)]
                    rows_out.append(row_list)
                if len(rows_out) >= 350:
                    break
            # Normalize row lengths
            if max_cols > 0:
                rows_out = [r + [""] * (max_cols - len(r)) for r in rows_out]
            sheets_out.append({"name": sname, "rows": rows_out})

    return {"kind": "spreadsheet", "sheets": sheets_out}


def _parse_odt_preview(path: Path) -> Dict[str, Any]:
    """Parse OpenDocument Text (.odt) into structured paragraphs and tables."""
    blocks: List[Dict[str, Any]] = []
    with zipfile.ZipFile(path, "r") as zf:
        if "content.xml" not in zf.namelist():
            return {"kind": "unsupported", "message": "Empty OpenDocument text file."}
        root = ET.fromstring(zf.read("content.xml"))

    for el in root.iter():
        tag = el.tag.split("}")[-1]
        if tag in ("h", "p"):
            text = " ".join("".join(el.itertext()).split())
            if text:
                style = "Heading1" if tag == "h" else ""
                blocks.append({"type": "paragraph", "style": style, "text": text})
        elif tag == "table":
            rows_data: List[List[str]] = []
            for tr in el:
                if tr.tag.split("}")[-1] != "table-row":
                    continue
                row_cells: List[str] = []
                for tc in tr:
                    if tc.tag.split("}")[-1] != "table-cell":
                        continue
                    cell_text = " ".join("".join(tc.itertext()).split())
                    repeat = int(next((v for k, v in tc.attrib.items() if k.endswith("number-columns-repeated")), "1") or "1")
                    for _ in range(min(repeat, 20)):
                        row_cells.append(cell_text)
                        if len(row_cells) >= 50:
                            break
                if any(row_cells):
                    rows_data.append(row_cells)
                if len(rows_data) >= 200:
                    break
            if rows_data:
                blocks.append({"type": "table", "rows": rows_data})
        if len(blocks) >= 500:
            break

    return {"kind": "document", "blocks": blocks}


def _parse_ods_preview(path: Path) -> Dict[str, Any]:
    """Parse OpenDocument Spreadsheet (.ods) into sheets and rows."""
    sheets_out: List[Dict[str, Any]] = []
    with zipfile.ZipFile(path, "r") as zf:
        if "content.xml" not in zf.namelist():
            return {"kind": "unsupported", "message": "Empty OpenDocument spreadsheet."}
        root = ET.fromstring(zf.read("content.xml"))

    for table_el in root.iter():
        if table_el.tag.split("}")[-1] != "table":
            continue
        sname = next((v for k, v in table_el.attrib.items() if k.endswith("}name") or k == "name"), f"Sheet {len(sheets_out) + 1}")
        rows_out: List[List[str]] = []
        max_cols = 0
        for tr in table_el:
            if tr.tag.split("}")[-1] != "table-row":
                continue
            row_cells: List[str] = []
            for tc in tr:
                if tc.tag.split("}")[-1] != "table-cell":
                    continue
                cell_text = " ".join("".join(tc.itertext()).split())
                if not cell_text:
                    cell_text = next((v for k, v in tc.attrib.items() if k.endswith("}value") and v), "")
                repeat = int(next((v for k, v in tc.attrib.items() if k.endswith("number-columns-repeated")), "1") or "1")
                for _ in range(min(repeat, 50 - len(row_cells))):
                    row_cells.append(cell_text)
                    if len(row_cells) >= 50:
                        break
            # Trim trailing empty cells
            while row_cells and not row_cells[-1]:
                row_cells.pop()
            if row_cells:
                max_cols = max(max_cols, len(row_cells))
                rows_out.append(row_cells)
            if len(rows_out) >= 350:
                break
        if max_cols > 0:
            rows_out = [r + [""] * (max_cols - len(r)) for r in rows_out]
        sheets_out.append({"name": sname, "rows": rows_out})
        if len(sheets_out) >= 10:
            break

    return {"kind": "spreadsheet", "sheets": sheets_out}


def _parse_rtf_preview(path: Path) -> Dict[str, Any]:
    """Extract readable paragraphs from an RTF document."""
    raw = path.read_text(encoding="utf-8", errors="ignore")[:250_000]
    text = re.sub(r"\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}", "", raw)
    text = re.sub(r"\\par\b|\\line\b", "\n", text)
    text = re.sub(r"\\tab\b", "\t", text)
    text = re.sub(r"\\'[0-9a-fA-F]{2}", " ", text)
    text = re.sub(r"\\[a-zA-Z]+-?\d* ?", "", text)
    text = text.replace("{", "").replace("}", "")
    blocks = [
        {"type": "paragraph", "style": "", "text": line.strip()}
        for line in text.splitlines()
        if line.strip()
    ][:500]
    return {"kind": "document", "blocks": blocks}


def _parse_pptx_preview(path: Path) -> Dict[str, Any]:
    """Extract slide text from PowerPoint (.pptx) into structured document blocks."""
    blocks: List[Dict[str, Any]] = []
    with zipfile.ZipFile(path, "r") as zf:
        slides = sorted(
            (n for n in zf.namelist() if re.match(r"ppt/slides/slide\d+\.xml$", n)),
            key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)),
        )
        for idx, sname in enumerate(slides[:50], start=1):
            root = ET.fromstring(zf.read(sname))
            lines: List[str] = []
            for p_el in root.iter():
                if p_el.tag.endswith("}p") or p_el.tag == "p":
                    t = "".join(t_el.text or "" for t_el in p_el.iter() if t_el.tag.endswith("}t") or t_el.tag == "t").strip()
                    if t:
                        lines.append(t)
            if lines:
                blocks.append({"type": "paragraph", "style": "Heading2", "text": f"Slide {idx}"})
                for line in lines:
                    blocks.append({"type": "paragraph", "style": "", "text": line})
    return {"kind": "document", "blocks": blocks}


def build_document_preview(path: Path) -> Dict[str, Any]:
    import csv

    ext = path.suffix.lower()
    try:
        if ext == ".docx":
            return _parse_docx_preview(path)
        if ext == ".odt":
            return _parse_odt_preview(path)
        if ext == ".rtf":
            return _parse_rtf_preview(path)
        if ext == ".pptx":
            return _parse_pptx_preview(path)
        if ext == ".xlsx":
            return _parse_xlsx_preview(path)
        if ext == ".ods":
            return _parse_ods_preview(path)
        if ext in {".csv", ".tsv"}:
            delim = "\t" if ext == ".tsv" else ","
            rows: List[List[str]] = []
            with path.open("r", encoding="utf-8", errors="ignore", newline="") as f:
                reader = csv.reader(f, delimiter=delim)
                for i, row in enumerate(reader):
                    rows.append([str(c) for c in row[:50]])
                    if i >= 350:
                        break
            return {"kind": "spreadsheet", "sheets": [{"name": path.name, "rows": rows}]}
        if ext in {".txt", ".md", ".markdown", ".log", ".json", ".xml", ".yaml", ".yml", ".ini", ".conf", ".py", ".js", ".ts", ".css", ".html"}:
            text = path.read_text(encoding="utf-8", errors="ignore")[:120_000]
            return {"kind": "text", "text": text}
    except Exception as exc:
        return {"kind": "error", "message": f"Could not render preview: {exc}"}

    return {"kind": "unsupported", "message": f"In-app preview is not available for {ext.upper()} files."}