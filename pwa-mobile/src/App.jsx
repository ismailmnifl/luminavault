import React, { useEffect, useState, useCallback, useRef } from "react";
import jsQR from "jsqr";
import {
  CloudUpload,
  CheckCircle2,
  Clock,
  Wifi,
  WifiOff,
  Bell,
  BellRing,
  HardDrive,
  FolderOpen,
  Image as ImageIcon,
  Video,
  Sun,
  Moon,
  Settings,
  Sparkles,
  Smartphone,
  RefreshCw,
  Play,
  X,
  Search,
  Copy,
  Check,
  ShieldCheck,
  Zap,
  Plus,
  QrCode,
  CheckSquare,
  Square,
  Trash2,
  Loader2,
  Film,
  Lock,
  Grid2X2,
  Grid3X3,
  CircleDot,
  KeyRound,
  Users,
  AlertCircle,
} from "lucide-react";
import {
  mobileApi,
  getPcBaseUrl,
  getSavedDeviceConfig,
  saveDeviceConfig,
  createSmallPreviewDataUrl,
  queueStore,
  withAuthUrl,
} from "./mobileApi";
import MobileWatchView from "./components/MobileWatchView";
import MobileVaultView from "./components/MobileVaultView";
import MobilePeopleView from "./components/MobilePeopleView";

const GALLERY_PAGE_SIZE = 90;
const UPLOAD_CONCURRENCY = 3;
const LARGE_VIDEO_BYTES = 100 * 1024 * 1024; // 100 MB

