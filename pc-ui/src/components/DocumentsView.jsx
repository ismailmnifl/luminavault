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
  ChevronRight,
  CopyCheck,
  CheckCircle2,
  HardDrive,
  ArrowUp,
  Square,
  Smartphone,
  SlidersHorizontal,
} from "lucide-react";
import { api } from "../api";

const CATEGORIES = [
  { id: "all", label: "All Types" },
  { id: "pdf", label: "PDF" },
  { id: "word", label: "Word" },
  { id: "spreadsheet", label: "Excel & CSV" },
  { id: "presentation", label: "Slides" },
  { id: "design", label: "SVG" },
  { id: "text", label: "Text" },
  { id: "ebook", label: "eBooks" },
  { id: "archive", label: "Archives" },
];

const SYSTEM_EXCLUDABLE_EXTS = [
  "ini",
  "yaml",
  "yml",
  "json",
  "md",
  "markdown",
  "xml",
  "conf",
  "log",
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

export default function DocumentsView({ onToast, refreshTick, scanTriggerTick = 0, onDocumentsChanged }) {
  const [view, setView] = useState("library"); // library | favorites | recent | archive | trash
  const [category, setCategory] = useState("all");
  const [sourceLabel, setSourceLabel] = useState("All");
  const [selectedDrive, setSelectedDrive] = useState(null); // null | "C:\\" | "D:\\" ...
  const [sort, setSort] = useState("newest");
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [sources, setSources] = useState([]);
  const [drives, setDrives] = useState([]);
  const [driveCounts, setDriveCounts] = useState({});
  const [scanStatus, setScanStatus] = useState({ scanning: false, scanned_files: 0, new_docs: 0 });
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [uploadDrive, setUploadDrive] = useState("");
  const [uploadFolder, setUploadFolder] = useState("iPhone Documents");
  const [docConfig, setDocConfig] = useState(null);
  const [savingDocConfig, setSavingDocConfig] = useState(false);
  const [excludedExts, setExcludedExts] = useState(["ini", "yaml", "yml", "json", "md", "markdown", "xml", "conf", "log"]);
  const [enabledCategories, setEnabledCategories] = useState([]);

  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browsePath, setBrowsePath] = useState("D:\\");
  const [browseParent, setBrowseParent] = useState(null);
  const [browseDirs, setBrowseDirs] = useState([]);
  const [browseLoading, setBrowseLoading] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewData, setPreviewData] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Duplicate Documents modal state
  const [dupOpen, setDupOpen] = useState(false);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupGroups, setDupGroups] = useState([]);
  const [dupReclaimable, setDupReclaimable] = useState(0);
  const [dupDeleting, setDupDeleting] = useState(false);

  const fileInputRef = useRef(null);
  const folderMenuRef = useRef(null);
  const lastNewDocsRef = useRef(0);
  const lastScanTriggerRef = useRef(scanTriggerTick);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => {
    if (!folderMenuOpen) return;
    const onDocClick = (e) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target)) {
        setFolderMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [folderMenuOpen]);

  const loadData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [docsRes, srcRes, stRes, drvRes, cfgRes] = await Promise.all([
        api.listDocuments({
          view,
          category,
          drive_root: selectedDrive || undefined,
          source_label: sourceLabel !== "All" ? sourceLabel : undefined,
          q: debouncedQuery || undefined,
          sort,
          limit: 200,
        }),
        api.listDocumentSources(),
        api.documentsStatus(),
        api.drives().catch(() => ({ drives: [] })),
        api.getDocConfig().catch(() => null),
      ]);
      if (cfgRes) {
        setDocConfig(cfgRes);
        setUploadDrive((prev) => prev || cfgRes.drive || "");
        setUploadFolder((prev) => (prev === "iPhone Documents" && cfgRes.folder_name ? cfgRes.folder_name : prev));
        if (Array.isArray(cfgRes.excluded_extensions)) {
          setExcludedExts(cfgRes.excluded_extensions);
        }
        if (Array.isArray(cfgRes.enabled_categories)) {
          setEnabledCategories(cfgRes.enabled_categories);
        }
      }
      setItems(docsRes.items || []);
      setTotal(docsRes.total || 0);
      setSources(srcRes.sources || []);
      const countsMap = {};
      for (const d of srcRes.drives || []) {
        if (d.drive_root) countsMap[d.drive_root.toUpperCase()] = d.count || 0;
      }
      setDriveCounts(countsMap);
      setDrives(drvRes.drives || []);
      setScanStatus(stRes || {});
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [view, category, selectedDrive, sourceLabel, debouncedQuery, sort, onToast]);

  useEffect(() => {
    loadData();
  }, [loadData, refreshTick]);

  useEffect(() => {
    setPreviewData(null);
    setActiveSheetIdx(0);
    if (!previewDoc) return;
    if (previewDoc.doc_category === "pdf" || previewDoc.doc_category === "text" || previewDoc.doc_category === "design") {
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    api.previewDocument(previewDoc.id)
      .then((res) => {
        if (!cancelled) setPreviewData(res);
      })
      .catch((err) => {
        if (!cancelled) setPreviewData({ kind: "error", message: err.message });
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [previewDoc]);

  useEffect(() => {
    if (!scanStatus.scanning) return;
    const t = setInterval(async () => {
      try {
        const st = await api.documentsStatus();
        setScanStatus(st);
        if ((st.new_docs || 0) > lastNewDocsRef.current) {
          lastNewDocsRef.current = st.new_docs || 0;
          loadData(true);
        }
        if (!st.scanning) {
          loadData(false);
          onDocumentsChanged?.();
          if (st.last_error) {
            onToast?.(`Document scan error: ${st.last_error}`, "error");
          } else if (st.new_docs > 0) {
            onToast?.(`Indexed ${st.new_docs} new document(s) (${(st.scanned_files || 0).toLocaleString()} checked).`, "success");
          } else {
            onToast?.(`Document scan complete (${(st.scanned_files || 0).toLocaleString()} checked, 0 new).`, "info");
          }
        }
      } catch {
        // ignore
      }
    }, 1500);
    return () => clearInterval(t);
  }, [scanStatus.scanning, loadData, onDocumentsChanged, onToast]);

  const browseTo = async (path) => {
    setBrowseLoading(true);
    try {
      const res = await api.browseFs(path);
      setBrowsePath(res.current);
      setBrowseParent(res.parent);
      setBrowseDirs(res.directories || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setBrowseLoading(false);
    }
  };

  const openFolderBrowser = (initialPath = null) => {
    setFolderMenuOpen(false);
    const preferred =
      initialPath ||
      selectedDrive ||
      drives.find((d) => d.mountpoint?.toUpperCase().startsWith("D"))?.mountpoint ||
      drives[0]?.mountpoint ||
      "C:\\";
    setBrowseOpen(true);
    browseTo(preferred);
  };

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
      const res = await api.uploadDocuments(files, uploadFolder.trim() || "Documents", uploadDrive || null);
      onToast?.(`Saved ${res.uploaded} document(s) to ${res.destination || "LuminaVaultBackups"}`, "success");
      setUploadModalOpen(false);
      loadData();
      onDocumentsChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleScour = useCallback(async (targets = null) => {
    const effective = targets ?? (selectedDrive ? [selectedDrive] : null);
    try {
      lastNewDocsRef.current = 0;
      const res = await api.scourDocuments(effective);
      setScanStatus((s) => ({
        ...s,
        scanning: true,
        new_docs: res?.status === "already_scanning" ? s.new_docs : 0,
        target: effective ? effective.join(", ") : "All PC Drives",
      }));
      if (res?.status === "already_scanning") {
        onToast?.("A document scan is already running.", "info");
      } else {
        onToast?.(
          effective
            ? `Scanning ${effective.join(", ")} for documents...`
            : "Scouring PC drives for documents...",
          "info"
        );
      }
    } catch (err) {
      onToast?.(err.message, "error");
    }
  }, [selectedDrive, onToast]);

  const handleStopScour = async () => {
    try {
      await api.stopDocumentsScour();
      onToast?.("Stopping document scan...", "info");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  useEffect(() => {
    if (scanTriggerTick > 0 && scanTriggerTick !== lastScanTriggerRef.current) {
      lastScanTriggerRef.current = scanTriggerTick;
      handleScour();
    }
  }, [scanTriggerTick, handleScour]);

  const folderButtonLabel =
    sourceLabel !== "All"
      ? sourceLabel
      : selectedDrive
      ? `Drive ${selectedDrive}`
      : "All Folders";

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
          {/* Folders & Drives Dropdown */}
          <div ref={folderMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className={`flex items-center gap-2 bg-white dark:bg-[#1E293B] border rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                selectedDrive || sourceLabel !== "All"
                  ? "border-[#3B82F6] text-[#3B82F6]"
                  : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
              }`}
            >
              {selectedDrive ? (
                <HardDrive className="w-3.5 h-3.5 text-[#3B82F6]" />
              ) : (
                <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
              )}
              <span className="max-w-[140px] truncate">{folderButtonLabel}</span>
              <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
            </button>

            {folderMenuOpen && (
              <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] shadow-xl p-2 z-50 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDrive(null);
                    setSourceLabel("All");
                    setFolderMenuOpen(false);
                  }}
                  className={`w-full px-3 py-2 rounded-xl text-xs text-left flex items-center justify-between ${
                    !selectedDrive && sourceLabel === "All"
                      ? "bg-[#3B82F6]/15 text-[#3B82F6] font-semibold"
                      : "hover:bg-slate-100 dark:hover:bg-[#0F172A]"
                  }`}
                >
                  <span>All Folders &amp; Drives</span>
                  {!selectedDrive && sourceLabel === "All" && <Check className="w-3.5 h-3.5" />}
                </button>

                <div className="pt-1 border-t border-slate-200 dark:border-[#374151]/80">
                  <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                    PC Drives
                  </p>
                  {drives.length === 0 ? (
                    <p className="px-3 py-1.5 text-[11px] text-[#94A3B8]">No drives detected</p>
                  ) : (
                    drives.map((d) => {
                      const mp = d.mountpoint;
                      const cnt = driveCounts[mp.toUpperCase()] ?? 0;
                      const isSel = selectedDrive?.toUpperCase() === mp.toUpperCase() && sourceLabel === "All";
                      return (
                        <div
                          key={mp}
                          className={`flex items-center justify-between gap-2 px-2 py-1 rounded-xl ${
                            isSel ? "bg-[#3B82F6]/15" : "hover:bg-slate-100 dark:hover:bg-[#0F172A]"
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDrive(mp);
                              setSourceLabel("All");
                              setFolderMenuOpen(false);
                            }}
                            className="flex-1 flex items-center gap-2 px-1 py-1 text-left min-w-0"
                          >
                            <HardDrive className={`w-3.5 h-3.5 shrink-0 ${isSel ? "text-[#3B82F6]" : "text-[#94A3B8]"}`} />
                            <div className="min-w-0 flex-1">
                              <p className={`text-xs font-medium truncate ${isSel ? "text-[#3B82F6]" : ""}`}>
                                Drive {mp} {cnt > 0 ? `(${cnt})` : ""}
                              </p>
                              <p className="text-[10px] text-[#94A3B8] truncate">
                                {d.free_gb} GB free of {d.total_gb} GB
                              </p>
                            </div>
                          </button>
                          <button
                            type="button"
                            disabled={scanStatus.scanning}
                            onClick={() => {
                              setSelectedDrive(mp);
                              setSourceLabel("All");
                              setFolderMenuOpen(false);
                              handleScour([mp]);
                            }}
                            className="px-2 py-1 rounded-lg bg-[#3B82F6]/10 text-[#3B82F6] hover:bg-[#3B82F6] hover:text-white text-[10px] font-semibold transition-colors disabled:opacity-40 shrink-0"
                            title={`Scan ${mp} for documents`}
                          >
                            Scan
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="pt-1 border-t border-slate-200 dark:border-[#374151]/80">
                  <button
                    type="button"
                    onClick={() => openFolderBrowser()}
                    className="w-full px-3 py-2 rounded-xl text-xs font-medium text-[#3B82F6] hover:bg-[#3B82F6]/10 flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <FolderOpen className="w-3.5 h-3.5" />
                      Browse &amp; Scan Folder...
                    </span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {sources.length > 0 && (
                  <div className="pt-1 border-t border-slate-200 dark:border-[#374151]/80 max-h-48 overflow-y-auto">
                    <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Indexed Folders
                    </p>
                    {sources.map((s) => {
                      const isSel = sourceLabel === s.source_label;
                      return (
                        <button
                          key={s.source_label}
                          type="button"
                          onClick={() => {
                            setSourceLabel(s.source_label);
                            setSelectedDrive(null);
                            setFolderMenuOpen(false);
                          }}
                          className={`w-full px-3 py-1.5 rounded-xl text-xs text-left flex items-center justify-between ${
                            isSel
                              ? "bg-[#3B82F6]/15 text-[#3B82F6] font-semibold"
                              : "hover:bg-slate-100 dark:hover:bg-[#0F172A]"
                          }`}
                        >
                          <span className="truncate">{s.source_label}</span>
                          <span className="text-[10px] text-[#94A3B8] shrink-0 ml-2">({s.count})</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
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
            title="Upload documents to PC"
          >
            {uploading ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" /> : <Upload className="w-3.5 h-3.5 text-[#3B82F6]" />}
            {uploading ? "Uploading..." : "Upload"}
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
            type="button"
            onClick={() => setUploadModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-medium"
            title="Include or exclude document file types"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#3B82F6]" />
            More
          </button>

          {scanStatus.scanning ? (
            <button
              onClick={handleStopScour}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
            >
              <Square className="w-3 h-3 fill-current" />
              Stop ({scanStatus.new_docs || 0} found)
            </button>
          ) : (
            <button
              onClick={() => handleScour()}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold shadow-glow"
            >
              <Radar className="w-3.5 h-3.5" />
              {selectedDrive ? `Scour ${selectedDrive}` : "Scour PC Docs"}
            </button>
          )}
        </div>
      </div>

      {/* Live Scanning Progress Banner */}
      {scanStatus.scanning && (
        <div className="glass-card p-3.5 flex flex-wrap items-center justify-between gap-3 border-[#3B82F6]/45 bg-[#3B82F6]/5">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold">
                Scanning {scanStatus.target || "PC drives"} • {(scanStatus.scanned_files || 0).toLocaleString()} candidate files checked •{" "}
                <span className="text-[#3B82F6]">{scanStatus.new_docs || 0} new indexed</span>
              </p>
              {scanStatus.current_path && (
                <p className="text-[10px] text-[#94A3B8] font-mono truncate mt-0.5">
                  {scanStatus.current_path}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={handleStopScour}
            className="px-3 py-1.5 rounded-xl bg-[#EF4444]/15 text-[#EF4444] hover:bg-[#EF4444] hover:text-white text-xs font-semibold transition-colors shrink-0"
          >
            Stop Scan
          </button>
        </div>
      )}

      {/* Sub-Tabs + Category Chips */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#374151]/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-5">
          {[
            { id: "library", label: `All Docs (${total})`, icon: FileText },
            { id: "phone", label: "Phone Uploads", icon: Smartphone },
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
        <div className="glass-card p-12 text-center space-y-4">
          {scanStatus.scanning ? (
            <>
              <Loader2 className="w-10 h-10 text-[#3B82F6] mx-auto animate-spin" />
              <h3 className="text-sm font-semibold">Scanning your PC for documents...</h3>
              <p className="text-xs text-[#94A3B8]">
                {(scanStatus.scanned_files || 0).toLocaleString()} candidate files checked so far. Found documents will appear here automatically.
              </p>
            </>
          ) : (
            <>
              <FileText className="w-10 h-10 text-[#3B82F6] mx-auto" />
              <h3 className="text-sm font-semibold">No documents found</h3>
              <p className="text-xs text-[#94A3B8]">
                Select a PC drive or folder below, or click "Scour PC Docs" to index PDFs, Word, Excel, PowerPoint &amp; Text files.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                {drives.map((d) => (
                  <button
                    key={d.mountpoint}
                    type="button"
                    onClick={() => {
                      setSelectedDrive(d.mountpoint);
                      setSourceLabel("All");
                      handleScour([d.mountpoint]);
                    }}
                    className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-medium"
                  >
                    <HardDrive className="w-3.5 h-3.5 text-[#3B82F6]" />
                    Scan {d.mountpoint}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => openFolderBrowser()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-medium"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
                  Browse Folder...
                </button>
              </div>
            </>
          )}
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
                ) : previewDoc.doc_category === "design" ? (
                  <div className="h-full flex items-center justify-center p-6 bg-white/95">
                    <img
                      src={previewDoc.file_url}
                      alt={previewDoc.filename}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                ) : previewLoading ? (
                  <div className="h-full flex flex-col items-center justify-center gap-3 text-[#94A3B8]">
                    <Loader2 className="w-8 h-8 animate-spin text-[#3B82F6]" />
                    <p className="text-xs font-medium">Rendering document preview...</p>
                  </div>
                ) : previewData?.kind === "spreadsheet" ? (
                  <div className="h-full flex flex-col bg-[#0F172A]">
                    {previewData.sheets?.length > 1 && (
                      <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[#1E293B] bg-[#0B1020] overflow-x-auto shrink-0">
                        {previewData.sheets.map((sh, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => setActiveSheetIdx(idx)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                              activeSheetIdx === idx
                                ? "bg-[#10B981] text-white"
                                : "bg-[#1E293B] text-[#94A3B8] hover:text-white"
                            }`}
                          >
                            {sh.name || `Sheet ${idx + 1}`}
                          </button>
                        ))}
                      </div>
                    )}
                    {(() => {
                      const sheet = previewData.sheets?.[activeSheetIdx];
                      const rows = sheet?.rows || [];
                      if (rows.length === 0) {
                        return (
                          <div className="flex-1 flex items-center justify-center text-xs text-[#94A3B8]">
                            This sheet is empty.
                          </div>
                        );
                      }
                      const colCount = Math.max(...rows.map((r) => r.length), 1);
                      const colLetter = (i) => {
                        let s = "";
                        let n = i;
                        while (n >= 0) {
                          s = String.fromCharCode((n % 26) + 65) + s;
                          n = Math.floor(n / 26) - 1;
                        }
                        return s;
                      };
                      return (
                        <div className="flex-1 overflow-auto bg-white text-slate-900">
                          <table className="border-collapse text-xs min-w-full">
                            <thead className="sticky top-0 z-10 bg-slate-100 text-slate-500">
                              <tr>
                                <th className="w-10 px-2 py-1.5 border border-slate-300 text-center font-mono text-[10px] bg-slate-200/70">
                                  #
                                </th>
                                {Array.from({ length: colCount }).map((_, ci) => (
                                  <th
                                    key={ci}
                                    className="px-3 py-1.5 border border-slate-300 text-center font-semibold text-[11px] min-w-[90px]"
                                  >
                                    {colLetter(ci)}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map((row, ri) => (
                                <tr
                                  key={ri}
                                  className={ri === 0 ? "bg-emerald-50/70 font-semibold" : ri % 2 === 0 ? "bg-slate-50/60" : "bg-white"}
                                >
                                  <td className="px-2 py-1.5 border border-slate-200 text-center font-mono text-[10px] text-slate-400 bg-slate-100/80 select-none">
                                    {ri + 1}
                                  </td>
                                  {Array.from({ length: colCount }).map((_, ci) => (
                                    <td
                                      key={ci}
                                      className="px-3 py-1.5 border border-slate-200 whitespace-pre-wrap break-words max-w-[320px] align-top"
                                    >
                                      {row[ci] ?? ""}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      );
                    })()}
                  </div>
                ) : previewData?.kind === "document" ? (
                  <div className="h-full overflow-auto p-4 sm:p-8 bg-[#0B1020]">
                    <div className="max-w-3xl mx-auto bg-white text-slate-900 rounded-xl shadow-2xl p-6 sm:p-10 space-y-3">
                      {!previewData.blocks?.length ? (
                        <p className="text-xs text-slate-500 text-center py-8">No readable text found in this document.</p>
                      ) : (
                        previewData.blocks.map((blk, idx) => {
                          if (blk.type === "table") {
                            return (
                              <div key={idx} className="overflow-x-auto my-3">
                                <table className="w-full border-collapse text-xs">
                                  <tbody>
                                    {(blk.rows || []).map((r, ri) => (
                                      <tr key={ri} className={ri === 0 ? "bg-slate-100 font-semibold" : "bg-white"}>
                                        {r.map((cell, ci) => (
                                          <td key={ci} className="border border-slate-300 px-2.5 py-1.5 align-top">
                                            {cell}
                                          </td>
                                        ))}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            );
                          }
                          const st = (blk.style || "").toLowerCase();
                          if (st.includes("heading1") || st.includes("title")) {
                            return (
                              <h1 key={idx} className="text-xl font-bold text-slate-900 pt-2">
                                {blk.text}
                              </h1>
                            );
                          }
                          if (st.includes("heading2") || st.includes("subtitle")) {
                            return (
                              <h2 key={idx} className="text-lg font-bold text-slate-800 pt-1.5">
                                {blk.text}
                              </h2>
                            );
                          }
                          if (st.includes("heading")) {
                            return (
                              <h3 key={idx} className="text-base font-semibold text-slate-800 pt-1">
                                {blk.text}
                              </h3>
                            );
                          }
                          return (
                            <p key={idx} className="text-sm leading-relaxed text-slate-800 whitespace-pre-wrap">
                              {blk.text}
                            </p>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : previewData?.kind === "text" ? (
                  <pre className="p-6 text-xs font-mono text-[#E2E8F0] whitespace-pre-wrap leading-relaxed">
                    {previewData.text}
                  </pre>
                ) : (
                  <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-4">
                    <FileText className="w-14 h-14 text-[#3B82F6]" />
                    <div>
                      <p className="text-sm font-semibold">{previewDoc.filename}</p>
                      <p className="text-xs text-[#94A3B8] mt-1">
                        {formatBytes(previewDoc.file_size)} • {previewDoc.extension.toUpperCase()}
                      </p>
                      {previewData?.message && (
                        <p className="text-xs text-[#F59E0B] mt-2">{previewData.message}</p>
                      )}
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

      {/* Drive & Folder Browser Modal for Document Scanning */}
      {browseOpen &&
        createPortal(
          <div onClick={() => setBrowseOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <HardDrive className="w-4 h-4 text-[#3B82F6]" /> Select Drive or Folder to Scan
                </h3>
                <button onClick={() => setBrowseOpen(false)} className="p-1 rounded-lg text-[#94A3B8] hover:text-slate-900 dark:hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Drive Chips */}
              <div className="flex flex-wrap gap-1.5">
                {drives.map((d) => (
                  <button
                    key={d.mountpoint}
                    type="button"
                    onClick={() => browseTo(d.mountpoint)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 ${
                      browsePath.toUpperCase().startsWith(d.mountpoint.toUpperCase())
                        ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]"
                        : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
                    }`}
                  >
                    <HardDrive className="w-3 h-3" />
                    {d.mountpoint} ({d.free_gb} GB free)
                  </button>
                ))}
              </div>

              {/* Current Path Bar */}
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs">
                {browseParent && (
                  <button
                    type="button"
                    onClick={() => browseTo(browseParent)}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-[#1E293B]"
                    title="Up one level"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="truncate font-mono text-[11px]">{browsePath}</span>
              </div>

              {/* Directory List */}
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-200 dark:divide-[#374151] border border-slate-200 dark:border-[#374151] rounded-xl">
                {browseLoading ? (
                  <div className="py-8 flex justify-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#3B82F6]" />
                  </div>
                ) : browseDirs.length === 0 ? (
                  <p className="py-6 text-center text-xs text-[#94A3B8]">No subfolders here</p>
                ) : (
                  browseDirs.map((dir) => (
                    <button
                      key={dir.path}
                      type="button"
                      onClick={() => browseTo(dir.path)}
                      className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-[#3B82F6]/10 text-left"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6] shrink-0" />
                        <span className="truncate">{dir.name}</span>
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" />
                    </button>
                  ))
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = browsePath;
                    const drv = target.length >= 2 && target[1] === ":" ? target.slice(0, 2).toUpperCase() + "\\" : null;
                    if (drv) setSelectedDrive(drv);
                    setSourceLabel("All");
                    setBrowseOpen(false);
                    handleScour([target]);
                  }}
                  className="flex-1 py-2.5 rounded-xl lv-btn-primary text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Radar className="w-3.5 h-3.5" />
                  Scan This Folder ({browsePath})
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Document Type Filters Modal */}
      {uploadModalOpen &&
        createPortal(
          <div onClick={() => setUploadModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#3B82F6]" /> Document Type Filters
                </h3>
                <button onClick={() => setUploadModalOpen(false)} className="p-1 rounded-lg text-[#94A3B8] hover:text-slate-900 dark:hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3">
                <div className="space-y-2">
                  <label className="block text-[11px] font-semibold text-[#94A3B8]">
                    Excluded System / Dev File Types (checked = hidden)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {SYSTEM_EXCLUDABLE_EXTS.map((ext) => {
                      const excluded = excludedExts.includes(ext);
                      return (
                        <button
                          key={ext}
                          type="button"
                          onClick={() =>
                            setExcludedExts((prev) =>
                              prev.includes(ext) ? prev.filter((x) => x !== ext) : [...prev, ext]
                            )
                          }
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold border transition-colors ${
                            excluded
                              ? "border-rose-500/50 bg-rose-500/15 text-rose-400"
                              : "border-slate-200 dark:border-[#374151] text-[#94A3B8]"
                          }`}
                        >
                          {excluded ? "✕ " : "✓ "}.{ext}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200 dark:border-[#374151] space-y-2">
                  <label className="block text-[11px] font-semibold text-[#94A3B8]">
                    Visible Document Types (leave all unchecked to show all)
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {CATEGORIES.filter((c) => c.id !== "all").map((c) => {
                      const checked = enabledCategories.includes(c.id);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() =>
                            setEnabledCategories((prev) =>
                              prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                            )
                          }
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold border transition-colors ${
                            checked
                              ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]"
                              : "border-slate-200 dark:border-[#374151] text-[#94A3B8]"
                          }`}
                        >
                          {checked ? "✓ " : ""}{c.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setUploadModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={savingDocConfig}
                  onClick={async () => {
                    setSavingDocConfig(true);
                    try {
                      const saved = await api.saveDocConfig(
                        docConfig?.drive || uploadDrive || "D:\\",
                        docConfig?.folder_name || uploadFolder.trim() || "iPhone Documents",
                        excludedExts,
                        enabledCategories
                      );
                      setDocConfig(saved);
                      setUploadModalOpen(false);
                      loadData();
                      onToast?.("Document filters saved", "success");
                    } catch (err) {
                      onToast?.(err.message, "error");
                    } finally {
                      setSavingDocConfig(false);
                    }
                  }}
                  className="flex-1 py-2.5 rounded-xl lv-btn-primary text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {savingDocConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Save Filters
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}