import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import {
  FileText,
  FileSpreadsheet,
  Presentation,
  FileArchive,
  FileCode,
  BookOpen,
  File,
  Search,
  Upload,
  Download,
  Heart,
  Clock,
  Archive,
  Trash2,
  RotateCcw,
  FolderOpen,
  ExternalLink,
  Radar,
  CheckSquare,
  Check,
  X,
  Loader2,
  ChevronDown,
  CopyCheck,
  CheckCircle2,
} from "lucide-react";
import { api } from "../api";

const CATEGORIES = [
  { id: "all", label: "All Types" },
  { id: "pdf", label: "PDF" },
  { id: "word", label: "Word" },
  { id: "spreadsheet", label: "Excel & CSV" },
  { id: "presentation", label: "Slides" },
  { id: "text", label: "Text & Code" },
  { id: "ebook", label: "eBooks" },
  { id: "archive", label: "Archives" },
];

function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(1)} ${units[i]}`;
}

function docIcon(category) {
  switch (category) {
    case "pdf":
      return { Icon: FileText, color: "text-rose-500 bg-rose-500/15" };
    case "word":
      return { Icon: FileText, color: "text-blue-500 bg-blue-500/15" };
    case "spreadsheet":
      return { Icon: FileSpreadsheet, color: "text-emerald-500 bg-emerald-500/15" };
    case "presentation":
      return { Icon: Presentation, color: "text-amber-500 bg-amber-500/15" };
    case "text":
      return { Icon: FileCode, color: "text-cyan-500 bg-cyan-500/15" };
    case "ebook":
      return { Icon: BookOpen, color: "text-purple-500 bg-purple-500/15" };
    case "archive":
      return { Icon: FileArchive, color: "text-slate-400 bg-slate-500/15" };
    default:
      return { Icon: File, color: "text-slate-400 bg-slate-500/15" };
  }
}

export default function DocumentsView({ onToast, refreshTick, onDocumentsChanged }) {
  const [view, setView] = useState("library"); // library | favorites | recent | archive | trash
  const [category, setCategory] = useState("all");
  const [sourceLabel, setSourceLabel] = useState("All");
  const [sort, setSort] = useState("newest");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [sources, setSources] = useState([]);
  const [scanStatus, setScanStatus] = useState({ scanning: false, scanned_files: 0, new_docs: 0 });
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [previewDoc, setPreviewDoc] = useState(null);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Duplicate Documents modal state
  const [dupOpen, setDupOpen] = useState(false);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupGroups, setDupGroups] = useState([]);
  const [dupReclaimable, setDupReclaimable] = useState(0);
  const [dupDeleting, setDupDeleting] = useState(false);

  const fileInputRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [docsRes, srcRes, stRes] = await Promise.all([
        api.listDocuments({
          view,
          category,
          source_label: sourceLabel !== "All" ? sourceLabel : undefined,
          q: debouncedQuery || undefined,
          sort,
          limit: 200,
        }),
        api.listDocumentSources(),
        api.documentsStatus(),
      ]);
      setItems(docsRes.items || []);
      setTotal(docsRes.total || 0);
      setSources(srcRes.sources || []);
      setScanStatus(stRes || {});
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [view, category, sourceLabel, debouncedQuery, sort, onToast]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  useEffect(() => {
    if (!scanStatus.scanning) return;
    const t = setInterval(async () => {
      try {
        const st = await api.documentsStatus();
        setScanStatus(st);
        if (!st.scanning) {
          loadData();
          onDocumentsChanged?.();
        }
      } catch {
        // ignore
      }
    }, 2000);
    return () => clearInterval(t);
  }, [scanStatus.scanning, loadData, onDocumentsChanged]);

  const openDuplicatesModal = async () => {
    setDupOpen(true);
    setDupLoading(true);
    try {
      const res = await api.listDuplicateDocuments();
      setDupGroups(res.groups || []);
      setDupReclaimable(res.total_reclaimable_bytes || 0);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setDupLoading(false);
    }
  };

  const deleteDuplicateIds = async (ids, label) => {
    if (!ids.length) return;
    setDupDeleting(true);
    try {
      await api.deleteDocuments(ids, true);
      onToast?.(`Deleted ${ids.length} duplicate document(s) (${label})`, "success");
      const res = await api.listDuplicateDocuments();
      setDupGroups(res.groups || []);
      setDupReclaimable(res.total_reclaimable_bytes || 0);
      loadData();
      onDocumentsChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setDupDeleting(false);
    }
  };

  const handleUpload = async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    setUploading(true);
    try {
      const res = await api.uploadDocuments(files, "Documents");
      onToast?.(`Saved ${res.uploaded} document(s) to LuminaVaultBackups\\Documents`, "success");
      loadData();
      onDocumentsChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleScour = async () => {
    try {
      await api.scourDocuments(null);
      setScanStatus((s) => ({ ...s, scanning: true }));
      onToast?.("Scouring PC drives for documents...", "info");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const toggleFavorite = async (doc, e) => {
    e?.stopPropagation();
    const next = !doc.is_favorite;
    await api.favoriteDocuments([doc.id], next);
    setItems((prev) =>
      view === "favorites" && !next
        ? prev.filter((x) => x.id !== doc.id)
        : prev.map((x) => (x.id === doc.id ? { ...x, is_favorite: next } : x))
    );
  };

  const toggleSelect = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleDeleteSelected = async (fromDisk) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    await api.deleteDocuments(ids, fromDisk);
    setSelectedIds(new Set());
    setSelectMode(false);
    setDeleteModalOpen(false);
    loadData();
    onDocumentsChanged?.();
    onToast?.(fromDisk ? "Deleted permanently from PC disk" : "Removed from library", "success");
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents by name or extracted text..."
            className="w-full pl-10 pr-4 py-2 rounded-xl text-xs bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] outline-none focus:border-[#3B82F6]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] rounded-xl px-3 py-1.5 text-xs">
            <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6] mr-2" />
            <select
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              className="bg-transparent outline-none font-medium text-xs cursor-pointer pr-4 appearance-none"
            >
              <option value="All" className="dark:bg-[#1E293B]">All Folders</option>
              {sources.map((s) => (
                <option key={s.source_label} value={s.source_label} className="dark:bg-[#1E293B]">
                  {s.source_label} ({s.count})
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8] pointer-events-none -ml-3" />
          </div>

          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="px-3 py-1.5 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] text-xs font-medium outline-none"
          >
            <option value="newest">Sort: Newest</option>
            <option value="oldest">Sort: Oldest</option>
            <option value="largest">Sort: Largest</option>
            <option value="smallest">Sort: Smallest</option>
            <option value="name">Sort: Name A–Z</option>
          </select>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            onChange={handleUpload}
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-medium"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" /> : <Upload className="w-3.5 h-3.5 text-[#3B82F6]" />}
            Upload
          </button>

          <button
            onClick={openDuplicatesModal}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#F59E0B] text-xs font-medium"
          >
            <CopyCheck className="w-3.5 h-3.5 text-[#F59E0B]" />
            Duplicates
          </button>

          <button
            onClick={() => {
              setSelectMode((m) => !m);
              setSelectedIds(new Set());
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border ${
              selectMode ? "bg-[#3B82F6] text-white border-[#3B82F6]" : "bg-white dark:bg-[#1E293B] border-slate-200 dark:border-[#374151]"
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectMode ? "Done" : "Select"}
          </button>

          <button
            onClick={handleScour}
            disabled={scanStatus.scanning}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold shadow-glow"
          >
            <Radar className={`w-3.5 h-3.5 ${scanStatus.scanning ? "animate-spin" : ""}`} />
            {scanStatus.scanning ? `Scanning (${scanStatus.new_docs} new)` : "Scour PC Docs"}
          </button>
        </div>
      </div>

      {/* Sub-Tabs + Category Chips */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#374151]/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-5">
          {[
            { id: "library", label: `All Docs (${total})`, icon: FileText },
            { id: "favorites", label: "Favorites", icon: Heart },
            { id: "recent", label: "Recent", icon: Clock },
            { id: "archive", label: "Archive", icon: Archive },
            { id: "trash", label: "Trash", icon: Trash2 },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setView(id)}
              className={`flex items-center gap-1.5 pb-2.5 -mb-[11px] text-xs font-semibold transition-colors ${
                view === id ? "text-[#3B82F6] border-b-2 border-[#3B82F6]" : "text-[#94A3B8] hover:text-white"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCategory(c.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border ${
                category === c.id
                  ? "bg-[#3B82F6] text-white border-[#3B82F6]"
                  : "bg-white dark:bg-[#1E293B] border-slate-200 dark:border-[#374151] text-[#94A3B8]"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Multi-select bar */}
      {selectMode && (
        <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-[#3B82F6]/45 bg-[#3B82F6]/5">
          <span className="text-xs font-semibold text-[#3B82F6]">{selectedIds.size} selected</span>
          <div className="flex flex-wrap items-center gap-2">
            {view === "trash" ? (
              <>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={async () => {
                    await api.restoreDocuments(Array.from(selectedIds));
                    setSelectedIds(new Set());
                    setSelectMode(false);
                    loadData();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[#10B981] text-white text-xs font-semibold flex items-center gap-1"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={() => setDeleteModalOpen(true)}
                  className="px-3.5 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
                >
                  Delete Forever
                </button>
              </>
            ) : (
              <>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={async () => {
                    await api.archiveDocuments(Array.from(selectedIds), view !== "archive");
                    setSelectedIds(new Set());
                    setSelectMode(false);
                    loadData();
                  }}
                  className="px-3 py-1.5 rounded-xl border border-[#374151] text-xs font-medium"
                >
                  {view === "archive" ? "Unarchive" : "Archive"}
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={async () => {
                    await api.trashDocuments(Array.from(selectedIds));
                    setSelectedIds(new Set());
                    setSelectMode(false);
                    loadData();
                  }}
                  className="px-3.5 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
                >
                  Move to Trash
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Documents List */}
      {loading && items.length === 0 ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[#3B82F6]" />
        </div>
      ) : items.length === 0 ? (
        <div className="glass-card p-12 text-center space-y-3">
          <FileText className="w-10 h-10 text-[#3B82F6] mx-auto" />
          <h3 className="text-sm font-semibold">No documents found</h3>
          <p className="text-xs text-[#94A3B8]">
            Click "Scour PC Docs" to index PDFs, Word, Excel, PowerPoint &amp; Text files on your PC, or upload files.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {items.map((doc) => {
            const { Icon, color } = docIcon(doc.doc_category);
            const checked = selectedIds.has(doc.id);
            return (
              <div
                key={doc.id}
                onClick={() => (selectMode ? toggleSelect(doc.id) : setPreviewDoc(doc))}
                className={`glass-card p-3.5 flex items-center gap-3.5 cursor-pointer hover:border-[#3B82F6] transition-all ${
                  checked ? "border-[#3B82F6] ring-2 ring-[#3B82F6]/30" : ""
                }`}
              >
                <div className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
                  <Icon className="w-5 h-5" />
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-semibold truncate">{doc.filename}</p>
                    <span className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-[#0F172A] text-[9px] font-bold uppercase text-[#94A3B8]">
                      {doc.extension}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                    {doc.source_label} • {formatBytes(doc.file_size)}
                    {doc.modified_at ? ` • ${new Date(doc.modified_at).toLocaleDateString()}` : ""}
                  </p>
                  {doc.snippet && (
                    <p className="text-[10px] text-[#64748B] truncate mt-1">{doc.snippet}</p>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {selectMode ? (
                    <div
                      className={`w-5 h-5 rounded-full flex items-center justify-center ${
                        checked ? "bg-[#3B82F6] text-white" : "border border-[#94A3B8]"
                      }`}
                    >
                      {checked && <Check className="w-3 h-3" />}
                    </div>
                  ) : (
                    <>
                      <button
                        onClick={(e) => toggleFavorite(doc, e)}
                        className={`p-1.5 rounded-lg ${doc.is_favorite ? "text-rose-500" : "text-[#94A3B8] hover:text-rose-400"}`}
                      >
                        <Heart className={`w-4 h-4 ${doc.is_favorite ? "fill-current" : ""}`} />
                      </button>
                      <a
                        href={`${doc.file_url}?download=1`}
                        onClick={(e) => e.stopPropagation()}
                        className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#3B82F6]"
                        title="Download"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Duplicate Documents Modal */}
      {dupOpen &&
        createPortal(
          <div onClick={() => setDupOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-3xl max-h-[82vh] flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-[#374151] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CopyCheck className="w-5 h-5 text-[#F59E0B]" />
                  <div>
                    <h3 className="text-sm font-bold">Duplicate Documents Cleaner</h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      {dupGroups.length > 0
                        ? `${dupGroups.length} group(s) • ${formatBytes(dupReclaimable)} reclaimable`
                        : "Finds byte-identical documents by SHA-256 hash"}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {dupGroups.length > 0 && (
                    <button
                      disabled={dupDeleting}
                      onClick={() => {
                        const allIds = dupGroups.flatMap((g) => g.items.slice(1).map((x) => x.id));
                        deleteDuplicateIds(allIds, formatBytes(dupReclaimable));
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold disabled:opacity-40"
                    >
                      Clean All ({formatBytes(dupReclaimable)})
                    </button>
                  )}
                  <button onClick={() => setDupOpen(false)} className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-3">
                {dupLoading ? (
                  <div className="py-12 flex justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-[#3B82F6]" />
                  </div>
                ) : dupGroups.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <CheckCircle2 className="w-10 h-10 text-[#10B981] mx-auto" />
                    <p className="text-sm font-semibold">No duplicate documents found!</p>
                  </div>
                ) : (
                  dupGroups.map((grp) => (
                    <div key={grp.file_hash} className="p-3.5 rounded-2xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-xs font-semibold truncate">
                            {grp.items[0]?.filename} ({grp.count} copies)
                          </p>
                          <p className="text-[11px] text-[#F59E0B]">
                            Save {formatBytes(grp.reclaimable_bytes)}
                          </p>
                        </div>
                        <button
                          disabled={dupDeleting}
                          onClick={() => deleteDuplicateIds(grp.items.slice(1).map((x) => x.id), formatBytes(grp.reclaimable_bytes))}
                          className="px-3 py-1.5 rounded-xl bg-[#EF4444]/15 text-[#EF4444] text-xs font-semibold hover:bg-[#EF4444] hover:text-white transition-colors shrink-0"
                        >
                          Keep 1
                        </button>
                      </div>
                      <div className="space-y-1 text-[10px] text-[#94A3B8]">
                        {grp.items.map((it, idx) => (
                          <p key={it.id} className="truncate font-mono">
                            {idx === 0 ? "KEEP: " : "DUP:  "}{it.current_path}
                          </p>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Document Preview Modal */}
      {previewDoc &&
        createPortal(
          <div onClick={() => setPreviewDoc(null)} className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-5xl h-[86vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-[#374151] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate">{previewDoc.filename}</h3>
                  <p className="text-[11px] text-[#94A3B8] truncate">{previewDoc.original_path}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => api.revealDocument(previewDoc.id)}
                    className="px-3 py-1.5 rounded-xl border border-[#374151] text-xs font-medium flex items-center gap-1.5 hover:border-[#3B82F6]"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Explorer
                  </button>
                  <a
                    href={`${previewDoc.file_url}?download=1`}
                    className="px-3 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> Download
                  </a>
                  <button onClick={() => setPreviewDoc(null)} className="p-1.5 rounded-lg text-[#94A3B8] hover:text-white">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 bg-[#0B1020] overflow-auto">
                {previewDoc.doc_category === "pdf" || previewDoc.doc_category === "text" ? (
                  <iframe
                    title={previewDoc.filename}
                    src={previewDoc.file_url}
                    className="w-full h-full border-0 bg-white"
                  />
                ) : (
                  <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-4">
                    <FileText className="w-14 h-14 text-[#3B82F6]" />
                    <div>
                      <p className="text-sm font-semibold">{previewDoc.filename}</p>
                      <p className="text-xs text-[#94A3B8] mt-1">
                        {formatBytes(previewDoc.file_size)} • {previewDoc.extension.toUpperCase()}
                      </p>
                    </div>
                    {previewDoc.snippet && (
                      <div className="max-w-2xl p-4 rounded-xl bg-[#1E293B] border border-[#374151] text-xs text-left text-[#CBD5E1] whitespace-pre-wrap">
                        {previewDoc.snippet}
                      </div>
                    )}
                    <a
                      href={`${previewDoc.file_url}?download=1`}
                      className="px-5 py-2.5 rounded-xl lv-btn-primary text-xs font-semibold flex items-center gap-2"
                    >
                      <Download className="w-4 h-4" /> Download to Open
                    </a>
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Permanent Delete Modal */}
      {deleteModalOpen &&
        createPortal(
          <div onClick={() => setDeleteModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#EF4444]">Permanently Delete {selectedIds.size} Document(s)?</h3>
              <div className="space-y-2.5">
                <button onClick={() => handleDeleteSelected(false)} className="w-full py-2.5 px-4 rounded-xl border border-[#374151] text-xs font-semibold text-left">
                  Remove from LuminaVault Only
                </button>
                <button onClick={() => handleDeleteSelected(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">
                  Delete Permanently from PC Disk
                </button>
              </div>
              <button onClick={() => setDeleteModalOpen(false)} className="w-full py-2 text-xs text-[#94A3B8]">Cancel</button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}