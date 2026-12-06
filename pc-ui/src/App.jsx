import React, { useEffect, useState, useCallback, useRef } from "react";
import {
  Image as ImageIcon,
  Film,
  Lock,
  HardDrive,
  Search,
  Sparkles,
  Sun,
  Moon,
  ShieldCheck,
  Smartphone,
  QrCode,
  Power,
  AlertCircle,
  X,
  Users,
  Square,
  CloudUpload,
  Link2,
  ScanLine,
  Settings,
  ArrowRight,
  Pause,
  CheckCircle2,
  Upload,
  FileText,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "./api";
import PhotosView from "./components/PhotosView";
import PeopleView from "./components/PeopleView";
import MoviesView from "./components/MoviesView";
import DocumentsView from "./components/DocumentsView";
import PrivateVaultView from "./components/PrivateVaultView";
import SyncDrivesView from "./components/SyncDrivesView";

function formatCompact(n) {
  if (!n) return "0";
  if (n >= 1000) return n.toLocaleString();
  return String(n);
}

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 MB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function MiniStorageRing({ percent = 0, size = 46 }) {
  const stroke = 5;
  const r = (size - stroke) / 2;
  const circ = 2 * Math.PI * r;
  const pct = Math.min(100, Math.max(0, percent));
  const dash = (pct / 100) * circ;
  return (
    <div className="relative shrink-0 flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={stroke}
          className="text-slate-200 dark:text-slate-700"
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="#3B82F6"
          strokeWidth={stroke}
          strokeDasharray={`${dash} ${circ - dash}`}
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-[10px] font-bold">{Math.round(pct)}%</span>
    </div>
  );
}

function PublicSharePage({ token }) {
  const [data, setData] = useState(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [uploading, setUploading] = useState(false);

  const load = useCallback(
    async (pw = null) => {
      try {
        setError("");
        const res = await api.accessShare(token, pw);
        setData(res);
      } catch (err) {
        setError(err.message);
      }
    },
    [token]
  );

  useEffect(() => {
    load();
  }, [load]);

  const handleGuestUpload = async (e) => {
    const files = e.target.files;
    if (!files?.length) return;
    setUploading(true);
    try {
      for (const f of Array.from(files)) {
        await api.uploadToShare(token, f, password || null);
      }
      await load(password || null);
    } catch (err) {
      setError(err.message);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1020] text-[#F8FAFC] p-6 md:p-10">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl lv-btn-primary flex items-center justify-center shadow-glow">
            <ShieldCheck className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-base font-bold">LuminaVault Shared Link</h1>
            <p className="text-xs text-[#94A3B8]">{data?.title || "Loading..."}</p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs">
            {error}
          </div>
        )}

        {data?.locked ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              load(password);
            }}
            className="glass-card max-w-sm p-6 space-y-4"
          >
            <h2 className="text-sm font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4 text-[#3B82F6]" /> Password Protected
            </h2>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter share password..."
              className="w-full px-3 py-2 rounded-xl bg-[#0F172A] border border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
            />
            <button type="submit" className="w-full py-2.5 rounded-xl lv-btn-primary text-xs font-semibold">
              Unlock
            </button>
          </form>
        ) : data ? (
          <div className="space-y-6">
            {data.is_photo_request && (
              <label className="glass-card p-6 flex flex-col items-center justify-center gap-2 border-dashed border-[#3B82F6]/50 cursor-pointer hover:border-[#3B82F6]">
                <Upload className="w-7 h-7 text-[#3B82F6]" />
                <span className="text-sm font-semibold">
                  {uploading ? "Uploading..." : "Click to Upload Photos / Videos to This Request"}
                </span>
                <span className="text-xs text-[#94A3B8]">
                  {data.upload_count || 0} guest file(s) uploaded so far
                </span>
                <input type="file" multiple accept="image/*,video/*" onChange={handleGuestUpload} className="hidden" />
              </label>
            )}

            {data.items?.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                {data.items.map((item) => (
                  <a
                    key={item.id}
                    href={`${item.file_url}?web=1`}
                    target="_blank"
                    rel="noreferrer"
                    className="aspect-square rounded-2xl overflow-hidden bg-[#1E293B] border border-[#374151] hover:border-[#3B82F6]"
                  >
                    {item.thumb_url && (
                      <img src={item.thumb_url} alt={item.filename} className="w-full h-full object-cover" />
                    )}
                  </a>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export default function App() {
  // Check if visiting a public /share/<token> link
  const shareMatch = window.location.pathname.match(/^\/share\/([^/]+)/);
  if (shareMatch) {
    return <PublicSharePage token={decodeURIComponent(shareMatch[1])} />;
  }
  return <MainApp />;
}

function MainApp() {

  const [activeTab, setActiveTab] = useState("photos");
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem("lv_theme") !== "light");
  const [showTimelineGrouping, setShowTimelineGrouping] = useState(
    () => localStorage.getItem("lv_timeline_grouping") !== "0"
  );
  const [showMemories, setShowMemories] = useState(
    () => localStorage.getItem("lv_show_memories") !== "0"
  );

  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [semanticMode, setSemanticMode] = useState(true);
  const [previewUpload, setPreviewUpload] = useState(null);
  const [queueDismissed, setQueueDismissed] = useState(false);

  const [health, setHealth] = useState(null);
  const [drives, setDrives] = useState([]);
  const [profiles, setProfiles] = useState([]);
  const [activeProfileId, setActiveProfileId] = useState(1);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);

  const [serverOnline, setServerOnline] = useState(true);
  const [vaultToken, setVaultToken] = useState(null);
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [appLocked, setAppLocked] = useState(false);
  const [appPinInput, setAppPinInput] = useState("");
  const [appPinError, setAppPinError] = useState("");
  const [appUnlocking, setAppUnlocking] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [docScanTick, setDocScanTick] = useState(0);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrInfo, setQrInfo] = useState(null);
  const wasScanningRef = useRef(false);
  const prevSessionUploadedRef = useRef(0);
  const wasSyncActiveRef = useRef(false);
  const searchInputRef = useRef(null);

  useEffect(() => {
    api.getAppLockStatus()
      .then((res) => {
        const enabled = Boolean(res?.enabled);
        setAppLockEnabled(enabled);
        if (enabled && sessionStorage.getItem("lv_app_unlocked") !== "1") {
          setAppLocked(true);
        }
      })
      .catch(() => {});
  }, []);

  const handleUnlockApp = async (e) => {
    e?.preventDefault();
    if (!appPinInput.trim()) return;
    setAppUnlocking(true);
    setAppPinError("");
    try {
      await api.verifyAppLock(appPinInput.trim());
      sessionStorage.setItem("lv_app_unlocked", "1");
      setAppLocked(false);
      setAppPinInput("");
    } catch (err) {
      setAppPinError(err.message || "Incorrect PIN");
    } finally {
      setAppUnlocking(false);
    }
  };

  const showToast = useCallback((message, type = "info") => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ message, type, id: Date.now() });
    toastTimerRef.current = setTimeout(() => setToast(null), 4500);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add("dark");
      localStorage.setItem("lv_theme", "dark");
    } else {
      root.classList.remove("dark");
      localStorage.setItem("lv_theme", "light");
    }
  }, [darkMode]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery), 280);
    return () => clearTimeout(t);
  }, [searchQuery]);

  // Cmd+K / Ctrl+K shortcut to focus search
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (activeTab !== "photos" && activeTab !== "phone") {
          setActiveTab("photos");
        }
        setTimeout(() => searchInputRef.current?.focus(), 40);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeTab]);

  const loadDisplaySettings = useCallback(async () => {
    try {
      const [s, drvRes, profRes] = await Promise.all([
        api.getSettings(),
        api.drives(),
        api.listProfiles(),
      ]);
      const tl = s.show_timeline_grouping !== undefined ? Boolean(s.show_timeline_grouping) : true;
      const mem = s.show_memories !== undefined ? Boolean(s.show_memories) : true;
      setShowTimelineGrouping(tl);
      setShowMemories(mem);
      setDrives(drvRes.drives || []);
      setProfiles(profRes.profiles || []);
      localStorage.setItem("lv_timeline_grouping", tl ? "1" : "0");
      localStorage.setItem("lv_show_memories", mem ? "1" : "0");
    } catch {
      // ignore offline
    }
  }, []);

  const loadHealth = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
      setServerOnline(true);

      const uploadedNow = Number(h?.sync_session?.session_uploaded || 0);
      const syncActiveNow = Boolean(h?.sync_session?.active);

      if (syncActiveNow) setQueueDismissed(false);

      if (
        (wasSyncActiveRef.current && !syncActiveNow && uploadedNow > 0) ||
        (uploadedNow > prevSessionUploadedRef.current && uploadedNow - prevSessionUploadedRef.current >= 5)
      ) {
        prevSessionUploadedRef.current = uploadedNow;
        setRefreshTick((t) => t + 1);
      } else if (uploadedNow < prevSessionUploadedRef.current) {
        prevSessionUploadedRef.current = uploadedNow;
      }
      wasSyncActiveRef.current = syncActiveNow;

      const scanningNow = Boolean(h?.scanner?.scanning);
      if (wasScanningRef.current && !scanningNow && h?.scanner?.last_summary) {
        const sum = h.scanner.last_summary;
        if (sum.stopped) {
          showToast(
            `Scan stopped (${sum.checked.toLocaleString()} files checked; indexed items kept).`,
            "info"
          );
          setRefreshTick((t) => t + 1);
        } else if (sum.up_to_date) {
          showToast(
            `Scan complete! Everything is up to date (${sum.checked.toLocaleString()} files checked, 0 new).`,
            "success"
          );
        } else {
          showToast(
            `Scan complete! Added ${sum.new_media} new photos/videos and ${sum.new_movies} videos.`,
            "success"
          );
          setRefreshTick((t) => t + 1);
        }
      }
      wasScanningRef.current = scanningNow;
    } catch {
      setServerOnline(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadDisplaySettings();
    loadHealth();
    const timer = setInterval(loadHealth, 2500);
    return () => clearInterval(timer);
  }, [loadDisplaySettings, loadHealth]);

  const handleScanAll = async () => {
    if (activeTab === "documents") {
      setDocScanTick((t) => t + 1);
      return;
    }
    try {
      await api.scanAll();
      showToast("Quick incremental check started (skipping existing files)...", "info");
      setTimeout(loadHealth, 500);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const handleStopScan = async () => {
    try {
      await api.stopScan();
      showToast("Stopping scan safely...", "info");
      setTimeout(loadHealth, 400);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const handleOpenQr = async () => {
    try {
      const info = await api.qrInfo();
      setQrInfo(info);
      setQrModalOpen(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  };

  const handleStartServer = () => {
    window.location.href = "luminavault://start";
    showToast("Launching pythonw tray.py on Windows...", "info");
    setTimeout(loadHealth, 2500);
  };

  const handleSmartSearchJump = (query) => {
    setSemanticMode(true);
    setSearchQuery(query);
    setDebouncedQuery(query);
    setActiveTab("photos");
  };

  const clearSearch = () => {
    setSearchQuery("");
    setDebouncedQuery("");
  };

  const dynamicPhoneName =
    health?.phone?.name || health?.current_phone_folder || "My iPhone";

  const phoneSync = health?.phone_sync || {};
  const phoneRemaining = phoneSync.remaining;
  const phoneLive = Boolean(health?.phone?.live);
  const uploadActive = Boolean(health?.upload_activity?.active);
  const syncSession = health?.sync_session || {};
  const syncSessionActive = Boolean(syncSession.active);
  const syncSessionError = syncSession.last_error;
  const recentUploads = syncSession.recent_uploads || [];
  const activeFileSize = Number(syncSession.current_file_size || 0);
  const activeReceivedBytes = Number(syncSession.received_bytes || 0);
  const activeUploadPct =
    activeFileSize > 0 ? Math.min(100, Math.round((activeReceivedBytes / activeFileSize) * 100)) : 0;

  const isScanning = Boolean(health?.scanner?.scanning);
  const isStopping = Boolean(health?.scanner?.stopping);
  const allSafe = phoneSync.phone_total != null && phoneRemaining === 0 && phoneSync.phone_total > 0;

  const primaryDrive = drives.find((d) => d.mountpoint?.startsWith("D")) || drives[0];
  const driveUsedPct = primaryDrive?.used_percent || 0;
  const driveUsedGb = primaryDrive ? Math.max(0, (primaryDrive.total_gb - primaryDrive.free_gb)).toFixed(0) : "0";

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || { id: 1, name: "Owner", avatar_color: "#3B82F6" };

  const navItems = [
    { id: "photos", label: "Photos & Videos", icon: ImageIcon, count: health?.counts?.media },
    { id: "phone", label: dynamicPhoneName, icon: Smartphone, dot: phoneLive },
    { id: "people", label: "People", icon: Users },
    { id: "watch", label: "Watch", icon: Film },
    { id: "documents", label: "Documents", icon: FileText, count: health?.counts?.documents },
    { id: "private", label: "Private Vault", icon: Lock },
    { id: "sync", label: "Settings", icon: Settings },
  ];

  const statusPillLabel = syncSessionError
    ? "Sync Error"
    : syncSessionActive && syncSession.stage === "uploading" && activeFileSize > 0
    ? `Syncing... ${activeUploadPct}%`
    : syncSessionActive
    ? "Syncing..."
    : uploadActive
    ? `Uploading #${health.upload_activity.session_count}`
    : allSafe
    ? "100% Backed Up"
    : phoneRemaining != null && phoneRemaining > 0
    ? `${phoneRemaining.toLocaleString()} Remaining`
    : "Ready to Sync";

  const showBottomQueue =
    !queueDismissed &&
    (syncSessionActive || uploadActive || (recentUploads.length > 0 && activeTab === "photos"));

  return (
    <div className="h-screen overflow-hidden flex bg-[#F8FAFC] dark:bg-[#0B1020] text-[#0F172A] dark:text-[#F8FAFC]">
      {/* FIXED Left Sidebar */}
      <aside className="w-20 lg:w-64 h-screen shrink-0 border-r border-slate-200 dark:border-[#374151]/70 bg-white dark:bg-[#0F172A] flex flex-col justify-between p-3.5 lg:p-4 overflow-y-auto">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl lv-btn-primary flex items-center justify-center text-white shadow-glow shrink-0">
                <CloudUpload className="w-5 h-5" />
              </div>
              <span className="hidden lg:inline text-base font-bold tracking-tight truncate">
                LuminaVault
              </span>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map(({ id, label, icon: Icon, count, dot }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${
                    active
                      ? "bg-blue-50 text-[#2563EB] dark:bg-[#1E293B] dark:text-[#F8FAFC] shadow-sm border border-blue-200/70 dark:border-[#3B82F6]/35"
                      : "text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#1E293B]/60 hover:text-slate-900 dark:hover:text-[#F8FAFC]"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? "text-[#3B82F6]" : ""
                      }`}
                    />
                    <span className="hidden lg:inline truncate font-medium">{label}</span>
                  </span>
                  {count !== undefined && (
                    <span className="hidden lg:inline text-[11px] text-[#94A3B8] shrink-0">
                      ({formatCompact(count)})
                    </span>
                  )}
                  {dot !== undefined && (
                    <span
                      className={`hidden lg:inline-block w-2 h-2 rounded-full shrink-0 ${
                        dot ? "bg-[#10B981]" : "bg-slate-500"
                      }`}
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Bottom Sidebar Status & Storage Cards */}
        <div className="hidden lg:block space-y-2.5 pt-4">
          <button
            onClick={() => setActiveTab("phone")}
            className="w-full text-left p-3 rounded-2xl bg-slate-100/90 dark:bg-[#1E293B]/85 border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]/50 transition-colors flex items-center gap-2.5"
          >
            <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
              serverOnline ? "bg-[#10B981]/15 text-[#10B981]" : "bg-[#EF4444]/15 text-[#EF4444]"
            }`}>
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold truncate">
                {!serverOnline
                  ? "PC Server Offline"
                  : allSafe
                  ? "Everything is up to date"
                  : phoneRemaining > 0
                  ? `${phoneRemaining.toLocaleString()} items pending`
                  : `${health?.hostname || "Windows PC"} Online`}
              </p>
              <p className="text-[10px] text-[#94A3B8] truncate">
                {syncSessionActive ? "Syncing now..." : "Last check: just now"}
              </p>
            </div>
          </button>

          {!serverOnline && (
            <button
              onClick={handleStartServer}
              className="w-full py-2 rounded-xl bg-[#10B981] hover:brightness-110 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Power className="w-3.5 h-3.5" /> Start tray.py
            </button>
          )}

          {primaryDrive && (
            <div className="p-3 rounded-2xl bg-slate-100/90 dark:bg-[#1E293B]/85 border border-slate-200 dark:border-[#374151] flex items-center gap-3">
              <MiniStorageRing percent={driveUsedPct} />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-semibold">PC Drive ({primaryDrive.mountpoint})</p>
                <p className="text-[10px] text-[#94A3B8]">
                  {driveUsedGb} GB of {Math.round(primaryDrive.total_gb)} GB
                </p>
                <button
                  onClick={() => setActiveTab("sync")}
                  className="text-[10px] font-semibold text-[#3B82F6] hover:underline mt-0.5"
                >
                  Manage Drives →
                </button>
              </div>
            </div>
          )}
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-hidden">
        {!serverOnline && (
          <div className="bg-[#EF4444] text-white px-5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
            <span className="flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4" />
              LuminaVault PC Backend (`tray.py`) is currently offline.
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleStartServer}
                className="px-3.5 py-1 rounded-lg bg-white text-[#EF4444] font-semibold flex items-center gap-1.5"
              >
                <Power className="w-3.5 h-3.5" /> Start PC App
              </button>
              <button onClick={loadHealth} className="px-3 py-1 rounded-lg bg-black/20 text-white font-medium">
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Top Header */}
        <header className="shrink-0 z-30 bg-[#F8FAFC]/90 dark:bg-[#0B1020]/90 backdrop-blur-xl border-b border-slate-200 dark:border-[#374151]/70">
          <div className="px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            {/* Search Input with ⌘K */}
            <div className="flex-1 min-w-[220px] max-w-xl">
              {activeTab === "photos" || activeTab === "phone" ? (
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") clearSearch();
                    }}
                    placeholder={
                      semanticMode
                        ? "Search photos, places, or describe a memory..."
                        : "Search by filename, folder, or camera..."
                    }
                    className="w-full pl-10 pr-28 py-2 rounded-xl text-xs bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] outline-none focus:border-[#3B82F6] transition-colors"
                  />
                  <div className="absolute right-2 flex items-center gap-1">
                    {searchQuery && (
                      <button
                        onClick={clearSearch}
                        className="p-1 rounded-md text-[#94A3B8] hover:text-white"
                        title="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => setSemanticMode((m) => !m)}
                      title="Toggle AI Semantic Search"
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-semibold flex items-center gap-1 ${
                        semanticMode
                          ? "bg-[#3B82F6]/15 text-[#3B82F6]"
                          : "bg-slate-200 dark:bg-[#334155] text-[#94A3B8]"
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      {semanticMode ? "AI" : "Text"}
                    </button>
                    <span className="hidden sm:inline px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-[10px] text-[#94A3B8] font-mono">
                      ⌘K
                    </span>
                  </div>
                </div>
              ) : (
                <h2 className="text-sm font-semibold tracking-tight">
                  {navItems.find((n) => n.id === activeTab)?.label}
                </h2>
              )}
            </div>

            {/* Right Controls */}
            <div className="flex items-center gap-2">
              {serverOnline && (
                <button
                  onClick={() => setActiveTab("phone")}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    syncSessionError
                      ? "border-[#EF4444]/40 bg-[#EF4444]/10 text-[#EF4444]"
                      : syncSessionActive || uploadActive
                      ? "border-[#06B6D4]/40 bg-[#06B6D4]/10 text-[#06B6D4]"
                      : allSafe
                      ? "border-[#10B981]/35 bg-[#10B981]/10 text-[#10B981]"
                      : "border-slate-200 dark:border-[#374151] bg-white dark:bg-[#1E293B] text-slate-600 dark:text-[#F8FAFC]"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      syncSessionError
                        ? "bg-[#EF4444]"
                        : syncSessionActive || uploadActive
                        ? "bg-[#06B6D4] animate-pulse"
                        : allSafe
                        ? "bg-[#10B981]"
                        : "bg-[#F59E0B]"
                    }`}
                  />
                  <span>{statusPillLabel}</span>
                </button>
              )}

              {isScanning ? (
                <button
                  onClick={handleStopScan}
                  disabled={isStopping}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#EF4444] text-white"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{isStopping ? "Stopping..." : `Stop (${formatCompact(health.scanner.scanned_files)})`}</span>
                </button>
              ) : (
                <button
                  onClick={handleScanAll}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
                >
                  <ScanLine className="w-3.5 h-3.5 text-[#3B82F6]" />
                  <span className="hidden sm:inline">Scan</span>
                </button>
              )}

              <button
                onClick={handleOpenQr}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
                title="Pair iPhone via QR Code"
              >
                <Link2 className="w-3.5 h-3.5 text-[#94A3B8]" />
                <span className="hidden sm:inline">Pair</span>
              </button>

              {appLockEnabled && (
                <button
                  onClick={() => {
                    sessionStorage.removeItem("lv_app_unlocked");
                    setAppLocked(true);
                  }}
                  className="p-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
                  title="Lock App"
                >
                  <Lock className="w-4 h-4 text-[#3B82F6]" />
                </button>
              )}

              <button
                onClick={() => setActiveTab("sync")}
                className="p-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
                title="Settings"
              >
                <Settings className="w-4 h-4 text-[#94A3B8]" />
              </button>

              <button
                onClick={() => setDarkMode((d) => !d)}
                className="p-2 rounded-xl bg-white dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] transition-colors"
                title="Toggle Dark / Light Mode"
              >
                {darkMode ? (
                  <Sun className="w-4 h-4 text-[#F8FAFC]" />
                ) : (
                  <Moon className="w-4 h-4 text-[#0F172A]" />
                )}
              </button>

              {/* Family Profile Switcher */}
              <div className="relative">
                <button
                  onClick={() => setProfileMenuOpen((v) => !v)}
                  className="w-8 h-8 rounded-full flex items-center justify-center text-white text-xs font-bold border-2 border-white/20 shadow-sm"
                  style={{ backgroundColor: activeProfile.avatar_color || "#3B82F6" }}
                  title={`Profile: ${activeProfile.name}`}
                >
                  {(activeProfile.name || "O").charAt(0).toUpperCase()}
                </button>
                {profileMenuOpen && (
                  <div className="absolute right-0 mt-2 w-44 glass-card p-1.5 z-50 space-y-1">
                    <p className="px-2.5 py-1 text-[10px] font-semibold uppercase text-[#94A3B8]">
                      Active Profile
                    </p>
                    {profiles.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setActiveProfileId(p.id);
                          setProfileMenuOpen(false);
                          setRefreshTick((t) => t + 1);
                          showToast(`Switched to ${p.name}`, "info");
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-lg text-xs text-left flex items-center justify-between ${
                          p.id === activeProfileId
                            ? "bg-[#3B82F6]/15 text-[#3B82F6] font-semibold"
                            : "hover:bg-slate-100 dark:hover:bg-[#334155]/50"
                        }`}
                      >
                        <span className="truncate">{p.name}</span>
                        {p.id === activeProfileId && <CheckCircle2 className="w-3.5 h-3.5" />}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </header>

        {/* Scrollable Workspace */}
        <main className="flex-1 overflow-y-auto px-6 lg:px-8 py-6">
          <div className="max-w-[1650px] mx-auto">
            {(activeTab === "photos" || activeTab === "phone") && (
              <PhotosView
                key={activeTab === "phone" ? "phone" : "photos"}
                searchQuery={debouncedQuery}
                semanticMode={semanticMode}
                refreshTick={refreshTick}
                onToast={showToast}
                currentPhoneOnly={activeTab === "phone"}
                health={health}
                activeProfileId={activeProfileId}
                showTimelineGrouping={showTimelineGrouping}
                showMemories={showMemories}
                onScanTrigger={handleScanAll}
                onMediaChanged={() => {
                  loadHealth();
                  setRefreshTick((t) => t + 1);
                }}
              />
            )}
            {activeTab === "people" && (
              <PeopleView
                onToast={showToast}
                onSearchSmart={handleSmartSearchJump}
                refreshTick={refreshTick}
              />
            )}
            {activeTab === "watch" && (
              <MoviesView
                onToast={showToast}
                refreshTick={refreshTick}
                activeProfileId={activeProfileId}
              />
            )}
            {activeTab === "documents" && (
              <DocumentsView
                onToast={showToast}
                refreshTick={refreshTick}
                scanTriggerTick={docScanTick}
                onDocumentsChanged={() => {
                  loadHealth();
                  setRefreshTick((t) => t + 1);
                }}
              />
            )}
            {activeTab === "private" && (
              <PrivateVaultView
                vaultToken={vaultToken}
                setVaultToken={setVaultToken}
                onToast={showToast}
                onVaultChanged={() => {
                  loadHealth();
                  setRefreshTick((t) => t + 1);
                }}
              />
            )}
            {activeTab === "sync" && (
              <SyncDrivesView
                onToast={showToast}
                onRefreshAll={() => {
                  loadHealth();
                  loadDisplaySettings();
                  setRefreshTick((t) => t + 1);
                }}
                onDisplaySettingsChanged={(tl, mem) => {
                  setShowTimelineGrouping(tl);
                  setShowMemories(mem);
                  localStorage.setItem("lv_timeline_grouping", tl ? "1" : "0");
                  localStorage.setItem("lv_show_memories", mem ? "1" : "0");
                }}
                onAppLockChanged={(enabled) => setAppLockEnabled(enabled)}
              />
            )}
          </div>
        </main>

        {/* Persistent Bottom Upload Queue Bar */}
        {showBottomQueue && (
          <div className="shrink-0 px-6 lg:px-8 py-2.5 bg-white dark:bg-[#0F172A] border-t border-slate-200 dark:border-[#374151]/80 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center shrink-0">
                <CloudUpload className="w-4 h-4" />
              </div>
              <div>
                <p className="text-xs font-semibold">Upload Queue</p>
                <p className="text-[11px] text-[#94A3B8]">
                  {phoneRemaining != null && phoneRemaining > 0
                    ? `${phoneRemaining.toLocaleString()} item(s) remaining`
                    : syncSessionActive
                    ? `Uploading • ${activeUploadPct}%`
                    : `${recentUploads.length} recently synced`}
                </p>
              </div>
            </div>

            {syncSessionActive && activeFileSize > 0 ? (
              <div className="flex-1 min-w-[220px] max-w-md space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-medium truncate">{syncSession.last_filename || "Uploading..."}</span>
                  <span className="text-[#94A3B8] font-mono">
                    {formatBytes(activeReceivedBytes)} / {formatBytes(activeFileSize)}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-[#1E293B] overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${activeUploadPct}%`,
                      background: "var(--gradient-backup)",
                    }}
                  />
                </div>
              </div>
            ) : recentUploads[0] ? (
              <button
                onClick={() => setPreviewUpload(recentUploads[0])}
                className="flex-1 min-w-[200px] max-w-md flex items-center gap-2.5 text-left hover:opacity-90"
              >
                {recentUploads[0].thumb_url && (
                  <img
                    src={recentUploads[0].thumb_url}
                    alt={recentUploads[0].filename}
                    className="w-9 h-9 rounded-lg object-cover shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium truncate">{recentUploads[0].filename}</p>
                  <p className="text-[10px] text-[#10B981]">
                    Synced • {formatBytes(recentUploads[0].file_size)}
                  </p>
                </div>
              </button>
            ) : null}

            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveTab("phone")}
                className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] text-xs font-medium hover:border-[#3B82F6]"
              >
                View All <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setQueueDismissed(true)}
                className="p-1.5 rounded-xl bg-slate-100 dark:bg-[#1E293B] border border-slate-200 dark:border-[#374151] text-[#94A3B8] hover:text-white"
                title="Hide Queue Bar"
              >
                {syncSessionActive ? <Pause className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* App-Wide PIN Lock Screen */}
      {appLocked && (
        <div className="fixed inset-0 z-[200] bg-slate-950/95 backdrop-blur-2xl flex items-center justify-center p-4">
          <form onSubmit={handleUnlockApp} className="glass-card w-full max-w-sm p-7 space-y-5 text-center border border-[#3B82F6]/30 shadow-2xl">
            <div className="w-14 h-14 rounded-2xl lv-btn-primary mx-auto flex items-center justify-center shadow-glow">
              <Lock className="w-7 h-7 text-white" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-white">LuminaVault is Locked</h2>
              <p className="text-xs text-[#94A3B8]">Enter your App PIN to access your library.</p>
            </div>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              value={appPinInput}
              onChange={(e) => setAppPinInput(e.target.value)}
              placeholder="Enter 4-8 digit PIN"
              className="w-full px-4 py-3 rounded-xl bg-[#0F172A] border border-[#374151] focus:border-[#3B82F6] outline-none text-center text-lg tracking-[0.35em] text-white"
            />
            {appPinError && <p className="text-xs text-[#EF4444] font-medium">{appPinError}</p>}
            <button
              type="submit"
              disabled={appUnlocking || !appPinInput.trim()}
              className="w-full py-3 rounded-xl lv-btn-primary text-sm font-semibold disabled:opacity-50"
            >
              {appUnlocking ? "Verifying..." : "Unlock LuminaVault"}
            </button>
          </form>
        </div>
      )}

      {/* Quick Preview Modal */}
      {previewUpload && (
        <div
          onClick={() => setPreviewUpload(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-3xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold truncate">
                {previewUpload.filename} ({formatBytes(previewUpload.file_size)})
              </span>
              <button onClick={() => setPreviewUpload(null)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewUpload.media_type === "video" ? (
              <video
                src={previewUpload.file_url}
                controls
                autoPlay
                className="w-full max-h-[75vh] rounded-xl bg-black"
              />
            ) : (
              <img
                src={`${previewUpload.file_url}?web=1`}
                alt={previewUpload.filename}
                className="w-full max-h-[75vh] object-contain rounded-xl"
              />
            )}
          </div>
        </div>
      )}

      {qrModalOpen && qrInfo && (
        <div
          onClick={() => setQrModalOpen(false)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-sm p-6 text-center space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#3B82F6]" /> Scan with iPhone
              </h3>
              <button onClick={() => setQrModalOpen(false)} className="text-[#94A3B8] hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-white rounded-2xl inline-block mx-auto shadow-md">
              <QRCodeSVG value={qrInfo.qr_url} size={200} level="M" />
            </div>

            <p className="text-xs text-[#94A3B8] leading-relaxed">
              Scan this QR code with your iPhone Camera or inside the LuminaVault iOS app to auto-save your Tailscale PC URL, Drive, Folder, and Security Key.
            </p>
            <p className="text-[11px] font-mono text-[#3B82F6] break-all">{qrInfo.pc_url}</p>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-16 right-5 z-50 px-4 py-3 rounded-2xl text-xs font-medium shadow-xl border backdrop-blur-xl ${
            toast.type === "error"
              ? "bg-rose-950/95 border-[#EF4444]/40 text-rose-200"
              : toast.type === "success"
              ? "bg-emerald-950/95 border-[#10B981]/40 text-emerald-200"
              : "bg-[#0F172A]/95 border-[#3B82F6]/40 text-[#F8FAFC]"
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}