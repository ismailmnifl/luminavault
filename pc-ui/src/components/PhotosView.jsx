import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Image as ImageIcon,
  Video,
  Sparkles,
  Lock,
  Play,
  X,
  ChevronLeft,
  ChevronRight,
  Check,
  FolderOpen,
  Calendar,
  Camera,
  HardDrive,
  CheckSquare,
  Square,
  Trash2,
  Smartphone,
  CheckCircle2,
  Clock,
  Loader2,
  CloudUpload,
  CircleDot,
  Copy,
  ExternalLink,
  AlertTriangle,
  Film,
  ArrowUpDown,
  MapPin,
} from "lucide-react";
import { api } from "../api";

const PAGE_SIZE = 150;

function formatDuration(sec) {
  if (!sec || sec <= 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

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

function buildDateSections(items) {
  const now = new Date();
  const todayStr = now.toDateString();
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const yestStr = yest.toDateString();

  const sections = [];
  const map = new Map();

  items.forEach((item, globalIdx) => {
    let key = "undated";
    let title = "Undated";
    let shortLabel = "—";

    if (item.taken_at) {
      const d = new Date(item.taken_at);
      if (!isNaN(d.getTime())) {
        const ds = d.toDateString();
        if (ds === todayStr) {
          key = "today";
          title = "Today";
          shortLabel = "Today";
        } else if (ds === yestStr) {
          key = "yesterday";
          title = "Yesterday";
          shortLabel = "Yest";
        } else {
          key = `${d.getFullYear()}-${d.getMonth()}`;
          title = d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
          shortLabel = d.toLocaleDateString(undefined, { month: "short", year: "2-digit" });
        }
      }
    }

    if (!map.has(key)) {
      const sec = { key, title, shortLabel, entries: [] };
      map.set(key, sec);
      sections.push(sec);
    }
    map.get(key).entries.push({ item, globalIdx });
  });

  return sections;
}

export default function PhotosView({
  searchQuery,
  semanticMode,
  refreshTick,
  onToast,
  currentPhoneOnly = false,
  health = null,
  onMediaChanged,
}) {
  const [mediaType, setMediaType] = useState("all");
  const [sortOrder, setSortOrder] = useState("newest");
  const [sources, setSources] = useState([]);
  const [activeSource, setActiveSource] = useState("All");

  const [memories, setMemories] = useState([]);
  const [memoriesDateLabel, setMemoriesDateLabel] = useState("");
  const [memoryPreview, setMemoryPreview] = useState(null);

  const [placesOpen, setPlacesOpen] = useState(false);
  const [placeItems, setPlaceItems] = useState([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [activePlace, setActivePlace] = useState(null);

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [playingLive, setPlayingLive] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  // Sync destination picker & large videos list right inside Current Phone tab
  const [drives, setDrives] = useState([]);
  const [syncDrive, setSyncDrive] = useState("D:\\");
  const [syncFolder, setSyncFolder] = useState("iPhone 17 Pro Max");
  const [savingSyncTarget, setSavingSyncTarget] = useState(false);
  const [largeVideos, setLargeVideos] = useState([]);

  const sentinelRef = useRef(null);
  const lastFilterKeyRef = useRef("");
  const currentPhoneLabel = health?.current_phone_folder || "iPhone 17 Pro Max";

  const useTimeline =
    (sortOrder === "newest" || sortOrder === "oldest") &&
    !(semanticMode && Boolean(searchQuery?.trim()));

  const dateSections = useMemo(
    () => (useTimeline ? buildDateSections(items) : []),
    [useTimeline, items]
  );

  const loadSources = useCallback(async () => {
    try {
      const srcRes = await api.listSources();
      setSources(srcRes.sources || []);
    } catch {
      // ignore initial empty state
    }
  }, []);

  const loadMemories = useCallback(async () => {
    if (currentPhoneOnly) return;
    try {
      const res = await api.listMemories(25);
      setMemories(res.items || []);
      setMemoriesDateLabel(res.date_label || "Today");
    } catch {
      // ignore
    }
  }, [currentPhoneOnly]);

  const openPlacesModal = async () => {
    setPlacesOpen(true);
    setPlacesLoading(true);
    try {
      const res = await api.listPlaces(500);
      const list = res.items || [];
      setPlaceItems(list);
      setActivePlace(list[0] || null);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setPlacesLoading(false);
    }
  };

  const loadLargeVideos = useCallback(async () => {
    if (!currentPhoneOnly) return;
    try {
      const res = await fetch("/api/sync/large-videos");
      if (res.ok) {
        const data = await res.json();
        setLargeVideos(data.items || []);
      }
    } catch {
      // ignore
    }
  }, [currentPhoneOnly]);

  useEffect(() => {
    if (!currentPhoneOnly) return;
    Promise.all([api.drives(), api.getSyncConfig()])
      .then(([drv, cfg]) => {
        setDrives(drv.drives || []);
        setSyncDrive(cfg.drive || drv.drives?.[0]?.mountpoint || "D:\\");
        setSyncFolder(cfg.folder_name || "iPhone 17 Pro Max");
      })
      .catch(() => {});
    loadLargeVideos();
  }, [currentPhoneOnly, refreshTick, loadLargeVideos]);

  const handleSavePhoneTarget = async (e) => {
    e.preventDefault();
    setSavingSyncTarget(true);
    try {
      await api.saveSyncConfig(syncDrive, syncFolder.trim() || "iPhone 17 Pro Max");
      onToast?.(
        `Sync destination updated to ${syncDrive}LuminaVaultBackups\\${syncFolder.trim()}`,
        "success"
      );
      onMediaChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setSavingSyncTarget(false);
    }
  };

  const fetchPage = useCallback(
    async (offsetVal, append = false, silent = false) => {
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);

      try {
        const effectiveSource = currentPhoneOnly
          ? currentPhoneLabel
          : activeSource !== "All"
          ? activeSource
          : undefined;

        const isSemantic = semanticMode && Boolean(searchQuery?.trim());
        const res = await api.listMedia({
          media_type: mediaType,
          source_label: effectiveSource,
          q: searchQuery || undefined,
          semantic: isSemantic,
          sort: sortOrder,
          limit: PAGE_SIZE,
          offset: isSemantic ? 0 : offsetVal,
        });

        const incoming = res.items || [];
        const totalCount = res.total || 0;
        setTotal(totalCount);

        if (append) {
          setItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const uniqueNew = incoming.filter((x) => !seen.has(x.id));
            const merged = [...prev, ...uniqueNew];
            setHasMore(!isSemantic && merged.length < totalCount && incoming.length > 0);
            return merged;
          });
        } else if (silent) {
          setItems((prev) => {
            if (prev.length === 0) return incoming;
            const incomingIds = new Set(incoming.map((x) => x.id));
            const tail = prev.filter((x) => !incomingIds.has(x.id));
            const merged = [...incoming, ...tail];
            setHasMore(!isSemantic && merged.length < totalCount && incoming.length > 0);
            return merged;
          });
        } else {
          setItems(incoming);
          setHasMore(!isSemantic && incoming.length < totalCount && incoming.length > 0);
        }
      } catch (err) {
        if (!silent) onToast?.(err.message, "error");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [
      mediaType,
      sortOrder,
      activeSource,
      currentPhoneOnly,
      currentPhoneLabel,
      searchQuery,
      semanticMode,
      onToast,
    ]
  );

  useEffect(() => {
    loadSources();
    loadMemories();
  }, [loadSources, loadMemories, refreshTick]);

  useEffect(() => {
    const filterKey = `${mediaType}|${sortOrder}|${activeSource}|${currentPhoneOnly}|${currentPhoneLabel}|${searchQuery}|${semanticMode}`;
    const isFilterChange = lastFilterKeyRef.current !== filterKey;
    lastFilterKeyRef.current = filterKey;
    fetchPage(0, false, !isFilterChange);
  }, [fetchPage, refreshTick, mediaType, sortOrder, activeSource, currentPhoneOnly, currentPhoneLabel, searchQuery, semanticMode]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || loading || loadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && hasMore && !loadingMore && !loading) {
          fetchPage(items.length, true);
        }
      },
      { rootMargin: "600px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, loadingMore, items.length, fetchPage]);

  useEffect(() => {
    setSelectedIds(new Set());
    setSelectMode(false);
  }, [currentPhoneOnly]);

  useEffect(() => {
    setPlayingLive(false);
    setCopiedImage(false);
  }, [selectedIndex]);

  const toggleSelectId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  const handleDeleteSelected = async (deleteFromDisk) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.deleteMedia(ids, deleteFromDisk);
      setItems((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setTotal((t) => Math.max(0, t - res.deleted));
      setSelectedIds(new Set());
      setSelectMode(false);
      setDeleteModalOpen(false);
      onMediaChanged?.();
      onToast?.(
        deleteFromDisk
          ? `Deleted ${res.deleted} item(s) from library & PC disk`
          : `Removed ${res.deleted} item(s) from library`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleHideSelectedToVault = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      let moved = 0;
      for (const id of ids) {
        await api.hideMediaItem(id);
        moved++;
      }
      setItems((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setTotal((t) => Math.max(0, t - moved));
      setSelectedIds(new Set());
      setSelectMode(false);
      onMediaChanged?.();
      onToast?.(`Moved ${moved} item(s) to Private Vault & hid from disk`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleHideToVault = async (item) => {
    try {
      await api.hideMediaItem(item.id);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      setTotal((t) => Math.max(0, t - 1));
      setSelectedIndex(null);
      onMediaChanged?.();
      onToast?.("Moved to Private Vault & hidden from disk", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleOpenInExplorer = async (item) => {
    try {
      await api.revealMedia(item.id);
      onToast?.("Opened file location in Windows Explorer", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleCopyImage = async (item) => {
    if (item.media_type === "photo" && window.ClipboardItem) {
      try {
        const img = new Image();
        img.crossOrigin = "anonymous";
        const blob = await new Promise((resolve, reject) => {
          img.onload = () => {
            const canvas = document.createElement("canvas");
            canvas.width = img.naturalWidth;
            canvas.height = img.naturalHeight;
            const ctx = canvas.getContext("2d");
            ctx.drawImage(img, 0, 0);
            canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Copy failed"))), "image/png");
          };
          img.onerror = () => reject(new Error("Failed to load image"));
          img.src = `${item.file_url}?web=1`;
        });
        await navigator.clipboard.write([new window.ClipboardItem({ "image/png": blob })]);
        setCopiedImage(true);
        setTimeout(() => setCopiedImage(false), 2000);
        onToast?.("Image copied to clipboard! Paste anywhere.", "success");
        return;
      } catch {
        // fallback below
      }
    }
    try {
      await navigator.clipboard.writeText(item.original_path || item.filename);
      setCopiedImage(true);
      setTimeout(() => setCopiedImage(false), 2000);
      onToast?.("File path copied to clipboard", "info");
    } catch (err) {
      onToast?.(err.message || "Could not copy", "error");
    }
  };

  const selectedItem = selectedIndex !== null ? items[selectedIndex] : null;

  useEffect(() => {
    const onKey = (e) => {
      if (selectedIndex === null) return;
      if (e.key === "Escape") setSelectedIndex(null);
      if (e.key === "ArrowRight")
        setSelectedIndex((i) => (i < items.length - 1 ? i + 1 : i));
      if (e.key === "ArrowLeft") setSelectedIndex((i) => (i > 0 ? i - 1 : i));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIndex, items.length]);

  const phoneSync = health?.phone_sync || {};
  const phoneFolderSyncedCount = phoneSync.synced_count ?? health?.counts?.current_phone ?? 0;
  const totalBackedUp = phoneSync.total_backed_up ?? phoneFolderSyncedCount;
  const duplicatesBackedUp = phoneSync.duplicates_backed_up || 0;
  const phoneReportedTotal = phoneSync.phone_total;
  const phoneRemaining = phoneSync.remaining;
  const phoneAiDone = health?.counts?.current_phone_ai_done || 0;
  const phoneLive = Boolean(health?.phone?.live);
  const uploadActive = Boolean(health?.upload_activity?.active);
  const allSafe = phoneReportedTotal != null && phoneRemaining === 0 && phoneReportedTotal > 0;
  const pendingLargeVideos = largeVideos.filter((v) => !v.synced);

  const renderMediaCard = (item, idx) => {
    const isChecked = selectedIds.has(item.id);
    return (
      <div
        key={item.id}
        onClick={() => (selectMode ? toggleSelectId(item.id) : setSelectedIndex(idx))}
        className={`group relative aspect-square rounded-2xl overflow-hidden bg-slate-200 dark:bg-slate-900 cursor-pointer border transition-all ${
          isChecked
            ? "border-indigo-500 ring-4 ring-indigo-500/30 scale-[0.97]"
            : "border-slate-200/60 dark:border-slate-800/70 hover:border-indigo-500/60"
        }`}
      >
        {item.thumb_url ? (
          <img
            src={item.thumb_url}
            alt={item.filename}
            loading="lazy"
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-500">
            <ImageIcon className="w-8 h-8" />
          </div>
        )}

        {selectMode && (
          <div className="absolute top-2.5 left-2.5 z-10">
            {isChecked ? (
              <div className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow-lg">
                <Check className="w-4 h-4" />
              </div>
            ) : (
              <div className="w-6 h-6 rounded-lg bg-black/50 border border-white/60 text-white flex items-center justify-center">
                <Square className="w-3.5 h-3.5 opacity-60" />
              </div>
            )}
          </div>
        )}

        {currentPhoneOnly && !selectMode && (
          <div
            className={`absolute top-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-medium flex items-center gap-1 backdrop-blur-md ${
              item.ai_processed
                ? "bg-emerald-500/80 text-white"
                : "bg-black/65 text-amber-300"
            }`}
          >
            {item.ai_processed ? (
              <>
                <CheckCircle2 className="w-2.5 h-2.5" /> Synced
              </>
            ) : (
              <>
                <Clock className="w-2.5 h-2.5" /> Indexed
              </>
            )}
          </div>
        )}

        {(sortOrder === "largest" || sortOrder === "smallest") && (
          <div className="absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-full bg-black/75 text-cyan-300 text-[10px] font-semibold">
            {formatBytes(item.file_size)}
          </div>
        )}

        {item.has_live_video && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-amber-300 text-[10px] font-semibold">
            <CircleDot className="w-2.5 h-2.5" />
            LIVE
          </div>
        )}

        {item.media_type === "video" && (
          <div className="absolute top-2.5 right-2.5 flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-md text-white text-[10px] font-medium">
            <Play className="w-2.5 h-2.5 fill-current" />
            {formatDuration(item.duration)}
          </div>
        )}

        {!selectMode && (
          <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/80 via-black/30 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-white truncate">{item.source_label}</p>
              <p className="text-[10px] text-slate-300 truncate">
                {item.taken_at ? new Date(item.taken_at).toLocaleDateString() : ""}
              </p>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleHideToVault(item);
              }}
              title="Move to PIN-locked Private Vault"
              className="p-1.5 rounded-lg bg-white/15 hover:bg-rose-500/80 text-white backdrop-blur-md transition-colors"
            >
              <Lock className="w-3 h-3" />
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 relative">
      {/* "On This Day" Memories Carousel */}
      {!currentPhoneOnly && !searchQuery && memories.length > 0 && (
        <div className="glass-card p-4 space-y-3 border-indigo-500/25">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-indigo-500" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-400">
              On This Day • {memoriesDateLabel}
            </h3>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {memories.map((m) => (
              <div
                key={m.id}
                onClick={() => setMemoryPreview(m)}
                className="relative shrink-0 w-28 h-36 rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 hover:border-indigo-500 cursor-pointer group"
              >
                {m.thumb_url && (
                  <img
                    src={m.thumb_url}
                    alt={m.filename}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent">
                  <span className="text-[11px] font-bold text-white">
                    {m.taken_at ? new Date(m.taken_at).getFullYear() : ""}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Current Phone Sync Summary + Drive/Folder Destination Selector */}
      {currentPhoneOnly && (
        <div className="glass-card p-5 space-y-4 border-indigo-500/30">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-12 h-12 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 text-indigo-500 flex items-center justify-center">
                <Smartphone className="w-6 h-6" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base font-bold">{currentPhoneLabel}</h2>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1.5 ${
                      phoneLive
                        ? "bg-emerald-500/15 text-emerald-500"
                        : "bg-slate-200 dark:bg-slate-800 text-slate-500"
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        phoneLive ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                      }`}
                    />
                    {phoneLive ? "Phone Connected Live" : "Phone Standby"}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 mt-1 text-xs">
                  <span className="font-semibold text-emerald-400">
                    {totalBackedUp.toLocaleString()} synced
                  </span>
                  {phoneRemaining != null && (
                    <>
                      <span className="text-slate-500">•</span>
                      <span
                        className={`font-semibold ${
                          phoneRemaining > 0 ? "text-amber-400" : "text-emerald-400"
                        }`}
                      >
                        {phoneRemaining.toLocaleString()} remaining
                      </span>
                    </>
                  )}
                  <span className="text-slate-500">•</span>
                  <span className="text-indigo-400 font-medium">
                    {phoneAiDone.toLocaleString()} AI indexed
                  </span>
                  {duplicatesBackedUp > 0 && (
                    <span className="text-[11px] text-slate-400">
                      ({phoneFolderSyncedCount.toLocaleString()} in folder + {duplicatesBackedUp.toLocaleString()} already on PC)
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {uploadActive && (
                <span className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-cyan-500/15 text-cyan-400 text-xs font-semibold">
                  <CloudUpload className="w-4 h-4 animate-bounce" />
                  Uploading #{health.upload_activity.session_count}: {health.upload_activity.filename}
                </span>
              )}
              {allSafe ? (
                <span className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> All Good • 100% Backed Up &amp; Safe
                </span>
              ) : phoneRemaining != null && phoneRemaining > 0 ? (
                <span className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 text-xs font-semibold">
                  <AlertTriangle className="w-4 h-4" /> Not All Synced Yet • {phoneRemaining.toLocaleString()} Remaining
                </span>
              ) : (
                <span className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500/15 text-emerald-500 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" /> Backed Up
                </span>
              )}
            </div>
          </div>

          {/* Drive & Destination Folder Picker */}
          <form
            onSubmit={handleSavePhoneTarget}
            className="pt-3 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-end gap-3"
          >
            <div className="min-w-[180px]">
              <label className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                <HardDrive className="w-3 h-3 text-indigo-500" /> Sync Destination Drive
              </label>
              <select
                value={syncDrive}
                onChange={(e) => setSyncDrive(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium outline-none"
              >
                {drives.map((d) => (
                  <option key={d.mountpoint} value={d.mountpoint}>
                    Drive {d.mountpoint} ({d.free_gb} GB free)
                  </option>
                ))}
              </select>
            </div>

            <div className="flex-1 min-w-[200px]">
              <label className="text-[11px] font-medium text-slate-500 flex items-center gap-1">
                <FolderOpen className="w-3 h-3 text-indigo-500" /> Target Phone Folder Name
              </label>
              <input
                value={syncFolder}
                onChange={(e) => setSyncFolder(e.target.value)}
                placeholder="iPhone 17 Pro Max"
                className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium outline-none focus:border-indigo-500"
              />
            </div>

            <button
              type="submit"
              disabled={savingSyncTarget}
              className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Check className="w-3.5 h-3.5" />
              {savingSyncTarget ? "Saving..." : "Save Sync Folder"}
            </button>

            <div className="w-full text-[11px] text-slate-500 font-mono">
              Uploads from your LuminaVault iPhone app save to:{" "}
              <span className="text-indigo-400">
                {syncDrive}LuminaVaultBackups\{syncFolder || "iPhone 17 Pro Max"}
              </span>
            </div>
          </form>
        </div>
      )}

      {/* Large 4K Videos on iPhone (>= 100 MB) View */}
      {currentPhoneOnly && largeVideos.length > 0 && (
        <div className="glass-card p-4 space-y-3 border-amber-500/30">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="w-4 h-4 text-amber-500" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-amber-500">
                Large 4K Videos on iPhone ({pendingLargeVideos.length} pending • {largeVideos.length} total)
              </h3>
            </div>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Streamed &amp; resumed automatically in the background by your iPhone app
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-52 overflow-y-auto pr-1">
            {largeVideos.map((vid) => (
              <div
                key={vid.id}
                className="px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold truncate">{vid.filename}</p>
                  <p className="text-[10px] text-slate-500">
                    {vid.file_size > 0 ? formatBytes(vid.file_size) : "≥ 100 MB"}
                  </p>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                    vid.synced
                      ? "bg-emerald-500/15 text-emerald-500"
                      : "bg-amber-500/15 text-amber-400"
                  }`}
                >
                  {vid.synced ? "Synced" : "Pending"}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter, Sort, Places & Multi-Select Controls Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 bg-slate-200/70 dark:bg-slate-800/70 p-1 rounded-xl">
          {[
            { id: "all", label: "All Media", icon: Sparkles },
            { id: "photo", label: "Photos", icon: ImageIcon },
            { id: "video", label: "Videos", icon: Video },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setMediaType(id)}
              className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all ${
                mediaType === id
                  ? "bg-white dark:bg-indigo-600 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!currentPhoneOnly && (
            <button
              onClick={openPlacesModal}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 hover:border-indigo-500 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 transition-all"
            >
              <MapPin className="w-3.5 h-3.5 text-indigo-400" />
              Places
            </button>
          )}

          <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-indigo-400" />
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="bg-transparent outline-none font-medium text-xs cursor-pointer"
            >
              <option value="newest" className="dark:bg-slate-900">Newest First</option>
              <option value="oldest" className="dark:bg-slate-900">Oldest First</option>
              <option value="largest" className="dark:bg-slate-900">Biggest First</option>
              <option value="smallest" className="dark:bg-slate-900">Smallest First</option>
            </select>
          </div>

          <button
            onClick={() => {
              setSelectMode((m) => !m);
              setSelectedIds(new Set());
            }}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium border transition-all ${
              selectMode
                ? "border-indigo-500 bg-indigo-600 text-white"
                : "border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-slate-600 dark:text-slate-300"
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectMode ? "Done Selecting" : "Select"}
          </button>

          <span className="text-xs text-slate-500 dark:text-slate-400 px-2">
            Showing {items.length.toLocaleString()} of {total.toLocaleString()}
          </span>
        </div>
      </div>

      {selectMode && (
        <div className="glass-card p-3.5 flex flex-wrap items-center justify-between gap-3 border-indigo-500/40 bg-indigo-500/5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-indigo-500">
              {selectedIds.size} selected
            </span>
            <button
              onClick={handleSelectAll}
              className="text-xs font-medium px-3 py-1.5 rounded-lg bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-500/15"
            >
              {selectedIds.size === items.length ? "Deselect All" : "Select All Loaded"}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              disabled={selectedIds.size === 0}
              onClick={handleHideSelectedToVault}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-slate-700 disabled:opacity-40 hover:border-indigo-500"
            >
              <Lock className="w-3.5 h-3.5" /> Move to Private
            </button>
            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDeleteModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Selected
            </button>
          </div>
        </div>
      )}

      {!currentPhoneOnly && sources.length > 0 && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          <button
            onClick={() => setActiveSource("All")}
            className={`shrink-0 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
              activeSource === "All"
                ? "bg-indigo-600 text-white border-indigo-600 shadow-glow"
                : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-indigo-400"
            }`}
          >
            All Folders
          </button>
          {sources.map((src) => (
            <button
              key={src.source_label}
              onClick={() => setActiveSource(src.source_label)}
              className={`shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-all ${
                activeSource === src.source_label
                  ? "bg-indigo-600 text-white border-indigo-600 shadow-glow"
                  : "border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 text-slate-600 dark:text-slate-300 hover:border-indigo-400"
              }`}
            >
              <FolderOpen className="w-3 h-3 opacity-75" />
              {src.source_label}
              <span className="opacity-60 text-[11px]">({src.count.toLocaleString()})</span>
            </button>
          ))}
        </div>
      )}

      {/* Fast-Jump Timeline Scrubber Pill Bar */}
      {useTimeline && dateSections.length >= 3 && (
        <div className="hidden xl:flex fixed right-3 top-1/2 -translate-y-1/2 z-20 flex-col gap-1 p-1.5 rounded-2xl glass-panel shadow-lg max-h-[65vh] overflow-y-auto">
          {dateSections.slice(0, 18).map((sec) => (
            <button
              key={sec.key}
              onClick={() =>
                document.getElementById(`lv-sec-${sec.key}`)?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
              className="px-2 py-1 rounded-lg text-[10px] font-semibold text-slate-500 dark:text-slate-400 hover:bg-indigo-600 hover:text-white transition-colors whitespace-nowrap"
            >
              {sec.shortLabel}
            </button>
          ))}
        </div>
      )}

      {loading && items.length === 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {Array.from({ length: 18 }).map((_, i) => (
            <div
              key={i}
              className="aspect-square rounded-2xl bg-slate-200 dark:bg-slate-800/60 animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="glass-card p-12 text-center">
          <ImageIcon className="w-10 h-10 text-slate-400 mx-auto mb-3" />
          <h3 className="text-base font-semibold">
            {currentPhoneOnly ? `No photos synced from ${currentPhoneLabel} yet` : "No media indexed yet"}
          </h3>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
            {currentPhoneOnly
              ? "Choose your target drive above, then tap Sync Now in your LuminaVault iPhone app."
              : "Add your old phone folders inside Drives & Sync or upload from your iPhone to see everything unified here."}
          </p>
        </div>
      ) : useTimeline ? (
        <>
          <div className="space-y-6">
            {dateSections.map((sec) => (
              <section key={sec.key} id={`lv-sec-${sec.key}`} className="space-y-2.5 scroll-mt-20">
                <div className="sticky top-[57px] z-20 flex items-center justify-between px-3.5 py-2 rounded-xl bg-slate-100/85 dark:bg-[#090d16]/85 backdrop-blur-md border border-slate-200/70 dark:border-slate-800/70">
                  <span className="text-xs font-bold tracking-tight text-slate-800 dark:text-slate-100">
                    {sec.title}
                  </span>
                  <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {sec.entries.length} {sec.entries.length === 1 ? "item" : "items"}
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                  {sec.entries.map(({ item, globalIdx }) => renderMediaCard(item, globalIdx))}
                </div>
              </section>
            ))}
          </div>

          <div ref={sentinelRef} className="py-8 flex flex-col items-center justify-center gap-2">
            {loadingMore && (
              <div className="flex items-center gap-2 text-xs text-indigo-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading more photos &amp; videos...
              </div>
            )}
            {hasMore && !loadingMore && (
              <button
                onClick={() => fetchPage(items.length, true)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium hover:border-indigo-500"
              >
                Load More ({(total - items.length).toLocaleString()} remaining)
              </button>
            )}
            {!hasMore && items.length > 0 && (
              <p className="text-[11px] text-slate-500">
                All {items.length.toLocaleString()} items loaded
              </p>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {items.map((item, idx) => renderMediaCard(item, idx))}
          </div>

          <div ref={sentinelRef} className="py-8 flex flex-col items-center justify-center gap-2">
            {loadingMore && (
              <div className="flex items-center gap-2 text-xs text-indigo-400">
                <Loader2 className="w-4 h-4 animate-spin" />
                Loading more photos &amp; videos...
              </div>
            )}
            {hasMore && !loadingMore && (
              <button
                onClick={() => fetchPage(items.length, true)}
                className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-medium hover:border-indigo-500"
              >
                Load More ({(total - items.length).toLocaleString()} remaining)
              </button>
            )}
            {!hasMore && items.length > 0 && (
              <p className="text-[11px] text-slate-500">
                All {items.length.toLocaleString()} items loaded
              </p>
            )}
          </div>
        </>
      )}

      {/* Places Interactive Map Modal */}
      {placesOpen &&
        createPortal(
          <div
            onClick={() => setPlacesOpen(false)}
            className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="glass-card w-full max-w-5xl h-[82vh] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-indigo-500" />
                  <h3 className="text-sm font-bold">Places Map ({placeItems.length} GPS photos)</h3>
                </div>
                <button
                  onClick={() => setPlacesOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {placesLoading ? (
                <div className="flex-1 flex items-center justify-center">
                  <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
                </div>
              ) : placeItems.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-6">
                  <MapPin className="w-10 h-10 text-slate-400 mb-2" />
                  <p className="text-sm font-semibold">No GPS-tagged photos found</p>
                  <p className="text-xs text-slate-500 mt-1">
                    Photos with EXIF GPS coordinates will appear here.
                  </p>
                </div>
              ) : (
                <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 min-h-0">
                  <div className="lg:col-span-2 bg-slate-900 relative min-h-[260px]">
                    {activePlace && (
                      <iframe
                        title="Places Map"
                        className="w-full h-full border-0"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${activePlace.longitude - 0.08}%2C${activePlace.latitude - 0.06}%2C${activePlace.longitude + 0.08}%2C${activePlace.latitude + 0.06}&layer=mapnik&marker=${activePlace.latitude}%2C${activePlace.longitude}`}
                      />
                    )}
                  </div>
                  <div className="border-t lg:border-t-0 lg:border-l border-slate-200 dark:border-slate-800 overflow-y-auto p-3 grid grid-cols-3 gap-2 content-start">
                    {placeItems.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => setActivePlace(p)}
                        className={`relative aspect-square rounded-xl overflow-hidden border-2 transition-all ${
                          activePlace?.id === p.id
                            ? "border-indigo-500 ring-2 ring-indigo-500/40"
                            : "border-transparent hover:border-indigo-400"
                        }`}
                      >
                        {p.thumb_url && (
                          <img src={p.thumb_url} alt={p.filename} className="w-full h-full object-cover" />
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Memory Quick Preview Modal */}
      {memoryPreview &&
        createPortal(
          <div
            onClick={() => setMemoryPreview(null)}
            className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-xl flex flex-col items-center justify-center p-4"
          >
            <button
              onClick={() => setMemoryPreview(null)}
              className="absolute top-5 right-5 p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center gap-3">
              {memoryPreview.media_type === "video" ? (
                <video
                  src={memoryPreview.file_url}
                  controls
                  autoPlay
                  className="max-h-[82vh] max-w-full rounded-2xl"
                />
              ) : (
                <img
                  src={`${memoryPreview.file_url}?web=1`}
                  alt={memoryPreview.filename}
                  className="max-h-[82vh] max-w-full object-contain rounded-2xl"
                />
              )}
              <p className="text-xs text-slate-300">
                {memoryPreview.taken_at ? new Date(memoryPreview.taken_at).toLocaleDateString() : ""} • {memoryPreview.filename}
              </p>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Confirmation Modal */}
      {deleteModalOpen &&
        createPortal(
          <div
            onClick={() => setDeleteModalOpen(false)}
            className="fixed inset-0 z-[100] bg-slate-900/45 dark:bg-black/70 backdrop-blur-xl flex items-center justify-center p-4"
          >
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <div className="flex items-center gap-3 text-rose-500">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Delete {selectedIds.size} Selected Item(s)?
                  </h3>
                  <p className="text-xs text-slate-500">Choose how you want to delete them.</p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <button
                  onClick={() => handleDeleteSelected(false)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
                >
                  Remove from LuminaVault App Only
                  <span className="block text-[11px] font-normal text-slate-500">
                    Keeps the original files safely on your Windows hard drive.
                  </span>
                </button>
                <button
                  onClick={() => handleDeleteSelected(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
                >
                  Delete Permanently from App &amp; PC Disk
                  <span className="block text-[11px] font-normal text-rose-100">
                    Deletes the actual image/video files from your drive permanently.
                  </span>
                </button>
              </div>

              <button
                onClick={() => setDeleteModalOpen(false)}
                className="w-full py-2 rounded-xl text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Full-Height Frosted Glass Lightbox */}
      {selectedItem &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-slate-100/70 dark:bg-slate-950/65 backdrop-blur-2xl flex flex-col lg:flex-row transition-colors duration-200">
            <div className="flex-1 relative flex items-center justify-center p-4 lg:p-8 min-h-0">
              <button
                onClick={() => setSelectedIndex(null)}
                className="absolute top-4 left-4 z-10 p-2.5 rounded-xl bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-800 dark:text-white border border-slate-200/80 dark:border-white/15 shadow-sm backdrop-blur-md transition-colors"
                title="Close (Esc)"
              >
                <X className="w-5 h-5" />
              </button>

              {selectedItem.has_live_video && (
                <button
                  onClick={() => setPlayingLive((v) => !v)}
                  className={`absolute top-4 right-4 z-10 px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md border transition-all ${
                    playingLive
                      ? "bg-amber-500 text-black border-amber-400"
                      : "bg-white/80 dark:bg-black/60 text-amber-600 dark:text-amber-300 border-amber-400/50 hover:bg-white dark:hover:bg-black/80"
                  }`}
                >
                  <CircleDot className="w-3.5 h-3.5" />
                  {playingLive ? "Playing Live Photo" : "Play Live Photo"}
                </button>
              )}

              {selectedIndex > 0 && (
                <button
                  onClick={() => setSelectedIndex((i) => i - 1)}
                  className="absolute left-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-800 dark:text-white border border-slate-200/80 dark:border-white/15 shadow-sm backdrop-blur-md transition-colors"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {selectedIndex < items.length - 1 && (
                <button
                  onClick={() => setSelectedIndex((i) => i + 1)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/80 dark:bg-white/10 hover:bg-white dark:hover:bg-white/20 text-slate-800 dark:text-white border border-slate-200/80 dark:border-white/15 shadow-sm backdrop-blur-md transition-colors"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}

              {selectedItem.media_type === "video" ? (
                <video
                  key={selectedItem.id}
                  src={selectedItem.file_url}
                  controls
                  autoPlay
                  className="max-h-[85vh] max-w-full rounded-2xl shadow-2xl"
                />
              ) : playingLive && selectedItem.live_video_url ? (
                <video
                  key={`live-${selectedItem.id}`}
                  src={selectedItem.live_video_url}
                  autoPlay
                  loop
                  playsInline
                  controls
                  className="max-h-[88vh] max-w-full rounded-2xl shadow-2xl"
                />
              ) : (
                <img
                  src={`${selectedItem.file_url}?web=1`}
                  alt={selectedItem.filename}
                  className="max-h-[88vh] max-w-full object-contain rounded-2xl shadow-2xl"
                />
              )}
            </div>

            <div className="w-full lg:w-80 h-full bg-white/80 dark:bg-[#090d16]/80 backdrop-blur-2xl border-t lg:border-t-0 lg:border-l border-slate-200/80 dark:border-slate-800/80 p-6 text-slate-900 dark:text-slate-200 flex flex-col justify-between gap-6 overflow-y-auto">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold break-all">{selectedItem.filename}</h3>
                  <button
                    onClick={() => setSelectedIndex(null)}
                    className="p-1.5 rounded-lg bg-slate-200/80 dark:bg-white/10 hover:bg-slate-300 dark:hover:bg-white/20 text-slate-700 dark:text-white shrink-0 transition-colors"
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="space-y-2.5 text-xs text-slate-600 dark:text-slate-400">
                  <div className="flex items-center gap-2">
                    <Calendar className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                    <span>
                      {selectedItem.taken_at
                        ? new Date(selectedItem.taken_at).toLocaleString()
                        : "Unknown date"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <FolderOpen className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                    <span>{selectedItem.source_label}</span>
                  </div>
                  {selectedItem.camera_model && (
                    <div className="flex items-center gap-2">
                      <Camera className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                      <span>{selectedItem.camera_model}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <HardDrive className="w-4 h-4 text-indigo-500 dark:text-indigo-400 shrink-0" />
                    <span>
                      {selectedItem.width}×{selectedItem.height} • {formatBytes(selectedItem.file_size)}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 break-all pt-2 border-t border-slate-200 dark:border-slate-800">
                    {selectedItem.original_path}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <button
                  onClick={() => handleOpenInExplorer(selectedItem)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 text-slate-800 dark:text-slate-100 hover:text-white border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-medium transition-all"
                >
                  <ExternalLink className="w-4 h-4" />
                  Open in Windows Folder
                </button>

                <button
                  onClick={() => handleCopyImage(selectedItem)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-600 text-slate-800 dark:text-slate-100 hover:text-white border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-medium transition-all"
                >
                  {copiedImage ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
                      Copied!
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      {selectedItem.media_type === "photo" ? "Copy Image" : "Copy File Path"}
                    </>
                  )}
                </button>

                <button
                  onClick={() => handleHideToVault(selectedItem)}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-indigo-500/15 hover:bg-indigo-500/25 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30 text-xs font-medium transition-all"
                >
                  <Lock className="w-4 h-4" />
                  Move to Private Vault
                </button>

                <button
                  onClick={async () => {
                    await api.deleteMedia([selectedItem.id], false);
                    setItems((prev) => prev.filter((x) => x.id !== selectedItem.id));
                    setTotal((t) => Math.max(0, t - 1));
                    setSelectedIndex(null);
                    onMediaChanged?.();
                    onToast?.("Removed from library", "success");
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-600 dark:text-rose-300 border border-rose-500/30 text-xs font-medium transition-all"
                >
                  <Trash2 className="w-4 h-4" />
                  Remove from Library
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}