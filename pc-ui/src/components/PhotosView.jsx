
import React, { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Image as ImageIcon,
  Lock,
  Play,
  Pause,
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
  Archive,
  RotateCcw,
  SlidersHorizontal,
  FolderHeart,
  Plus,
  Compass,
  Tv,
  Layers,
  Edit3,
  Heart,
  Clock,
  Star,
  Upload,
  Download,
  Share2,
  MoreHorizontal,
  LayoutGrid,
  List as ListIcon,
  FlipHorizontal,
  Crop,
  Globe,
} from "lucide-react";
import { api } from "../api";

const PAGE_SIZE = 150;

const CLEANUP_TABS = [
  { id: "screenshots", label: "Screenshots", desc: "Phone & PC screenshots (including iOS PNGs)" },
  { id: "low_res", label: "Pixelated / Low-Res", desc: "Images under 480px or smaller than 45 KB" },
  { id: "blurry", label: "Blurry Photos", desc: "Out-of-focus / motion-blurred photos (Laplacian variance)" },
  { id: "damaged", label: "Damaged / Unreadable", desc: "Missing on disk, 0-byte files, missing thumbnails, or 0×0 dimensions" },
  { id: "bad_faces", label: "Bad Face Poses", desc: "Tiny, distorted, or edge-clipped face detections" },
];