function formatSize(bytes) {
  if (!bytes) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function needsAutoTranscode(filename = "") {
  return /\.(mkv|avi|wmv|flv|ts|mts)$/i.test(filename);
}

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export default function App() {
  const savedInit = getSavedDeviceConfig();

  // 'sync' | 'gallery' | 'people' | 'watch' | 'vault' | 'setup'
  const [tab, setTab] = useState("sync");
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("lv_pwa_theme") !== "light");

  const [pcUrl, setPcUrl] = useState(savedInit.pcUrl);
  const [apiKey, setApiKey] = useState(savedInit.apiKey);
  const [pcOnline, setPcOnline] = useState(false);
  const [pcInfo, setPcInfo] = useState(null);
  const [drives, setDrives] = useState([]);
  const [selectedDrive, setSelectedDrive] = useState(savedInit.drive);
  const [folderName, setFolderName] = useState(savedInit.folderName);
  const [deviceName, setDeviceName] = useState(savedInit.deviceName);

  const [pushEnabled, setPushEnabled] = useState(false);
  const [autoSyncOnOnline, setAutoSyncOnOnline] = useState(true);

  const [queue, setQueue] = useState([]);
  const [queueHydrated, setQueueHydrated] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isSyncingLarge, setIsSyncingLarge] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [pcTotalSynced, setPcTotalSynced] = useState(0);
  const [syncQueueFilter, setSyncQueueFilter] = useState("all"); // 'all' | 'pending' | 'large' | 'synced'
  const [recentSyncedItems, setRecentSyncedItems] = useState([]);
  const [recentSyncedTotal, setRecentSyncedTotal] = useState(0);
  const [showAllSyncedInSync, setShowAllSyncedInSync] = useState(false);
  const [loadingRecentSynced, setLoadingRecentSynced] = useState(false);
  const [loadingMoreSyncedInSync, setLoadingMoreSyncedInSync] = useState(false);
  const [reportedLargeVideos, setReportedLargeVideos] = useState([]);

  // PC Library state
  const [galleryItems, setGalleryItems] = useState([]);
  const [galleryTotal, setGalleryTotal] = useState(0);
  const [galleryHasMore, setGalleryHasMore] = useState(true);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [galleryLoadingMore, setGalleryLoadingMore] = useState(false);
  const [galleryQuery, setGalleryQuery] = useState("");
  const [debouncedGalleryQuery, setDebouncedGalleryQuery] = useState("");
  const [galleryType, setGalleryType] = useState("all"); // 'all' | 'photo' | 'video'
  const [gallerySource, setGallerySource] = useState("All");
  const [sources, setSources] = useState([]);
  const [gridCols, setGridCols] = useState(2);
  const [lightboxItem, setLightboxItem] = useState(null);
  const [playingLive, setPlayingLive] = useState(false);
  const [lightboxTranscode, setLightboxTranscode] = useState(false);

  const [gallerySelectMode, setGallerySelectMode] = useState(false);
  const [selectedGalleryIds, setSelectedGalleryIds] = useState(() => new Set());
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const gallerySentinelRef = useRef(null);

  const [vaultToken, setVaultToken] = useState(null);

  const [qrScanning, setQrScanning] = useState(false);
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const rafRef = useRef(null);

  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);
  const [copiedKey, setCopiedKey] = useState(null);
  const fileInputRef = useRef(null);
  const pcOnlineRef = useRef(false);
  const editingFolderRef = useRef(false);
  const wakeLockRef = useRef(null);
  const syncLockRef = useRef(false);

  const showToast = useCallback((msg, type = "info") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ msg, type, id: Date.now() });
    toastTimerRef.current = setTimeout(() => setToast(null), 4000);
  }, []);

  // Keep iPhone screen awake automatically while PWA is uploading
  useEffect(() => {
    let cancelled = false;
    const uploadingAny = isSyncing || isSyncingLarge;

    const acquireWakeLock = async () => {
      if (!("wakeLock" in navigator)) return;
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (cancelled) {
          sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
        sentinel.addEventListener("release", () => {
          if (wakeLockRef.current === sentinel) {
            wakeLockRef.current = null;
            setWakeLockActive(false);
          }
        });
      } catch {
        setWakeLockActive(false);
      }
    };

    const releaseWakeLock = async () => {
      if (wakeLockRef.current) {
        try {
          await wakeLockRef.current.release();
        } catch {
          // ignore
        }
        wakeLockRef.current = null;
      }
      setWakeLockActive(false);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && uploadingAny && !wakeLockRef.current) {
        acquireWakeLock();
      }
    };

    if (uploadingAny) {
      acquireWakeLock();
      document.addEventListener("visibilitychange", handleVisibilityChange);
    } else {
      releaseWakeLock();
    }

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseWakeLock();
    };
  }, [isSyncing, isSyncingLarge]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedGalleryQuery(galleryQuery), 350);
    return () => clearTimeout(t);
  }, [galleryQuery]);

  useEffect(() => {
    queueStore.loadAll().then((rows) => {
      const validHistory = rows.filter((r) => r.synced).map((r) => ({ ...r, checked: true }));
      if (validHistory.length) setQueue(validHistory);
      setQueueHydrated(true);
    });
  }, []);

  useEffect(() => {
    if (queueHydrated) {
      queueStore.saveItems(queue);
    }
  }, [queue, queueHydrated]);

  const applyPairingUrl = useCallback(
    (rawText) => {
      try {
        const parsed = new URL(rawText.trim());
        const connect = parsed.searchParams.get("connect");

        if (connect) {
          const drv = parsed.searchParams.get("drive") || undefined;
          const fld = parsed.searchParams.get("folder") || undefined;
          const dev = parsed.searchParams.get("device") || fld || undefined;
          const key = parsed.searchParams.get("key") || undefined;

          saveDeviceConfig({
            pcUrl: connect,
            drive: drv,
            folderName: fld,
            deviceName: dev,
            apiKey: key,
          });
          setPcUrl(connect);
          if (drv) setSelectedDrive(drv);
          if (fld) setFolderName(fld);
          if (dev) setDeviceName(dev);
          if (key !== undefined) setApiKey(key);
          showToast("QR Paired! Connecting to your Windows PC...", "success");
          return true;
        }

        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          const clean = rawText.trim().replace(/\/+$/, "");
          saveDeviceConfig({ pcUrl: clean });
          setPcUrl(clean);
          showToast("PC URL saved from QR! Connecting...", "success");
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [showToast]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("connect")) {
      applyPairingUrl(window.location.href);
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, [applyPairingUrl]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add("dark");
      localStorage.setItem("lv_pwa_theme", "dark");
    } else {
      root.classList.remove("dark");
      localStorage.setItem("lv_pwa_theme", "light");
    }
  }, [darkMode]);

  useEffect(() => {
    setPlayingLive(false);
    setLightboxTranscode(
      Boolean(lightboxItem?.media_type === "video" && needsAutoTranscode(lightboxItem?.filename))
    );
  }, [lightboxItem]);

  const fetchRecentSynced = useCallback(
    async (targetFolder, silent = false, limitOverride = null) => {
      if (!getPcBaseUrl()) return;
      if (!silent) setLoadingRecentSynced(true);
      const lim = limitOverride || (showAllSyncedInSync ? 60 : 9);
      try {
        const res = await mobileApi.listMedia({
          source_label: targetFolder || undefined,
          limit: lim,
          offset: 0,
        });
        setRecentSyncedItems(res.items || []);
        setRecentSyncedTotal(res.total || 0);
      } catch {
        // ignore
      } finally {
        if (!silent) setLoadingRecentSynced(false);
      }
    },
    [showAllSyncedInSync]
  );

  const loadMoreSyncedInSync = async () => {
    if (!pcOnline || loadingMoreSyncedInSync) return;
    setLoadingMoreSyncedInSync(true);
    try {
      const res = await mobileApi.listMedia({
        source_label: folderName || undefined,
        limit: 60,
        offset: recentSyncedItems.length,
      });
      const incoming = res.items || [];
      setRecentSyncedTotal(res.total || 0);
      setRecentSyncedItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
      });
    } catch {
      // ignore
    } finally {
      setLoadingMoreSyncedInSync(false);
    }
  };

  const handleToggleViewAllSynced = () => {
    if (showAllSyncedInSync) {
      setShowAllSyncedInSync(false);
      fetchRecentSynced(folderName, false, 9);
    } else {
      setShowAllSyncedInSync(true);
      fetchRecentSynced(folderName, false, 60);
    }
  };

  const checkPcConnection = useCallback(async () => {
    if (!getPcBaseUrl()) {
      pcOnlineRef.current = false;
      setPcOnline(false);
      return;
    }
    try {
      const [health, drvRes, cfg, stats] = await Promise.all([
        mobileApi.health(),
        mobileApi.drives(),
        mobileApi.getSyncConfig(),
        mobileApi.syncStats(),
      ]);
      const wasOffline = !pcOnlineRef.current;
      pcOnlineRef.current = true;
      setPcOnline(true);
      setPcInfo(health);
      setDrives(drvRes.drives || []);
      const effectiveFolder = cfg.folder_name || folderName;
      if (!editingFolderRef.current) {
        if (cfg.drive) setSelectedDrive(cfg.drive);
        if (cfg.folder_name) setFolderName(cfg.folder_name);
      }
      setPcTotalSynced(stats.total_synced || 0);
      if (!showAllSyncedInSync) {
        fetchRecentSynced(effectiveFolder, !wasOffline, 9);
      }

      fetch(withAuthUrl("/api/sync/large-videos"))
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.items) setReportedLargeVideos(data.items);
        })
        .catch(() => {});

      if (wasOffline && "Notification" in window && Notification.permission === "granted") {
        try {
          const reg = await navigator.serviceWorker?.ready;
          reg?.showNotification("LuminaVault PC Online", {
            body: "Connected to your Windows PC. Ready to sync your photos & videos.",
            icon: "/icon-192.png",
            tag: "online-sync",
          });
        } catch {
          // ignore
        }
      }
    } catch {
      pcOnlineRef.current = false;
      setPcOnline(false);
    }
  }, [fetchRecentSynced, folderName, showAllSyncedInSync]);

  const syncSession = pcInfo?.sync_session || {};
  const pollIntervalMs = syncSession.active || isSyncing || isSyncingLarge ? 2500 : 8000;

  useEffect(() => {
    checkPcConnection();
    const timer = setInterval(checkPcConnection, pollIntervalMs);
    return () => clearInterval(timer);
  }, [checkPcConnection, pollIntervalMs]);

  const stopQrCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setQrScanning(false);
  }, []);

  useEffect(() => {
    return () => stopQrCamera();
  }, [stopQrCamera]);

  const startQrScanner = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      showToast("Camera requires HTTPS. Open this PWA from Cloudflare Pages.", "error");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      });
      streamRef.current = stream;
      setQrScanning(true);

      setTimeout(() => {
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.play().catch(() => {});

        const scanFrame = () => {
          if (!streamRef.current || !videoRef.current) return;
          const v = videoRef.current;
          if (v.readyState === v.HAVE_ENOUGH_DATA && v.videoWidth > 0) {
            const canvas = canvasRef.current || document.createElement("canvas");
            canvasRef.current = canvas;
            canvas.width = v.videoWidth;
            canvas.height = v.videoHeight;
            const ctx = canvas.getContext("2d", { willReadFrequently: true });
            ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
            const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            const decoded = jsQR(imgData.data, imgData.width, imgData.height, {
              inversionAttempts: "dontInvert",
            });
            if (decoded?.data && applyPairingUrl(decoded.data)) {
              stopQrCamera();
              setTimeout(checkPcConnection, 200);
              return;
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };
        rafRef.current = requestAnimationFrame(scanFrame);
      }, 120);
    } catch {
      showToast("Camera permission denied. Allow camera access or use your iPhone Camera app.", "error");
    }
  };

  // Lazily generate small thumbnails in the background without blocking uploads
  const generatePreviewsInBackground = useCallback(async (entries) => {
    const slice = entries.slice(0, 45);
    for (const entry of slice) {
      if (!entry.file || entry.isVideo) continue;
      const preview = await createSmallPreviewDataUrl(entry.file);
      if (preview) {
        setQueue((prev) =>
          prev.map((x) => (x.id === entry.id ? { ...x, previewDataUrl: preview } : x))
        );
      }
      await new Promise((r) => setTimeout(r, 15));
    }
  }, []);

  const handleSelectFiles = async (e) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    e.target.value = "";

    setCheckingStatus(true);

    const now = Date.now();
    const newEntries = files.map((file, idx) => {
      const isVideo = file.type.startsWith("video/") || /\.(mov|mp4|m4v|mkv)$/i.test(file.name);
      return {
        id: `${file.name}_${file.size}_${file.lastModified}_${idx}`,
        file,
        filename: file.name,
        file_size: file.size,
        isVideo,
        isLargeVideo: isVideo && file.size >= LARGE_VIDEO_BYTES,
        previewDataUrl: null,
        synced: false,
        checked: false,
        progress: 0,
        uploading: false,
        error: null,
        createdAt: now + idx,
      };
    });

    setQueue((prev) => {
      const existingKeys = new Set(prev.map((x) => `${x.filename}_${x.file_size}`));
      const unique = newEntries.filter((x) => !existingKeys.has(`${x.filename}_${x.file_size}`));
      return [...unique, ...prev];
    });

    if (pcOnline) {
      try {
        const syncedMap = {};
        const CHECK_CHUNK = 300;
        for (let i = 0; i < newEntries.length; i += CHECK_CHUNK) {
          const batch = newEntries.slice(i, i + CHECK_CHUNK).map((entry) => ({
            client_id: entry.id,
            filename: entry.filename,
            file_size: entry.file_size,
            file_hash: null,
          }));
          const res = await mobileApi.syncCheck(batch);
          (res.results || []).forEach((r) => {
            syncedMap[r.client_id] = r.synced;
          });
        }

        setQueue((prev) =>
          prev.map((item) =>
            item.id in syncedMap ? { ...item, synced: syncedMap[item.id], checked: true } : item
          )
        );
        const skippedCount = Object.values(syncedMap).filter(Boolean).length;
        const largeFound = newEntries.filter((x) => x.isLargeVideo && !syncedMap[x.id]).length;
        if (largeFound > 0) {
          showToast(
            `${largeFound} large 4K video(s) ≥100 MB moved to Large Videos view for chunked upload.`,
            "info"
          );
        } else if (skippedCount > 0) {
          const pendingCount = newEntries.length - skippedCount;
          showToast(
            `${skippedCount} already on PC (skipped), ${pendingCount} ready to upload.`,
            "info"
          );
        }
      } catch {
        setQueue((prev) => prev.map((item) => ({ ...item, checked: true })));
      } finally {
        setCheckingStatus(false);
      }
    } else {
      setQueue((prev) => prev.map((item) => ({ ...item, checked: true })));
      setCheckingStatus(false);
    }

    generatePreviewsInBackground(newEntries);
  };

  // Normal sync: skips >= 100 MB 4K videos so they never stall photos/clips
  const startSyncQueue = useCallback(async () => {
    if (!pcOnline) {
      showToast("PC is offline. Connect Tailscale first.", "error");
      return;
    }
    if (checkingStatus || syncLockRef.current) return;

    const candidates = queue.filter((i) => !i.synced && !i.isLargeVideo && i.file);
    if (!candidates.length) {
      showToast("Regular photos & clips are all synced!", "success");
      return;
    }

    syncLockRef.current = true;
    setIsSyncing(true);

    try {
      let skipIds = new Set();
      const unchecked = candidates.filter((c) => !c.checked);
      if (unchecked.length > 0) {
        try {
          const CHECK_CHUNK = 300;
          for (let i = 0; i < unchecked.length; i += CHECK_CHUNK) {
            const payload = unchecked.slice(i, i + CHECK_CHUNK).map((entry) => ({
              client_id: entry.id,
              filename: entry.filename,
              file_size: entry.file_size,
              file_hash: null,
            }));
            const res = await mobileApi.syncCheck(payload);
            (res.results || []).forEach((r) => {
              if (r.synced) skipIds.add(r.client_id);
            });
          }
          if (skipIds.size > 0) {
            setQueue((prev) =>
              prev.map((x) =>
                skipIds.has(x.id) ? { ...x, synced: true, checked: true } : { ...x, checked: true }
              )
            );
          }
        } catch {
          // continue with upload
        }
      }

      const pending = candidates
        .filter((i) => !skipIds.has(i.id))
        .sort((a, b) => (a.file_size || 0) - (b.file_size || 0));

      if (!pending.length) {
        showToast("All selected items are already on your PC!", "success");
        return;
      }

      showToast(`Syncing ${pending.length} new item(s) to ${selectedDrive}...`, "info");

      let cursor = 0;
      let completedInBatch = 0;

      const worker = async () => {
        while (cursor < pending.length) {
          const item = pending[cursor++];
          if (!item) break;

          setQueue((prev) =>
            prev.map((x) => (x.id === item.id ? { ...x, uploading: true, error: null } : x))
          );

          try {
            await mobileApi.uploadFileSmart(item.file, {
              drive: selectedDrive,
              folderName,
              deviceName,
              onProgress: (pct) =>
                setQueue((prev) => prev.map((x) => (x.id === item.id ? { ...x, progress: pct } : x))),
            });
            setQueue((prev) =>
              prev.map((x) =>
                x.id === item.id
                  ? { ...x, uploading: false, synced: true, checked: true, progress: 100 }
                  : x
              )
            );
            completedInBatch++;
            if (completedInBatch % 5 === 0) {
              checkPcConnection();
            }
          } catch (err) {
            setQueue((prev) =>
              prev.map((x) =>
                x.id === item.id ? { ...x, uploading: false, error: err.message } : x
              )
            );
          }
        }
      };

      const workerCount = Math.min(UPLOAD_CONCURRENCY, pending.length);
      await Promise.all(Array.from({ length: workerCount }, () => worker()));

      checkPcConnection();
      showToast("Sync batch finished!", "success");
    } finally {
      syncLockRef.current = false;
      setIsSyncing(false);
    }
  }, [pcOnline, checkingStatus, queue, selectedDrive, folderName, deviceName, showToast, checkPcConnection]);

  // Dedicated 10 MB chunked uploader for Large 4K Videos (>= 100 MB)
  const startLargeVideoSync = async (singleItem = null) => {
    if (!pcOnline) {
      showToast("PC is offline. Connect Tailscale first.", "error");
      return;
    }
    if (isSyncingLarge) return;

    const targets = singleItem
      ? [singleItem]
      : queue.filter((i) => !i.synced && i.isLargeVideo && i.file);

    if (!targets.length) {
      showToast("No pending large videos selected yet — tap Select Media!", "info");
      return;
    }

    setIsSyncingLarge(true);
    showToast(`Uploading ${targets.length} large 4K video(s) via 10 MB chunks...`, "info");

    for (const item of targets) {
      setQueue((prev) =>
        prev.map((x) => (x.id === item.id ? { ...x, uploading: true, error: null } : x))
      );
      try {
        await mobileApi.uploadFileSmart(item.file, {
          drive: selectedDrive,
          folderName,
          deviceName,
          onProgress: (pct) =>
            setQueue((prev) => prev.map((x) => (x.id === item.id ? { ...x, progress: pct } : x))),
        });
        setQueue((prev) =>
          prev.map((x) =>
            x.id === item.id
              ? { ...x, uploading: false, synced: true, checked: true, progress: 100 }
              : x
          )
        );
        checkPcConnection();
      } catch (err) {
        setQueue((prev) =>
          prev.map((x) =>
            x.id === item.id ? { ...x, uploading: false, error: err.message } : x
          )
        );
      }
    }

    setIsSyncingLarge(false);
    checkPcConnection();
    showToast("Large 4K video upload finished!", "success");
  };

  useEffect(() => {
    if (
      pcOnline &&
      autoSyncOnOnline &&
      !checkingStatus &&
      !isSyncing &&
      queue.some((i) => i.checked && !i.synced && !i.isLargeVideo && !i.error && i.file)
    ) {
      startSyncQueue();
    }
  }, [pcOnline, autoSyncOnOnline, checkingStatus, isSyncing, queue, startSyncQueue]);

  const handleEnablePush = async () => {
    try {
      if (!("Notification" in window) || !("serviceWorker" in navigator)) {
        showToast("On iPhone, tap Share → Add to Home Screen first to enable Push.", "error");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        showToast("Notification permission denied.", "error");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const { public_key } = await mobileApi.getVapidKey();
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(public_key),
      });
      const json = sub.toJSON();
      await mobileApi.subscribePush({
        endpoint: json.endpoint,
        p256dh: json.keys.p256dh,
        auth: json.keys.auth,
        device_name: deviceName,
      });
      setPushEnabled(true);
      showToast("iPhone notifications enabled!", "success");
    } catch (err) {
      showToast(err.message || "Add PWA to Home Screen first for Push.", "error");
    }
  };

  const fetchGalleryPage = useCallback(
    async (offsetVal, append = false, overrideQuery = null) => {
      if (!pcOnline) return;
      if (append) setGalleryLoadingMore(true);
      else setGalleryLoading(true);

      const qVal = overrideQuery !== null ? overrideQuery : debouncedGalleryQuery;
      try {
        const isSemantic = Boolean(qVal.trim());
        const promises = [
          mobileApi.listMedia({
            media_type: galleryType,
            source_label: gallerySource !== "All" ? gallerySource : undefined,
            q: qVal || undefined,
            semantic: isSemantic,
            limit: GALLERY_PAGE_SIZE,
            offset: isSemantic ? 0 : offsetVal,
          }),
        ];
        if (!append) promises.push(mobileApi.listSources());

        const [mediaRes, srcRes] = await Promise.all(promises);
        if (srcRes) setSources(srcRes.sources || []);

        const incoming = mediaRes.items || [];
        const totalCount = mediaRes.total || 0;
        setGalleryTotal(totalCount);

        if (append) {
          setGalleryItems((prev) => {
            const seen = new Set(prev.map((x) => x.id));
            const uniqueNew = incoming.filter((x) => !seen.has(x.id));
            const merged = [...prev, ...uniqueNew];
            setGalleryHasMore(!isSemantic && merged.length < totalCount && incoming.length > 0);
            return merged;
          });
        } else {
          setGalleryItems(incoming);
          setGalleryHasMore(!isSemantic && incoming.length < totalCount && incoming.length > 0);
        }
      } catch {
        // ignore
      } finally {
        setGalleryLoading(false);
        setGalleryLoadingMore(false);
      }
    },
    [pcOnline, galleryType, gallerySource, debouncedGalleryQuery]
  );

  useEffect(() => {
    if (tab === "gallery" && pcOnline) {
      fetchGalleryPage(0, false);
    }
  }, [tab, pcOnline, gallerySource, galleryType, debouncedGalleryQuery, fetchGalleryPage]);

  useEffect(() => {
    if (tab !== "gallery") return;
    const el = gallerySentinelRef.current;
    if (!el || !galleryHasMore || galleryLoading || galleryLoadingMore) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && galleryHasMore && !galleryLoading && !galleryLoadingMore) {
          fetchGalleryPage(galleryItems.length, true);
        }
      },
      { rootMargin: "500px" }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [tab, galleryHasMore, galleryLoading, galleryLoadingMore, galleryItems.length, fetchGalleryPage]);

  const toggleGallerySelectId = (id) => {
    setSelectedGalleryIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmDeleteGallery = async (deleteFromDisk) => {
    const ids = Array.from(selectedGalleryIds);
    if (!ids.length) return;
    setDeletingBusy(true);
    try {
      const res = await mobileApi.deleteMedia(ids, deleteFromDisk);
      setGalleryItems((prev) => prev.filter((item) => !selectedGalleryIds.has(item.id)));
      setRecentSyncedItems((prev) => prev.filter((item) => !selectedGalleryIds.has(item.id)));
      setGalleryTotal((t) => Math.max(0, t - res.deleted));
      setSelectedGalleryIds(new Set());
      setGallerySelectMode(false);
      setConfirmDeleteOpen(false);
      showToast(
        deleteFromDisk
          ? `Deleted ${res.deleted} item(s) from your PC!`
          : `Removed ${res.deleted} item(s) from app`,
        "success"
      );
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      setDeletingBusy(false);
    }
  };

  const handleSmartSearchJump = (q) => {
    setGalleryQuery(q);
    setDebouncedGalleryQuery(q);
    setTab("gallery");
  };

  const syncedCount = queue.filter((i) => i.synced).length;
  const largeVideosPending = queue.filter((i) => !i.synced && i.isLargeVideo && i.file);
  const reportedLargePending = reportedLargeVideos.filter((v) => !v.synced);
  const unsyncedCount = queue.filter((i) => !i.synced && !i.isLargeVideo && i.file).length;
  const baseUrl = getPcBaseUrl();
  const phoneSync = pcInfo?.phone_sync || {};
  const uploadActivity = pcInfo?.upload_activity || {};

  const phoneTotalVal = phoneSync.phone_total;
  const pcFolderSyncedVal = phoneSync.synced_count ?? pcTotalSynced;
  const duplicatesBackedUp = phoneSync.duplicates_backed_up || 0;
  const totalBackedUpVal = phoneSync.total_backed_up ?? pcFolderSyncedVal;
  const remainingVal = phoneSync.remaining;
  const syncPct =
    phoneTotalVal > 0 ? Math.min(100, Math.round((totalBackedUpVal / phoneTotalVal) * 100)) : 0;

  const filteredQueue = queue.filter((item) => {
    if (syncQueueFilter === "pending") return !item.synced && !item.isLargeVideo;
    if (syncQueueFilter === "large") return !item.synced && item.isLargeVideo;
    if (syncQueueFilter === "synced") return item.synced;
    return true;
  });

  const copyText = (key, text) => {
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const stageLabel = syncSession.last_error
    ? "Sync Blocked"
    : syncSession.active
    ? syncSession.stage === "preparing"
      ? "Stage 1/3 • Preparing Sync"
      : syncSession.stage === "checking"
      ? "Stage 2/3 • Checking Synced List"
      : "Stage 3/3 • Uploading Media"
    : remainingVal > 0
    ? "Prepared to Sync"
    : "100% Backed Up";

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 pb-28">
      {/* Top Header */}
      <header className="sticky top-0 z-30 ios-glass border-t-0 border-x-0 px-4 pb-3.5 safe-top">
        <div className="max-w-xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-cyan-500 flex items-center justify-center text-white shadow-glow">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold tracking-tight">LuminaVault</h1>
              <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
                {pcOnline ? (
                  <span className="text-emerald-500 font-medium flex items-center gap-1">
                    <Wifi className="w-3 h-3" /> {pcInfo?.hostname || "PC Online"}
                  </span>
                ) : (
                  <span className="text-rose-400 font-medium flex items-center gap-1">
                    <WifiOff className="w-3 h-3" /> PC Offline
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={startQrScanner}
              className="p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 text-indigo-400 hover:border-indigo-500"
              title="Scan PC QR Code"
            >
              <QrCode className="w-4 h-4" />
            </button>
            <button
              onClick={handleEnablePush}
              className={`p-2.5 rounded-2xl border text-xs transition-colors ${
                pushEnabled
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-400"
                  : "border-slate-200 dark:border-slate-800 text-slate-400"
              }`}
              title="Enable Online Notifications"
            >
              {pushEnabled ? <BellRing className="w-4 h-4" /> : <Bell className="w-4 h-4" />}
            </button>
            <button
              onClick={() => setTab(tab === "setup" ? "sync" : "setup")}
              className={`p-2.5 rounded-2xl border transition-colors ${
                tab === "setup"
                  ? "border-indigo-500 bg-indigo-600/20 text-indigo-400"
                  : "border-slate-200 dark:border-slate-800 text-slate-400"
              }`}
              title="Connect & Shortcut Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              onClick={() => setDarkMode((d) => !d)}
              className="p-2.5 rounded-2xl border border-slate-200 dark:border-slate-800 text-slate-400"
            >
              {darkMode ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-700" />}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-xl w-full mx-auto px-4 pt-5 space-y-5">
        {/* TAB 1: SYNC */}
        {tab === "sync" && (
          <>
            {!baseUrl && (
              <div className="ios-card p-5 border-indigo-500/35 bg-indigo-500/5 flex items-center justify-between gap-4">
                <div className="text-xs space-y-0.5">
                  <p className="font-semibold text-indigo-400">Pair with Windows PC</p>
                  <p className="text-slate-400 text-[11px]">
                    Scan the QR code on your PC screen—zero typing.
                  </p>
                </div>
                <button
                  onClick={startQrScanner}
                  className="px-4 py-2.5 rounded-2xl primary-btn text-xs flex items-center gap-1.5 shrink-0"
                >
                  <QrCode className="w-4 h-4" /> Scan QR
                </button>
              </div>
            )}

            {/* Live Sync Stage Indicator */}
            {pcOnline && (
              <div
                className={`ios-card p-4 border flex items-center justify-between gap-3 ${
                  syncSession.last_error
                    ? "border-rose-500/40 bg-rose-500/10"
                    : syncSession.active
                    ? "border-cyan-500/40 bg-cyan-500/10"
                    : "border-slate-200/80 dark:border-slate-800/80"
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${
                      syncSession.last_error
                        ? "bg-rose-500/20 text-rose-400"
                        : syncSession.active
                        ? "bg-cyan-500/20 text-cyan-400"
                        : "bg-indigo-500/15 text-indigo-400"
                    }`}
                  >
                    {syncSession.last_error ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : syncSession.stage === "uploading" ? (
                      <CloudUpload className="w-4 h-4 animate-bounce" />
                    ) : syncSession.active ? (
                      <RefreshCw className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                      {stageLabel}
                    </p>
                    <p className="text-xs text-slate-300 truncate mt-0.5">
                      {syncSession.last_error || syncSession.message || "Ready to sync"}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  {syncSession.seconds_ago != null && (
                    <span className="text-[10px] text-slate-400 block">
                      {syncSession.seconds_ago < 5 ? "Just now" : `${syncSession.seconds_ago}s ago`}
                    </span>
                  )}
                  {(syncSession.session_uploaded > 0 || syncSession.session_skipped > 0) && (
                    <span className="text-[10px] font-semibold text-emerald-400">
                      +{syncSession.session_uploaded} new
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="ios-card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-400">
                      iPhone Sync Status
                    </p>
                    {wakeLockActive && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[9px] font-semibold flex items-center gap-1">
                        <Zap className="w-2.5 h-2.5" /> Screen Awake
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-1">
                    {phoneTotalVal != null ? (
                      <>
                        <strong className="text-indigo-400">
                          {totalBackedUpVal.toLocaleString()} / {phoneTotalVal.toLocaleString()} Backed Up
                        </strong>{" "}
                        •{" "}
                        <span className={remainingVal > 0 ? "text-amber-400 font-semibold" : "text-emerald-400 font-semibold"}>
                          {remainingVal === 0 ? "0 Remaining (100% Safe)" : `${remainingVal.toLocaleString()} Remaining`}
                        </span>
                      </>
                    ) : (
                      <>
                        Backed up to PC: <strong className="text-indigo-400">{pcTotalSynced.toLocaleString()}</strong>
                      </>
                    )}
                  </p>
                  {duplicatesBackedUp > 0 && (
                    <p className="text-[10px] text-emerald-400 mt-0.5">
                      {pcFolderSyncedVal.toLocaleString()} in {folderName} + {duplicatesBackedUp.toLocaleString()} already on PC (duplicates skipped)
                    </p>
                  )}
                </div>
                <button
                  onClick={checkPcConnection}
                  className="p-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-indigo-400"
                  title="Refresh Sync Status"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              {/* Populated Live Stats Tiles */}
              <div className="grid grid-cols-3 gap-3 text-center">
                <div className="p-3.5 rounded-2xl bg-slate-100 dark:bg-slate-900/90 border border-slate-200/60 dark:border-slate-800/80">
                  <p className="text-lg font-bold">
                    {phoneTotalVal != null
                      ? phoneTotalVal.toLocaleString()
                      : queue.length > 0
                      ? queue.length.toLocaleString()
                      : "--"}
                  </p>
                  <p className="text-[10px] text-slate-400 font-medium">
                    {phoneTotalVal != null ? "On iPhone" : "Selected"}
                  </p>
                </div>
                <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20">
                  <p className="text-lg font-bold text-emerald-400">
                    {pcOnline ? totalBackedUpVal.toLocaleString() : syncedCount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-emerald-400 font-medium">Backed Up</p>
                </div>
                <div className="p-3.5 rounded-2xl bg-indigo-500/10 border border-indigo-500/20">
                  <p className="text-lg font-bold text-indigo-400">
                    {remainingVal != null
                      ? remainingVal.toLocaleString()
                      : unsyncedCount.toLocaleString()}
                  </p>
                  <p className="text-[10px] text-indigo-400 font-medium">
                    {remainingVal != null ? "Remaining" : "Pending"}
                  </p>
                </div>
              </div>

              {/* Progress Bar */}
              {phoneTotalVal > 0 && (
                <div className="space-y-1.5">
                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 transition-all duration-500"
                      style={{ width: `${syncPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>{syncPct}% backed up to {selectedDrive}</span>
                    {uploadActivity.active && (
                      <span className="text-cyan-400 font-medium flex items-center gap-1 truncate max-w-[55%]">
                        <CloudUpload className="w-3 h-3 animate-bounce shrink-0" />
                        Receiving #{uploadActivity.session_count}: {uploadActivity.filename}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="text-[10px] font-medium text-slate-400 flex items-center gap-1">
                    <HardDrive className="w-3 h-3 text-indigo-400" /> PC Drive
                  </label>
                  <select
                    value={selectedDrive}
                    onChange={(e) => {
                      setSelectedDrive(e.target.value);
                      saveDeviceConfig({ drive: e.target.value });
                      mobileApi.saveSyncConfig(e.target.value, folderName).catch(() => {});
                    }}
                    className="mt-1 w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium outline-none"
                  >
                    {(drives.length ? drives : [{ mountpoint: selectedDrive, free_gb: "--" }]).map((d) => (
                      <option key={d.mountpoint} value={d.mountpoint}>
                        {d.mountpoint} ({d.free_gb} GB)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-[10px] font-medium text-slate-400 flex items-center gap-1">
                    <FolderOpen className="w-3 h-3 text-indigo-400" /> Phone Folder
                  </label>
                  <input
                    value={folderName}
                    onFocus={() => {
                      editingFolderRef.current = true;
                    }}
                    onChange={(e) => setFolderName(e.target.value)}
                    onBlur={() => {
                      editingFolderRef.current = false;
                      saveDeviceConfig({ folderName });
                      mobileApi.saveSyncConfig(selectedDrive, folderName).catch(() => {});
                    }}
                    className="mt-1 w-full px-3 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-medium outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,video/*"
                onChange={handleSelectFiles}
                className="hidden"
              />
              <div className="flex gap-3">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="flex-1 py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/90 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Select Media
                </button>
                <button
                  onClick={startSyncQueue}
                  disabled={isSyncing || checkingStatus || !pcOnline || unsyncedCount === 0}
                  className="flex-1 py-3.5 rounded-2xl primary-btn disabled:opacity-45 text-xs flex items-center justify-center gap-1.5"
                >
                  <CloudUpload className="w-4 h-4" />
                  {checkingStatus
                    ? "Checking..."
                    : isSyncing
                    ? "Syncing..."
                    : `Sync (${unsyncedCount})`}
                </button>
              </div>
            </div>

            {checkingStatus && (
              <p className="text-center text-xs text-indigo-400 animate-pulse">
                Checking PC to skip already-synced items...
              </p>
            )}

            {/* Reported Large 4K Videos on iPhone (from PC / Shortcut) */}
            {reportedLargePending.length > 0 && largeVideosPending.length === 0 && (
              <div className="ios-card p-4 space-y-3 border-amber-500/40 bg-amber-500/5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <Film className="w-4 h-4" /> Large 4K Videos on iPhone ({reportedLargePending.length})
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Copy a name, tap <strong>Select Media</strong>, search it in Photos, and upload safely in 10 MB chunks:
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
                  {reportedLargePending.map((vid) => (
                    <div
                      key={vid.id}
                      className="px-3 py-2.5 rounded-xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{vid.filename}</p>
                        <p className="text-[10px] text-slate-400">
                          {vid.file_size > 0 ? formatSize(vid.file_size) : "≥ 100 MB"}
                        </p>
                      </div>
                      <button
                        onClick={() => {
                          copyText(`lv-${vid.id}`, vid.filename.replace(/\.[^/.]+$/, ""));
                          showToast(`Copied "${vid.filename.replace(/\.[^/.]+$/, "")}" — paste in Select Media search`, "info");
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 text-[10px] font-semibold flex items-center gap-1 shrink-0"
                      >
                        {copiedKey === `lv-${vid.id}` ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                        Copy Name
                      </button>
                    </div>
                  ))}
                </div>
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Select Large Videos to Upload (10 MB Chunked)
                </button>
              </div>
            )}

            {/* Selected Large 4K Videos (>= 100 MB) Chunked Upload View */}
            {largeVideosPending.length > 0 && (
              <div className="ios-card p-4 space-y-3 border-amber-500/40 bg-amber-500/5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
                      <Film className="w-4 h-4" /> Large 4K Videos Ready ({largeVideosPending.length})
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Videos ≥ 100 MB are skipped by the Shortcut &amp; regular sync so they never time out. Upload them safely here in 10 MB chunks:
                    </p>
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-0.5">
                  {largeVideosPending.map((vid) => (
                    <div
                      key={vid.id}
                      className="p-3 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center shrink-0">
                          <Video className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-white truncate">{vid.filename}</p>
                          <p className="text-[10px] text-slate-400">
                            {formatSize(vid.file_size)}
                            {vid.uploading ? ` • Uploading ${vid.progress}%` : ""}
                            {vid.error ? ` • ${vid.error}` : ""}
                          </p>
                          {vid.uploading && (
                            <div className="w-full h-1.5 rounded-full bg-slate-800 mt-1.5 overflow-hidden">
                              <div
                                className="h-full bg-amber-400 transition-all"
                                style={{ width: `${vid.progress}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </div>
                      <button
                        disabled={isSyncingLarge || !pcOnline}
                        onClick={() => startLargeVideoSync(vid)}
                        className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 text-[11px] font-semibold shrink-0 disabled:opacity-40 transition-colors"
                      >
                        {vid.uploading ? `${vid.progress}%` : "Upload"}
                      </button>
                    </div>
                  ))}
                </div>

                <button
                  onClick={() => startLargeVideoSync(null)}
                  disabled={isSyncingLarge || !pcOnline}
                  className="w-full py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-2 disabled:opacity-45"
                >
                  <CloudUpload className="w-4 h-4" />
                  {isSyncingLarge
                    ? "Uploading Large Videos (10 MB Chunks)..."
                    : `Upload All ${largeVideosPending.length} Large Video(s) (Chunked)`}
                </button>
              </div>
            )}

            {/* Selected iPhone Photos: Synced vs Not Synced Checker & Uploader */}
            {queue.length > 0 && (
              <div className="ios-card p-4 space-y-3 border-indigo-500/30">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold uppercase tracking-wider text-indigo-400">
                    iPhone Selection ({syncedCount} Synced • {unsyncedCount} Pending)
                  </span>
                  <button
                    onClick={() => {
                      setQueue([]);
                      queueStore.clearAll();
                    }}
                    className="text-[11px] text-slate-400 hover:text-rose-400"
                  >
                    Clear List
                  </button>
                </div>

                <div className="grid grid-cols-4 gap-1 bg-slate-200/70 dark:bg-[#0c1220] border border-slate-200 dark:border-slate-800 p-1 rounded-2xl">
                  {[
                    { id: "all", label: `All (${queue.length})` },
                    { id: "pending", label: `Pending (${unsyncedCount})` },
                    { id: "large", label: `4K (${largeVideosPending.length})` },
                    { id: "synced", label: `Synced (${syncedCount})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setSyncQueueFilter(f.id)}
                      className={`py-1.5 rounded-xl text-[10px] transition-all ${
                        syncQueueFilter === f.id
                          ? "primary-pill-active"
                          : "text-slate-500 dark:text-slate-400 font-medium"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {filteredQueue.slice(0, 120).map((item) => (
                    <div
                      key={item.id}
                      className="relative aspect-square rounded-2xl overflow-hidden bg-slate-900 border border-slate-800"
                    >
                      {item.previewDataUrl ? (
                        <img
                          src={item.previewDataUrl}
                          alt={item.filename}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center p-2 text-slate-400">
                          {item.isVideo ? <Video className="w-6 h-6" /> : <ImageIcon className="w-6 h-6" />}
                          <span className="text-[9px] truncate w-full text-center mt-1">
                            {item.filename}
                          </span>
                          {item.isLargeVideo && (
                            <span className="text-[9px] text-amber-400 font-semibold mt-0.5">
                              {formatSize(item.file_size)}
                            </span>
                          )}
                        </div>
                      )}

                      <div
                        className={`absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full flex items-center gap-1 shadow-md text-[9px] font-semibold ${
                          item.synced
                            ? "bg-emerald-500/90 text-white"
                            : item.uploading
                            ? "bg-indigo-500 text-white"
                            : item.isLargeVideo
                            ? "bg-amber-500/90 text-slate-950"
                            : "bg-black/80 text-amber-300 border border-amber-400/30"
                        }`}
                      >
                        {item.synced ? (
                          <>
                            <CheckCircle2 className="w-3 h-3" /> Synced
                          </>
                        ) : item.uploading ? (
                          <>
                            <RefreshCw className="w-2.5 h-2.5 animate-spin" /> {item.progress}%
                          </>
                        ) : item.isLargeVideo ? (
                          <>4K Big</>
                        ) : (
                          <>
                            <Clock className="w-2.5 h-2.5" /> Not Synced
                          </>
                        )}
                      </div>

                      {item.uploading && (
                        <div className="absolute inset-x-0 bottom-0 h-1.5 bg-black/50">
                          <div
                            className="h-full bg-indigo-500 transition-all"
                            style={{ width: `${item.progress}%` }}
                          />
                        </div>
                      )}

                      {item.error && (
                        <div className="absolute inset-x-0 bottom-0 bg-rose-600/90 text-[9px] text-white text-center py-0.5 px-1 truncate">
                          {item.error}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Synced on PC Card — expands right inside Sync tab (never jumps to Library) */}
            <div className="ios-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                    Synced from {folderName} ({recentSyncedTotal.toLocaleString()})
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {remainingVal > 0
                      ? `${remainingVal.toLocaleString()} item(s) on iPhone not yet synced — tap Select Media to check & upload.`
                      : totalBackedUpVal > 0
                      ? `All ${totalBackedUpVal.toLocaleString()} items safely backed up on PC.`
                      : "Tap Select Media or run your LuminaVault Sync Shortcut."}
                  </p>
                </div>
                {recentSyncedItems.length > 0 && (
                  <button
                    onClick={handleToggleViewAllSynced}
                    className="px-3 py-1.5 rounded-xl bg-indigo-500/15 text-indigo-400 text-[11px] font-semibold shrink-0"
                  >
                    {showAllSyncedInSync ? "Show Less" : "View All"}
                  </button>
                )}
              </div>

              {loadingRecentSynced ? (
                <div className="grid grid-cols-3 gap-2">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="aspect-square rounded-2xl bg-slate-800/50 animate-pulse" />
                  ))}
                </div>
              ) : recentSyncedItems.length > 0 ? (
                <>
                  <div className="grid grid-cols-3 gap-2">
                    {recentSyncedItems.map((item) => (
                      <div
                        key={item.id}
                        onClick={() => setLightboxItem(item)}
                        className="relative aspect-square rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 cursor-pointer"
                      >
                        {item.thumb_url && (
                          <img
                            src={withAuthUrl(item.thumb_url)}
                            alt={item.filename}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        )}
                        <div className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-full bg-emerald-500/90 text-white text-[9px] font-semibold flex items-center gap-0.5 shadow">
                          <Check className="w-2.5 h-2.5" /> Synced
                        </div>
                        {item.media_type === "video" && (
                          <div className="absolute bottom-1.5 left-1.5 p-1 rounded-full bg-black/70 text-white">
                            <Play className="w-2.5 h-2.5 fill-current" />
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  {showAllSyncedInSync && recentSyncedItems.length < recentSyncedTotal && (
                    <button
                      onClick={loadMoreSyncedInSync}
                      disabled={loadingMoreSyncedInSync}
                      className="w-full py-2.5 rounded-xl border border-slate-700 text-xs font-semibold text-indigo-400 flex items-center justify-center gap-2"
                    >
                      {loadingMoreSyncedInSync ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading...
                        </>
                      ) : (
                        `Load More (${(recentSyncedTotal - recentSyncedItems.length).toLocaleString()} left)`
                      )}
                    </button>
                  )}
                </>
              ) : (
                <div className="py-6 text-center space-y-2">
                  <Smartphone className="w-7 h-7 text-indigo-400 mx-auto" />
                  <p className="text-xs text-slate-400">
                    Tap <strong>Select Media</strong> above to see which iPhone photos are Synced vs Not Synced, or run your <strong>LuminaVault Sync</strong> Shortcut.
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        {/* TAB 2: PC LIBRARY */}
        {tab === "gallery" && (
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={galleryQuery}
                  onChange={(e) => setGalleryQuery(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && fetchGalleryPage(0, false, galleryQuery)}
                  placeholder='AI search: "beach", "car", "dog"...'
                  className="w-full pl-10 pr-8 py-2.5 rounded-2xl text-xs bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 outline-none focus:border-indigo-500"
                />
                {galleryQuery && (
                  <button
                    onClick={() => {
                      setGalleryQuery("");
                      setDebouncedGalleryQuery("");
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                onClick={() => setGridCols((c) => (c === 2 ? 3 : 2))}
                className="p-2.5 rounded-2xl bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-indigo-400"
                title="Toggle 2-column / 3-column grid"
              >
                {gridCols === 2 ? <Grid3X3 className="w-4 h-4" /> : <Grid2X2 className="w-4 h-4" />}
              </button>

              <button
                onClick={() => {
                  setGallerySelectMode((v) => !v);
                  setSelectedGalleryIds(new Set());
                }}
                className={`px-3.5 py-2.5 rounded-2xl text-xs flex items-center gap-1.5 border transition-colors ${
                  gallerySelectMode
                    ? "primary-pill-active border-indigo-500"
                    : "bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-800 text-slate-400 font-semibold"
                }`}
              >
                <CheckSquare className="w-4 h-4" />
                {gallerySelectMode ? "Done" : "Select"}
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 bg-slate-200/70 dark:bg-[#111827] border border-slate-200 dark:border-slate-800 p-1 rounded-2xl">
              {[
                { id: "all", label: "All Media" },
                { id: "photo", label: "Photos" },
                { id: "video", label: "Videos" },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setGalleryType(t.id)}
                  className={`py-1.5 rounded-xl text-[11px] transition-all ${
                    galleryType === t.id ? "primary-pill-active" : "text-slate-500 dark:text-slate-400 font-medium"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {gallerySelectMode && (
              <div className="ios-card p-3.5 flex items-center justify-between gap-2 border-indigo-500/40 bg-indigo-500/10">
                <span className="text-xs font-semibold text-indigo-400">
                  {selectedGalleryIds.size} selected
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      if (selectedGalleryIds.size === galleryItems.length) {
                        setSelectedGalleryIds(new Set());
                      } else {
                        setSelectedGalleryIds(new Set(galleryItems.map((i) => i.id)));
                      }
                    }}
                    className="px-3 py-1.5 rounded-xl bg-slate-800 text-slate-200 text-[11px] font-medium"
                  >
                    {selectedGalleryIds.size === galleryItems.length ? "Clear" : "Select Loaded"}
                  </button>
                  <button
                    disabled={selectedGalleryIds.size === 0}
                    onClick={() => setConfirmDeleteOpen(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-40"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Delete
                  </button>
                </div>
              </div>
            )}

            {sources.length > 0 && (
              <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                <button
                  onClick={() => setGallerySource("All")}
                  className={`shrink-0 px-3.5 py-1.5 rounded-full text-[11px] ${
                    gallerySource === "All"
                      ? "primary-pill-active"
                      : "bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium"
                  }`}
                >
                  All Folders
                </button>
                {sources.map((s) => (
                  <button
                    key={s.source_label}
                    onClick={() => setGallerySource(s.source_label)}
                    className={`shrink-0 px-3.5 py-1.5 rounded-full text-[11px] ${
                      gallerySource === s.source_label
                        ? "primary-pill-active"
                        : "bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-medium"
                    }`}
                  >
                    {s.source_label}
                  </button>
                ))}
              </div>
            )}

            {!pcOnline ? (
              <div className="ios-card p-8 text-center text-xs text-slate-400">
                Connect Tailscale &amp; wake your PC to browse your entire archive.
              </div>
            ) : galleryLoading ? (
              <div className={`grid ${gridCols === 2 ? "grid-cols-2 gap-3" : "grid-cols-3 gap-2"}`}>
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="aspect-square rounded-2xl bg-slate-800/50 animate-pulse" />
                ))}
              </div>
            ) : (
              <>
                <div className={`grid ${gridCols === 2 ? "grid-cols-2 gap-3" : "grid-cols-3 gap-2"}`}>
                  {galleryItems.map((item) => {
                    const isChecked = selectedGalleryIds.has(item.id);
                    return (
                      <div
                        key={item.id}
                        onClick={() =>
                          gallerySelectMode ? toggleGallerySelectId(item.id) : setLightboxItem(item)
                        }
                        className={`relative aspect-square rounded-2xl overflow-hidden bg-slate-900 cursor-pointer border transition-all ${
                          isChecked
                            ? "border-indigo-500 ring-2 ring-indigo-500 scale-[0.96]"
                            : "border-slate-200/60 dark:border-slate-800/80"
                        }`}
                      >
                        {item.thumb_url && (
                          <img
                            src={withAuthUrl(item.thumb_url)}
                            alt={item.filename}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        )}

                        {gallerySelectMode && (
                          <div className="absolute top-2 left-2">
                            {isChecked ? (
                              <div className="w-6 h-6 rounded-lg bg-indigo-600 text-white flex items-center justify-center shadow">
                                <Check className="w-4 h-4" />
                              </div>
                            ) : (
                              <div className="w-6 h-6 rounded-lg bg-black/55 border border-white/60 text-white flex items-center justify-center">
                                <Square className="w-3.5 h-3.5 opacity-60" />
                              </div>
                            )}
                          </div>
                        )}

                        {item.has_live_video && (
                          <div className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-black/75 border border-indigo-400/30 text-amber-300 text-[9px] font-semibold flex items-center gap-1">
                            <CircleDot className="w-2.5 h-2.5" /> LIVE
                          </div>
                        )}

                        {item.media_type === "video" && (
                          <div className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 text-white">
                            <Play className="w-3 h-3 fill-current" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div ref={gallerySentinelRef} className="py-6 flex flex-col items-center gap-2">
                  {galleryLoadingMore && (
                    <div className="flex items-center gap-2 text-xs text-indigo-400">
                      <Loader2 className="w-4 h-4 animate-spin" /> Loading more...
                    </div>
                  )}
                  {galleryHasMore && !galleryLoadingMore && (
                    <button
                      onClick={() => fetchGalleryPage(galleryItems.length, true)}
                      className="px-4 py-2 rounded-xl border border-slate-700 text-xs font-medium text-indigo-400"
                    >
                      Load More ({(galleryTotal - galleryItems.length).toLocaleString()} left)
                    </button>
                  )}
                  {!galleryHasMore && galleryItems.length > 0 && (
                    <p className="text-[11px] text-slate-400">
                      Showing all {galleryItems.length.toLocaleString()} items
                    </p>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: PEOPLE */}
        {tab === "people" && (
          <MobilePeopleView
            pcOnline={pcOnline}
            onToast={showToast}
            onSearchSmart={handleSmartSearchJump}
          />
        )}

        {/* TAB 4: WATCH (Movies / Series / Anime) */}
        {tab === "watch" && <MobileWatchView pcOnline={pcOnline} onToast={showToast} />}

        {/* TAB 5: PRIVATE VAULT */}
        {tab === "vault" && (
          <MobileVaultView
            pcOnline={pcOnline}
            vaultToken={vaultToken}
            setVaultToken={setVaultToken}
            onToast={showToast}
          />
        )}

        {/* CONNECT / SETTINGS VIEW */}
        {tab === "setup" && (
          <div className="space-y-4">
            <div className="ios-card p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-indigo-400" />
                  <h3 className="text-sm font-semibold">PC Connection</h3>
                </div>
                <button
                  onClick={startQrScanner}
                  className="px-3.5 py-2 rounded-xl primary-btn text-xs flex items-center gap-1.5"
                >
                  <QrCode className="w-3.5 h-3.5" /> Scan QR
                </button>
              </div>

              <input
                value={pcUrl}
                onChange={(e) => setPcUrl(e.target.value)}
                placeholder="https://green-poizen.tail9e6868.ts.net"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-indigo-500"
              />
              <input
                value={deviceName}
                onChange={(e) => setDeviceName(e.target.value)}
                placeholder="Device Name (e.g. iPhone 17 Pro Max)"
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none"
              />
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="Optional QR Pairing Key (auto-filled by QR)"
                  className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none"
                />
              </div>

              <div className="flex items-center justify-between text-xs pt-1">
                <span>Auto-upload queued items when PC is online</span>
                <button
                  onClick={() => setAutoSyncOnOnline((v) => !v)}
                  className={`w-11 h-6 rounded-full transition-colors p-0.5 ${
                    autoSyncOnOnline ? "bg-indigo-600" : "bg-slate-700"
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white transition-transform ${
                      autoSyncOnOnline ? "translate-x-5" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>

              <button
                onClick={() => {
                  saveDeviceConfig({ pcUrl, deviceName, drive: selectedDrive, folderName, apiKey });
                  checkPcConnection();
                  showToast("Saved & testing PC connection...", "info");
                }}
                className="w-full py-3 rounded-2xl primary-btn text-xs"
              >
                Save &amp; Connect
              </button>
            </div>

            <div className="ios-card p-5 space-y-3.5">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-semibold">1-Tap Continuous Shortcut</h3>
              </div>

              <div className="grid grid-cols-1 gap-2.5 text-xs">
                <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800">
                  <span className="font-bold text-indigo-400">Step 1 • Count &amp; Report</span>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Find All Photos → Count → POST JSON <code>{"{\"phone_total\": Count}"}</code> to Report URL.
                  </p>
                </div>
                <div className="p-3 rounded-2xl bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800">
                  <span className="font-bold text-indigo-400">Step 2 • Skip Videos ≥ 100 MB</span>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Find All Photos where File Size &lt; 100 MB (Random, Limit 40) → Upload missing via Upload URL.
                  </p>
                </div>
              </div>

              {baseUrl && (
                <div className="space-y-2 pt-1">
                  {[
                    { key: "report", label: "Report URL", val: `${baseUrl}/api/sync/phone-report` },
                    { key: "names", label: "Synced Names URL", val: `${baseUrl}/api/sync/synced-names` },
                    { key: "upload", label: "Upload URL", val: `${baseUrl}/api/sync/upload` },
                    { key: "large", label: "Large Videos Report URL", val: `${baseUrl}/api/sync/large-videos` },
                    ...(apiKey ? [{ key: "apikey", label: "X-API-Key", val: apiKey }] : []),
                  ].map((pill) => (
                    <div
                      key={pill.key}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    >
                      <div className="min-w-0">
                        <p className="text-[9px] uppercase font-semibold text-indigo-400">{pill.label}</p>
                        <code className="text-[10px] truncate block">{pill.val}</code>
                      </div>
                      <button
                        onClick={() => copyText(pill.key, pill.val)}
                        className="p-2 rounded-lg bg-indigo-500/15 text-indigo-400 shrink-0"
                      >
                        {copiedKey === pill.key ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Delete Confirmation Modal */}
      {confirmDeleteOpen && (
        <div
          onClick={() => !deletingBusy && setConfirmDeleteOpen(false)}
          className="fixed inset-0 z-[70] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-4"
        >
          <div onClick={(e) => e.stopPropagation()} className="ios-card w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center gap-3 text-rose-500">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/15 flex items-center justify-center">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Are you sure you want to delete?
                </h3>
                <p className="text-xs text-slate-400">
                  {selectedGalleryIds.size} selected photo(s)/video(s)
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <button
                disabled={deletingBusy}
                onClick={() => handleConfirmDeleteGallery(true)}
                className="w-full py-3 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                {deletingBusy ? "Deleting..." : "Yes, Delete from PC Disk"}
              </button>
              <button
                disabled={deletingBusy}
                onClick={() => handleConfirmDeleteGallery(false)}
                className="w-full py-3 rounded-2xl border border-slate-700 text-xs font-semibold"
              >
                Remove from App Only (Keep on Disk)
              </button>
              <button
                disabled={deletingBusy}
                onClick={() => setConfirmDeleteOpen(false)}
                className="w-full py-2 text-xs text-slate-400"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* QR Scanner Overlay */}
      {qrScanning && (
        <div className="fixed inset-0 z-[60] bg-black/95 flex flex-col items-center justify-center p-6 gap-4 safe-top">
          <button
            onClick={stopQrCamera}
            className="absolute top-[max(20px,env(safe-area-inset-top))] right-5 p-2.5 rounded-full bg-white/15 text-white"
          >
            <X className="w-5 h-5" />
          </button>
          <p className="text-sm font-semibold text-white">Point Camera at PC QR Code</p>
          <div className="relative w-full max-w-sm rounded-3xl overflow-hidden border-2 border-indigo-500 shadow-glow">
            <video ref={videoRef} playsInline muted className="w-full block" />
          </div>
          <p className="text-xs text-slate-400 text-center">
            Your Tailscale PC URL, Drive, Folder &amp; Security Key will save automatically.
          </p>
        </div>
      )}

      {/* Lightbox */}
      {lightboxItem && (
        <div
          onClick={() => setLightboxItem(null)}
          className="fixed inset-0 z-[60] bg-black/95 flex flex-col justify-between pb-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-2 shrink-0"
          >
            <div className="flex items-center gap-2 min-w-0">
              {lightboxItem.has_live_video && (
                <button
                  onClick={() => setPlayingLive((v) => !v)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border ${
                    playingLive
                      ? "bg-amber-400 text-slate-950 border-amber-300"
                      : "bg-white/10 text-amber-300 border-amber-400/40"
                  }`}
                >
                  <CircleDot className="w-3.5 h-3.5" />
                  {playingLive ? "Live Motion ON" : "Play Live"}
                </button>
              )}
              {lightboxItem.media_type === "video" && (
                <button
                  onClick={() => setLightboxTranscode((v) => !v)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                    lightboxTranscode
                      ? "bg-indigo-600 text-white border-indigo-400"
                      : "bg-white/10 text-slate-200 border-white/20"
                  }`}
                >
                  {lightboxTranscode ? "Transcode: ON" : "Direct Stream"}
                </button>
              )}
            </div>

            <button
              onClick={() => setLightboxItem(null)}
              className="p-2.5 rounded-full bg-white/15 hover:bg-rose-600 text-white shrink-0"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 flex items-center justify-center px-3 min-h-0"
          >
            {lightboxItem.media_type === "video" ? (
              <video
                key={`${lightboxItem.id}-${lightboxTranscode}`}
                src={withAuthUrl(
                  lightboxTranscode ? `${lightboxItem.file_url}?transcode=1` : lightboxItem.file_url
                )}
                controls
                autoPlay
                playsInline
                onError={() => {
                  if (!lightboxTranscode) {
                    setLightboxTranscode(true);
                  }
                }}
                className="max-h-[68vh] max-w-full rounded-xl bg-black"
              />
            ) : playingLive && lightboxItem.live_video_url ? (
              <video
                src={withAuthUrl(lightboxItem.live_video_url)}
                autoPlay
                loop
                playsInline
                controls
                className="max-h-[68vh] max-w-full rounded-xl bg-black"
              />
            ) : (
              <img
                src={withAuthUrl(`${lightboxItem.file_url}?web=1`)}
                alt={lightboxItem.filename}
                className="max-h-[68vh] max-w-full object-contain rounded-xl"
              />
            )}
          </div>

          <div onClick={(e) => e.stopPropagation()} className="flex justify-center pt-2 shrink-0">
            <button
              onClick={() => {
                setSelectedGalleryIds(new Set([lightboxItem.id]));
                setLightboxItem(null);
                setConfirmDeleteOpen(true);
              }}
              className="px-4 py-2.5 rounded-2xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete from PC
            </button>
          </div>
        </div>
      )}

      {/* 5-Tab Bottom Navigation */}
      <nav className="fixed bottom-0 inset-x-0 z-40 ios-glass border-b-0 border-x-0 px-2 pt-2.5 safe-bottom">
        <div className="max-w-xl mx-auto grid grid-cols-5 gap-1">
          {[
            { id: "sync", label: "Sync", icon: CloudUpload },
            { id: "gallery", label: "Library", icon: ImageIcon },
            { id: "people", label: "People", icon: Users },
            { id: "watch", label: "Watch", icon: Film },
            { id: "vault", label: "Vault", icon: Lock },
          ].map(({ id, label, icon: Icon }) => {
            const active = tab === id;
            return (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`flex flex-col items-center gap-1 py-1.5 rounded-2xl transition-colors ${
                  active ? "text-indigo-500 dark:text-indigo-400" : "text-slate-500 dark:text-slate-400"
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[10px] font-semibold">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {toast && (
        <div
          className={`fixed top-20 inset-x-4 max-w-sm mx-auto z-[80] px-4 py-2.5 rounded-2xl border text-xs text-center shadow-xl backdrop-blur-xl ${
            toast.type === "error"
              ? "bg-rose-950/95 border-rose-500/40 text-rose-200"
              : toast.type === "success"
              ? "bg-emerald-950/95 border-emerald-500/40 text-emerald-200"
              : "bg-slate-900/95 border-indigo-500/40 text-slate-100"
          }`}
        >
          {toast.msg}
        </div>
      )}
    </div>
  );
}