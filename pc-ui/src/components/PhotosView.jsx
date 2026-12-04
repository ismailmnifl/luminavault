import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Image as ImageIcon,
  Lock,
  Play,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Check,
  FolderOpen,
  Calendar,
  Camera,
  HardDrive,
  CheckSquare,
  Trash2,
  Smartphone,
  CheckCircle2,
  Loader2,
  CloudUpload,
  CircleDot,
  Copy,
  ExternalLink,
  AlertTriangle,
  Film,
  MapPin,
  Sparkles,
} from "lucide-react";
import { api } from "../api";

const PAGE_SIZE = 150;

const CLEANUP_TABS = [
  { id: "screenshots", label: "Screenshots", desc: "Phone & PC screenshots (including iOS PNGs)" },
  { id: "low_res", label: "Pixelated / Low-Res", desc: "Images under 480px or smaller than 45 KB" },
  { id: "damaged", label: "Damaged / Unreadable", desc: "0-byte files, missing thumbnails, or 0×0 dimensions" },
  { id: "bad_faces", label: "Bad Face Poses", desc: "Tiny, distorted, or edge-clipped face detections" },
];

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
    let year = "";

    if (item.taken_at) {
      const d = new Date(item.taken_at);
      if (!isNaN(d.getTime())) {
        const ds = d.toDateString();
        year = String(d.getFullYear());
        if (ds === todayStr) {
          key = "today";
          title = "Today";
        } else if (ds === yestStr) {
          key = "yesterday";
          title = "Yesterday";
        } else {
          key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
          title = d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
        }
      }
    }

    if (!map.has(key)) {
      const sec = { key, title, year, entries: [] };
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
  showTimelineGrouping = true,
  showMemories = true,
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

  // Review & Clean Modal State
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupTab, setCleanupTab] = useState("screenshots");
  const [cleanupCounts, setCleanupCounts] = useState({
    screenshots: 0,
    low_res: 0,
    damaged: 0,
    bad_faces: 0,
  });
  const [cleanupItems, setCleanupItems] = useState([]);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [cleanupSelected, setCleanupSelected] = useState(() => new Set());
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);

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
  const [marqueeBox, setMarqueeBox] = useState(null);

  const [largeVideos, setLargeVideos] = useState([]);
  const [activeYear, setActiveYear] = useState(null);

  const sentinelRef = useRef(null);
  const gridAreaRef = useRef(null);
  const dragStateRef = useRef(null);
  const justDraggedRef = useRef(false);
  const lastFilterKeyRef = useRef("");

  const dynamicPhoneName =
    health?.phone?.name || health?.current_phone_folder || "My iPhone";
  const currentPhoneFolder =
    health?.current_phone_folder || health?.phone?.name || "iPhone";

  const useTimeline =
    showTimelineGrouping &&
    (sortOrder === "newest" || sortOrder === "oldest") &&
    !(semanticMode && Boolean(searchQuery?.trim()));

  const dateSections = useMemo(
    () => (useTimeline ? buildDateSections(items) : []),
    [useTimeline, items]
  );

  const yearMarkers = useMemo(() => {
    const seen = new Set();
    const list = [];
    for (const sec of dateSections) {
      if (sec.year && !seen.has(sec.year)) {
        seen.add(sec.year);
        list.push({ year: sec.year, sectionKey: sec.key, title: sec.title });
      }
    }
    return list;
  }, [dateSections]);

  useEffect(() => {
    if (yearMarkers.length > 0 && !activeYear) {
      setActiveYear(yearMarkers[0].year);
    }
  }, [yearMarkers, activeYear]);

  const loadSources = useCallback(async () => {
    try {
      const srcRes = await api.listSources();
      setSources(srcRes.sources || []);
    } catch {
      // ignore initial empty state
    }
  }, []);

  const loadMemories = useCallback(async () => {
    if (currentPhoneOnly || !showMemories) return;
    try {
      const res = await api.listMemories(25);
      setMemories(res.items || []);
      setMemoriesDateLabel(res.date_label || "Today");
    } catch {
      // ignore
    }
  }, [currentPhoneOnly, showMemories]);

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

  const loadCleanupCategory = useCallback(
    async (cat) => {
      setCleanupLoading(true);
      setCleanupSelected(new Set());
      try {
        const res = await api.cleanupCategories(cat, 300);
        setCleanupCounts(
          res.counts || { screenshots: 0, low_res: 0, damaged: 0, bad_faces: 0 }
        );
        setCleanupItems(res.items || []);
      } catch (err) {
        onToast?.(err.message, "error");
      } finally {
        setCleanupLoading(false);
      }
    },
    [onToast]
  );

  const openCleanupModal = () => {
    setCleanupOpen(true);
    loadCleanupCategory(cleanupTab);
  };

  const handleDeleteCleanupSelected = async (deleteFromDisk) => {
    const ids = Array.from(cleanupSelected);
    if (!ids.length) return;
    try {
      const res = await api.deleteMedia(ids, deleteFromDisk);
      setCleanupItems((prev) => prev.filter((x) => !cleanupSelected.has(x.id)));
      setCleanupSelected(new Set());
      setCleanupConfirmOpen(false);
      onMediaChanged?.();
      loadCleanupCategory(cleanupTab);
      onToast?.(
        deleteFromDisk
          ? `Deleted ${res.deleted} item(s) permanently from PC disk`
          : `Removed ${res.deleted} item(s) from LuminaVault`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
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
    loadLargeVideos();
  }, [currentPhoneOnly, refreshTick, loadLargeVideos]);

  const fetchPage = useCallback(
    async (offsetVal, append = false, silent = false) => {
      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);

      try {
        const effectiveSource = currentPhoneOnly
          ? currentPhoneFolder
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
      currentPhoneFolder,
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
    const filterKey = `${mediaType}|${sortOrder}|${activeSource}|${currentPhoneOnly}|${currentPhoneFolder}|${searchQuery}|${semanticMode}`;
    const isFilterChange = lastFilterKeyRef.current !== filterKey;
    lastFilterKeyRef.current = filterKey;
    fetchPage(0, false, !isFilterChange);
  }, [
    fetchPage,
    refreshTick,
    mediaType,
    sortOrder,
    activeSource,
    currentPhoneOnly,
    currentPhoneFolder,
    searchQuery,
    semanticMode,
  ]);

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

  // Drag-to-Select (Marquee) Handlers
  const handleGridPointerDown = (e) => {
    if (!selectMode || e.button !== 0) return;
    if (e.target.closest("button, select, input, a")) return;
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseSelected: new Set(selectedIds),
      active: false,
    };
  };

  useEffect(() => {
    const onPointerMove = (e) => {
      const ds = dragStateRef.current;
      if (!ds) return;

      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (!ds.active && Math.hypot(dx, dy) < 6) return;
      ds.active = true;

      const left = Math.min(ds.startX, e.clientX);
      const top = Math.min(ds.startY, e.clientY);
      const right = Math.max(ds.startX, e.clientX);
      const bottom = Math.max(ds.startY, e.clientY);

      setMarqueeBox({ left, top, width: right - left, height: bottom - top });

      const container = gridAreaRef.current;
      if (!container) return;

      const nextSet = new Set(ds.baseSelected);
      const cards = container.querySelectorAll("[data-media-id]");
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) {
          const id = Number(card.getAttribute("data-media-id"));
          if (!Number.isNaN(id)) nextSet.add(id);
        }
      }
      setSelectedIds(nextSet);
    };

    const onPointerUp = () => {
      const ds = dragStateRef.current;
      if (!ds) return;
      if (ds.active) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
      dragStateRef.current = null;
      setMarqueeBox(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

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

  const scrollToSection = (sectionKey, year) => {
    setActiveYear(year);
    document
      .getElementById(`lv-sec-${sectionKey}`)
      ?.scrollIntoView({ behavior: "smooth", block: "start" });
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
  const totalBackedUp = phoneSync.total_backed_up ?? phoneSync.synced_count ?? 0;
  const phoneReportedTotal = phoneSync.phone_total;
  const phoneRemaining = phoneSync.remaining;
  const phoneAiDone = health?.counts?.current_phone_ai_done || 0;
  const phoneLive = Boolean(health?.phone?.live);
  const uploadActive = Boolean(health?.upload_activity?.active);
  const allSafe = phoneReportedTotal != null && phoneRemaining === 0 && phoneReportedTotal > 0;
  const pendingLargeVideos = largeVideos.filter((v) => !v.synced);

  const renderMediaCard = (item, idx) => {
    const isChecked = selectedIds.has(item.id);
    const isRaw = item.filename?.toLowerCase().endsWith(".dng");
    return (
      <div
        key={item.id}
        data-media-id={item.id}
        onClick={() => {
          if (justDraggedRef.current) return;
          if (selectMode) toggleSelectId(item.id);
          else setSelectedIndex(idx);
        }}
        className={`group relative aspect-square rounded-xl overflow-hidden bg-slate-200 dark:bg-[#131926] cursor-pointer border transition-all ${
          isChecked
            ? "border-indigo-500 ring-2 ring-indigo-500 scale-[0.98]"
            : "border-transparent hover:border-indigo-500/60"
        }`}
      >
        {item.thumb_url ? (
          <img
            src={item.thumb_url}
            alt={item.filename}
            loading="lazy"
            draggable={false}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-slate-500">
            <ImageIcon className="w-8 h-8" />
          </div>
        )}

        {selectMode && (
          <div className="absolute top-2.5 right-2.5 z-10">
            {isChecked ? (
              <div className="w-5 h-5 rounded-full bg-indigo-500 text-white flex items-center justify-center shadow-lg">
                <Check className="w-3.5 h-3.5" />
              </div>
            ) : (
              <div className="w-5 h-5 rounded-full bg-black/45 border border-white/70" />
            )}
          </div>
        )}

        {(sortOrder === "largest" || sortOrder === "smallest") && (
          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-cyan-300 text-[10px] font-semibold">
            {formatBytes(item.file_size)}
          </div>
        )}

        {!selectMode && item.media_type === "video" && (
          <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-white text-[10px] font-medium">
            <Play className="w-2.5 h-2.5 fill-current" />
            {formatDuration(item.duration)}
          </div>
        )}

        {!selectMode && item.has_live_video && (
          <div className="absolute top-2 right-2 flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-amber-300 text-[10px] font-semibold">
            <CircleDot className="w-2.5 h-2.5" />
            LIVE
          </div>
        )}

        {!selectMode && isRaw && !item.has_live_video && (
          <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-slate-200 text-[10px] font-semibold">
            RAW
          </div>
        )}

        {!selectMode && (
          <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/75 via-black/25 to-transparent opacity-0 group-hover:opacity-100 transition-opacity flex items-end justify-between">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-white truncate">{item.source_label}</p>
            </div>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleHideToVault(item);
              }}
              title="Move to Private Vault"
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
    <div className="space-y-5 relative">
      {/* Clean Minimal Phone Overview Header */}
      {currentPhoneOnly && (
        <div className="glass-card px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
              <Smartphone className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2.5">
                <h2 className="text-base font-semibold">{dynamicPhoneName}</h2>
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      phoneLive ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  {phoneLive ? "Connected" : "Standby"}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  <strong className="text-slate-800 dark:text-slate-200">
                    {totalBackedUp.toLocaleString()}
                  </strong>{" "}
                  backed up
                </span>
                {phoneRemaining != null && (
                  <span>
                    •{" "}
                    <strong className={phoneRemaining > 0 ? "text-amber-400" : "text-emerald-400"}>
                      {phoneRemaining.toLocaleString()}
                    </strong>{" "}
                    remaining
                  </span>
                )}
                <span>
                  •{" "}
                  <strong className="text-indigo-400">{phoneAiDone.toLocaleString()}</strong> AI ready
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {uploadActive && (
              <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-cyan-500/15 text-cyan-400 text-xs font-medium">
                <CloudUpload className="w-3.5 h-3.5 animate-bounce" />
                {health.upload_activity.filename}
              </span>
            )}
            {allSafe ? (
              <span className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 text-xs font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> 100% Backed Up
              </span>
            ) : phoneRemaining != null && phoneRemaining > 0 ? (
              <span className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-400 text-xs font-medium">
                <AlertTriangle className="w-3.5 h-3.5" /> {phoneRemaining.toLocaleString()} Pending
              </span>
            ) : null}
          </div>
        </div>
      )}

      {/* Pending Large 4K Videos Strip */}
      {currentPhoneOnly && pendingLargeVideos.length > 0 && (
        <div className="glass-card p-3.5 flex items-center justify-between gap-3 border-amber-500/25">
          <div className="flex items-center gap-2.5 text-xs">
            <Film className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="font-medium text-amber-400">
              {pendingLargeVideos.length} large 4K video(s) queued on phone
            </span>
            <span className="text-slate-500 hidden sm:inline">
              — streamed automatically in background when syncing
            </span>
          </div>
        </div>
      )}

      {/* "On This Day" Memories Carousel */}
      {showMemories && !currentPhoneOnly && !searchQuery && memories.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            On This Day • {memoriesDateLabel}
          </h3>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {memories.map((m) => {
              const yr = m.taken_at ? new Date(m.taken_at).getFullYear() : "";
              return (
                <div
                  key={m.id}
                  onClick={() => setMemoryPreview(m)}
                  className="relative shrink-0 w-44 h-28 rounded-xl overflow-hidden bg-slate-900 border border-slate-200/50 dark:border-slate-800/80 hover:border-indigo-500 cursor-pointer group"
                >
                  {m.thumb_url && (
                    <img
                      src={m.thumb_url}
                      alt={m.filename}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    />
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/85 via-black/35 to-transparent flex items-end justify-between gap-2">
                    <span className="text-[11px] font-medium text-white truncate">
                      {yr} • {m.source_label}
                    </span>
                    <span className="text-[10px] text-slate-300 shrink-0">{yr}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Underlined Filter Tabs + Right-Aligned Sleek Dropdown Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-800/80 pb-2.5">
        <div className="flex items-center gap-6">
          {[
            { id: "all", label: "All" },
            { id: "photo", label: "Photos" },
            { id: "video", label: "Videos" },
          ].map(({ id, label }) => {
            const active = mediaType === id;
            return (
              <button
                key={id}
                onClick={() => setMediaType(id)}
                className={`relative pb-2 -mb-[11px] text-xs font-semibold transition-colors ${
                  active
                    ? "text-slate-900 dark:text-white border-b-2 border-indigo-500"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!currentPhoneOnly && sources.length > 0 && (
            <div className="relative flex items-center bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 rounded-xl px-3 py-1.5 text-xs">
              <select
                value={activeSource}
                onChange={(e) => setActiveSource(e.target.value)}
                className="bg-transparent outline-none font-medium text-xs cursor-pointer pr-4 appearance-none"
              >
                <option value="All" className="dark:bg-[#131926]">
                  All Folders
                </option>
                {sources.map((src) => (
                  <option
                    key={src.source_label}
                    value={src.source_label}
                    className="dark:bg-[#131926]"
                  >
                    {src.source_label} ({src.count.toLocaleString()})
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none -ml-3" />
            </div>
          )}

          {!currentPhoneOnly && (
            <button
              onClick={openPlacesModal}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 text-slate-700 dark:text-slate-200 transition-colors"
            >
              <MapPin className="w-3.5 h-3.5 text-slate-400" />
              Places
            </button>
          )}

          {!currentPhoneOnly && (
            <button
              onClick={openCleanupModal}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-amber-500/60 text-slate-700 dark:text-slate-200 transition-colors"
              title="Review & delete Screenshots, Pixelated, Damaged, or Bad Face photos"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Review &amp; Clean
            </button>
          )}

          <div className="relative flex items-center bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 rounded-xl px-3 py-1.5 text-xs">
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="bg-transparent outline-none font-medium text-xs cursor-pointer pr-4 appearance-none"
            >
              <option value="newest" className="dark:bg-[#131926]">Newest</option>
              <option value="oldest" className="dark:bg-[#131926]">Oldest</option>
              <option value="largest" className="dark:bg-[#131926]">Largest</option>
              <option value="smallest" className="dark:bg-[#131926]">Smallest</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none -ml-3" />
          </div>

          <button
            onClick={() => {
              setSelectMode((m) => !m);
              setSelectedIds(new Set());
            }}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors ${
              selectMode
                ? "border-indigo-500 bg-indigo-600 text-white"
                : "bg-white dark:bg-[#131926] border-slate-200 dark:border-slate-800 hover:border-indigo-500/60 text-slate-700 dark:text-slate-200"
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectMode ? "Done" : "Select"}
          </button>
        </div>
      </div>

      {/* Multi-select Action Bar */}
      {selectMode && (
        <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-indigo-500/40 bg-indigo-500/5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-indigo-400">
              {selectedIds.size} selected
            </span>
            <button
              onClick={handleSelectAll}
              className="text-xs font-medium px-3 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-500/15"
            >
              {selectedIds.size === items.length ? "Deselect All" : "Select All Loaded"}
            </button>
            <span className="hidden sm:inline text-[11px] text-slate-500">
              Tip: Click &amp; drag across photos to select multiple
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              disabled={selectedIds.size === 0}
              onClick={handleHideSelectedToVault}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-slate-700 disabled:opacity-40 hover:border-indigo-500"
            >
              <Lock className="w-3.5 h-3.5" /> Move to Vault
            </button>
            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDeleteModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area + Right-Side Vertical Year Timeline Scrubber */}
      <div className="relative flex gap-3">
        <div
          ref={gridAreaRef}
          onPointerDown={handleGridPointerDown}
          className={`flex-1 min-w-0 ${selectMode ? "select-none" : ""}`}
        >
          {loading && items.length === 0 ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2.5">
              {Array.from({ length: 18 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-square rounded-xl bg-slate-200 dark:bg-slate-800/60 animate-pulse"
                />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="glass-card p-12 text-center">
              <ImageIcon className="w-10 h-10 text-slate-400 mx-auto mb-3" />
              <h3 className="text-base font-semibold">
                {currentPhoneOnly
                  ? `No photos synced from ${dynamicPhoneName} yet`
                  : "No media indexed yet"}
              </h3>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                {currentPhoneOnly
                  ? "Tap Sync Now in your LuminaVault iPhone app to back up your library."
                  : "Add your folders inside Drives & Sync or upload from your iPhone to see everything here."}
              </p>
            </div>
          ) : useTimeline ? (
            <>
              <div className="space-y-6">
                {dateSections.map((sec) => (
                  <section key={sec.key} id={`lv-sec-${sec.key}`} className="space-y-2.5 scroll-mt-20">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                        {sec.title}
                      </h4>
                      <span className="text-[11px] text-slate-400">
                        {sec.entries.length}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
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
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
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
        </div>

        {/* Sleek Vertical Year Timeline Scrubber */}
        {useTimeline && yearMarkers.length >= 2 && (
          <aside className="hidden lg:flex flex-col items-center sticky top-24 self-start py-2 px-1 select-none shrink-0">
            <div className="flex flex-col items-center gap-1.5 relative">
              <div className="absolute top-2 bottom-2 w-px bg-slate-300 dark:bg-slate-800" />
              {yearMarkers.map((m) => {
                const isActive = activeYear === m.year;
                return (
                  <button
                    key={m.year}
                    onClick={() => scrollToSection(m.sectionKey, m.year)}
                    title={`Jump to ${m.title}`}
                    className="group relative z-10 flex flex-col items-center gap-1 py-1"
                  >
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md transition-all ${
                        isActive
                          ? "bg-indigo-600 text-white font-semibold shadow-sm"
                          : "bg-slate-50 dark:bg-[#0b0f17] text-slate-400 group-hover:text-slate-900 dark:group-hover:text-white"
                      }`}
                    >
                      {m.year}
                    </span>
                    <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-700" />
                  </button>
                );
              })}
            </div>
          </aside>
        )}
      </div>

      {/* Marquee Drag-Select Overlay Box */}
      {marqueeBox &&
        createPortal(
          <div
            style={{
              left: marqueeBox.left,
              top: marqueeBox.top,
              width: marqueeBox.width,
              height: marqueeBox.height,
            }}
            className="fixed z-[90] pointer-events-none border-2 border-indigo-400 bg-indigo-500/20 rounded-md"
          />,
          document.body
        )}

      {/* Categorized Review & Clean Modal (Screenshots, Low-Res, Damaged, Bad Face Poses) */}
      {cleanupOpen &&
        createPortal(
          <div
            onClick={() => setCleanupOpen(false)}
            className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="glass-card w-full max-w-6xl h-[86vh] flex flex-col overflow-hidden"
            >
              <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Sparkles className="w-5 h-5 text-amber-400" />
                  <div>
                    <h3 className="text-sm font-bold">Review &amp; Clean Categorized Media</h3>
                    <p className="text-[11px] text-slate-500">
                      {CLEANUP_TABS.find((t) => t.id === cleanupTab)?.desc}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setCleanupOpen(false)}
                  className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-slate-800"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Category Tabs */}
              <div className="px-5 py-3 border-b border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center justify-between gap-3 bg-slate-50/50 dark:bg-[#0d111a]/60">
                <div className="flex flex-wrap gap-2">
                  {CLEANUP_TABS.map((tab) => {
                    const active = cleanupTab === tab.id;
                    const count = cleanupCounts[tab.id] || 0;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => {
                          setCleanupTab(tab.id);
                          loadCleanupCategory(tab.id);
                        }}
                        className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                          active
                            ? "bg-indigo-600 text-white border-indigo-500"
                            : "bg-white dark:bg-[#131926] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:border-indigo-500"
                        }`}
                      >
                        {tab.label} ({count.toLocaleString()})
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2">
                  {cleanupItems.length > 0 && (
                    <button
                      onClick={() => {
                        if (cleanupSelected.size === cleanupItems.length) {
                          setCleanupSelected(new Set());
                        } else {
                          setCleanupSelected(new Set(cleanupItems.map((i) => i.id)));
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-slate-700 hover:border-indigo-500"
                    >
                      {cleanupSelected.size === cleanupItems.length ? "Deselect All" : "Select All"}
                    </button>
                  )}
                  <button
                    disabled={cleanupSelected.size === 0}
                    onClick={() => setCleanupConfirmOpen(true)}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Selected ({cleanupSelected.size})
                  </button>
                </div>
              </div>

              {/* Grid */}
              <div className="flex-1 overflow-y-auto p-5">
                {cleanupLoading ? (
                  <div className="h-full flex items-center justify-center">
                    <Loader2 className="w-6 h-6 animate-spin text-indigo-500" />
                  </div>
                ) : cleanupItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center">
                    <CheckCircle2 className="w-10 h-10 text-emerald-500 mb-2" />
                    <p className="text-sm font-semibold">Nothing to clean in this category!</p>
                    <p className="text-xs text-slate-500 mt-1">
                      All items in this category look clean.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    {cleanupItems.map((item) => {
                      const checked = cleanupSelected.has(item.id);
                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            setCleanupSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            });
                          }}
                          className={`group relative aspect-square rounded-xl overflow-hidden bg-slate-900 border cursor-pointer transition-all ${
                            checked
                              ? "border-rose-500 ring-2 ring-rose-500 scale-[0.98]"
                              : "border-slate-800 hover:border-indigo-500"
                          }`}
                        >
                          {item.thumb_url ? (
                            <img
                              src={item.thumb_url}
                              alt={item.filename}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-slate-500 p-2 text-center">
                              <ImageIcon className="w-7 h-7 mb-1 opacity-60" />
                              <span className="text-[10px] truncate w-full">{item.filename}</span>
                            </div>
                          )}

                          <div className="absolute top-2 right-2">
                            {checked ? (
                              <div className="w-5 h-5 rounded-full bg-rose-500 text-white flex items-center justify-center shadow">
                                <Check className="w-3.5 h-3.5" />
                              </div>
                            ) : (
                              <div className="w-5 h-5 rounded-full bg-black/50 border border-white/70" />
                            )}
                          </div>

                          <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 to-transparent text-[10px] text-slate-200">
                            <p className="truncate font-medium">{item.filename}</p>
                            <p className="text-slate-400">
                              {item.width && item.height ? `${item.width}×${item.height} • ` : ""}
                              {formatBytes(item.file_size)}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Cleanup Delete Confirmation Modal */}
      {cleanupConfirmOpen &&
        createPortal(
          <div
            onClick={() => setCleanupConfirmOpen(false)}
            className="fixed inset-0 z-[110] bg-slate-900/50 dark:bg-black/75 backdrop-blur-xl flex items-center justify-center p-4"
          >
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <div className="flex items-center gap-3 text-rose-500">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Delete {cleanupSelected.size} Item(s)?
                  </h3>
                  <p className="text-xs text-slate-500">Choose how you want to delete them.</p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <button
                  onClick={() => handleDeleteCleanupSelected(false)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
                >
                  Remove from LuminaVault App Only
                  <span className="block text-[11px] font-normal text-slate-500">
                    Keeps the original files safely on your Windows hard drive.
                  </span>
                </button>
                <button
                  onClick={() => handleDeleteCleanupSelected(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
                >
                  Delete Permanently from App &amp; PC Disk
                  <span className="block text-[11px] font-normal text-rose-100">
                    Deletes the actual image/video files from your drive permanently.
                  </span>
                </button>
              </div>

              <button
                onClick={() => setCleanupConfirmOpen(false)}
                className="w-full py-2 rounded-xl text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                Cancel
              </button>
            </div>
          </div>,
          document.body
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