const CROP_PRESETS = [
  { label: "Full", value: null },
  { label: "1:1 Square", value: { x: 0.125, y: 0.125, w: 0.75, h: 0.75 } },
  { label: "16:9 Wide", value: { x: 0, y: 0.22, w: 1, h: 0.56 } },
  { label: "Center 70%", value: { x: 0.15, y: 0.15, w: 0.7, h: 0.7 } },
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

function BackupRing({ percent = 100, size = 76 }) {
  const stroke = 7;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.min(100, Math.max(0, percent));
  const dash = (pct / 100) * circ;
  return (
    <div className="relative shrink-0 flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <defs>
          <linearGradient id="lvBackupGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#06B6D4" />
            <stop offset="100%" stopColor="#2563EB" />
          </linearGradient>
        </defs>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-slate-200 dark:text-[#334155]"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="url(#lvBackupGrad)"
          strokeWidth={stroke}
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-base font-bold">{Math.round(pct)}%</span>
    </div>
  );
}

export default function PhotosView({
  searchQuery,
  semanticMode,
  refreshTick,
  onToast,
  currentPhoneOnly = false,
  health = null,
  activeProfileId = 1,
  showTimelineGrouping = true,
  showMemories = true,
  onScanTrigger,
  onMediaChanged,
}) {
  const [libraryView, setLibraryView] = useState("library"); // 'library' | 'favorites' | 'recent' | 'albums' | 'memories' | 'trips' | 'archive' | 'trash'
  const [viewMode, setViewMode] = useState("grid"); // 'grid' | 'list'
  const [mediaType, setMediaType] = useState("all");
  const [sortOrder, setSortOrder] = useState("newest");
  const [sources, setSources] = useState([]);
  const [activeSource, setActiveSource] = useState("All");
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const folderMenuRef = useRef(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [memories, setMemories] = useState([]);
  const [memoriesDateLabel, setMemoriesDateLabel] = useState("");
  const [memoryPreview, setMemoryPreview] = useState(null);
  const [memoryGroup, setMemoryGroup] = useState(null); // { year, items, idx }

  const [placesOpen, setPlacesOpen] = useState(false);
  const [placeItems, setPlaceItems] = useState([]);
  const [placesLoading, setPlacesLoading] = useState(false);
  const [activeClusterKey, setActiveClusterKey] = useState(null);
  const [activePlace, setActivePlace] = useState(null);

  // Albums, Trips, Stacks & Year-in-Review
  const [albums, setAlbums] = useState([]);
  const [activeAlbum, setActiveAlbum] = useState(null);
  const [activeTripTitle, setActiveTripTitle] = useState(null);
  const [activeTripIds, setActiveTripIds] = useState(null);
  const [createAlbumOpen, setCreateAlbumOpen] = useState(false);
  const [albumForm, setAlbumForm] = useState({ name: "", is_smart: false, media_type: "", year: "", query: "", location_query: "" });
  const [trips, setTrips] = useState([]);
  const [recapOpen, setRecapOpen] = useState(false);
  const [recapData, setRecapData] = useState(null);
  const [stackModalItems, setStackModalItems] = useState(null);

  // Share Modal
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareForm, setShareForm] = useState({ title: "Shared Photos", password: "", expires_hours: 72 });
  const [createdShareUrl, setCreatedShareUrl] = useState("");

  // Review & Clean Modal State
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupTab, setCleanupTab] = useState("screenshots");
  const [cleanupCounts, setCleanupCounts] = useState({
    screenshots: 0,
    low_res: 0,
    blurry: 0,
    damaged: 0,
    bad_faces: 0,
  });
  const [cleanupItems, setCleanupItems] = useState([]);
  const [similarGroups, setSimilarGroups] = useState([]);
  const [cleanupLoading, setCleanupLoading] = useState(false);
  const [cleanupSelected, setCleanupSelected] = useState(() => new Set());
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleanupMarqueeBox, setCleanupMarqueeBox] = useState(null);

  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [verifyingDisk, setVerifyingDisk] = useState(false);
  const [uploadingBrowser, setUploadingBrowser] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [playingLive, setPlayingLive] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [slideshowOn, setSlideshowOn] = useState(false);
  const [panoMode, setPanoMode] = useState(false);
  const [panoOffset, setPanoOffset] = useState(50);

  // Non-destructive photo editor in lightbox
  const [editorOpen, setEditorOpen] = useState(false);
  const [editParams, setEditParams] = useState({
    rotate: 0,
    flip_h: false,
    crop: null,
    brightness: 1,
    contrast: 1,
    saturation: 1,
    grayscale: false,
  });

  // Bulk metadata & Add to Album
  const [bulkMetaOpen, setBulkMetaOpen] = useState(false);
  const [bulkMetaForm, setBulkMetaForm] = useState({ taken_at: "", location_name: "", latitude: "", longitude: "" });
  const [addToAlbumOpen, setAddToAlbumOpen] = useState(false);

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [marqueeBox, setMarqueeBox] = useState(null);

  const [largeVideos, setLargeVideos] = useState([]);
  const [activeYear, setActiveYear] = useState(null);

  const uploadInputRef = useRef(null);
  const sentinelRef = useRef(null);
  const gridAreaRef = useRef(null);
  const dragStateRef = useRef(null);
  const justDraggedRef = useRef(false);
  const cleanupGridRef = useRef(null);
  const cleanupDragRef = useRef(null);
  const cleanupJustDraggedRef = useRef(false);
  const lastFilterKeyRef = useRef("");

  const dynamicPhoneName =
    health?.phone?.name || health?.current_phone_folder || "My iPhone";
  const currentPhoneFolder =
    health?.current_phone_folder || health?.phone?.name || "iPhone";

  // Collapse photo stacks when viewing the main Library
  const { displayItems, stackMap } = useMemo(() => {
    const sMap = new Map();
    if (libraryView !== "library" || searchQuery?.trim()) {
      return { displayItems: items, stackMap: sMap };
    }
    const out = [];
    const seenStacks = new Set();
    for (const it of items) {
      if (it.stack_id) {
        if (!sMap.has(it.stack_id)) sMap.set(it.stack_id, []);
        sMap.get(it.stack_id).push(it);
        if (!seenStacks.has(it.stack_id)) {
          seenStacks.add(it.stack_id);
          out.push(it);
        }
      } else {
        out.push(it);
      }
    }
    return { displayItems: out, stackMap: sMap };
  }, [items, libraryView, searchQuery]);

  const useTimeline =
    (libraryView === "library" || libraryView === "favorites") &&
    showTimelineGrouping &&
    (sortOrder === "newest" || sortOrder === "oldest") &&
    !(semanticMode && Boolean(searchQuery?.trim()));

  const dateSections = useMemo(
    () => (useTimeline ? buildDateSections(displayItems) : []),
    [useTimeline, displayItems]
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

  // Map clusters for Places Map
  const placeClusters = useMemo(() => {
    const clusters = new Map();
    for (const p of placeItems) {
      const latBucket = Math.round(p.latitude * 4) / 4;
      const lonBucket = Math.round(p.longitude * 4) / 4;
      const key = `${latBucket},${lonBucket}`;
      if (!clusters.has(key)) {
        clusters.set(key, {
          key,
          label: p.location_name || `${latBucket.toFixed(2)}, ${lonBucket.toFixed(2)}`,
          lat: p.latitude,
          lon: p.longitude,
          items: [],
        });
      }
      clusters.get(key).items.push(p);
    }
    return Array.from(clusters.values()).sort((a, b) => b.items.length - a.items.length);
  }, [placeItems]);

  useEffect(() => {
    if (yearMarkers.length > 0 && !activeYear) {
      setActiveYear(yearMarkers[0].year);
    }
  }, [yearMarkers, activeYear]);

  useEffect(() => {
    if (!slideshowOn || selectedIndex === null) return;
    const timer = setInterval(() => {
      setSelectedIndex((i) => (i !== null && i < displayItems.length - 1 ? i + 1 : 0));
    }, 4500);
    return () => clearInterval(timer);
  }, [slideshowOn, selectedIndex, displayItems.length]);

  const loadSources = useCallback(async () => {
    try {
      const srcRes = await api.listSources();
      setSources(srcRes.sources || []);
    } catch {
      // ignore
    }
  }, []);

  const loadMemories = useCallback(async () => {
    if (currentPhoneOnly) return;
    try {
      const res = await api.listMemories(100);
      setMemories(res.items || []);
      setMemoriesDateLabel(res.date_label || "Today");
    } catch {
      // ignore
    }
  }, [currentPhoneOnly]);

  const memoriesByYear = useMemo(() => {
    const map = new Map();
    for (const m of memories) {
      const yr = m.taken_at && String(m.taken_at).length >= 4 ? String(m.taken_at).slice(0, 4) : "Memories";
      if (!map.has(yr)) map.set(yr, []);
      map.get(yr).push(m);
    }
    return Array.from(map.entries())
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([year, items]) => ({ year, items, cover: items[0] }));
  }, [memories]);

  const loadAlbums = useCallback(async () => {
    try {
      const res = await api.listAlbums();
      setAlbums(res.albums || []);
    } catch {
      // ignore
    }
  }, []);

  const loadTrips = useCallback(async () => {
    try {
      const res = await api.listTrips();
      setTrips(res.trips || []);
    } catch {
      // ignore
    }
  }, []);

  const openRecap = async () => {
    setRecapOpen(true);
    try {
      const res = await api.yearInReview();
      setRecapData(res);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const openPlacesModal = async () => {
    setPlacesOpen(true);
    setPlacesLoading(true);
    setActiveClusterKey(null);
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
        if (cat === "similar") {
          const sim = await api.listSimilar(8);
          setSimilarGroups(sim.groups || []);
          setCleanupItems([]);
        } else {
          const res = await api.cleanupCategories(cat, 300);
          setCleanupCounts(
            res.counts || { screenshots: 0, low_res: 0, blurry: 0, damaged: 0, bad_faces: 0 }
          );
          setCleanupItems(res.items || []);
        }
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
      if (libraryView === "albums" && !activeAlbum) return;
      if (libraryView === "trips" && !activeTripIds) return;
      if (libraryView === "memories") return;

      if (append) setLoadingMore(true);
      else if (!silent) setLoading(true);

      try {
        if (libraryView === "albums" && activeAlbum) {
          const res = await api.getAlbumMedia(activeAlbum.id);
          setItems(res.items || []);
          setTotal((res.items || []).length);
          setHasMore(false);
          setLoading(false);
          setLoadingMore(false);
          return;
        }

        const effectiveSource = currentPhoneOnly
          ? currentPhoneFolder
          : activeSource !== "All"
          ? activeSource
          : undefined;

        const isSemantic = semanticMode && Boolean(searchQuery?.trim());
        const apiView =
          libraryView === "favorites"
            ? "favorites"
            : libraryView === "recent"
            ? "recent"
            : libraryView === "archive"
            ? "archive"
            : libraryView === "trash"
            ? "trash"
            : "library";

        const res = await api.listMedia({
          media_type: mediaType,
          source_label: effectiveSource,
          q: searchQuery || undefined,
          semantic: isSemantic,
          sort: sortOrder,
          view: apiView,
          media_ids: activeTripIds ? activeTripIds.join(",") : undefined,
          profile_id: activeProfileId,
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
      libraryView,
      activeAlbum,
      activeTripIds,
      mediaType,
      sortOrder,
      activeSource,
      currentPhoneOnly,
      currentPhoneFolder,
      searchQuery,
      semanticMode,
      activeProfileId,
      onToast,
    ]
  );

  useEffect(() => {
    loadSources();
    loadMemories();
    loadAlbums();
  }, [loadSources, loadMemories, loadAlbums, refreshTick]);

  useEffect(() => {
    if (libraryView === "trips" || libraryView === "memories") loadTrips();
    const filterKey = `${libraryView}|${activeAlbum?.id || ""}|${activeTripTitle || ""}|${mediaType}|${sortOrder}|${activeSource}|${currentPhoneOnly}|${currentPhoneFolder}|${searchQuery}|${semanticMode}|${activeProfileId}`;
    const isFilterChange = lastFilterKeyRef.current !== filterKey;
    lastFilterKeyRef.current = filterKey;
    fetchPage(0, false, !isFilterChange);
  }, [
    fetchPage,
    refreshTick,
    libraryView,
    activeAlbum,
    activeTripTitle,
    mediaType,
    sortOrder,
    activeSource,
    currentPhoneOnly,
    currentPhoneFolder,
    searchQuery,
    semanticMode,
    activeProfileId,
    loadTrips,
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
  }, [currentPhoneOnly, libraryView]);

  const selectedItemId = selectedIndex !== null ? displayItems[selectedIndex]?.id : null;
  useEffect(() => {
    setPlayingLive(false);
    setCopiedImage(false);
    setEditorOpen(false);
    setPanoMode(false);
    setPanoOffset(50);
    if (selectedIndex !== null && displayItems[selectedIndex]?.edit_params) {
      setEditParams({
        flip_h: false,
        crop: null,
        ...displayItems[selectedIndex].edit_params,
      });
    } else {
      setEditParams({
        rotate: 0,
        flip_h: false,
        crop: null,
        brightness: 1,
        contrast: 1,
        saturation: 1,
        grayscale: false,
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItemId]);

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
      for (const card of container.querySelectorAll("[data-media-id]")) {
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
        setTimeout(() => { justDraggedRef.current = false; }, 0);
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

  const handleCleanupPointerDown = (e) => {
    if (e.button !== 0) return;
    if (e.target.closest("button, select, input, a")) return;
    cleanupDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseSelected: new Set(cleanupSelected),
      active: false,
    };
  };

  useEffect(() => {
    if (!cleanupOpen) return;
    const onPointerMove = (e) => {
      const ds = cleanupDragRef.current;
      if (!ds) return;
      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (!ds.active && Math.hypot(dx, dy) < 6) return;
      ds.active = true;
      const left = Math.min(ds.startX, e.clientX);
      const top = Math.min(ds.startY, e.clientY);
      const right = Math.max(ds.startX, e.clientX);
      const bottom = Math.max(ds.startY, e.clientY);
      setCleanupMarqueeBox({ left, top, width: right - left, height: bottom - top });
      const container = cleanupGridRef.current;
      if (!container) return;
      const nextSet = new Set(ds.baseSelected);
      for (const card of container.querySelectorAll("[data-cleanup-id]")) {
        const rect = card.getBoundingClientRect();
        if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) {
          const id = Number(card.getAttribute("data-cleanup-id"));
          if (!Number.isNaN(id)) nextSet.add(id);
        }
      }
      setCleanupSelected(nextSet);
    };
    const onPointerUp = () => {
      const ds = cleanupDragRef.current;
      if (!ds) return;
      if (ds.active) {
        cleanupJustDraggedRef.current = true;
        setTimeout(() => { cleanupJustDraggedRef.current = false; }, 0);
      }
      cleanupDragRef.current = null;
      setCleanupMarqueeBox(null);
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [cleanupOpen]);

  const toggleSelectId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  useEffect(() => {
    if (!folderMenuOpen) return;
    const onDown = (e) => {
      if (folderMenuRef.current && !folderMenuRef.current.contains(e.target)) {
        setFolderMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [folderMenuOpen]);

  const handleSelectAllToolbar = () => {
    if (!selectMode) {
      setSelectMode(true);
      setSelectedIds(new Set(displayItems.map((i) => i.id)));
    } else if (selectedIds.size === displayItems.length) {
      setSelectedIds(new Set());
      setSelectMode(false);
    } else {
      setSelectedIds(new Set(displayItems.map((i) => i.id)));
    }
  };

  const handleBrowserUpload = async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    setUploadingBrowser(true);
    try {
      const res = await api.uploadBrowserFiles(files, currentPhoneOnly ? currentPhoneFolder : "PC Uploads");
      onToast?.(`Uploaded ${res.uploaded} item(s) to PC!`, "success");
      onMediaChanged?.();
      fetchPage(0, false, true);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setUploadingBrowser(false);
      e.target.value = "";
    }
  };

  const handleVerifyAndRefresh = async () => {
    setVerifyingDisk(true);
    try {
      const res = await api.verifySyncDisk(currentPhoneOnly ? currentPhoneFolder : null, true);
      if (res.removed_media > 0) {
        onToast?.(
          `Verified PC disk: removed ${res.removed_media.toLocaleString()} missing record(s). Ready to re-backup from iPhone!`,
          "info"
        );
      } else {
        onToast?.("Verified PC disk: all backed-up files exist.", "success");
      }
      onMediaChanged?.();
      onScanTrigger?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setVerifyingDisk(false);
    }
  };

  const handleToolbarDownload = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      onToast?.("Select one or more photos/videos first to download", "info");
      setSelectMode(true);
      return;
    }
    if (ids.length === 1) {
      window.open(`/api/media/${ids[0]}/file?download=1`, "_blank");
      return;
    }
    try {
      onToast?.(`Preparing ZIP for ${ids.length} items...`, "info");
      await api.downloadZip(ids);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleToggleFavorite = async (item, e) => {
    e?.stopPropagation();
    const nextVal = !item.is_favorite;
    try {
      await api.favoriteMedia([item.id], nextVal);
      setItems((prev) =>
        libraryView === "favorites" && !nextVal
          ? prev.filter((x) => x.id !== item.id)
          : prev.map((x) => (x.id === item.id ? { ...x, is_favorite: nextVal } : x))
      );
      onToast?.(nextVal ? "Added to Favorites" : "Removed from Favorites", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleCreateShareLink = async (e) => {
    e.preventDefault();
    try {
      const ids = Array.from(selectedIds);
      const res = await api.createShare({
        title: shareForm.title || "Shared Photos",
        album_id: activeAlbum ? activeAlbum.id : null,
        media_ids: ids.length > 0 ? ids : displayItems.slice(0, 24).map((x) => x.id),
        password: shareForm.password || null,
        expires_hours: Number(shareForm.expires_hours || 72),
      });
      const fullUrl = `${window.location.origin}/share/${res.token}`;
      setCreatedShareUrl(fullUrl);
      await navigator.clipboard?.writeText(fullUrl).catch(() => {});
      onToast?.("Share link created & copied to clipboard!", "success");
    } catch (err) {
      onToast?.(err.message, "error");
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
          ? `Deleted ${res.deleted} item(s) permanently from disk`
          : `Removed ${res.deleted} item(s) from library`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleSoftTrashSelected = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.trashMedia(ids);
      setItems((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setTotal((t) => Math.max(0, t - res.trashed));
      setSelectedIds(new Set());
      setSelectMode(false);
      onMediaChanged?.();
      onToast?.(`Moved ${res.trashed} item(s) to 30-day Trash Bin`, "info");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleArchiveSelected = async (archived) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.archiveMedia(ids, archived);
      setItems((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setSelectedIds(new Set());
      setSelectMode(false);
      onMediaChanged?.();
      onToast?.(archived ? `Archived ${res.updated} item(s)` : `Unarchived ${res.updated} item(s)`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleRestoreSelected = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.restoreMedia(ids);
      setItems((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setSelectedIds(new Set());
      setSelectMode(false);
      onMediaChanged?.();
      onToast?.(`Restored ${res.restored} item(s) to Library`, "success");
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

  const handleSaveBulkMetadata = async (e) => {
    e.preventDefault();
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      await api.bulkMetadata({
        ids,
        taken_at: bulkMetaForm.taken_at.trim() || null,
        location_name: bulkMetaForm.location_name.trim() || null,
        latitude: bulkMetaForm.latitude ? Number(bulkMetaForm.latitude) : null,
        longitude: bulkMetaForm.longitude ? Number(bulkMetaForm.longitude) : null,
      });
      setBulkMetaOpen(false);
      onToast?.(`Updated metadata for ${ids.length} item(s)`, "success");
      fetchPage(0, false, true);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleSavePhotoEdit = async () => {
    if (!selectedItem) return;
    try {
      const res = await api.savePhotoEdit(selectedItem.id, editParams);
      setItems((prev) =>
        prev.map((x) =>
          x.id === selectedItem.id
            ? { ...x, edit_params: editParams, edited_file_url: `${res.edited_file_url}?t=${Date.now()}` }
            : x
        )
      );
      setEditorOpen(false);
      onToast?.("Saved non-destructive edits (original file untouched)", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleCreateAlbum = async (e) => {
    e.preventDefault();
    if (!albumForm.name.trim()) return;
    try {
      const rules = albumForm.is_smart
        ? {
            media_type: albumForm.media_type || undefined,
            year: albumForm.year || undefined,
            query: albumForm.query || undefined,
            location_query: albumForm.location_query || undefined,
          }
        : {};
      await api.createAlbum({
        name: albumForm.name.trim(),
        is_smart: albumForm.is_smart,
        rules,
      });
      setCreateAlbumOpen(false);
      setAlbumForm({ name: "", is_smart: false, media_type: "", year: "", query: "", location_query: "" });
      loadAlbums();
      onToast?.("Album created!", "success");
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
        onToast?.("Image copied to clipboard!", "success");
        return;
      } catch {
        // fallback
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

  const selectedItem = selectedIndex !== null ? displayItems[selectedIndex] : null;

  useEffect(() => {
    const onKey = (e) => {
      if (selectedIndex === null) return;
      if (e.key === "Escape") {
        setSlideshowOn(false);
        setSelectedIndex(null);
      }
      if (e.key === "ArrowRight")
        setSelectedIndex((i) => (i < displayItems.length - 1 ? i + 1 : i));
      if (e.key === "ArrowLeft") setSelectedIndex((i) => (i > 0 ? i - 1 : i));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIndex, displayItems.length]);

  const phoneSync = health?.phone_sync || {};
  const totalBackedUp = phoneSync.total_backed_up ?? phoneSync.synced_count ?? 0;
  const phoneReportedTotal = phoneSync.phone_total;
  const phoneRemaining = phoneSync.remaining;
  const syncSession = health?.sync_session || {};
  const syncActive = Boolean(syncSession.active);
  const backupPct =
    phoneReportedTotal && phoneReportedTotal > 0
      ? Math.min(100, Math.round((totalBackedUp / phoneReportedTotal) * 100))
      : 100;

  const heroLandscapeThumb = useMemo(
    () => items.find((x) => x.media_type === "photo" && x.thumb_url && (x.width || 0) >= (x.height || 0))?.thumb_url,
    [items]
  );

  const renderMediaCard = (item, idx) => {
    const isChecked = selectedIds.has(item.id);
    const isRaw = item.filename?.toLowerCase().endsWith(".dng");
    const stackItems = item.stack_id ? stackMap.get(item.stack_id) : null;
    const stackCount = stackItems && stackItems.length > 1 ? stackItems.length : 0;

    if (viewMode === "list") {
      return (
        <div
          key={item.id}
          data-media-id={item.id}
          onClick={() => {
            if (justDraggedRef.current) return;
            if (selectMode) toggleSelectId(item.id);
            else setSelectedIndex(idx);
          }}
          className={`flex items-center justify-between gap-4 p-2.5 rounded-2xl bg-white dark:bg-[#1E293B] border cursor-pointer transition-colors ${
            isChecked ? "border-[#3B82F6] ring-2 ring-[#3B82F6]/40" : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            {item.thumb_url ? (
              <img src={item.thumb_url} alt={item.filename} className="w-12 h-12 rounded-xl object-cover shrink-0" />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-slate-200 dark:bg-[#0F172A] flex items-center justify-center shrink-0">
                <ImageIcon className="w-5 h-5 text-[#94A3B8]" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate">{item.filename}</p>
              <p className="text-[11px] text-[#94A3B8] truncate">
                {item.source_label} • {formatBytes(item.file_size)} {item.taken_at ? `• ${new Date(item.taken_at).toLocaleDateString()}` : ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={(e) => handleToggleFavorite(item, e)}
              className={`p-1.5 rounded-lg ${item.is_favorite ? "text-rose-500" : "text-[#94A3B8] hover:text-rose-400"}`}
            >
              <Heart className={`w-4 h-4 ${item.is_favorite ? "fill-current" : ""}`} />
            </button>
          </div>
        </div>
      );
    }

    return (
      <div
        key={item.id}
        data-media-id={item.id}
        onClick={() => {
          if (justDraggedRef.current) return;
          if (selectMode) toggleSelectId(item.id);
          else setSelectedIndex(idx);
        }}
        className={`group relative aspect-[4/3] rounded-2xl overflow-hidden bg-slate-200 dark:bg-[#1E293B] cursor-pointer border transition-all ${
          isChecked
            ? "border-[#3B82F6] ring-2 ring-[#3B82F6] scale-[0.98]"
            : "border-transparent hover:border-[#3B82F6]/70"
        }`}
      >
        {item.thumb_url ? (
          <img
            src={item.thumb_url}
            alt={item.filename}
            loading="lazy"
            draggable={false}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300 pointer-events-none"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-[#94A3B8]">
            <ImageIcon className="w-8 h-8" />
          </div>
        )}

        {selectMode && (
          <div className="absolute top-2.5 right-2.5 z-10">
            {isChecked ? (
              <div className="w-5 h-5 rounded-full bg-[#3B82F6] text-white flex items-center justify-center shadow-lg">
                <Check className="w-3.5 h-3.5" />
              </div>
            ) : (
              <div className="w-5 h-5 rounded-full bg-black/45 border border-white/70" />
            )}
          </div>
        )}

        {(sortOrder === "largest" || sortOrder === "smallest") && (
          <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-black/75 text-[#06B6D4] text-[10px] font-semibold">
            {formatBytes(item.file_size)}
          </div>
        )}

        {!selectMode && item.media_type === "video" && (
          <div className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-white text-[10px] font-medium">
            <Play className="w-2.5 h-2.5 fill-current" />
            {formatDuration(item.duration)}
          </div>
        )}

        {!selectMode && stackCount > 0 && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setStackModalItems(stackItems);
            }}
            className="absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded-md bg-black/75 text-white text-[10px] font-semibold hover:bg-[#3B82F6]"
            title="Expand photo stack"
          >
            <Layers className="w-3 h-3" /> {stackCount}
          </button>
        )}

        {!selectMode && (item.is_360 || item.is_panorama) && (
          <div className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded-md bg-black/70 text-[#06B6D4] text-[10px] font-bold">
            {item.is_360 ? "360°" : "PANO"}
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
          <div className="absolute bottom-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={(e) => handleToggleFavorite(item, e)}
              title={item.is_favorite ? "Unfavorite" : "Favorite"}
              className={`p-1.5 rounded-lg backdrop-blur-md shadow ${
                item.is_favorite ? "bg-rose-500 text-white" : "bg-black/60 hover:bg-rose-500 text-white"
              }`}
            >
              <Heart className={`w-3 h-3 ${item.is_favorite ? "fill-current" : ""}`} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleHideToVault(item);
              }}
              title="Move to Private Vault"
              className="p-1.5 rounded-lg bg-black/60 hover:bg-[#3B82F6] text-white backdrop-blur-md shadow"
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
      {/* Full-Bleed Hero Backup Banner with Panoramic Mountain/Lake Wallpaper */}
      {!searchQuery && (libraryView === "library" || currentPhoneOnly) && (
        <div className="relative overflow-hidden rounded-[20px] border border-slate-200 dark:border-[#374151] bg-white dark:bg-[#0F172A] shadow-sm">
          <img
            src="/hero-wallpaper.jpg"
            alt=""
            onError={(e) => {
              if (heroLandscapeThumb && !e.currentTarget.src.endsWith(heroLandscapeThumb)) {
                e.currentTarget.src = heroLandscapeThumb;
              } else {
                e.currentTarget.style.display = "none";
              }
            }}
            className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-white/90 via-white/55 to-transparent dark:from-[#0F172A]/90 dark:via-[#0F172A]/50 dark:to-transparent pointer-events-none" />

          <div className="relative z-10 px-6 py-5 flex flex-wrap items-center justify-between gap-5">
            <div className="flex items-center gap-5 min-w-[260px] flex-1">
              <BackupRing percent={backupPct} />
              <div className="space-y-1.5 flex-1 max-w-md">
                <h2 className="text-base font-bold tracking-tight drop-shadow-sm">
                  {syncActive
                    ? "Backing up your photos..."
                    : currentPhoneOnly
                    ? `${dynamicPhoneName} Backup`
                    : phoneRemaining > 0
                    ? `${phoneRemaining.toLocaleString()} item(s) waiting to back up`
                    : "Your memories are safely backed up"}
                </h2>
                <p className="text-xs text-[#334155] dark:text-[#CBD5E1] font-medium">
                  {phoneReportedTotal
                    ? `${totalBackedUp.toLocaleString()} of ${phoneReportedTotal.toLocaleString()} items • ${
                        phoneRemaining === 0 ? "100% Protected" : `${phoneRemaining.toLocaleString()} remaining`
                      }`
                    : `${total.toLocaleString()} items indexed on PC`}
                </p>
                <div className="w-full h-2 rounded-full bg-slate-200/90 dark:bg-[#0B1020]/80 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-500"
                    style={{
                      width: `${backupPct}%`,
                      background: "var(--gradient-backup)",
                    }}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              {currentPhoneOnly && (
                <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/85 dark:bg-[#0F172A]/80 border border-[#10B981]/40 backdrop-blur-md text-[#10B981] text-xs font-semibold shadow-sm">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {health?.phone?.live ? "Connected" : "Standby"}
                </span>
              )}
              <button
                onClick={handleVerifyAndRefresh}
                disabled={verifyingDisk}
                title="Verify backed-up files on PC disk & refresh"
                className="px-4 py-2 rounded-xl bg-white/90 dark:bg-[#0F172A]/85 backdrop-blur-md border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-semibold flex items-center gap-1.5 shadow-sm"
              >
                {verifyingDisk ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" />
                ) : syncActive ? (
                  <Pause className="w-3.5 h-3.5 text-[#3B82F6]" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-[#3B82F6]" />
                )}
                {verifyingDisk ? "Verifying..." : syncActive ? "Syncing" : "Refresh"}
              </button>
            </div>
          </div>
        </div>
      )}

      {currentPhoneOnly && largeVideos.filter((v) => !v.synced).length > 0 && (
        <div className="glass-card p-3.5 flex items-center justify-between gap-3 border-[#F59E0B]/30">
          <div className="flex items-center gap-2.5 text-xs">
            <Film className="w-4 h-4 text-[#F59E0B] shrink-0" />
            <span className="font-medium text-[#F59E0B]">
              {largeVideos.filter((v) => !v.synced).length} large 4K video(s) queued on phone
            </span>
          </div>
        </div>
      )}

      {/* Primary Action Toolbar Row (uniform with DocumentsView) */}
      <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
        {!currentPhoneOnly && (
          <div ref={folderMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setFolderMenuOpen((v) => !v)}
              className={`flex items-center gap-2 bg-white dark:bg-[#1E293B] border rounded-xl px-3 py-2 text-xs font-medium transition-colors ${
                activeSource !== "All"
                  ? "border-[#3B82F6] text-[#3B82F6]"
                  : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
              }`}
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
              <span className="max-w-[140px] truncate">
                {activeSource === "All" ? "All Folders" : activeSource}
              </span>
              <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
            </button>

            {folderMenuOpen && (
              <div className="absolute left-0 mt-2 w-72 rounded-2xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] shadow-xl p-2 z-50 space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveSource("All");
                    setFolderMenuOpen(false);
                  }}
                  className={`w-full px-3 py-2 rounded-xl text-xs text-left flex items-center justify-between ${
                    activeSource === "All"
                      ? "bg-[#3B82F6]/15 text-[#3B82F6] font-semibold"
                      : "hover:bg-slate-100 dark:hover:bg-[#0F172A]"
                  }`}
                >
                  <span>All Folders</span>
                  {activeSource === "All" && <Check className="w-3.5 h-3.5" />}
                </button>

                {sources.length > 0 && (
                  <div className="pt-1 border-t border-slate-200 dark:border-[#374151]/80 max-h-56 overflow-y-auto">
                    <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#94A3B8]">
                      Indexed Folders
                    </p>
                    {sources.map((src) => {
                      const isSel = activeSource === src.source_label;
                      return (
                        <button
                          key={src.source_label}
                          type="button"
                          onClick={() => {
                            setActiveSource(src.source_label);
                            setFolderMenuOpen(false);
                          }}
                          className={`w-full px-3 py-1.5 rounded-xl text-xs text-left flex items-center justify-between ${
                            isSel
                              ? "bg-[#3B82F6]/15 text-[#3B82F6] font-semibold"
                              : "hover:bg-slate-100 dark:hover:bg-[#0F172A]"
                          }`}
                        >
                          <span className="truncate">{src.source_label}</span>
                          <span className="text-[10px] text-[#94A3B8] shrink-0 ml-2">
                            ({src.count.toLocaleString()})
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <button
          onClick={() => {
            setSelectMode((m) => !m);
            setSelectedIds(new Set());
          }}
          className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
            selectMode
              ? "border-[#3B82F6] bg-[#3B82F6] text-white"
              : "bg-white dark:bg-[#1E293B] border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
          }`}
        >
          <CheckSquare className="w-3.5 h-3.5" />
          {selectMode ? "Done" : "Select"}
        </button>

        <input
          ref={uploadInputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          onChange={handleBrowserUpload}
          className="hidden"
        />
        <button
          onClick={() => uploadInputRef.current?.click()}
          disabled={uploadingBrowser}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
        >
          {uploadingBrowser ? <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3B82F6]" /> : <Upload className="w-3.5 h-3.5 text-[#3B82F6]" />}
          Upload
        </button>

        <button
          onClick={handleToolbarDownload}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
        >
          <Download className="w-3.5 h-3.5 text-[#94A3B8]" />
          Download
        </button>

        <button
          onClick={() => {
            setCreatedShareUrl("");
            setShareModalOpen(true);
          }}
          className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
        >
          <Share2 className="w-3.5 h-3.5 text-[#94A3B8]" />
          Share
        </button>

        {/* More Dropdown Menu */}
        <div className="relative">
          <button
            onClick={() => setMoreMenuOpen((v) => !v)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
          >
            <MoreHorizontal className="w-3.5 h-3.5 text-[#94A3B8]" />
            More
            <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8]" />
          </button>
          {moreMenuOpen && (
            <div className="absolute left-0 mt-2 w-52 glass-card p-1.5 z-40 space-y-0.5 text-xs shadow-xl">
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  openPlacesModal();
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <MapPin className="w-3.5 h-3.5 text-[#3B82F6]" /> Places Map (Clustered)
              </button>
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  openCleanupModal();
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" /> Review &amp; Clean
              </button>
              <button
                onClick={async () => {
                  setMoreMenuOpen(false);
                  const res = await api.rebuildStacks();
                  onToast?.(`Grouped ${res.stacks_created} photo stacks (burst/RAW)`, "success");
                  fetchPage(0, false, true);
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <Layers className="w-3.5 h-3.5 text-[#8B5CF6]" /> Rebuild Photo Stacks
              </button>
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  setLibraryView("trips");
                  setActiveTripIds(null);
                  setActiveTripTitle(null);
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <Compass className="w-3.5 h-3.5 text-[#06B6D4]" /> Trip Memories
              </button>
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  openRecap();
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <Star className="w-3.5 h-3.5 text-[#8B5CF6]" /> Year in Review
              </button>
              {displayItems.length > 0 && (
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    setSelectedIndex(0);
                    setSlideshowOn(true);
                  }}
                  className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
                >
                  <Tv className="w-3.5 h-3.5 text-[#06B6D4]" /> Kiosk Slideshow
                </button>
              )}
              <div className="border-t border-slate-200 dark:border-[#374151] my-1" />
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  setLibraryView("archive");
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left"
              >
                <Archive className="w-3.5 h-3.5 text-[#94A3B8]" /> Archive ({health?.counts?.archive || 0})
              </button>
              <button
                onClick={() => {
                  setMoreMenuOpen(false);
                  setLibraryView("trash");
                }}
                className="w-full px-3 py-2 rounded-lg hover:bg-slate-100 dark:hover:bg-[#334155]/60 flex items-center gap-2 text-left text-[#EF4444]"
              >
                <Trash2 className="w-3.5 h-3.5" /> 30-Day Trash ({health?.counts?.trash || 0})
              </button>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Sub-Tabs Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-[#374151]/80 pb-2.5">
        <div className="flex flex-wrap items-center gap-5">
          {[
            { id: "library", label: "All Photos", icon: ImageIcon },
            { id: "favorites", label: "Favorites", icon: Heart },
            { id: "recent", label: "Recent", icon: Clock },
            { id: "albums", label: "Albums", icon: FolderHeart },
            { id: "memories", label: "Memories", icon: Star },
          ].map(({ id, label, icon: Icon }) => {
            const active = libraryView === id;
            return (
              <button
                key={id}
                onClick={() => {
                  setLibraryView(id);
                  setActiveAlbum(null);
                  setActiveTripIds(null);
                  setActiveTripTitle(null);
                }}
                className={`flex items-center gap-1.5 pb-2.5 -mb-[11px] text-xs font-semibold transition-colors ${
                  active
                    ? "text-[#3B82F6] border-b-2 border-[#3B82F6]"
                    : "text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                }`}
              >
                <Icon className={`w-3.5 h-3.5 ${id === "memories" && active ? "fill-current" : ""}`} />
                {label}
              </button>
            );
          })}

          {(libraryView === "archive" || libraryView === "trash" || libraryView === "trips") && (
            <span className="text-xs font-semibold text-[#3B82F6] capitalize flex items-center gap-1.5">
              • {libraryView === "trash" ? "30-Day Trash Bin" : libraryView}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {libraryView === "trash" && displayItems.length > 0 && (
            <button
              onClick={async () => {
                await api.emptyTrash();
                setItems([]);
                onMediaChanged?.();
                onToast?.("Trash emptied permanently", "success");
              }}
              className="px-3 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
            >
              Empty Trash
            </button>
          )}

          <div className="hidden sm:flex items-center bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] rounded-xl p-0.5 text-[11px]">
            {[
              { id: "all", label: "All" },
              { id: "photo", label: "Photos" },
              { id: "video", label: "Videos" },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setMediaType(t.id)}
                className={`px-2.5 py-1 rounded-lg font-medium ${
                  mediaType === t.id ? "bg-[#3B82F6] text-white" : "text-[#94A3B8]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] rounded-xl p-0.5">
            <button
              onClick={() => setViewMode("grid")}
              className={`p-1.5 rounded-lg ${viewMode === "grid" ? "bg-[#3B82F6] text-white" : "text-[#94A3B8]"}`}
              title="Grid View"
            >
              <LayoutGrid className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => setViewMode("list")}
              className={`p-1.5 rounded-lg ${viewMode === "list" ? "bg-[#3B82F6] text-white" : "text-[#94A3B8]"}`}
              title="List View"
            >
              <ListIcon className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="relative flex items-center bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] rounded-xl px-3 py-1.5 text-xs">
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="bg-transparent outline-none font-medium text-xs cursor-pointer pr-4 appearance-none"
            >
              <option value="newest" className="dark:bg-[#1E293B]">Sort: Newest</option>
              <option value="oldest" className="dark:bg-[#1E293B]">Sort: Oldest</option>
              <option value="largest" className="dark:bg-[#1E293B]">Sort: Largest</option>
              <option value="smallest" className="dark:bg-[#1E293B]">Sort: Smallest</option>
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-[#94A3B8] pointer-events-none -ml-3" />
          </div>
        </div>
      </div>

      {/* Memories Dedicated Tab */}
      {libraryView === "memories" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Star className="w-4 h-4 text-[#8B5CF6] fill-current" /> On This Day • {memoriesDateLabel}
            </h3>
            <button
              onClick={openRecap}
              className="px-3.5 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" /> Year in Review
            </button>
          </div>
          {memories.length === 0 ? (
            <div className="glass-card p-10 text-center text-xs text-[#94A3B8]">
              No "On This Day" memories from previous years yet.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
              {memoriesByYear.map((grp) => (
                <div
                  key={grp.year}
                  onClick={() => setMemoryGroup({ year: grp.year, items: grp.items, idx: 0 })}
                  className="relative aspect-[4/3] rounded-2xl overflow-hidden bg-[#1E293B] border border-[#374151] hover:border-[#8B5CF6] cursor-pointer group"
                >
                  {grp.cover?.thumb_url && (
                    <img
                      src={grp.cover.thumb_url}
                      alt={grp.year}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  )}
                  <div className="absolute inset-x-0 bottom-0 p-2.5 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between text-[11px] font-semibold text-white">
                    <span>{grp.year}</span>
                    <span className="text-[10px] text-white/80">
                      {grp.items.length} item{grp.items.length === 1 ? "" : "s"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Compact On This Day Strip */}
      {libraryView === "library" && showMemories && !currentPhoneOnly && !searchQuery && memories.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[#94A3B8] flex items-center gap-1.5">
              <Star className="w-3.5 h-3.5 text-[#8B5CF6]" /> On This Day • {memoriesDateLabel}
            </h3>
            <button onClick={() => setLibraryView("memories")} className="text-[11px] font-semibold text-[#3B82F6] hover:underline">
              See All →
            </button>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {memoriesByYear.map((grp) => (
              <div
                key={grp.year}
                onClick={() => setMemoryGroup({ year: grp.year, items: grp.items, idx: 0 })}
                className="relative shrink-0 w-44 h-28 rounded-2xl overflow-hidden bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#8B5CF6] cursor-pointer group"
              >
                {grp.cover?.thumb_url && (
                  <img
                    src={grp.cover.thumb_url}
                    alt={grp.year}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between text-[10px] font-semibold text-white">
                  <span>{grp.year}</span>
                  <span className="text-white/80">
                    {grp.items.length} item{grp.items.length === 1 ? "" : "s"}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Albums Overview */}
      {libraryView === "albums" && !activeAlbum && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Virtual &amp; Smart Albums</h3>
            <button
              onClick={() => setCreateAlbumOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
            >
              <Plus className="w-3.5 h-3.5" /> New Album
            </button>
          </div>
          {albums.length === 0 ? (
            <div className="glass-card p-10 text-center text-xs text-[#94A3B8]">
              No albums yet. Create a Virtual Album or Conditional Smart Album!
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
              {albums.map((alb) => (
                <div
                  key={alb.id}
                  onClick={() => setActiveAlbum(alb)}
                  className="glass-card overflow-hidden cursor-pointer hover:border-[#3B82F6] group"
                >
                  <div className="aspect-square bg-[#0F172A] relative">
                    {alb.cover_url ? (
                      <img src={alb.cover_url} alt={alb.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#3B82F6]">
                        <FolderHeart className="w-9 h-9" />
                      </div>
                    )}
                    {alb.is_smart && (
                      <span className="absolute top-2 left-2 px-2 py-0.5 rounded-full bg-[#8B5CF6] text-white text-[10px] font-semibold">
                        Smart
                      </span>
                    )}
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteAlbum(alb.id);
                        loadAlbums();
                      }}
                      className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 hover:bg-[#EF4444] text-white opacity-0 group-hover:opacity-100"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                  <div className="p-3">
                    <p className="text-xs font-semibold truncate">{alb.name}</p>
                    <p className="text-[11px] text-[#94A3B8]">{alb.item_count} items</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Trips Overview */}
      {libraryView === "trips" && !activeTripIds && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Automatic Trip Memories</h3>
            <button
              onClick={async () => {
                const res = await api.geocodePlaces(40);
                onToast?.(`Resolved ${res.updated} GPS place names`, "success");
                loadTrips();
              }}
              className="px-3 py-1.5 rounded-xl border border-slate-300 dark:border-[#374151] text-xs font-medium hover:border-[#3B82F6]"
            >
              Resolve City Names
            </button>
          </div>
          {trips.length === 0 ? (
            <div className="glass-card p-10 text-center text-xs text-[#94A3B8]">
              No multi-day GPS trips detected yet.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {trips.map((tr) => (
                <button
                  key={tr.id}
                  onClick={() => {
                    setActiveTripTitle(tr.title);
                    setActiveTripIds(tr.media_ids);
                  }}
                  className="glass-card overflow-hidden flex items-center gap-4 p-3 text-left hover:border-[#3B82F6]"
                >
                  <div className="w-20 h-20 rounded-xl bg-[#0F172A] overflow-hidden shrink-0">
                    {tr.cover_url ? (
                      <img src={tr.cover_url} alt={tr.title} className="w-full h-full object-cover" />
                    ) : (
                      <Compass className="w-7 h-7 text-[#3B82F6] m-auto mt-6" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold truncate">{tr.title}</p>
                    <p className="text-[11px] text-[#94A3B8] mt-0.5">
                      {tr.start_date} → {tr.end_date}
                    </p>
                    <p className="text-[11px] text-[#3B82F6] font-semibold mt-1">{tr.count} photos →</p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Back header when inside an Album or Trip */}
      {((libraryView === "albums" && activeAlbum) || (libraryView === "trips" && activeTripIds)) && (
        <div className="flex items-center justify-between">
          <button
            onClick={() => {
              setActiveAlbum(null);
              setActiveTripIds(null);
              setActiveTripTitle(null);
            }}
            className="flex items-center gap-1.5 text-xs font-semibold text-[#3B82F6] hover:underline"
          >
            <ChevronLeft className="w-4 h-4" /> Back to {libraryView === "albums" ? "Albums" : "Trips"} ({activeAlbum?.name || activeTripTitle})
          </button>
        </div>
      )}

      {/* Multi-select Action Bar */}
      {selectMode && (
        <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-[#3B82F6]/45 bg-[#3B82F6]/5">
          <div className="flex items-center gap-3">
            <span className="text-xs font-semibold text-[#3B82F6]">{selectedIds.size} selected</span>
            <button
              onClick={handleSelectAllToolbar}
              className="text-xs font-medium px-3 py-1 rounded-lg bg-slate-200 dark:bg-[#334155]"
            >
              {selectedIds.size === displayItems.length && displayItems.length > 0 ? "Deselect All" : "Select All"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {libraryView === "trash" ? (
              <>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={handleRestoreSelected}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#10B981] text-white disabled:opacity-40"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> Restore
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={() => setDeleteModalOpen(true)}
                  className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-[#EF4444] text-white disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Delete Forever
                </button>
              </>
            ) : (
              <>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={() => setAddToAlbumOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-[#374151] disabled:opacity-40 hover:border-[#3B82F6]"
                >
                  <FolderHeart className="w-3.5 h-3.5" /> Add to Album
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={() => setBulkMetaOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-[#374151] disabled:opacity-40 hover:border-[#3B82F6]"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Edit Date/GPS
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={() => handleArchiveSelected(libraryView !== "archive")}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-[#374151] disabled:opacity-40 hover:border-[#3B82F6]"
                >
                  <Archive className="w-3.5 h-3.5" /> {libraryView === "archive" ? "Unarchive" : "Archive"}
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={handleHideSelectedToVault}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-[#374151] disabled:opacity-40 hover:border-[#3B82F6]"
                >
                  <Lock className="w-3.5 h-3.5" /> Vault
                </button>
                <button
                  disabled={selectedIds.size === 0}
                  onClick={handleSoftTrashSelected}
                  className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#EF4444] text-white disabled:opacity-40"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Trash
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Main Grid / List */}
      {(libraryView === "library" ||
        libraryView === "favorites" ||
        libraryView === "recent" ||
        libraryView === "archive" ||
        libraryView === "trash" ||
        (libraryView === "albums" && activeAlbum) ||
        (libraryView === "trips" && activeTripIds)) && (
        <div className="relative flex gap-3">
          <div
            ref={gridAreaRef}
            onPointerDown={handleGridPointerDown}
            className={`flex-1 min-w-0 ${selectMode ? "select-none" : ""}`}
          >
            {loading && displayItems.length === 0 ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                {Array.from({ length: 18 }).map((_, i) => (
                  <div key={i} className="aspect-[4/3] rounded-2xl bg-slate-200 dark:bg-[#1E293B] animate-pulse" />
                ))}
              </div>
            ) : displayItems.length === 0 ? (
              <div className="glass-card p-12 text-center">
                <ImageIcon className="w-10 h-10 text-[#94A3B8] mx-auto mb-3" />
                <h3 className="text-base font-semibold">
                  {libraryView === "favorites"
                    ? "No Favorite Photos Yet"
                    : libraryView === "trash"
                    ? "Trash Bin is Empty"
                    : libraryView === "archive"
                    ? "No Archived Photos"
                    : currentPhoneOnly
                    ? `No photos synced from ${dynamicPhoneName} yet`
                    : "No media indexed yet"}
                </h3>
              </div>
            ) : useTimeline && viewMode === "grid" ? (
              <>
                <div className="space-y-6">
                  {dateSections.map((sec) => (
                    <section key={sec.key} id={`lv-sec-${sec.key}`} className="space-y-2.5 scroll-mt-20">
                      <div className="flex items-center justify-between">
                        <h4 className="text-sm font-semibold">{sec.title}</h4>
                        <span className="text-[11px] text-[#94A3B8]">{sec.entries.length}</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
                        {sec.entries.map(({ item, globalIdx }) => renderMediaCard(item, globalIdx))}
                      </div>
                    </section>
                  ))}
                </div>
                <div ref={sentinelRef} className="py-8 flex flex-col items-center justify-center gap-2">
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" />}
                  {hasMore && !loadingMore && (
                    <button
                      onClick={() => fetchPage(items.length, true)}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-medium"
                    >
                      Load More ({(total - items.length).toLocaleString()} remaining)
                    </button>
                  )}
                </div>
              </>
            ) : (
              <>
                <div
                  className={
                    viewMode === "list"
                      ? "space-y-2"
                      : "grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3"
                  }
                >
                  {displayItems.map((item, idx) => renderMediaCard(item, idx))}
                </div>
                <div ref={sentinelRef} className="py-8 flex flex-col items-center justify-center gap-2">
                  {loadingMore && <Loader2 className="w-4 h-4 animate-spin text-[#3B82F6]" />}
                  {hasMore && !loadingMore && (
                    <button
                      onClick={() => fetchPage(items.length, true)}
                      className="px-4 py-2 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-medium"
                    >
                      Load More ({(total - items.length).toLocaleString()} remaining)
                    </button>
                  )}
                </div>
              </>
            )}
          </div>

          {useTimeline && viewMode === "grid" && yearMarkers.length >= 2 && (
            <aside className="hidden lg:flex flex-col items-center sticky top-24 self-start py-2 px-1 select-none shrink-0">
              <div className="flex flex-col items-center gap-1.5 relative">
                <div className="absolute top-2 bottom-2 w-px bg-slate-300 dark:bg-[#374151]" />
                {yearMarkers.map((m) => {
                  const isActive = activeYear === m.year;
                  return (
                    <button
                      key={m.year}
                      onClick={() => scrollToSection(m.sectionKey, m.year)}
                      className="group relative z-10 flex flex-col items-center gap-1 py-1"
                    >
                      <span
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded-md transition-all ${
                          isActive
                            ? "bg-[#3B82F6] text-white font-semibold shadow-sm"
                            : "bg-[#F8FAFC] dark:bg-[#0B1020] text-[#94A3B8] group-hover:text-white"
                        }`}
                      >
                        {m.year}
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>
          )}
        </div>
      )}

      {/* Marquee Overlays */}
      {marqueeBox &&
        createPortal(
          <div style={{ left: marqueeBox.left, top: marqueeBox.top, width: marqueeBox.width, height: marqueeBox.height }} className="fixed z-[90] pointer-events-none border-2 border-[#3B82F6] bg-[#3B82F6]/20 rounded-md" />,
          document.body
        )}
      {cleanupMarqueeBox &&
        createPortal(
          <div style={{ left: cleanupMarqueeBox.left, top: cleanupMarqueeBox.top, width: cleanupMarqueeBox.width, height: cleanupMarqueeBox.height }} className="fixed z-[120] pointer-events-none border-2 border-[#EF4444] bg-[#EF4444]/20 rounded-md" />,
          document.body
        )}

      {/* Stack Expand Modal */}
      {stackModalItems &&
        createPortal(
          <div onClick={() => setStackModalItems(null)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-4xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#8B5CF6]" /> Photo Stack ({stackModalItems.length} items)
                </h3>
                <button onClick={() => setStackModalItems(null)}><X className="w-5 h-5" /></button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {stackModalItems.map((st) => (
                  <a
                    key={st.id}
                    href={`${st.file_url}?web=1`}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-xl overflow-hidden bg-[#0F172A] border border-[#374151] hover:border-[#3B82F6]"
                  >
                    {st.thumb_url && <img src={st.thumb_url} alt={st.filename} className="w-full aspect-square object-cover" />}
                    <p className="p-2 text-[10px] truncate">{st.filename}</p>
                  </a>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Share Modal */}
      {shareModalOpen &&
        createPortal(
          <div onClick={() => setShareModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <form onClick={(e) => e.stopPropagation()} onSubmit={handleCreateShareLink} className="glass-card w-full max-w-md p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-[#3B82F6]" /> Create Temporary Share Link
                </h3>
                <button type="button" onClick={() => setShareModalOpen(false)}><X className="w-5 h-5" /></button>
              </div>
              <p className="text-xs text-[#94A3B8]">
                Sharing {selectedIds.size > 0 ? `${selectedIds.size} selected item(s)` : activeAlbum ? `Album "${activeAlbum.name}"` : "recent gallery items"}.
              </p>
              <input
                value={shareForm.title}
                onChange={(e) => setShareForm((f) => ({ ...f, title: e.target.value }))}
                placeholder="Title"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="password"
                  value={shareForm.password}
                  onChange={(e) => setShareForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="Optional password"
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                />
                <input
                  type="number"
                  min="1"
                  max="720"
                  value={shareForm.expires_hours}
                  onChange={(e) => setShareForm((f) => ({ ...f, expires_hours: e.target.value }))}
                  placeholder="Hours (72)"
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                />
              </div>
              {createdShareUrl && (
                <div className="p-3 rounded-xl bg-[#10B981]/10 border border-[#10B981]/30 text-xs break-all font-mono text-[#10B981]">
                  {createdShareUrl}
                </div>
              )}
              <button type="submit" className="w-full py-2.5 rounded-xl lv-btn-primary text-xs font-semibold">
                Generate &amp; Copy Share Link
              </button>
            </form>
          </div>,
          document.body
        )}

      {/* Create Album Modal */}
      {createAlbumOpen &&
        createPortal(
          <div onClick={() => setCreateAlbumOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <form onClick={(e) => e.stopPropagation()} onSubmit={handleCreateAlbum} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold">Create Virtual or Smart Album</h3>
              <input
                required
                value={albumForm.name}
                onChange={(e) => setAlbumForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Album Name (e.g. Summer 2026 or Favorites)"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
              />
              <label className="flex items-center gap-2 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={albumForm.is_smart}
                  onChange={(e) => setAlbumForm((f) => ({ ...f, is_smart: e.target.checked }))}
                  className="accent-[#3B82F6]"
                />
                Conditional Smart Album (auto-updates by rules)
              </label>
              {albumForm.is_smart && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={albumForm.media_type}
                    onChange={(e) => setAlbumForm((f) => ({ ...f, media_type: e.target.value }))}
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                  >
                    <option value="">All Types</option>
                    <option value="photo">Photos Only</option>
                    <option value="video">Videos Only</option>
                  </select>
                  <input
                    value={albumForm.year}
                    onChange={(e) => setAlbumForm((f) => ({ ...f, year: e.target.value }))}
                    placeholder="Year (e.g. 2026)"
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                  />
                  <input
                    value={albumForm.location_query}
                    onChange={(e) => setAlbumForm((f) => ({ ...f, location_query: e.target.value }))}
                    placeholder="Location (e.g. Marrakech)"
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                  />
                  <input
                    value={albumForm.query}
                    onChange={(e) => setAlbumForm((f) => ({ ...f, query: e.target.value }))}
                    placeholder="Keyword / OCR / Caption"
                    className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                  />
                </div>
              )}
              <div className="flex gap-2">
                <button type="button" onClick={() => setCreateAlbumOpen(false)} className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-[#374151] text-xs">Cancel</button>
                <button type="submit" className="flex-1 py-2 rounded-xl lv-btn-primary text-xs font-semibold">Create</button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Add to Album Modal */}
      {addToAlbumOpen &&
        createPortal(
          <div onClick={() => setAddToAlbumOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-sm p-5 space-y-3">
              <h3 className="text-sm font-bold">Add {selectedIds.size} item(s) to Album</h3>
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {albums.filter((a) => !a.is_smart).map((alb) => (
                  <button
                    key={alb.id}
                    onClick={async () => {
                      await api.addAlbumItems(alb.id, Array.from(selectedIds));
                      setAddToAlbumOpen(false);
                      loadAlbums();
                      onToast?.(`Added to "${alb.name}"`, "success");
                    }}
                    className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] hover:bg-[#3B82F6] hover:text-white text-xs font-medium text-left"
                  >
                    {alb.name}
                  </button>
                ))}
                {albums.filter((a) => !a.is_smart).length === 0 && (
                  <p className="text-xs text-[#94A3B8]">Create a non-smart album first.</p>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Bulk Metadata Modal */}
      {bulkMetaOpen &&
        createPortal(
          <div onClick={() => setBulkMetaOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <form onClick={(e) => e.stopPropagation()} onSubmit={handleSaveBulkMetadata} className="glass-card w-full max-w-md p-6 space-y-3">
              <h3 className="text-sm font-bold">Bulk Edit Date &amp; Location ({selectedIds.size} items)</h3>
              <input
                value={bulkMetaForm.taken_at}
                onChange={(e) => setBulkMetaForm((f) => ({ ...f, taken_at: e.target.value }))}
                placeholder="Date ISO (e.g. 2025-07-15T14:30:00)"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
              />
              <input
                value={bulkMetaForm.location_name}
                onChange={(e) => setBulkMetaForm((f) => ({ ...f, location_name: e.target.value }))}
                placeholder="Location Name (e.g. Marrakech, Morocco)"
                className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={bulkMetaForm.latitude}
                  onChange={(e) => setBulkMetaForm((f) => ({ ...f, latitude: e.target.value }))}
                  placeholder="Latitude"
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                />
                <input
                  value={bulkMetaForm.longitude}
                  onChange={(e) => setBulkMetaForm((f) => ({ ...f, longitude: e.target.value }))}
                  placeholder="Longitude"
                  className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setBulkMetaOpen(false)} className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-[#374151] text-xs">Cancel</button>
                <button type="submit" className="flex-1 py-2 rounded-xl lv-btn-primary text-xs font-semibold">Apply</button>
              </div>
            </form>
          </div>,
          document.body
        )}

      {/* Year in Review Modal */}
      {recapOpen &&
        createPortal(
          <div onClick={() => setRecapOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-4xl max-h-[85vh] overflow-y-auto p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-[#8B5CF6]" />
                  {recapData?.year || new Date().getFullYear()} Year in Review
                </h3>
                <button onClick={() => setRecapOpen(false)}><X className="w-5 h-5" /></button>
              </div>
              {recapData ? (
                <>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="p-4 rounded-2xl bg-slate-100 dark:bg-[#0F172A]">
                      <p className="text-xl font-bold text-[#3B82F6]">{recapData.photos_count}</p>
                      <p className="text-xs text-[#94A3B8]">Photos</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-slate-100 dark:bg-[#0F172A]">
                      <p className="text-xl font-bold text-[#06B6D4]">{recapData.videos_count}</p>
                      <p className="text-xs text-[#94A3B8]">Videos</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-slate-100 dark:bg-[#0F172A]">
                      <p className="text-xl font-bold text-[#10B981]">{recapData.places?.length || 0}</p>
                      <p className="text-xs text-[#94A3B8]">Places Visited</p>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {(recapData.highlights || []).map((h) => (
                      <div key={h.id} className="aspect-square rounded-xl overflow-hidden bg-[#0F172A]">
                        {h.thumb_url && <img src={h.thumb_url} alt={h.filename} className="w-full h-full object-cover" />}
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <Loader2 className="w-6 h-6 animate-spin mx-auto text-[#3B82F6]" />
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Categorized Review & Clean Modal */}
      {cleanupOpen &&
        createPortal(
          <div onClick={() => setCleanupOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-6xl h-[86vh] flex flex-col overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 dark:border-[#374151] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Sparkles className="w-5 h-5 text-[#F59E0B]" />
                  <div>
                    <h3 className="text-sm font-bold">Review &amp; Clean Categorized Media</h3>
                    <p className="text-[11px] text-[#94A3B8]">
                      {cleanupTab === "similar"
                        ? "Perceptually similar shots (pHash) — sorted sharpest first"
                        : CLEANUP_TABS.find((t) => t.id === cleanupTab)?.desc}
                    </p>
                  </div>
                </div>
                <button onClick={() => setCleanupOpen(false)} className="p-1.5 rounded-lg hover:bg-slate-200 dark:hover:bg-[#334155]">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="px-5 py-3 border-b border-slate-200 dark:border-[#374151] flex flex-wrap items-center justify-between gap-3 bg-slate-50 dark:bg-[#0F172A]">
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
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                          active
                            ? "bg-[#3B82F6] text-white border-[#3B82F6]"
                            : "bg-white dark:bg-[#1E293B] border-slate-200 dark:border-[#374151] text-slate-600 dark:text-[#F8FAFC]"
                        }`}
                      >
                        {tab.label} ({count.toLocaleString()})
                      </button>
                    );
                  })}
                  <button
                    onClick={() => {
                      setCleanupTab("similar");
                      loadCleanupCategory("similar");
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
                      cleanupTab === "similar"
                        ? "bg-[#3B82F6] text-white border-[#3B82F6]"
                        : "bg-white dark:bg-[#1E293B] border-slate-200 dark:border-[#374151] text-slate-600 dark:text-[#F8FAFC]"
                    }`}
                  >
                    Similar Shots (pHash)
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {cleanupItems.length > 0 && (
                    <button
                      onClick={() => {
                        if (cleanupSelected.size === cleanupItems.length) setCleanupSelected(new Set());
                        else setCleanupSelected(new Set(cleanupItems.map((i) => i.id)));
                      }}
                      className="px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-300 dark:border-[#374151]"
                    >
                      {cleanupSelected.size === cleanupItems.length ? "Deselect All" : "Select All"}
                    </button>
                  )}
                  <button
                    disabled={cleanupSelected.size === 0}
                    onClick={() => setCleanupConfirmOpen(true)}
                    className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-[#EF4444] text-white disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete Selected ({cleanupSelected.size})
                  </button>
                </div>
              </div>

              <div ref={cleanupGridRef} onPointerDown={handleCleanupPointerDown} className="flex-1 overflow-y-auto p-5 select-none">
                {cleanupLoading ? (
                  <div className="h-full flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#3B82F6]" /></div>
                ) : cleanupTab === "similar" ? (
                  similarGroups.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center">
                      <CheckCircle2 className="w-10 h-10 text-[#10B981] mb-2" />
                      <p className="text-sm font-semibold">No visually similar bursts found!</p>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {similarGroups.map((grp) => (
                        <div key={grp.group_id} className="p-3 rounded-2xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] space-y-2">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-semibold">{grp.count} Similar Photos (Sharpest first)</span>
                            <button
                              onClick={() => {
                                const extras = grp.items.slice(1).map((x) => x.id);
                                setCleanupSelected((prev) => new Set([...prev, ...extras]));
                              }}
                              className="text-[#EF4444] hover:underline font-semibold"
                            >
                              Select {grp.count - 1} Extra(s)
                            </button>
                          </div>
                          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                            {grp.items.map((it, idx) => {
                              const checked = cleanupSelected.has(it.id);
                              return (
                                <div
                                  key={it.id}
                                  data-cleanup-id={it.id}
                                  onClick={() => {
                                    if (cleanupJustDraggedRef.current) return;
                                    setCleanupSelected((prev) => {
                                      const n = new Set(prev);
                                      if (n.has(it.id)) n.delete(it.id);
                                      else n.add(it.id);
                                      return n;
                                    });
                                  }}
                                  className={`relative aspect-square rounded-xl overflow-hidden cursor-pointer border-2 ${checked ? "border-[#EF4444]" : idx === 0 ? "border-[#10B981]" : "border-transparent"}`}
                                >
                                  {it.thumb_url && <img src={it.thumb_url} alt={it.filename} className="w-full h-full object-cover" />}
                                  <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-black/75 text-[9px] text-white">
                                    {idx === 0 ? "Sharpest" : `Blur ${it.blur_score}`}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )
                ) : cleanupItems.length === 0 ? (
                  <div className="h-full flex flex-col items-center justify-center text-center">
                    <CheckCircle2 className="w-10 h-10 text-[#10B981] mb-2" />
                    <p className="text-sm font-semibold">Nothing to clean in this category!</p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
                    {cleanupItems.map((item) => {
                      const checked = cleanupSelected.has(item.id);
                      return (
                        <div
                          key={item.id}
                          data-cleanup-id={item.id}
                          onClick={() => {
                            if (cleanupJustDraggedRef.current) return;
                            setCleanupSelected((prev) => {
                              const next = new Set(prev);
                              if (next.has(item.id)) next.delete(item.id);
                              else next.add(item.id);
                              return next;
                            });
                          }}
                          className={`group relative aspect-square rounded-xl overflow-hidden bg-[#0F172A] border cursor-pointer transition-all ${
                            checked ? "border-[#EF4444] ring-2 ring-[#EF4444] scale-[0.98]" : "border-[#374151] hover:border-[#3B82F6]"
                          }`}
                        >
                          {item.thumb_url ? (
                            <img src={item.thumb_url} alt={item.filename} loading="lazy" draggable={false} className="w-full h-full object-cover pointer-events-none" />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-[#94A3B8] p-2 text-center">
                              <ImageIcon className="w-7 h-7 mb-1 opacity-60" />
                              <span className="text-[10px] truncate w-full">{item.filename}</span>
                            </div>
                          )}
                          <div className="absolute top-2 right-2">
                            {checked ? (
                              <div className="w-5 h-5 rounded-full bg-[#EF4444] text-white flex items-center justify-center shadow"><Check className="w-3.5 h-3.5" /></div>
                            ) : (
                              <div className="w-5 h-5 rounded-full bg-black/50 border border-white/70" />
                            )}
                          </div>
                          <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/85 to-transparent text-[10px] text-slate-200">
                            <p className="truncate font-medium">{item.filename}</p>
                            <p className="text-[#94A3B8]">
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
          <div onClick={() => setCleanupConfirmOpen(false)} className="fixed inset-0 z-[110] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#EF4444]">Delete {cleanupSelected.size} Item(s)?</h3>
              <div className="space-y-2.5">
                <button onClick={() => handleDeleteCleanupSelected(false)} className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-semibold text-left">
                  Remove from LuminaVault App Only
                </button>
                <button onClick={() => handleDeleteCleanupSelected(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">
                  Delete Permanently from App &amp; PC Disk
                </button>
              </div>
              <button onClick={() => setCleanupConfirmOpen(false)} className="w-full py-2 text-xs text-[#94A3B8]">Cancel</button>
            </div>
          </div>,
          document.body
        )}

      {/* Places Clustered Map Modal */}
      {placesOpen &&
        createPortal(
          <div onClick={() => setPlacesOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-5xl h-[82vh] flex flex-col overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-[#374151] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <MapPin className="w-4 h-4 text-[#3B82F6]" />
                  <h3 className="text-sm font-bold">
                    Places Map ({placeItems.length} GPS photos in {placeClusters.length} clusters)
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {activePlace && (
                    <button
                      onClick={() => {
                        const target = activePlace;
                        setPlacesOpen(false);
                        const idx = displayItems.findIndex((i) => i.id === target.id);
                        if (idx !== -1) setSelectedIndex(idx);
                        else setMemoryPreview(target);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold"
                    >
                      <ExternalLink className="w-3.5 h-3.5" /> Open in Lightbox
                    </button>
                  )}
                  <button onClick={() => setPlacesOpen(false)} className="p-1.5 rounded-lg"><X className="w-5 h-5" /></button>
                </div>
              </div>
              {placesLoading ? (
                <div className="flex-1 flex items-center justify-center"><Loader2 className="w-6 h-6 animate-spin text-[#3B82F6]" /></div>
              ) : placeItems.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center p-6 text-xs text-[#94A3B8]">No GPS-tagged photos found</div>
              ) : (
                <div className="flex-1 grid grid-cols-1 lg:grid-cols-3 min-h-0">
                  <div className="lg:col-span-2 bg-[#0F172A] relative min-h-[260px]">
                    {activePlace && (
                      <iframe
                        title="Places Map"
                        className="w-full h-full border-0"
                        src={`https://www.openstreetmap.org/export/embed.html?bbox=${activePlace.longitude - 0.08}%2C${activePlace.latitude - 0.06}%2C${activePlace.longitude + 0.08}%2C${activePlace.latitude + 0.06}&layer=mapnik&marker=${activePlace.latitude}%2C${activePlace.longitude}`}
                      />
                    )}
                  </div>
                  <div className="border-t lg:border-l border-slate-200 dark:border-[#374151] overflow-y-auto p-3 space-y-3">
                    {!activeClusterKey ? (
                      <div className="space-y-1.5">
                        <p className="text-[11px] font-semibold uppercase text-[#94A3B8] px-1">Location Clusters</p>
                        {placeClusters.map((cl) => (
                          <button
                            key={cl.key}
                            onClick={() => {
                              setActiveClusterKey(cl.key);
                              setActivePlace(cl.items[0]);
                            }}
                            className="w-full p-2.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] hover:border-[#3B82F6] border border-transparent flex items-center justify-between text-left"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {cl.items[0]?.thumb_url && (
                                <img src={cl.items[0].thumb_url} alt="" className="w-9 h-9 rounded-lg object-cover shrink-0" />
                              )}
                              <span className="text-xs font-semibold truncate">{cl.label}</span>
                            </div>
                            <span className="px-2 py-0.5 rounded-full bg-[#3B82F6]/15 text-[#3B82F6] text-[10px] font-bold">
                              {cl.items.length}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-2">
                        <button
                          onClick={() => setActiveClusterKey(null)}
                          className="text-xs font-semibold text-[#3B82F6] flex items-center gap-1 hover:underline"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" /> All Clusters
                        </button>
                        <div className="grid grid-cols-3 gap-2">
                          {(placeClusters.find((c) => c.key === activeClusterKey)?.items || []).map((p) => (
                            <button
                              key={p.id}
                              onClick={() => setActivePlace(p)}
                              className={`relative aspect-square rounded-xl overflow-hidden border-2 ${activePlace?.id === p.id ? "border-[#3B82F6]" : "border-transparent"}`}
                            >
                              {p.thumb_url && <img src={p.thumb_url} alt={p.filename} className="w-full h-full object-cover" />}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Memory Quick Preview Modal (single item) */}
      {memoryPreview &&
        createPortal(
          <div onClick={() => setMemoryPreview(null)} className="fixed inset-0 z-[100] bg-black/90 backdrop-blur-xl flex flex-col items-center justify-center p-4">
            <button onClick={() => setMemoryPreview(null)} className="absolute top-5 right-5 p-2.5 rounded-xl bg-white/10 text-white"><X className="w-5 h-5" /></button>
            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center gap-3">
              {memoryPreview.media_type === "video" ? (
                <video src={memoryPreview.file_url} controls autoPlay className="max-h-[82vh] max-w-full rounded-2xl" />
              ) : (
                <img src={`${memoryPreview.file_url}?web=1`} alt={memoryPreview.filename} className="max-h-[82vh] max-w-full object-contain rounded-2xl" />
              )}
            </div>
          </div>,
          document.body
        )}

      {/* Grouped Year Memory Viewer Modal */}
      {memoryGroup &&
        createPortal(
          <div onClick={() => setMemoryGroup(null)} className="fixed inset-0 z-[100] bg-black/92 backdrop-blur-xl flex flex-col items-center justify-between p-4 sm:p-6">
            <div onClick={(e) => e.stopPropagation()} className="w-full max-w-5xl flex items-center justify-between text-white">
              <div>
                <p className="text-sm font-bold flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#8B5CF6] fill-current" />
                  On This Day • {memoriesDateLabel} {memoryGroup.year}
                </p>
                <p className="text-xs text-white/60">
                  {memoryGroup.idx + 1} of {memoryGroup.items.length}
                </p>
              </div>
              <button onClick={() => setMemoryGroup(null)} className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div onClick={(e) => e.stopPropagation()} className="relative flex-1 w-full max-w-5xl flex items-center justify-center my-3 min-h-0">
              {memoryGroup.idx > 0 && (
                <button
                  onClick={() => setMemoryGroup((g) => ({ ...g, idx: Math.max(0, g.idx - 1) }))}
                  className="absolute left-2 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {(() => {
                const cur = memoryGroup.items[memoryGroup.idx];
                if (!cur) return null;
                return cur.media_type === "video" ? (
                  <video key={cur.id} src={cur.file_url} controls autoPlay className="max-h-[68vh] max-w-full rounded-2xl" />
                ) : (
                  <img key={cur.id} src={`${cur.file_url}?web=1`} alt={cur.filename} className="max-h-[68vh] max-w-full object-contain rounded-2xl" />
                );
              })()}
              {memoryGroup.idx < memoryGroup.items.length - 1 && (
                <button
                  onClick={() => setMemoryGroup((g) => ({ ...g, idx: Math.min(g.items.length - 1, g.idx + 1) }))}
                  className="absolute right-2 z-10 p-2.5 rounded-full bg-black/60 hover:bg-black/80 text-white"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            {memoryGroup.items.length > 1 && (
              <div onClick={(e) => e.stopPropagation()} className="flex gap-2 overflow-x-auto max-w-full py-1 px-2">
                {memoryGroup.items.map((item, i) => (
                  <button
                    key={item.id}
                    onClick={() => setMemoryGroup((g) => ({ ...g, idx: i }))}
                    className={`w-12 h-12 rounded-xl overflow-hidden shrink-0 border-2 transition-all ${
                      i === memoryGroup.idx ? "border-[#8B5CF6] scale-105" : "border-transparent opacity-60 hover:opacity-100"
                    }`}
                  >
                    {item.thumb_url && <img src={item.thumb_url} alt="" className="w-full h-full object-cover" />}
                  </button>
                ))}
              </div>
            )}
          </div>,
          document.body
        )}

      {/* Permanent Delete Confirmation Modal (Trash) */}
      {deleteModalOpen &&
        createPortal(
          <div onClick={() => setDeleteModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#EF4444]">Permanently Delete {selectedIds.size} Item(s)?</h3>
              <div className="space-y-2.5">
                <button onClick={() => handleDeleteSelected(false)} className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-semibold text-left">
                  Remove from LuminaVault App Only
                </button>
                <button onClick={() => handleDeleteSelected(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">
                  Delete Permanently from App &amp; PC Disk
                </button>
              </div>
              <button onClick={() => setDeleteModalOpen(false)} className="w-full py-2 text-xs text-[#94A3B8]">Cancel</button>
            </div>
          </div>,
          document.body
        )}

      {/* Full-Height Frosted Glass Lightbox + Crop/Flip Editor + 360°/Pano + Slideshow */}
      {selectedItem &&
        createPortal(
          <div className="fixed inset-0 z-[100] bg-slate-100/80 dark:bg-[#0B1020]/90 backdrop-blur-2xl flex flex-col lg:flex-row">
            <div className="flex-1 relative flex items-center justify-center p-4 lg:p-8 min-h-0 overflow-hidden">
              <button
                onClick={() => {
                  setSlideshowOn(false);
                  setSelectedIndex(null);
                }}
                className="absolute top-4 left-4 z-10 p-2.5 rounded-xl bg-white/85 dark:bg-[#1E293B]/90 text-slate-800 dark:text-white border border-slate-200 dark:border-[#374151] shadow-sm"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="absolute top-4 right-4 z-10 flex flex-wrap items-center gap-2">
                <button
                  onClick={(e) => handleToggleFavorite(selectedItem, e)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                    selectedItem.is_favorite ? "bg-rose-500 text-white border-rose-400" : "bg-black/60 text-white border-white/20"
                  }`}
                >
                  <Heart className={`w-3.5 h-3.5 ${selectedItem.is_favorite ? "fill-current" : ""}`} />
                  {selectedItem.is_favorite ? "Favorited" : "Favorite"}
                </button>

                <button
                  onClick={() => setSlideshowOn((v) => !v)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                    slideshowOn ? "bg-[#3B82F6] text-white border-[#3B82F6]" : "bg-black/60 text-white border-white/20"
                  }`}
                >
                  {slideshowOn ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {slideshowOn ? "Pause" : "Slideshow"}
                </button>

                {selectedItem.media_type === "photo" && (selectedItem.is_360 || selectedItem.is_panorama) && (
                  <button
                    onClick={() => setPanoMode((v) => !v)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                      panoMode ? "bg-[#06B6D4] text-black border-[#06B6D4]" : "bg-black/60 text-[#06B6D4] border-[#06B6D4]/40"
                    }`}
                  >
                    <Globe className="w-3.5 h-3.5" /> {selectedItem.is_360 ? "360° View" : "Panorama"}
                  </button>
                )}

                {selectedItem.media_type === "photo" && (
                  <button
                    onClick={() => setEditorOpen((v) => !v)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                      editorOpen ? "bg-[#8B5CF6] text-white border-[#8B5CF6]" : "bg-black/60 text-white border-white/20"
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" /> Edit
                  </button>
                )}

                {selectedItem.has_live_video && (
                  <button
                    onClick={() => setPlayingLive((v) => !v)}
                    className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                      playingLive ? "bg-[#F59E0B] text-black border-[#F59E0B]" : "bg-black/60 text-amber-300 border-amber-400/50"
                    }`}
                  >
                    <CircleDot className="w-3.5 h-3.5" />
                    {playingLive ? "Playing Live" : "Live Photo"}
                  </button>
                )}
              </div>

              {selectedIndex > 0 && (
                <button
                  onClick={() => setSelectedIndex((i) => i - 1)}
                  className="absolute left-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/85 dark:bg-[#1E293B]/90 text-slate-800 dark:text-white border border-slate-200 dark:border-[#374151]"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {selectedIndex < displayItems.length - 1 && (
                <button
                  onClick={() => setSelectedIndex((i) => i + 1)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-3 rounded-full bg-white/85 dark:bg-[#1E293B]/90 text-slate-800 dark:text-white border border-slate-200 dark:border-[#374151]"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}

              {selectedItem.media_type === "video" ? (
                <video key={selectedItem.id} src={selectedItem.file_url} controls autoPlay className="max-h-[85vh] max-w-full rounded-2xl shadow-2xl" />
              ) : playingLive && selectedItem.live_video_url ? (
                <video key={`live-${selectedItem.id}`} src={selectedItem.live_video_url} autoPlay loop playsInline controls className="max-h-[88vh] max-w-full rounded-2xl shadow-2xl" />
              ) : panoMode ? (
                <div className="w-full h-[78vh] rounded-2xl overflow-hidden relative border border-[#374151] bg-black">
                  <div
                    className="w-full h-full bg-cover cursor-ew-resize"
                    style={{
                      backgroundImage: `url(${selectedItem.file_url}?web=1)`,
                      backgroundPosition: `${panoOffset}% center`,
                    }}
                    onMouseMove={(e) => {
                      if (e.buttons === 1) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        setPanoOffset(Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100)));
                      }
                    }}
                  />
                  <div className="absolute bottom-4 inset-x-12 flex items-center gap-3 bg-black/70 px-4 py-2 rounded-full">
                    <span className="text-[11px] text-white shrink-0">Pan 360°</span>
                    <input
                      type="range"
                      min="0"
                      max="100"
                      value={panoOffset}
                      onChange={(e) => setPanoOffset(Number(e.target.value))}
                      className="w-full accent-[#06B6D4]"
                    />
                  </div>
                </div>
              ) : (
                <img
                  src={selectedItem.edited_file_url && !editorOpen ? selectedItem.edited_file_url : `${selectedItem.file_url}?web=1`}
                  alt={selectedItem.filename}
                  style={
                    editorOpen
                      ? {
                          transform: `rotate(${editParams.rotate}deg) scaleX(${editParams.flip_h ? -1 : 1})`,
                          clipPath: editParams.crop
                            ? `inset(${editParams.crop.y * 100}% ${(1 - editParams.crop.x - editParams.crop.w) * 100}% ${(1 - editParams.crop.y - editParams.crop.h) * 100}% ${editParams.crop.x * 100}%)`
                            : undefined,
                          filter: `brightness(${editParams.brightness}) contrast(${editParams.contrast}) saturate(${editParams.saturation}) ${editParams.grayscale ? "grayscale(1)" : ""}`,
                        }
                      : undefined
                  }
                  className={`max-h-[88vh] max-w-full object-contain rounded-2xl shadow-2xl transition-all duration-300 ${
                    slideshowOn ? "scale-[1.03]" : ""
                  }`}
                />
              )}
            </div>

            {!slideshowOn && (
              <div className="w-full lg:w-80 h-full bg-white/90 dark:bg-[#0F172A]/95 backdrop-blur-2xl border-t lg:border-l border-slate-200 dark:border-[#374151] p-6 flex flex-col justify-between gap-6 overflow-y-auto">
                {editorOpen ? (
                  <div className="space-y-4">
                    <h3 className="text-sm font-bold flex items-center gap-2"><SlidersHorizontal className="w-4 h-4 text-[#8B5CF6]" /> Non-Destructive Editor</h3>
                    <div className="space-y-3 text-xs">
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => setEditParams((p) => ({ ...p, rotate: (p.rotate + 90) % 360 }))}
                          className="py-2 rounded-xl bg-slate-200 dark:bg-[#1E293B] font-semibold"
                        >
                          Rotate 90° ({editParams.rotate}°)
                        </button>
                        <button
                          onClick={() => setEditParams((p) => ({ ...p, flip_h: !p.flip_h }))}
                          className={`py-2 rounded-xl font-semibold flex items-center justify-center gap-1 ${
                            editParams.flip_h ? "bg-[#3B82F6] text-white" : "bg-slate-200 dark:bg-[#1E293B]"
                          }`}
                        >
                          <FlipHorizontal className="w-3.5 h-3.5" /> Flip
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <span className="flex items-center gap-1 text-[11px] text-[#94A3B8]"><Crop className="w-3 h-3" /> Crop Preset</span>
                        <div className="grid grid-cols-2 gap-1.5">
                          {CROP_PRESETS.map((cp) => {
                            const active = JSON.stringify(editParams.crop) === JSON.stringify(cp.value);
                            return (
                              <button
                                key={cp.label}
                                onClick={() => setEditParams((p) => ({ ...p, crop: cp.value }))}
                                className={`py-1.5 rounded-lg text-[11px] font-medium border ${
                                  active ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]" : "border-slate-300 dark:border-[#374151]"
                                }`}
                              >
                                {cp.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      <label className="block">
                        Brightness ({editParams.brightness.toFixed(2)})
                        <input type="range" min="0.5" max="1.6" step="0.05" value={editParams.brightness} onChange={(e) => setEditParams((p) => ({ ...p, brightness: Number(e.target.value) }))} className="w-full accent-[#3B82F6]" />
                      </label>
                      <label className="block">
                        Contrast ({editParams.contrast.toFixed(2)})
                        <input type="range" min="0.5" max="1.6" step="0.05" value={editParams.contrast} onChange={(e) => setEditParams((p) => ({ ...p, contrast: Number(e.target.value) }))} className="w-full accent-[#3B82F6]" />
                      </label>
                      <label className="block">
                        Saturation ({editParams.saturation.toFixed(2)})
                        <input type="range" min="0" max="1.8" step="0.05" value={editParams.saturation} onChange={(e) => setEditParams((p) => ({ ...p, saturation: Number(e.target.value) }))} className="w-full accent-[#3B82F6]" />
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input type="checkbox" checked={editParams.grayscale} onChange={(e) => setEditParams((p) => ({ ...p, grayscale: e.target.checked }))} className="accent-[#3B82F6]" />
                        Black &amp; White
                      </label>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <button
                        onClick={() => setEditParams({ rotate: 0, flip_h: false, crop: null, brightness: 1, contrast: 1, saturation: 1, grayscale: false })}
                        className="flex-1 py-2 rounded-xl border border-slate-300 dark:border-[#374151] text-xs"
                      >
                        Reset
                      </button>
                      <button onClick={handleSavePhotoEdit} className="flex-1 py-2 rounded-xl lv-btn-primary text-xs font-semibold">
                        Save Edit
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold break-all">{selectedItem.filename}</h3>
                      <button onClick={() => setSelectedIndex(null)} className="p-1.5 rounded-lg bg-white/10"><X className="w-4 h-4" /></button>
                    </div>
                    <div className="space-y-2.5 text-xs text-slate-600 dark:text-[#94A3B8]">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-[#3B82F6] shrink-0" />
                        <span>{selectedItem.taken_at ? new Date(selectedItem.taken_at).toLocaleString() : "Unknown date"}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <FolderOpen className="w-4 h-4 text-[#3B82F6] shrink-0" />
                        <span>{selectedItem.source_label}</span>
                      </div>
                      {selectedItem.location_name && (
                        <div className="flex items-center gap-2">
                          <MapPin className="w-4 h-4 text-[#10B981] shrink-0" />
                          <span>{selectedItem.location_name}</span>
                        </div>
                      )}
                      {selectedItem.camera_model && (
                        <div className="flex items-center gap-2">
                          <Camera className="w-4 h-4 text-[#3B82F6] shrink-0" />
                          <span>{selectedItem.camera_model}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-2">
                        <HardDrive className="w-4 h-4 text-[#3B82F6] shrink-0" />
                        <span>{selectedItem.width}×{selectedItem.height} • {formatBytes(selectedItem.file_size)}</span>
                      </div>
                      {selectedItem.ai_caption && (
                        <p className="text-[11px] text-[#F8FAFC] bg-[#3B82F6]/15 border border-[#3B82F6]/30 p-2.5 rounded-xl">{selectedItem.ai_caption}</p>
                      )}
                      <p className="text-[11px] text-[#94A3B8] break-all pt-2 border-t border-slate-200 dark:border-[#374151]">{selectedItem.original_path}</p>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  <button onClick={() => handleOpenInExplorer(selectedItem)} className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-[#1E293B] hover:bg-[#3B82F6] hover:text-white text-xs font-medium">
                    <ExternalLink className="w-4 h-4" /> Open in Windows Folder
                  </button>
                  <button onClick={() => handleCopyImage(selectedItem)} className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-slate-100 dark:bg-[#1E293B] hover:bg-[#3B82F6] hover:text-white text-xs font-medium">
                    {copiedImage ? <><Check className="w-4 h-4 text-[#10B981]" /> Copied!</> : <><Copy className="w-4 h-4" /> Copy</>}
                  </button>
                  <button onClick={() => handleHideToVault(selectedItem)} className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] border border-[#3B82F6]/30 text-xs font-medium">
                    <Lock className="w-4 h-4" /> Move to Private Vault
                  </button>
                  <button
                    onClick={async () => {
                      await api.trashMedia([selectedItem.id]);
                      setItems((prev) => prev.filter((x) => x.id !== selectedItem.id));
                      setTotal((t) => Math.max(0, t - 1));
                      setSelectedIndex(null);
                      onMediaChanged?.();
                      onToast?.("Moved to 30-day Trash Bin", "info");
                    }}
                    className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/30 text-xs font-medium"
                  >
                    <Trash2 className="w-4 h-4" /> Move to Trash
                  </button>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

