import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  HardDrive,
  FolderPlus,
  FolderOpen,
  Trash2,
  RefreshCw,
  Cpu,
  Play,
  Pause,
  Users,
  Lock,
  Smartphone,
  Bell,
  Film,
  ArrowUp,
  ChevronRight,
  X,
  Check,
  QrCode,
  ShieldCheck,
  ShieldOff,
  Wifi,
  Plus,
  CopyCheck,
  KeyRound,
  Power,
  BarChart3,
  Calendar,
  Sparkles,
  AlertTriangle,
} from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "../api";

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(i >= 3 ? 2 : 1)} ${units[i]}`;
}

const RESERVED_WIN_NAMES = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

function validateFolderName(raw) {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "Folder name cannot be empty.";
  if (trimmed.length > 64) return "Folder name must be 64 characters or less.";
  if (/[<>:"/\\|?*\x00-\x1f]/.test(trimmed)) {
    return 'Cannot contain < > : " / \\ | ? * characters.';
  }
  if (trimmed.endsWith(".")) return "Folder name cannot end with a period.";
  if (RESERVED_WIN_NAMES.has(trimmed.toUpperCase())) {
    return `"${trimmed}" is a reserved Windows folder name.`;
  }
  return null;
}

function DonutChart({ segments, centerValue, centerLabel, size = 116 }) {
  const strokeWidth = 13;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value || 0), 0);

  let cumulativeOffset = 0;

  return (
    <div className="relative shrink-0 flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-slate-200 dark:text-slate-800/80"
        />
        {total > 0 &&
          segments.map((seg, idx) => {
            const val = Math.max(0, seg.value || 0);
            if (val <= 0) return null;
            const segLen = (val / total) * circumference;
            const dashArray = `${segLen} ${circumference - segLen}`;
            const dashOffset = -cumulativeOffset;
            cumulativeOffset += segLen;
            return (
              <circle
                key={idx}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={strokeWidth}
                strokeDasharray={dashArray}
                strokeDashoffset={dashOffset}
                strokeLinecap="butt"
                className="transition-all duration-500"
              />
            );
          })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-2">
        <span className="text-xs font-bold leading-tight truncate max-w-full">{centerValue}</span>
        <span className="text-[10px] text-slate-500 dark:text-slate-400 leading-tight">{centerLabel}</span>
      </div>
    </div>
  );
}

export default function SyncDrivesView({ onToast, onRefreshAll, onDisplaySettingsChanged }) {
  const [drives, setDrives] = useState([]);
  const [folders, setFolders] = useState([]);
  const [excludedFolders, setExcludedFolders] = useState([]);
  const [aiStatus, setAiStatus] = useState({});
  const [syncStats, setSyncStats] = useState({ total_synced: 0, by_device: [], recent: [] });
  const [libraryStats, setLibraryStats] = useState(null);
  const [qrInfo, setQrInfo] = useState(null);
  const [health, setHealth] = useState(null);

  const [tmdbKey, setTmdbKey] = useState("");
  const [uploadDrive, setUploadDrive] = useState("D:\\");
  const [uploadFolder, setUploadFolder] = useState("");
  const [savedUploadFolder, setSavedUploadFolder] = useState("");
  const [phoneDisplayName, setPhoneDisplayName] = useState("");
  const [autostart, setAutostart] = useState(false);
  const [requireApiKey, setRequireApiKey] = useState(false);
  const [showTimelineGrouping, setShowTimelineGrouping] = useState(true);
  const [showMemories, setShowMemories] = useState(true);

  // Duplicate Finder state
  const [dupGroups, setDupGroups] = useState([]);
  const [dupReclaimable, setDupReclaimable] = useState(0);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupScanned, setDupScanned] = useState(false);
  const [dupConfirm, setDupConfirm] = useState(null);

  // Visual Folder Picker Modal
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerMode, setPickerMode] = useState("watched");
  const [browsePath, setBrowsePath] = useState("D:\\");
  const [browseParent, setBrowseParent] = useState(null);
  const [browseDirs, setBrowseDirs] = useState([]);
  const [newLabel, setNewLabel] = useState("");
  const [newType, setNewType] = useState("media");
  const [newFolderName, setNewFolderName] = useState("");

  const [folderToDelete, setFolderToDelete] = useState(null);

  const loadAll = useCallback(async () => {
    try {
      const [drv, fld, excl, ai, setRes, stats, libStats, qr, hlth] = await Promise.all([
        api.drives(),
        api.listFolders(),
        api.listExcludedFolders(),
        api.aiStatus(),
        api.getSettings(),
        api.syncStats(),
        api.stats(),
        api.qrInfo(),
        api.health(),
      ]);
      const detectedPhone = hlth?.phone?.name || "iPhone";
      const resolvedFolder = setRes.default_upload_folder || detectedPhone;
      setDrives(drv.drives || []);
      setFolders(fld.folders || []);
      setExcludedFolders(excl.folders || []);
      setAiStatus(ai || {});
      setTmdbKey(setRes.tmdb_api_key || "");
      setUploadDrive(setRes.default_upload_drive || drv.drives?.[0]?.mountpoint || "D:\\");
      setUploadFolder(resolvedFolder);
      setSavedUploadFolder(resolvedFolder);
      setPhoneDisplayName(setRes.phone_display_name || "");
      setAutostart(Boolean(setRes.autostart));
      setRequireApiKey(Boolean(setRes.require_api_key));
      setShowTimelineGrouping(
        setRes.show_timeline_grouping !== undefined ? Boolean(setRes.show_timeline_grouping) : true
      );
      setShowMemories(setRes.show_memories !== undefined ? Boolean(setRes.show_memories) : true);
      setSyncStats(stats || { total_synced: 0, by_device: [], recent: [] });
      setLibraryStats(libStats || null);
      setQrInfo(qr || null);
      setHealth(hlth || null);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  }, [onToast]);

  useEffect(() => {
    loadAll();
    const timer = setInterval(async () => {
      try {
        setAiStatus(await api.aiStatus());
      } catch {
        // ignore
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [loadAll]);

  const browseTo = async (path) => {
    try {
      const res = await api.browseFs(path);
      setBrowsePath(res.current);
      setBrowseParent(res.parent);
      setBrowseDirs(res.directories || []);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const openPicker = (mode = "watched") => {
    const preferred = drives.find((d) => d.mountpoint.startsWith("D"))?.mountpoint || drives[0]?.mountpoint || "C:\\";
    setPickerMode(mode);
    setNewLabel("");
    setNewFolderName("");
    setNewType("media");
    setPickerOpen(true);
    browseTo(preferred);
  };

  const handleCreateSubfolder = async () => {
    if (!newFolderName.trim()) return;
    try {
      const res = await api.mkdir(browsePath, newFolderName.trim());
      setNewFolderName("");
      onToast?.(`Created folder "${res.name}"`, "success");
      await browseTo(res.path);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleConfirmPicker = async () => {
    try {
      if (pickerMode === "excluded") {
        const res = await api.addExcludedFolder({
          path: browsePath,
          label: newLabel.trim() || undefined,
          create_if_missing: true,
        });
        setPickerOpen(false);
        onToast?.(
          `Excluded folder added (removed ${res.purged_media + res.purged_movies} existing items from app)`,
          "success"
        );
      } else {
        await api.addFolder({
          path: browsePath,
          label: newLabel.trim() || undefined,
          folder_type: newType,
          hide_on_disk: newType === "private",
        });
        setPickerOpen(false);
        onToast?.("Folder added & scanning started", "success");
      }
      loadAll();
      setTimeout(() => onRefreshAll?.(), 1500);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleRemoveFolder = async (removeMedia) => {
    if (!folderToDelete) return;
    try {
      await api.removeFolder(folderToDelete.id, removeMedia);
      setFolderToDelete(null);
      loadAll();
      onRefreshAll?.();
      onToast?.(
        removeMedia
          ? "Folder and its indexed records removed from LuminaVault"
          : "Folder removed from watch list",
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleMarkPrivate = async (folder) => {
    try {
      await api.setFolderPrivacy(folder.id, true, true);
      onToast?.(`"${folder.label}" moved to Private Vault & hidden from disk`, "success");
      loadAll();
      onRefreshAll?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleToggleDisplayPref = async (key, value) => {
    const nextTl = key === "show_timeline_grouping" ? value : showTimelineGrouping;
    const nextMem = key === "show_memories" ? value : showMemories;
    if (key === "show_timeline_grouping") setShowTimelineGrouping(value);
    if (key === "show_memories") setShowMemories(value);
    onDisplaySettingsChanged?.(nextTl, nextMem);
    try {
      await api.updateSettings({ [key]: value });
      onToast?.(
        key === "show_timeline_grouping"
          ? `Date grouping & timeline scrubber ${value ? "enabled" : "disabled"}`
          : `"On This Day" Memories banner ${value ? "enabled" : "hidden"}`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const folderError = useMemo(() => validateFolderName(uploadFolder), [uploadFolder]);
  const folderChanged =
    savedUploadFolder && uploadFolder.trim() && uploadFolder.trim() !== savedUploadFolder;

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    const err = validateFolderName(uploadFolder);
    if (err) {
      onToast?.(err, "error");
      return;
    }
    const cleanFolder = uploadFolder.trim();
    const cleanDeviceName = phoneDisplayName.trim();
    try {
      await api.updateSettings({
        tmdb_api_key: tmdbKey,
        default_upload_drive: uploadDrive,
        default_upload_folder: cleanFolder,
        phone_display_name: cleanDeviceName,
        autostart,
        require_api_key: requireApiKey,
        show_timeline_grouping: showTimelineGrouping,
        show_memories: showMemories,
      });
      setUploadFolder(cleanFolder);
      setSavedUploadFolder(cleanFolder);
      setPhoneDisplayName(cleanDeviceName);
      onDisplaySettingsChanged?.(showTimelineGrouping, showMemories);
      setQrInfo(await api.qrInfo());
      onRefreshAll?.();
      loadAll();
      onToast?.("Settings, Device Name & QR Code updated", "success");
    } catch (err2) {
      onToast?.(err2.message, "error");
    }
  };

  const handleScanDuplicates = async () => {
    setDupLoading(true);
    try {
      const res = await api.listDuplicates();
      setDupGroups(res.groups || []);
      setDupReclaimable(res.total_reclaimable_bytes || 0);
      setDupScanned(true);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setDupLoading(false);
    }
  };

  const promptCleanGroupDuplicates = (group) => {
    const idsToDelete = group.items.slice(1).map((i) => i.id);
    if (!idsToDelete.length) return;
    setDupConfirm({
      ids: idsToDelete,
      count: idsToDelete.length,
      bytesLabel: formatBytes(group.reclaimable_bytes),
    });
  };

  const promptCleanAllDuplicates = () => {
    const allIds = dupGroups.flatMap((g) => g.items.slice(1).map((i) => i.id));
    if (!allIds.length) return;
    setDupConfirm({
      ids: allIds,
      count: allIds.length,
      bytesLabel: formatBytes(dupReclaimable),
    });
  };

  const executeCleanDuplicates = async () => {
    if (!dupConfirm?.ids?.length) return;
    try {
      await api.deleteMedia(dupConfirm.ids, true);
      onToast?.(`Deleted ${dupConfirm.count} duplicate(s), freed ${dupConfirm.bytesLabel}`, "success");
      setDupConfirm(null);
      handleScanDuplicates();
      onRefreshAll?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const ts = health?.tailscale || {};
  const detectedPhoneName = health?.phone?.name || qrInfo?.folder || "My iPhone";
  const pcStats = libraryStats?.pc;
  const phoneStats = libraryStats?.phone;

  const phoneOtherBytes = phoneStats?.device_total_bytes
    ? Math.max(
        0,
        phoneStats.device_total_bytes -
          (phoneStats.device_free_bytes || 0) -
          (phoneStats.total_bytes || 0)
      )
    : 0;

  const phoneSegments = phoneStats
    ? [
        { label: "Photos", value: phoneStats.photos_bytes || 0, color: "#6366f1" },
        { label: "Videos", value: phoneStats.videos_bytes || 0, color: "#06b6d4" },
        { label: "Apps & iOS", value: phoneOtherBytes, color: "#64748b" },
        { label: "Free", value: phoneStats.device_free_bytes || 0, color: "#10b981" },
      ]
    : [];

  const pcSegments = pcStats
    ? [
        { label: "Photos", value: pcStats.photos_bytes || 0, color: "#6366f1" },
        { label: "Videos", value: pcStats.videos_bytes || 0, color: "#06b6d4" },
        { label: "Vault", value: pcStats.private_bytes || 0, color: "#f43f5e" },
        { label: "Watch", value: pcStats.watch_bytes || 0, color: "#f59e0b" },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Instant QR Code Pairing Card */}
      {qrInfo && (
        <div className="glass-card p-5 flex flex-col sm:flex-row items-center gap-6 border-indigo-500/30">
          <div className="p-3.5 rounded-2xl bg-white shadow-md shrink-0">
            <QRCodeSVG value={qrInfo.qr_url} size={140} level="M" />
          </div>
          <div className="flex-1 space-y-2 text-center sm:text-left">
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <QrCode className="w-4 h-4 text-indigo-500" />
              <h3 className="text-sm font-bold">Pair Your Phone via QR Code</h3>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Scan with the LuminaVault iOS app to auto-configure your Tailscale URL, Drive (<strong>{qrInfo.drive}</strong>), Backup Folder (<strong>{qrInfo.folder}</strong>), and Security Key.
            </p>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 font-mono">
                {qrInfo.pc_url}
              </span>
              <span
                className={`px-2.5 py-1 rounded-lg font-medium ${
                  qrInfo.tailscale_ready
                    ? "bg-emerald-500/15 text-emerald-500"
                    : "bg-amber-500/15 text-amber-500"
                }`}
              >
                {qrInfo.tailscale_ready ? "Tailscale HTTPS Ready" : "LAN Fallback"}
              </span>
              {requireApiKey && (
                <span className="px-2.5 py-1 rounded-lg font-medium bg-indigo-500/15 text-indigo-400 flex items-center gap-1">
                  <KeyRound className="w-3 h-3" /> QR Key Guard Active
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tasteful Storage & Media Stats with Donut Charts */}
      {pcStats && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* iPhone Chart Card */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold">
                    {phoneStats?.device_name || detectedPhoneName}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {phoneStats
                      ? `${phoneStats.phone_total.toLocaleString()} items • ${formatBytes(phoneStats.total_bytes || 0)}`
                      : "Waiting for iPhone scan"}
                  </p>
                </div>
              </div>
              {phoneStats && (
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 text-[11px] font-semibold">
                  {(phoneStats.synced_count ?? 0).toLocaleString()} Synced
                </span>
              )}
            </div>

            {phoneStats ? (
              <div className="flex items-center gap-6">
                <DonutChart
                  segments={phoneSegments}
                  centerValue={formatBytes(phoneStats.device_free_bytes || phoneStats.total_bytes || 0)}
                  centerLabel={phoneStats.device_free_bytes ? "Free" : "Media"}
                />
                <div className="flex-1 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#6366f1]" />
                      Photos ({(phoneStats.photos_count ?? 0).toLocaleString()})
                    </span>
                    <span className="font-mono font-semibold">{formatBytes(phoneStats.photos_bytes || 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#06b6d4]" />
                      Videos ({(phoneStats.videos_count ?? 0).toLocaleString()})
                    </span>
                    <span className="font-mono font-semibold">{formatBytes(phoneStats.videos_bytes || 0)}</span>
                  </div>
                  {phoneOtherBytes > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-slate-500">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#64748b]" />
                        Apps &amp; iOS
                      </span>
                      <span className="font-mono text-slate-400">{formatBytes(phoneOtherBytes)}</span>
                    </div>
                  )}
                  {phoneStats.device_free_bytes > 0 && (
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-2 text-emerald-500">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#10b981]" />
                        Available
                      </span>
                      <span className="font-mono text-emerald-400 font-semibold">
                        {formatBytes(phoneStats.device_free_bytes)}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 py-4">
                Open the LuminaVault iPhone app and tap Scan Library to populate live device storage charts.
              </p>
            )}
          </div>

          {/* PC Library Chart Card */}
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-cyan-500/15 text-cyan-400 flex items-center justify-center">
                  <BarChart3 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold">PC Library Breakdown</h3>
                  <p className="text-[11px] text-slate-500">
                    {(pcStats.photos_count + pcStats.videos_count + pcStats.private_count).toLocaleString()} media •{" "}
                    {(pcStats.movies_count + pcStats.series_episodes_count + pcStats.anime_episodes_count).toLocaleString()} watch
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-indigo-500/15 text-indigo-400 text-[11px] font-semibold">
                {formatBytes(pcStats.grand_total_bytes)}
              </span>
            </div>

            <div className="flex items-center gap-6">
              <DonutChart
                segments={pcSegments}
                centerValue={formatBytes(pcStats.grand_total_bytes)}
                centerLabel="Total"
              />
              <div className="flex-1 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#6366f1]" />
                    Photos ({pcStats.photos_count.toLocaleString()})
                  </span>
                  <span className="font-mono font-semibold">{formatBytes(pcStats.photos_bytes)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#06b6d4]" />
                    Videos ({pcStats.videos_count.toLocaleString()})
                  </span>
                  <span className="font-mono font-semibold">{formatBytes(pcStats.videos_bytes)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#f43f5e]" />
                    Private Vault ({pcStats.private_count.toLocaleString()})
                  </span>
                  <span className="font-mono font-semibold">{formatBytes(pcStats.private_bytes)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#f59e0b]" />
                    Watch ({(pcStats.movies_count + pcStats.series_episodes_count + pcStats.anime_episodes_count).toLocaleString()})
                  </span>
                  <span className="font-mono font-semibold">{formatBytes(pcStats.watch_bytes)}</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Library Display Preferences */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
            <Calendar className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold">Library Display Preferences</h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Control date timeline grouping and Memories visibility.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <label className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <p className="text-xs font-semibold">Group by Date &amp; Timeline Scrubber</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Month headers + right-side year scrubber
              </p>
            </div>
            <input
              type="checkbox"
              checked={showTimelineGrouping}
              onChange={(e) => handleToggleDisplayPref("show_timeline_grouping", e.target.checked)}
              className="w-4 h-4 accent-indigo-600 rounded shrink-0"
            />
          </label>

          <label className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <p className="text-xs font-semibold flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-indigo-400" /> Show "On This Day" Memories
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Top carousel of memories from previous years
              </p>
            </div>
            <input
              type="checkbox"
              checked={showMemories}
              onChange={(e) => handleToggleDisplayPref("show_memories", e.target.checked)}
              className="w-4 h-4 accent-indigo-600 rounded shrink-0"
            />
          </label>
        </div>
      </div>

      {/* PC Drives + Tailscale Mesh Card */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {drives.map((d) => (
          <div key={d.mountpoint} className="glass-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
                  <HardDrive className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold">Drive {d.mountpoint}</h4>
                  <p className="text-[11px] text-slate-500">{d.fstype}</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-indigo-500">{d.free_gb} GB free</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-cyan-400"
                style={{ width: `${Math.min(100, d.used_percent)}%` }}
              />
            </div>
            <p className="text-[11px] text-slate-500 text-right">
              {d.total_gb} GB total ({d.used_percent}% used)
            </p>
          </div>
        ))}

        <div className="glass-card p-4 space-y-2.5 border-cyan-500/30">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-500 flex items-center justify-center">
                <ShieldCheck className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-sm font-semibold">Tailscale Sync Mesh</h4>
                <p className="text-[11px] text-slate-500 font-mono">
                  {ts.self_ip || "Not connected"}
                </p>
              </div>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                ts.running ? "bg-emerald-500/15 text-emerald-500" : "bg-amber-500/15 text-amber-500"
              }`}
            >
              {ts.running ? "Connected" : "Offline"}
            </span>
          </div>

          <div className="text-[11px] space-y-1 pt-1 text-slate-500 dark:text-slate-400">
            <div className="flex justify-between">
              <span>HTTPS Serve</span>
              <span className={ts.serve_enabled ? "text-emerald-500 font-medium" : "text-amber-500"}>
                {ts.serve_enabled ? "Active (:8000)" : "Run tailscale serve"}
              </span>
            </div>
            <div className="flex justify-between">
              <span>Mobile Peer</span>
              <span className="flex items-center gap-1 font-medium text-slate-300">
                <Wifi className={`w-3 h-3 ${ts.phone_peer_online ? "text-emerald-500" : "text-slate-500"}`} />
                {ts.phone_peer_name || "No iOS peer"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Duplicate Finder & Storage Saver */}
      <div className="glass-card p-5 space-y-4 border-amber-500/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center">
              <CopyCheck className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Duplicate Finder &amp; Storage Saver</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Finds exact byte-identical files across phone folders using SHA-256 hashes.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {dupGroups.length > 0 && (
              <button
                onClick={promptCleanAllDuplicates}
                className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
              >
                Delete All Duplicates ({formatBytes(dupReclaimable)})
              </button>
            )}
            <button
              onClick={handleScanDuplicates}
              disabled={dupLoading}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600/90 hover:bg-amber-500 text-white text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${dupLoading ? "animate-spin" : ""}`} />
              {dupLoading ? "Checking..." : "Find Duplicates"}
            </button>
          </div>
        </div>

        {dupScanned && dupGroups.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-xs text-emerald-500 text-center">
            No exact duplicate photos or videos found!
          </div>
        ) : dupGroups.length > 0 ? (
          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {dupGroups.map((grp) => (
              <div
                key={grp.file_hash}
                className="p-3 rounded-xl bg-slate-100 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {grp.items[0]?.thumb_url && (
                    <img
                      src={grp.items[0].thumb_url}
                      alt={grp.items[0].filename}
                      className="w-12 h-12 rounded-lg object-cover shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">
                      {grp.items[0]?.filename} ({grp.count} copies)
                    </p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {grp.items.map((i) => i.source_label).join(" • ")} • Save {formatBytes(grp.reclaimable_bytes)}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => promptCleanGroupDuplicates(grp)}
                  className="px-3 py-1.5 rounded-xl bg-rose-600/15 hover:bg-rose-600 text-rose-400 hover:text-white border border-rose-500/30 text-[11px] font-semibold transition-colors"
                >
                  Keep 1 &amp; Delete {grp.count - 1}
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Excluded / Adult Content Folders Card */}
      <div className="glass-card p-5 space-y-4 border-rose-500/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 text-rose-500 flex items-center justify-center">
              <ShieldOff className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-semibold">Excluded Folders (Adult / Never Show in App)</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Select or create a folder—everything inside is permanently ignored across Photos, Movies, Series &amp; Anime.
              </p>
            </div>
          </div>

          <button
            onClick={() => openPicker("excluded")}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600/90 hover:bg-rose-500 text-white text-xs font-semibold"
          >
            <Plus className="w-4 h-4" /> Add / Create Excluded Folder
          </button>
        </div>

        {excludedFolders.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-xs text-slate-500 text-center">
            No excluded folders added yet. Click <strong>Add / Create Excluded Folder</strong> to pick or create one.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {excludedFolders.map((ef) => (
              <div key={ef.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-rose-400">{ef.label}</p>
                  <p className="text-[11px] text-slate-500 truncate">{ef.path}</p>
                </div>
                <button
                  onClick={async () => {
                    await api.removeExcludedFolder(ef.id);
                    loadAll();
                    onToast?.("Removed from excluded list", "info");
                  }}
                  className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-rose-500 text-slate-500 hover:text-rose-500"
                  title="Remove exclusion"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Watched Phone & Movie Folders */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Indexed PC Folders (Old Phones &amp; Media)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add or remove phone folders across drives—LuminaVault unifies them in-place.
            </p>
          </div>
          <button
            onClick={() => openPicker("watched")}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-glow"
          >
            <FolderPlus className="w-4 h-4" /> Add Folder from PC
          </button>
        </div>

        {folders.length === 0 ? (
          <div className="p-8 text-center rounded-xl border border-dashed border-slate-300 dark:border-slate-800 text-xs text-slate-500">
            No folders added yet. Click <strong>Add Folder from PC</strong> to select your old phone folders.
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {folders.map((f) => (
              <div key={f.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
                    {f.folder_type === "movie" ? (
                      <Film className="w-4 h-4 text-cyan-500" />
                    ) : f.is_private ? (
                      <Lock className="w-4 h-4 text-rose-500" />
                    ) : (
                      <FolderOpen className="w-4 h-4 text-indigo-500" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-semibold">{f.label}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] bg-slate-100 dark:bg-slate-800 text-slate-500">
                        {f.folder_type}
                      </span>
                      {f.is_private === 1 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] bg-rose-500/15 text-rose-400">
                          Private Vault
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {f.path} • {(f.item_count || 0).toLocaleString()} items
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      await api.scanFolder(f.id);
                      onToast?.(`Scanning "${f.label}"...`, "info");
                    }}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-slate-500 hover:text-indigo-500"
                    title="Scan folder"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
                  {!f.is_private && (
                    <button
                      onClick={() => handleMarkPrivate(f)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-rose-500 text-[11px] text-slate-500 hover:text-rose-400"
                      title="Hide entire folder into PIN-locked Private Vault"
                    >
                      <Lock className="w-3 h-3" /> Make Private
                    </button>
                  )}
                  <button
                    onClick={() => setFolderToDelete(f)}
                    className="p-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-rose-500 text-slate-500 hover:text-rose-500"
                    title="Delete folder from LuminaVault"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Hardware Queue + Sync Destination, Device Name & Security Settings */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 text-cyan-500 flex items-center justify-center">
                <Cpu className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold">Local AI Engine (GTX 1650 Safe Queue)</h3>
                <p className="text-[11px] text-slate-500">
                  Semantic Search • Face Clustering • Adult Vault Auto-Filter
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-indigo-500/15 text-indigo-400">
              {aiStatus.running ? aiStatus.stage : "idle"}
            </span>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-slate-900/70 space-y-2 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Pending AI Queue</span>
              <span className="font-semibold">{(aiStatus.pending_queue || 0).toLocaleString()} items</span>
            </div>
            {aiStatus.running && (
              <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-indigo-500 transition-all"
                  style={{
                    width: `${aiStatus.total ? Math.round((aiStatus.processed / aiStatus.total) * 100) : 10}%`,
                  }}
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {aiStatus.running && !aiStatus.paused ? (
              <button
                onClick={async () => {
                  await api.pauseAi();
                  onToast?.("Pausing AI worker...", "info");
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                <Pause className="w-3.5 h-3.5" /> Pause AI
              </button>
            ) : (
              <button
                onClick={async () => {
                  await api.runAi(100, true);
                  onToast?.("Continuous AI indexing started in background", "success");
                }}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" /> Run AI Indexer
              </button>
            )}
            <button
              onClick={async () => {
                const res = await api.reclusterPeople();
                onToast?.(`Grouped ${res.groups_created} people clusters`, "success");
                onRefreshAll?.();
              }}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-xs font-medium"
            >
              <Users className="w-3.5 h-3.5" /> Re-cluster People
            </button>
          </div>
        </div>

        {/* Sync Target (with Checks & Balances) + Assigned Device Name + Security & TMDB */}
        <form onSubmit={handleSaveSettings} className="glass-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-500 flex items-center justify-center">
                <Smartphone className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-semibold">Device Name, Sync Target &amp; Security</h3>
                <p className="text-[11px] text-slate-500">
                  {syncStats.total_synced} files synced • Tailscale: {ts.tailscale_url || "Pending"}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                const res = await api.testPush();
                onToast?.(`Sent notification to ${res.sent} device(s)`, "info");
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-xs"
            >
              <Bell className="w-3.5 h-3.5 text-indigo-500" /> Ping Phone
            </button>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[11px] text-slate-500 block">Assigned Phone Display Name</label>
              {phoneDisplayName && (
                <button
                  type="button"
                  onClick={() => setPhoneDisplayName("")}
                  className="text-[10px] text-slate-400 hover:text-indigo-400"
                >
                  Reset to Auto-Detect
                </button>
              )}
            </div>
            <input
              value={phoneDisplayName}
              onChange={(e) => setPhoneDisplayName(e.target.value)}
              maxLength={48}
              placeholder={`Auto-detected: ${detectedPhoneName}`}
              className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-indigo-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] text-slate-500 block">Sync Destination Drive</label>
              <select
                value={uploadDrive}
                onChange={(e) => setUploadDrive(e.target.value)}
                className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none"
              >
                {drives.map((d) => (
                  <option key={d.mountpoint} value={d.mountpoint}>
                    {d.mountpoint} ({d.free_gb} GB free)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] text-slate-500 block">Target Phone Folder Name</label>
                {health?.phone?.name && health.phone.name !== uploadFolder && (
                  <button
                    type="button"
                    onClick={() => setUploadFolder(health.phone.name)}
                    className="text-[10px] text-indigo-400 hover:underline font-medium"
                  >
                    Use "{health.phone.name}"
                  </button>
                )}
              </div>
              <input
                value={uploadFolder}
                onChange={(e) => setUploadFolder(e.target.value)}
                maxLength={64}
                placeholder={detectedPhoneName}
                className={`mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border text-xs outline-none ${
                  folderError
                    ? "border-rose-500 focus:border-rose-500"
                    : "border-slate-200 dark:border-slate-800 focus:border-indigo-500"
                }`}
              />
            </div>
          </div>

          {folderError ? (
            <p className="text-[11px] text-rose-400 flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              {folderError}
            </p>
          ) : (
            <div className="space-y-1">
              <p className="text-[11px] text-slate-500 font-mono truncate">
                Path: <span className="text-indigo-400">{uploadDrive}LuminaVaultBackups\{uploadFolder.trim()}</span>
              </p>
              {folderChanged && (
                <p className="text-[11px] text-amber-400 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  Existing backups remain in "{savedUploadFolder}"; new uploads will go to "{uploadFolder.trim()}".
                </p>
              )}
            </div>
          )}

          <div>
            <label className="text-[11px] text-slate-500 block">
              TMDB API Key / v4 Token (Optional — free posters already enabled)
            </label>
            <input
              type="password"
              value={tmdbKey}
              onChange={(e) => setTmdbKey(e.target.value)}
              placeholder="Optional TMDB v3 Key or v4 Bearer Token..."
              className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-indigo-500"
            />
          </div>

          <div className="space-y-2.5 pt-1 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <Power className="w-3.5 h-3.5 text-emerald-500" />
                Auto-start silently on Windows login
              </span>
              <input
                type="checkbox"
                checked={autostart}
                onChange={(e) => setAutostart(e.target.checked)}
                className="w-4 h-4 accent-indigo-600 rounded"
              />
            </label>

            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="flex items-center gap-2 text-slate-600 dark:text-slate-300">
                <KeyRound className="w-3.5 h-3.5 text-indigo-500" />
                Require QR Pairing Key for remote devices
              </span>
              <input
                type="checkbox"
                checked={requireApiKey}
                onChange={(e) => setRequireApiKey(e.target.checked)}
                className="w-4 h-4 accent-indigo-600 rounded"
              />
            </label>
          </div>

          <button
            type="submit"
            disabled={Boolean(folderError)}
            className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" /> Save Settings &amp; Update QR
          </button>
        </form>
      </div>

      {/* Duplicate Permanent Delete Confirmation Modal */}
      {dupConfirm &&
        createPortal(
          <div
            onClick={() => setDupConfirm(null)}
            className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <div className="flex items-center gap-3 text-rose-500">
                <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Delete {dupConfirm.count} Duplicate File(s)?
                  </h3>
                  <p className="text-xs text-slate-500">
                    This permanently deletes the duplicate copies from your PC disk and frees {dupConfirm.bytesLabel}. One original copy is always kept.
                  </p>
                </div>
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  onClick={() => setDupConfirm(null)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  onClick={executeCleanDuplicates}
                  className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold"
                >
                  Yes, Delete Duplicates
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Delete Folder Confirmation Modal */}
      {folderToDelete &&
        createPortal(
          <div
            onClick={() => setFolderToDelete(null)}
            className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold">Remove "{folderToDelete.label}"?</h3>
              <p className="text-xs text-slate-500">
                Your original files on disk will NOT be deleted—choose what to do with the indexed photos:
              </p>
              <div className="space-y-2">
                <button
                  onClick={() => handleRemoveFolder(false)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
                >
                  Stop Watching Only (Keep Indexed Photos in Gallery)
                </button>
                <button
                  onClick={() => handleRemoveFolder(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
                >
                  Remove Folder &amp; Clear Its Photos from App
                </button>
              </div>
              <button
                onClick={() => setFolderToDelete(null)}
                className="w-full py-1.5 text-xs text-slate-500"
              >
                Cancel
              </button>
            </div>
          </div>,
          document.body
        )}

      {/* Visual Folder Picker & Folder Creator Modal */}
      {pickerOpen &&
        createPortal(
          <div
            onClick={() => setPickerOpen(false)}
            className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4"
          >
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">
                  {pickerMode === "excluded"
                    ? "Select or Create Excluded (Adult) Folder"
                    : "Select Folder on Windows PC"}
                </h3>
                <button onClick={() => setPickerOpen(false)} className="text-slate-400 hover:text-white">
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {drives.map((d) => (
                  <button
                    key={d.mountpoint}
                    onClick={() => browseTo(d.mountpoint)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${
                      browsePath.startsWith(d.mountpoint)
                        ? "border-indigo-500 bg-indigo-500/15 text-indigo-400"
                        : "border-slate-200 dark:border-slate-800"
                    }`}
                  >
                    {d.mountpoint}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 text-xs">
                {browseParent && (
                  <button
                    onClick={() => browseTo(browseParent)}
                    className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="truncate font-mono text-[11px]">{browsePath}</span>
              </div>

              <div className="flex gap-2">
                <input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name (e.g. PrivateMedia)..."
                  className="flex-1 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none focus:border-indigo-500"
                />
                <button
                  type="button"
                  onClick={handleCreateSubfolder}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-indigo-600 text-white text-xs font-medium flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Create Here
                </button>
              </div>

              <div className="max-h-48 overflow-y-auto divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl">
                {browseDirs.length === 0 ? (
                  <p className="p-4 text-xs text-slate-500 text-center">No subfolders inside this directory.</p>
                ) : (
                  browseDirs.map((dir) => (
                    <button
                      key={dir.path}
                      onClick={() => browseTo(dir.path)}
                      className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-indigo-500/10 text-left"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <FolderOpen className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                        {dir.name}
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    </button>
                  ))
                )}
              </div>

              <div className={`grid ${pickerMode === "excluded" ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
                <div>
                  <label className="text-[11px] text-slate-500 block">Label</label>
                  <input
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    placeholder="Auto from folder name"
                    className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none"
                  />
                </div>
                {pickerMode !== "excluded" && (
                  <div>
                    <label className="text-[11px] text-slate-500 block">Folder Category</label>
                    <select
                      value={newType}
                      onChange={(e) => setNewType(e.target.value)}
                      className="mt-1 w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs outline-none"
                    >
                      <option value="media">Phone Photos &amp; Videos</option>
                      <option value="movie">Movies / Torrent Folder</option>
                      <option value="private">Private Vault (Hide from Disk)</option>
                    </select>
                  </div>
                )}
              </div>

              <button
                onClick={handleConfirmPicker}
                className={`w-full py-2.5 rounded-xl text-white text-xs font-semibold ${
                  pickerMode === "excluded"
                    ? "bg-rose-600 hover:bg-rose-500"
                    : "bg-indigo-600 hover:bg-indigo-500"
                }`}
              >
                {pickerMode === "excluded" ? "Exclude This Folder Permanently" : "Add Selected Folder"}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}