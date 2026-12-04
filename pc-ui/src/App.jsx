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
  RefreshCw,
  ShieldCheck,
  Smartphone,
  QrCode,
  Power,
  CheckCircle2,
  AlertCircle,
  X,
  Users,
  Square,
  CloudUpload,
  ChevronDown,
  ChevronUp,
  Play,
  Link2,
  ScanLine,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "./api";
import PhotosView from "./components/PhotosView";
import PeopleView from "./components/PeopleView";
import MoviesView from "./components/MoviesView";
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
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function App() {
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
  const [syncPanelExpanded, setSyncPanelExpanded] = useState(false);
  const [previewUpload, setPreviewUpload] = useState(null);

  const [health, setHealth] = useState(null);
  const [serverOnline, setServerOnline] = useState(true);
  const [vaultToken, setVaultToken] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [toast, setToast] = useState(null);
  const toastTimerRef = useRef(null);

  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrInfo, setQrInfo] = useState(null);
  const wasScanningRef = useRef(false);
  const prevSessionUploadedRef = useRef(0);
  const wasSyncActiveRef = useRef(false);
  const searchInputRef = useRef(null);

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

  const loadDisplaySettings = useCallback(async () => {
    try {
      const s = await api.getSettings();
      const tl = s.show_timeline_grouping !== undefined ? Boolean(s.show_timeline_grouping) : true;
      const mem = s.show_memories !== undefined ? Boolean(s.show_memories) : true;
      setShowTimelineGrouping(tl);
      setShowMemories(mem);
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

  // Dynamic phone name (pulled from connected device / folder instead of hardcoded)
  const dynamicPhoneName =
    health?.phone?.name || health?.current_phone_folder || "My iPhone";

  const phoneSync = health?.phone_sync || {};
  const totalBackedUp = phoneSync.total_backed_up ?? phoneSync.synced_count ?? 0;
  const phoneRemaining = phoneSync.remaining;
  const phoneAiDone = health?.counts?.current_phone_ai_done || 0;

  const navItems = [
    { id: "photos", label: "Photos & Videos", icon: ImageIcon, count: health?.counts?.media },
    { id: "phone", label: dynamicPhoneName, icon: Smartphone },
    { id: "people", label: "People", icon: Users },
    { id: "movies", label: "Watch", icon: Film },
    { id: "private", label: "Private Vault", icon: Lock },
    { id: "sync", label: "Drives & Sync", icon: HardDrive },
  ];

  const isScanning = Boolean(health?.scanner?.scanning);
  const isStopping = Boolean(health?.scanner?.stopping);
  const isAiRunning = Boolean(health?.ai?.running);
  const aiPending = health?.ai?.pending_queue || 0;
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

  const allSafe = phoneSync.phone_total != null && phoneRemaining === 0 && phoneSync.phone_total > 0;

  const statusPillLabel = syncSessionError
    ? "Sync Error"
    : syncSessionActive && syncSession.stage === "uploading" && activeFileSize > 0
    ? `${activeUploadPct}% Uploading`
    : syncSessionActive
    ? "Syncing..."
    : uploadActive
    ? `Uploading #${health.upload_activity.session_count}`
    : isAiRunning
    ? `AI ${health.ai.processed}/${health.ai.total}`
    : allSafe
    ? "100% Backed Up"
    : phoneRemaining != null && phoneRemaining > 0
    ? `${phoneRemaining.toLocaleString()} Remaining`
    : "Ready to Sync";

  return (
    <div className="h-screen overflow-hidden flex bg-slate-50 dark:bg-[#0b0f17] text-slate-900 dark:text-slate-100">
      {/* FIXED Left Sidebar */}
      <aside className="w-20 lg:w-60 h-screen shrink-0 border-r border-slate-200/80 dark:border-slate-800/70 bg-white dark:bg-[#0d111a] flex flex-col justify-between p-3 lg:p-4 overflow-y-auto">
        <div className="space-y-6">
          <div className="flex items-center justify-between px-2 pt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 via-indigo-600 to-cyan-500 flex items-center justify-center text-white shadow-glow shrink-0">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <span className="hidden lg:inline text-sm font-bold tracking-tight truncate">
                LuminaVault
              </span>
            </div>
            {phoneLive && (
              <span
                title={`${dynamicPhoneName} Connected`}
                className="hidden lg:inline-block w-2 h-2 rounded-full bg-emerald-500 shrink-0"
              />
            )}
          </div>

          <nav className="space-y-1">
            {navItems.map(({ id, label, icon: Icon, count }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  onClick={() => setActiveTab(id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-medium transition-all ${
                    active
                      ? "bg-indigo-50 text-indigo-700 dark:bg-slate-800/90 dark:text-white shadow-sm"
                      : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/45 hover:text-slate-900 dark:hover:text-slate-200"
                  }`}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? "text-indigo-600 dark:text-indigo-400" : ""
                      }`}
                    />
                    <span className="hidden lg:inline truncate">{label}</span>
                  </span>
                  {count !== undefined && (
                    <span
                      className={`hidden lg:inline text-[11px] font-normal shrink-0 ${
                        active ? "text-indigo-600/80 dark:text-slate-400" : "text-slate-400 dark:text-slate-500"
                      }`}
                    >
                      ({formatCompact(count)})
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Clean Bottom Host Status Pill */}
        <div className="hidden lg:block pt-4">
          <div className="p-3 rounded-2xl bg-slate-100 dark:bg-[#131926] border border-slate-200/80 dark:border-slate-800/80 space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  serverOnline ? "bg-emerald-500" : "bg-rose-500"
                }`}
              />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium truncate">
                  {health?.hostname || "Windows PC"}{" "}
                  <span className={serverOnline ? "text-emerald-500" : "text-rose-500"}>
                    • {serverOnline ? "Online" : "Offline"}
                  </span>
                </p>
                {health?.data_dir && (
                  <p className="text-[10px] text-slate-400 font-mono truncate" title={health.data_dir}>
                    {health.data_dir}
                  </p>
                )}
              </div>
            </div>

            {!serverOnline && (
              <button
                onClick={handleStartServer}
                className="w-full mt-1 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5"
              >
                <Power className="w-3 h-3" /> Start tray.py
              </button>
            )}
          </div>
        </div>
      </aside>

      {/* Scrollable Right Content Column */}
      <div className="flex-1 flex flex-col min-w-0 h-screen overflow-y-auto">
        {!serverOnline && (
          <div className="bg-rose-600 text-white px-5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shrink-0">
            <span className="flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4" />
              LuminaVault PC Backend (`tray.py`) is currently offline.
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={handleStartServer}
                className="px-3.5 py-1 rounded-lg bg-white text-rose-700 font-semibold flex items-center gap-1.5 hover:bg-rose-50"
              >
                <Power className="w-3.5 h-3.5" /> Start PC App
              </button>
              <button
                onClick={loadHealth}
                className="px-3 py-1 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-medium"
              >
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Top Header */}
        <header className="sticky top-0 z-30 bg-slate-50/90 dark:bg-[#0b0f17]/90 backdrop-blur-xl border-b border-slate-200/70 dark:border-slate-800/70">
          <div className="px-5 lg:px-7 py-3 flex flex-wrap items-center justify-between gap-3">
            {/* Left: Integrated Sleek Search Bar */}
            <div className="flex-1 min-w-[220px] max-w-xl">
              {activeTab === "photos" || activeTab === "phone" ? (
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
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
                    className="w-full pl-10 pr-24 py-2 rounded-xl text-xs bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800/90 outline-none focus:border-indigo-500 transition-colors"
                  />
                  <div className="absolute right-2 flex items-center gap-1">
                    {searchQuery && (
                      <button
                        onClick={clearSearch}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-200"
                        title="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={() => setSemanticMode((m) => !m)}
                      title="Toggle AI Semantic Search"
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition-colors ${
                        semanticMode
                          ? "bg-indigo-500/15 text-indigo-400"
                          : "bg-slate-200 dark:bg-slate-800 text-slate-400"
                      }`}
                    >
                      <Sparkles className="w-3 h-3" />
                      {semanticMode ? "AI" : "Text"}
                    </button>
                  </div>
                </div>
              ) : (
                <h2 className="text-sm font-semibold tracking-tight">
                  {navItems.find((n) => n.id === activeTab)?.label}
                </h2>
              )}
            </div>

            {/* Right: Cohesive Status Pill + Pair + Scan + Theme */}
            <div className="flex items-center gap-2">
              {serverOnline && (
                <button
                  onClick={() => setSyncPanelExpanded((v) => !v)}
                  className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                    syncSessionError
                      ? "border-rose-500/35 bg-rose-500/10 text-rose-400"
                      : syncSessionActive || uploadActive
                      ? "border-cyan-500/35 bg-cyan-500/10 text-cyan-400"
                      : allSafe
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400"
                      : "border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131926] text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      syncSessionError
                        ? "bg-rose-500"
                        : syncSessionActive || uploadActive
                        ? "bg-cyan-400 animate-pulse"
                        : allSafe
                        ? "bg-emerald-500"
                        : "bg-amber-400"
                    }`}
                  />
                  <span>{statusPillLabel}</span>
                  {syncPanelExpanded ? (
                    <ChevronUp className="w-3.5 h-3.5 opacity-60" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 opacity-60" />
                  )}
                </button>
              )}

              <button
                onClick={handleOpenQr}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-slate-700 dark:text-slate-200 transition-colors"
                title="Pair iPhone via QR Code"
              >
                <Link2 className="w-3.5 h-3.5 text-slate-400" />
                <span className="hidden sm:inline">Pair</span>
              </button>

              {isScanning ? (
                <button
                  onClick={handleStopScan}
                  disabled={isStopping}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white transition-colors"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{isStopping ? "Stopping..." : `Stop (${formatCompact(health.scanner.scanned_files)})`}</span>
                </button>
              ) : (
                <button
                  onClick={handleScanAll}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-slate-700 dark:text-slate-200 transition-colors"
                >
                  <ScanLine className="w-3.5 h-3.5 text-slate-400" />
                  <span className="hidden sm:inline">Scan</span>
                </button>
              )}

              <button
                onClick={() => setDarkMode((d) => !d)}
                className="p-2 rounded-xl bg-white dark:bg-[#131926] border border-slate-200 dark:border-slate-800 hover:border-indigo-500 transition-colors"
                title="Toggle Dark / Light Mode"
              >
                {darkMode ? (
                  <Sun className="w-4 h-4 text-slate-300" />
                ) : (
                  <Moon className="w-4 h-4 text-slate-700" />
                )}
              </button>
            </div>
          </div>

          {/* Expandable Sync Drawer */}
          {serverOnline && syncPanelExpanded && (
            <div className="px-5 lg:px-7 py-3 border-t border-slate-200/60 dark:border-slate-800/60 bg-slate-100/70 dark:bg-[#101622] space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 text-emerald-500 font-semibold">
                    {totalBackedUp.toLocaleString()} backed up
                  </span>
                  {phoneRemaining != null && (
                    <span
                      className={`px-2.5 py-1 rounded-lg font-semibold ${
                        phoneRemaining > 0
                          ? "bg-amber-500/15 text-amber-400"
                          : "bg-emerald-500/15 text-emerald-500"
                      }`}
                    >
                      {phoneRemaining.toLocaleString()} remaining
                    </span>
                  )}
                  <span className="px-2.5 py-1 rounded-lg bg-indigo-500/15 text-indigo-400 font-semibold">
                    {phoneAiDone.toLocaleString()} AI indexed
                  </span>
                  {aiPending > 0 && !isAiRunning && (
                    <button
                      onClick={async () => {
                        await api.runAi(100, true);
                        showToast("AI indexing started in background", "info");
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold"
                    >
                      Run AI ({formatCompact(aiPending)})
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      setActiveTab("phone");
                      setSyncPanelExpanded(false);
                    }}
                    className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold"
                  >
                    Open {dynamicPhoneName}
                  </button>
                  <button
                    onClick={() => setSyncPanelExpanded(false)}
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px]"
                  >
                    Close
                  </button>
                </div>
              </div>

              {syncSessionActive && activeFileSize > 0 && (
                <div className="space-y-1.5 p-2.5 rounded-xl bg-white/70 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cyan-500 dark:text-cyan-400 font-semibold">
                    <span className="truncate">
                      {syncSession.last_filename || "Uploading..."} — {formatBytes(activeFileSize)}
                    </span>
                    <span className="font-mono">
                      {formatBytes(activeReceivedBytes)} / {formatBytes(activeFileSize)} ({activeUploadPct}%)
                    </span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200 dark:bg-slate-900 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-indigo-500 via-cyan-400 to-emerald-400 transition-all duration-300"
                      style={{ width: `${activeUploadPct}%` }}
                    />
                  </div>
                </div>
              )}

              {recentUploads.length > 0 && (
                <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                  <span className="text-[11px] text-slate-500 shrink-0">Just Received:</span>
                  {recentUploads.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => setPreviewUpload(item)}
                      className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-indigo-500 shrink-0 text-left"
                    >
                      {item.thumb_url && (
                        <img
                          src={item.thumb_url}
                          alt={item.filename}
                          className="w-8 h-8 rounded-lg object-cover"
                        />
                      )}
                      <div className="max-w-[140px]">
                        <p className="text-[11px] font-semibold truncate">{item.filename}</p>
                        <p className="text-[10px] text-slate-400 flex items-center gap-1">
                          {item.media_type === "video" && <Play className="w-2.5 h-2.5 fill-current text-cyan-400" />}
                          {formatBytes(item.file_size)}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </header>

        <main className="flex-1 p-5 lg:p-7 max-w-[1650px] w-full mx-auto">
          {(activeTab === "photos" || activeTab === "phone") && (
            <PhotosView
              key={activeTab === "phone" ? "phone" : "photos"}
              searchQuery={debouncedQuery}
              semanticMode={semanticMode}
              refreshTick={refreshTick}
              onToast={showToast}
              currentPhoneOnly={activeTab === "phone"}
              health={health}
              showTimelineGrouping={showTimelineGrouping}
              showMemories={showMemories}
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
          {activeTab === "movies" && (
            <MoviesView onToast={showToast} refreshTick={refreshTick} />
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
            />
          )}
        </main>
      </div>

      {/* Quick Preview Modal for Newly Received Video/Photo */}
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
              <button onClick={() => setPreviewUpload(null)} className="text-slate-400 hover:text-white">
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
                <QrCode className="w-4 h-4 text-indigo-500" /> Scan with iPhone
              </h3>
              <button onClick={() => setQrModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-white rounded-2xl inline-block mx-auto shadow-md">
              <QRCodeSVG value={qrInfo.qr_url} size={200} level="M" />
            </div>

            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Scan this QR code with your iPhone Camera or inside the LuminaVault iOS app to auto-save your Tailscale PC URL, Drive, Folder, and Security Key.
            </p>
            <p className="text-[11px] font-mono text-indigo-400 break-all">{qrInfo.pc_url}</p>
          </div>
        </div>
      )}

      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-3 rounded-2xl text-xs font-medium shadow-xl border backdrop-blur-xl ${
            toast.type === "error"
              ? "bg-rose-950/90 border-rose-500/40 text-rose-200"
              : toast.type === "success"
              ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
              : "bg-slate-900/90 border-indigo-500/40 text-slate-100"
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}