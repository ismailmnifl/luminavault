import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  HardDrive,
  FolderPlus,
  FolderOpen,
  Trash2,
  RefreshCw,
  RotateCcw,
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
  Plus,
  CopyCheck,
  KeyRound,
  Power,
  BarChart3,
  Calendar,
  Sparkles,
  DatabaseBackup,
  FileArchive,
  Workflow,
  Share2,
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

const STORAGE_TEMPLATE_OPTIONS = [
  { value: "flat", label: "Flat (All files in one folder)", suffix: "" },
  { value: "year", label: "Year (YYYY\\Filename)", suffix: "\\2026" },
  { value: "year_month", label: "Year / Month (YYYY\\MM\\Filename)", suffix: "\\2026\\12" },
  { value: "year_date", label: "Year / Date (YYYY\\YYYY-MM-DD\\Filename)", suffix: "\\2026\\2026-12-05" },
];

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
          className="text-slate-200 dark:text-[#334155]/80"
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
        <span className="text-[10px] text-[#94A3B8] leading-tight">{centerLabel}</span>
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
  const [storageTemplate, setStorageTemplate] = useState("flat");
  const [phoneDisplayName, setPhoneDisplayName] = useState("");
  const [autostart, setAutostart] = useState(false);
  const [requireApiKey, setRequireApiKey] = useState(false);
  const [showTimelineGrouping, setShowTimelineGrouping] = useState(true);
  const [showMemories, setShowMemories] = useState(true);

  const [ollamaUrl, setOllamaUrl] = useState("");
  const [ollamaModel, setOllamaModel] = useState("");
  const [hwAccel, setHwAccel] = useState("auto");
  const [dbBackupSchedule, setDbBackupSchedule] = useState("daily");
  const [dbBackupDir, setDbBackupDir] = useState("");
  const [backups, setBackups] = useState([]);
  const [takeoutPath, setTakeoutPath] = useState("");
  const [takeoutLabel, setTakeoutLabel] = useState("Google Takeout");
  const [importingTakeout, setImportingTakeout] = useState(false);

  const [workflows, setWorkflows] = useState([]);
  const [wfForm, setWfForm] = useState({ name: "", filename_contains: "", action_type: "archive" });
  const [shares, setShares] = useState([]);
  const [shareForm, setShareForm] = useState({ title: "", password: "", is_photo_request: false, target_folder: "" });
  const [profiles, setProfiles] = useState([]);
  const [newProfileName, setNewProfileName] = useState("");

  const [dupGroups, setDupGroups] = useState([]);
  const [dupReclaimable, setDupReclaimable] = useState(0);
  const [dupLoading, setDupLoading] = useState(false);
  const [dupScanned, setDupScanned] = useState(false);
  const [dupConfirm, setDupConfirm] = useState(null);

  const [verifyingDisk, setVerifyingDisk] = useState(false);
  const [resetConfirmOpen, setResetConfirmOpen] = useState(false);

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
      const [drv, fld, excl, ai, setRes, stats, libStats, qr, hlth, bkpRes, wfRes, shRes, profRes] = await Promise.all([
        api.drives(),
        api.listFolders(),
        api.listExcludedFolders(),
        api.aiStatus(),
        api.getSettings(),
        api.syncStats(),
        api.stats(),
        api.qrInfo(),
        api.health(),
        api.listBackups(),
        api.listWorkflows(),
        api.listShares(),
        api.listProfiles(),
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
      setStorageTemplate(setRes.storage_template || "flat");
      setPhoneDisplayName(setRes.phone_display_name || "");
      setAutostart(Boolean(setRes.autostart));
      setRequireApiKey(Boolean(setRes.require_api_key));
      setShowTimelineGrouping(
        setRes.show_timeline_grouping !== undefined ? Boolean(setRes.show_timeline_grouping) : true
      );
      setShowMemories(setRes.show_memories !== undefined ? Boolean(setRes.show_memories) : true);
      setOllamaUrl(setRes.ollama_url || "");
      setOllamaModel(setRes.ollama_model || "");
      setHwAccel(setRes.hw_accel || "auto");
      setDbBackupSchedule(setRes.db_backup_schedule || "daily");
      setDbBackupDir(setRes.db_backup_dir || "");
      setBackups(bkpRes?.backups || []);
      setWorkflows(wfRes?.workflows || []);
      setShares(shRes?.shares || []);
      setProfiles(profRes?.profiles || []);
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
      onToast?.("Display preference updated", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleVerifyBackupsOnDisk = async () => {
    setVerifyingDisk(true);
    try {
      const res = await api.verifySyncDisk(null, true);
      await loadAll();
      onRefreshAll?.();
      if (res.removed_media > 0 || res.removed_history > 0) {
        onToast?.(
          `Verified PC disk: removed ${res.removed_media.toLocaleString()} missing file(s). Open iPhone app to re-backup!`,
          "info"
        );
      } else {
        onToast?.("Verified PC disk: all backed-up files exist on disk.", "success");
      }
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setVerifyingDisk(false);
    }
  };

  const handleResetSyncState = async () => {
    setResetConfirmOpen(false);
    setVerifyingDisk(true);
    try {
      const res = await api.resetSyncState(null);
      await loadAll();
      onRefreshAll?.();
      onToast?.(
        `Sync state reset (${res.removed_media.toLocaleString()} missing record(s) cleared). Tap Scan/Sync on your iPhone to re-backup!`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setVerifyingDisk(false);
    }
  };

  const folderError = useMemo(() => validateFolderName(uploadFolder), [uploadFolder]);
  const activeTemplateSuffix =
    STORAGE_TEMPLATE_OPTIONS.find((t) => t.value === storageTemplate)?.suffix || "";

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
        storage_template: storageTemplate,
        phone_display_name: cleanDeviceName,
        autostart,
        require_api_key: requireApiKey,
        show_timeline_grouping: showTimelineGrouping,
        show_memories: showMemories,
        ollama_url: ollamaUrl,
        ollama_model: ollamaModel,
        hw_accel: hwAccel,
        db_backup_schedule: dbBackupSchedule,
        db_backup_dir: dbBackupDir,
      });
      setUploadFolder(cleanFolder);
      setPhoneDisplayName(cleanDeviceName);
      onDisplaySettingsChanged?.(showTimelineGrouping, showMemories);
      setQrInfo(await api.qrInfo());
      onRefreshAll?.();
      loadAll();
      onToast?.("Settings, Storage Template & QR Code updated", "success");
    } catch (err2) {
      onToast?.(err2.message, "error");
    }
  };

  const handleImportTakeout = async (e) => {
    e.preventDefault();
    if (!takeoutPath.trim()) return;
    setImportingTakeout(true);
    try {
      const res = await api.importTakeout(takeoutPath.trim(), takeoutLabel.trim() || "Google Takeout");
      onToast?.(
        `Imported ${res.imported} items (${res.sidecars_merged} JSON sidecars merged)`,
        "success"
      );
      setTakeoutPath("");
      loadAll();
      onRefreshAll?.();
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setImportingTakeout(false);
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
        { label: "Photos", value: phoneStats.photos_bytes || 0, color: "#3B82F6" },
        { label: "Videos", value: phoneStats.videos_bytes || 0, color: "#06B6D4" },
        { label: "Apps & iOS", value: phoneOtherBytes, color: "#64748B" },
        { label: "Free", value: phoneStats.device_free_bytes || 0, color: "#10B981" },
      ]
    : [];

  const pcSegments = pcStats
    ? [
        { label: "Photos", value: pcStats.photos_bytes || 0, color: "#3B82F6" },
        { label: "Videos", value: pcStats.videos_bytes || 0, color: "#06B6D4" },
        { label: "Vault", value: pcStats.private_bytes || 0, color: "#EF4444" },
        { label: "Watch", value: pcStats.watch_bytes || 0, color: "#F59E0B" },
      ]
    : [];

  return (
    <div className="space-y-6">
      {qrInfo && (
        <div className="glass-card p-5 flex flex-col sm:flex-row items-center gap-6 border-[#3B82F6]/30">
          <div className="p-3.5 rounded-2xl bg-white shadow-md shrink-0">
            <QRCodeSVG value={qrInfo.qr_url} size={140} level="M" />
          </div>
          <div className="flex-1 space-y-2 text-center sm:text-left">
            <div className="flex items-center justify-center sm:justify-start gap-2">
              <QrCode className="w-4 h-4 text-[#3B82F6]" />
              <h3 className="text-sm font-bold">Pair Your Phone via QR Code</h3>
            </div>
            <p className="text-xs text-[#94A3B8] leading-relaxed">
              Scan with the LuminaVault iOS app to auto-configure your Tailscale URL, Drive (<strong>{qrInfo.drive}</strong>), Backup Folder (<strong>{qrInfo.folder}</strong>), and Security Key.
            </p>
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1 text-[11px]">
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] font-mono">
                {qrInfo.pc_url}
              </span>
              <span className={`px-2.5 py-1 rounded-lg font-medium ${qrInfo.tailscale_ready ? "bg-[#10B981]/15 text-[#10B981]" : "bg-[#F59E0B]/15 text-[#F59E0B]"}`}>
                {qrInfo.tailscale_ready ? "Tailscale HTTPS Ready" : "LAN Fallback"}
              </span>
            </div>
          </div>
        </div>
      )}

      {pcStats && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center"><Smartphone className="w-4 h-4" /></div>
                <div>
                  <h3 className="text-sm font-semibold">{phoneStats?.device_name || detectedPhoneName}</h3>
                  <p className="text-[11px] text-[#94A3B8]">
                    {phoneStats ? `${phoneStats.phone_total.toLocaleString()} items • ${formatBytes(phoneStats.total_bytes || 0)}` : "Waiting for iPhone scan"}
                  </p>
                </div>
              </div>
            </div>
            {phoneStats ? (
              <div className="flex items-center gap-6">
                <DonutChart segments={phoneSegments} centerValue={formatBytes(phoneStats.device_free_bytes || phoneStats.total_bytes || 0)} centerLabel={phoneStats.device_free_bytes ? "Free" : "Media"} />
                <div className="flex-1 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />Photos ({(phoneStats.photos_count ?? 0).toLocaleString()})</span>
                    <span className="font-mono font-semibold">{formatBytes(phoneStats.photos_bytes || 0)}</span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#06B6D4]" />Videos ({(phoneStats.videos_count ?? 0).toLocaleString()})</span>
                    <span className="font-mono font-semibold">{formatBytes(phoneStats.videos_bytes || 0)}</span>
                  </div>
                  {phoneStats.device_free_bytes > 0 && (
                    <div className="flex items-center justify-between text-[#10B981]">
                      <span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />Available</span>
                      <span className="font-mono font-semibold">{formatBytes(phoneStats.device_free_bytes)}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-[#94A3B8] py-4">Open the LuminaVault iPhone app and tap Scan Library to populate live device storage charts.</p>
            )}
          </div>

          <div className="glass-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#06B6D4]/15 text-[#06B6D4] flex items-center justify-center"><BarChart3 className="w-4 h-4" /></div>
                <div>
                  <h3 className="text-sm font-semibold">PC Library Breakdown</h3>
                  <p className="text-[11px] text-[#94A3B8]">{(pcStats.photos_count + pcStats.videos_count + pcStats.private_count).toLocaleString()} media • {(pcStats.movies_count + pcStats.series_episodes_count + pcStats.anime_episodes_count).toLocaleString()} watch</p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-[#3B82F6]/15 text-[#3B82F6] text-[11px] font-semibold">{formatBytes(pcStats.grand_total_bytes)}</span>
            </div>
            <div className="flex items-center gap-6">
              <DonutChart segments={pcSegments} centerValue={formatBytes(pcStats.grand_total_bytes)} centerLabel="Total" />
              <div className="flex-1 space-y-2 text-xs">
                <div className="flex items-center justify-between"><span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />Photos ({pcStats.photos_count.toLocaleString()})</span><span className="font-mono font-semibold">{formatBytes(pcStats.photos_bytes)}</span></div>
                <div className="flex items-center justify-between"><span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#06B6D4]" />Videos ({pcStats.videos_count.toLocaleString()})</span><span className="font-mono font-semibold">{formatBytes(pcStats.videos_bytes)}</span></div>
                <div className="flex items-center justify-between"><span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#EF4444]" />Private Vault ({pcStats.private_count.toLocaleString()})</span><span className="font-mono font-semibold">{formatBytes(pcStats.private_bytes)}</span></div>
                <div className="flex items-center justify-between"><span className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />Watch</span><span className="font-mono font-semibold">{formatBytes(pcStats.watch_bytes)}</span></div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Verify Disk & Re-Backup Recovery Card */}
      <div className="glass-card p-5 space-y-3 border-[#06B6D4]/30">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#06B6D4]/15 text-[#06B6D4] flex items-center justify-center"><ShieldCheck className="w-4 h-4" /></div>
            <div>
              <h3 className="text-sm font-semibold">Backup Verification &amp; Re-Sync Recovery</h3>
              <p className="text-[11px] text-[#94A3B8]">
                Deleted your backup folder, lost a drive, or switched PCs? Verify which files actually exist on disk and re-sync missing items from your iPhone.
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleVerifyBackupsOnDisk}
              disabled={verifyingDisk}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifyingDisk ? "animate-spin" : ""}`} />
              {verifyingDisk ? "Verifying Disk..." : "Verify Backups on Disk"}
            </button>
            <button
              onClick={() => setResetConfirmOpen(true)}
              disabled={verifyingDisk}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/15 text-[#F59E0B] text-xs font-semibold hover:bg-[#F59E0B]/25"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset Sync &amp; Re-Backup All
            </button>
          </div>
        </div>
      </div>

      {/* Library Display Preferences */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center"><Calendar className="w-4 h-4" /></div>
          <h3 className="text-sm font-semibold">Library Display Preferences</h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <label className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <p className="text-xs font-semibold">Group by Date &amp; Timeline Scrubber</p>
              <p className="text-[11px] text-[#94A3B8]">Month headers + right-side year scrubber</p>
            </div>
            <input type="checkbox" checked={showTimelineGrouping} onChange={(e) => handleToggleDisplayPref("show_timeline_grouping", e.target.checked)} className="w-4 h-4 accent-[#3B82F6] rounded" />
          </label>
          <label className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <p className="text-xs font-semibold flex items-center gap-1.5"><Sparkles className="w-3.5 h-3.5 text-[#8B5CF6]" /> Show "On This Day" Memories</p>
              <p className="text-[11px] text-[#94A3B8]">Top carousel of memories from previous years</p>
            </div>
            <input type="checkbox" checked={showMemories} onChange={(e) => handleToggleDisplayPref("show_memories", e.target.checked)} className="w-4 h-4 accent-[#3B82F6] rounded" />
          </label>
        </div>
      </div>

      {/* Drives & Tailscale */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {drives.map((d) => (
          <div key={d.mountpoint} className="glass-card p-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center"><HardDrive className="w-4 h-4" /></div>
                <div>
                  <h4 className="text-sm font-semibold">Drive {d.mountpoint}</h4>
                  <p className="text-[11px] text-[#94A3B8]">{d.fstype}</p>
                </div>
              </div>
              <span className="text-xs font-semibold text-[#3B82F6]">{d.free_gb} GB free</span>
            </div>
            <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#0F172A] overflow-hidden">
              <div className="h-full rounded-full" style={{ width: `${Math.min(100, d.used_percent)}%`, background: "var(--gradient-backup)" }} />
            </div>
            <p className="text-[11px] text-[#94A3B8] text-right">{d.total_gb} GB total ({d.used_percent}% used)</p>
          </div>
        ))}
        <div className="glass-card p-4 space-y-2.5 border-[#06B6D4]/30">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#06B6D4]/15 text-[#06B6D4] flex items-center justify-center"><ShieldCheck className="w-4 h-4" /></div>
              <div>
                <h4 className="text-sm font-semibold">Tailscale Sync Mesh</h4>
                <p className="text-[11px] text-[#94A3B8] font-mono">{ts.self_ip || "Not connected"}</p>
              </div>
            </div>
            <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${ts.running ? "bg-[#10B981]/15 text-[#10B981]" : "bg-[#F59E0B]/15 text-[#F59E0B]"}`}>{ts.running ? "Connected" : "Offline"}</span>
          </div>
        </div>
      </div>

      {/* Duplicate Finder */}
      <div className="glass-card p-5 space-y-4 border-[#F59E0B]/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#F59E0B]/15 text-[#F59E0B] flex items-center justify-center"><CopyCheck className="w-4 h-4" /></div>
            <div>
              <h3 className="text-sm font-semibold">Duplicate Finder &amp; Storage Saver</h3>
              <p className="text-xs text-[#94A3B8]">Finds exact byte-identical files using SHA-256 hashes.</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {dupGroups.length > 0 && (
              <button onClick={promptCleanAllDuplicates} className="px-3.5 py-2 rounded-xl bg-[#EF4444] text-white text-xs font-semibold">
                Delete All ({formatBytes(dupReclaimable)})
              </button>
            )}
            <button onClick={handleScanDuplicates} disabled={dupLoading} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold">
              <RefreshCw className={`w-3.5 h-3.5 ${dupLoading ? "animate-spin" : ""}`} />
              {dupLoading ? "Checking..." : "Find Duplicates"}
            </button>
          </div>
        </div>
        {dupScanned && dupGroups.length === 0 ? (
          <div className="p-4 rounded-xl border border-dashed border-[#374151] text-xs text-[#10B981] text-center">No exact duplicate photos or videos found!</div>
        ) : dupGroups.length > 0 ? (
          <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
            {dupGroups.map((grp) => (
              <div key={grp.file_hash} className="p-3 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-[#374151] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {grp.items[0]?.thumb_url && <img src={grp.items[0].thumb_url} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" />}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold truncate">{grp.items[0]?.filename} ({grp.count} copies)</p>
                    <p className="text-[11px] text-[#94A3B8]">Save {formatBytes(grp.reclaimable_bytes)}</p>
                  </div>
                </div>
                <button onClick={() => promptCleanGroupDuplicates(grp)} className="px-3 py-1.5 rounded-xl bg-[#EF4444]/15 text-[#EF4444] text-[11px] font-semibold">Keep 1</button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Google Takeout Importer + Automatic DB Backups */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleImportTakeout} className="glass-card p-5 space-y-3 border-[#10B981]/25">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#10B981]/15 text-[#10B981] flex items-center justify-center"><FileArchive className="w-4 h-4" /></div>
            <div>
              <h3 className="text-sm font-semibold">Google Takeout / iCloud Export Importer</h3>
              <p className="text-[11px] text-[#94A3B8]">Merges .json sidecar capture dates, GPS &amp; captions automatically.</p>
            </div>
          </div>
          <input
            value={takeoutPath}
            onChange={(e) => setTakeoutPath(e.target.value)}
            placeholder="D:\Exports\Takeout\Google Photos"
            className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
          />
          <div className="flex gap-2">
            <input
              value={takeoutLabel}
              onChange={(e) => setTakeoutLabel(e.target.value)}
              placeholder="Folder Label"
              className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
            />
            <button type="submit" disabled={importingTakeout || !takeoutPath.trim()} className="px-4 py-2 rounded-xl bg-[#10B981] text-white text-xs font-semibold disabled:opacity-40">
              {importingTakeout ? "Importing..." : "Import Folder"}
            </button>
          </div>
        </form>

        <div className="glass-card p-5 space-y-3 border-[#3B82F6]/25">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center"><DatabaseBackup className="w-4 h-4" /></div>
              <div>
                <h3 className="text-sm font-semibold">Automatic Database &amp; Config Backups</h3>
                <p className="text-[11px] text-[#94A3B8]">{backups.length} snapshot(s) saved • {dbBackupSchedule} schedule</p>
              </div>
            </div>
            <button
              onClick={async () => {
                const res = await api.createBackup();
                onToast?.(`Backup snapshot created: ${res.snapshot}`, "success");
                loadAll();
              }}
              className="px-3.5 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
            >
              Backup Now
            </button>
          </div>
          {backups.length > 0 && (
            <div className="max-h-24 overflow-y-auto space-y-1 text-[11px] text-[#94A3B8]">
              {backups.slice(0, 4).map((b) => (
                <div key={b.name} className="flex justify-between">
                  <span className="font-mono truncate">{b.name}</span>
                  <span>{formatBytes(b.size_bytes)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Automation Workflows, Temporary Share Links & Family Profiles */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="glass-card p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#3B82F6] flex items-center gap-1.5">
            <Workflow className="w-3.5 h-3.5" /> Automation Rules ({workflows.length})
          </h3>
          <div className="space-y-2 text-xs">
            <input
              value={wfForm.name}
              onChange={(e) => setWfForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Rule name (e.g. Archive Screenshots)"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
            />
            <div className="flex gap-1.5">
              <input
                value={wfForm.filename_contains}
                onChange={(e) => setWfForm((f) => ({ ...f, filename_contains: e.target.value }))}
                placeholder="Filename contains..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
              />
              <select
                value={wfForm.action_type}
                onChange={(e) => setWfForm((f) => ({ ...f, action_type: e.target.value }))}
                className="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
              >
                <option value="archive">Archive</option>
                <option value="move_to_vault">Move to Vault</option>
              </select>
            </div>
            <button
              onClick={async () => {
                if (!wfForm.name.trim()) return;
                await api.createWorkflow({
                  name: wfForm.name,
                  condition: { filename_contains: wfForm.filename_contains },
                  action: { type: wfForm.action_type },
                });
                setWfForm({ name: "", filename_contains: "", action_type: "archive" });
                loadAll();
              }}
              className="w-full py-1.5 rounded-lg lv-btn-primary font-semibold"
            >
              Add Rule
            </button>
            {workflows.map((w) => (
              <div key={w.id} className="flex items-center justify-between text-[11px] pt-1 border-t border-[#374151]">
                <span className="truncate">{w.name}</span>
                <button onClick={async () => { await api.deleteWorkflow(w.id); loadAll(); }} className="text-[#EF4444]"><Trash2 className="w-3 h-3" /></button>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#06B6D4] flex items-center gap-1.5">
            <Share2 className="w-3.5 h-3.5" /> Share &amp; Photo Request Links ({shares.length})
          </h3>
          <div className="space-y-2 text-xs">
            <input
              value={shareForm.title}
              onChange={(e) => setShareForm((f) => ({ ...f, title: e.target.value }))}
              placeholder="Title (e.g. Wedding Photo Request)"
              className="w-full px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
            />
            <div className="flex gap-1.5">
              <input
                type="password"
                value={shareForm.password}
                onChange={(e) => setShareForm((f) => ({ ...f, password: e.target.value }))}
                placeholder="Optional password"
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
              />
              <label className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={shareForm.is_photo_request}
                  onChange={(e) => setShareForm((f) => ({ ...f, is_photo_request: e.target.checked }))}
                />
                Request
              </label>
            </div>
            <button
              onClick={async () => {
                if (!shareForm.title.trim()) return;
                const res = await api.createShare(shareForm);
                const fullUrl = `${window.location.origin}/share/${res.token}`;
                setShareForm({ title: "", password: "", is_photo_request: false, target_folder: "" });
                loadAll();
                await navigator.clipboard?.writeText(fullUrl).catch(() => {});
                onToast?.(`Share link copied: ${fullUrl}`, "success");
              }}
              className="w-full py-1.5 rounded-lg bg-[#06B6D4] text-black font-semibold"
            >
              Create &amp; Copy Link
            </button>
            {shares.slice(0, 3).map((s) => (
              <div key={s.id} className="flex items-center justify-between text-[11px] pt-1 border-t border-[#374151]">
                <a href={`/share/${s.token}`} target="_blank" rel="noreferrer" className="truncate font-mono text-[#3B82F6] hover:underline">
                  /share/{s.token.slice(0, 10)}…
                </a>
                <button onClick={async () => { await api.deleteShare(s.id); loadAll(); }} className="text-[#EF4444]"><Trash2 className="w-3 h-3" /></button>
              </div>
            ))}
          </div>
        </div>

        <div className="glass-card p-4 space-y-3">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#10B981] flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5" /> Family Profiles ({profiles.length})
          </h3>
          <div className="space-y-2 text-xs">
            <div className="flex gap-1.5">
              <input
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
                placeholder="Family member name..."
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
              />
              <button
                onClick={async () => {
                  if (!newProfileName.trim()) return;
                  await api.createProfile({ name: newProfileName.trim() });
                  setNewProfileName("");
                  loadAll();
                }}
                className="px-3 py-1.5 rounded-lg bg-[#10B981] text-white font-semibold"
              >
                Add
              </button>
            </div>
            {profiles.map((p) => (
              <div key={p.id} className="flex items-center justify-between text-[11px] pt-1 border-t border-[#374151]">
                <span className="font-semibold">{p.name} {p.is_admin ? "(Owner)" : ""}</span>
                {!p.is_admin && (
                  <button onClick={async () => { await api.deleteProfile(p.id); loadAll(); }} className="text-[#EF4444]"><Trash2 className="w-3 h-3" /></button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Excluded Folders */}
      <div className="glass-card p-5 space-y-4 border-[#EF4444]/25">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-[#EF4444]/15 text-[#EF4444] flex items-center justify-center"><ShieldOff className="w-4 h-4" /></div>
            <div>
              <h3 className="text-sm font-semibold">Excluded Folders (Adult / Never Show in App)</h3>
              <p className="text-xs text-[#94A3B8]">Everything inside is permanently ignored across Photos, Movies, Series &amp; Anime.</p>
            </div>
          </div>
          <button onClick={() => openPicker("excluded")} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#EF4444] text-white text-xs font-semibold">
            <Plus className="w-4 h-4" /> Add / Create Excluded Folder
          </button>
        </div>
        {excludedFolders.length > 0 && (
          <div className="divide-y divide-slate-200 dark:divide-[#374151]">
            {excludedFolders.map((ef) => (
              <div key={ef.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#EF4444]">{ef.label}</p>
                  <p className="text-[11px] text-[#94A3B8] truncate">{ef.path}</p>
                </div>
                <button onClick={async () => { await api.removeExcludedFolder(ef.id); loadAll(); }} className="p-2 rounded-xl border border-[#374151] text-[#94A3B8] hover:text-[#EF4444]"><Trash2 className="w-3.5 h-3.5" /></button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Watched Folders */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold">Indexed PC Folders (Old Phones &amp; Media)</h3>
            <p className="text-xs text-[#94A3B8]">Add or remove phone folders across drives—LuminaVault unifies them in-place.</p>
          </div>
          <button onClick={() => openPicker("watched")} className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold shadow-glow">
            <FolderPlus className="w-4 h-4" /> Add Folder from PC
          </button>
        </div>
        {folders.length > 0 && (
          <div className="divide-y divide-slate-200 dark:divide-[#374151]">
            {folders.map((f) => (
              <div key={f.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#0F172A] flex items-center justify-center shrink-0">
                    {f.folder_type === "movie" ? <Film className="w-4 h-4 text-[#06B6D4]" /> : f.is_private ? <Lock className="w-4 h-4 text-[#EF4444]" /> : <FolderOpen className="w-4 h-4 text-[#3B82F6]" />}
                  </div>
                  <div className="min-w-0">
                    <span className="text-xs font-semibold">{f.label}</span>
                    <p className="text-[11px] text-[#94A3B8] truncate">{f.path} • {(f.item_count || 0).toLocaleString()} items</p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={async () => { await api.scanFolder(f.id); onToast?.(`Scanning "${f.label}"...`, "info"); }} className="p-2 rounded-xl border border-[#374151] text-[#94A3B8] hover:text-[#3B82F6]"><RefreshCw className="w-3.5 h-3.5" /></button>
                  {!f.is_private && <button onClick={() => handleMarkPrivate(f)} className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-[#374151] text-[11px] text-[#94A3B8] hover:text-[#EF4444]"><Lock className="w-3 h-3" /> Make Private</button>}
                  <button onClick={() => setFolderToDelete(f)} className="p-2 rounded-xl border border-[#374151] text-[#94A3B8] hover:text-[#EF4444]"><Trash2 className="w-3.5 h-3.5" /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Engine + Settings Form */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#06B6D4]/15 text-[#06B6D4] flex items-center justify-center"><Cpu className="w-4 h-4" /></div>
              <div>
                <h3 className="text-sm font-semibold">Local AI Engine (GTX 1650 Safe Queue)</h3>
                <p className="text-[11px] text-[#94A3B8]">Semantic Search • Face Clustering • Ollama Captions • OCR</p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#3B82F6]/15 text-[#3B82F6]">{aiStatus.running ? aiStatus.stage : "idle"}</span>
          </div>
          <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] space-y-2 text-xs">
            <div className="flex justify-between"><span className="text-[#94A3B8]">Pending AI Queue</span><span className="font-semibold">{(aiStatus.pending_queue || 0).toLocaleString()} items</span></div>
          </div>
          <div className="flex flex-wrap gap-2">
            {aiStatus.running && !aiStatus.paused ? (
              <button onClick={async () => { await api.pauseAi(); onToast?.("Pausing AI worker...", "info"); }} className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold"><Pause className="w-3.5 h-3.5" /> Pause AI</button>
            ) : (
              <button onClick={async () => { await api.runAi(100, true); onToast?.("AI indexing started", "success"); }} className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold"><Play className="w-3.5 h-3.5" /> Run AI Indexer</button>
            )}
            <button onClick={async () => { const res = await api.reclusterPeople(); onToast?.(`Grouped ${res.groups_created} people`, "success"); onRefreshAll?.(); }} className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-[#374151] text-xs font-medium"><Users className="w-3.5 h-3.5" /> Re-cluster People</button>
          </div>
        </div>

        <form onSubmit={handleSaveSettings} className="glass-card p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/15 text-[#3B82F6] flex items-center justify-center"><Smartphone className="w-4 h-4" /></div>
              <div>
                <h3 className="text-sm font-semibold">Device, Sync Target, Ollama &amp; HW Accel</h3>
                <p className="text-[11px] text-[#94A3B8]">{syncStats.total_synced} files synced</p>
              </div>
            </div>
            <button type="button" onClick={async () => { const res = await api.testPush(); onToast?.(`Sent notification to ${res.sent} device(s)`, "info"); }} className="flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#374151] text-xs"><Bell className="w-3.5 h-3.5 text-[#3B82F6]" /> Ping Phone</button>
          </div>

          <input value={phoneDisplayName} onChange={(e) => setPhoneDisplayName(e.target.value)} maxLength={48} placeholder={`Phone Display Name (Auto: ${detectedPhoneName})`} className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs" />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select value={uploadDrive} onChange={(e) => setUploadDrive(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs">
              {drives.map((d) => <option key={d.mountpoint} value={d.mountpoint}>{d.mountpoint} ({d.free_gb} GB free)</option>)}
            </select>
            <input value={uploadFolder} onChange={(e) => setUploadFolder(e.target.value)} maxLength={64} placeholder={detectedPhoneName} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs" />
          </div>

          <select value={storageTemplate} onChange={(e) => setStorageTemplate(e.target.value)} className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs">
            {STORAGE_TEMPLATE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
          </select>

          {folderError ? (
            <p className="text-[11px] text-[#EF4444]">{folderError}</p>
          ) : (
            <p className="text-[11px] text-[#94A3B8] font-mono truncate">
              Path: <span className="text-[#3B82F6]">{uploadDrive}LuminaVaultBackups\{uploadFolder.trim()}{activeTemplateSuffix}\IMG_001.HEIC</span>
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} placeholder="Ollama URL (http://127.0.0.1:11434)" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs" />
            <input value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} placeholder="Ollama Vision Model (e.g. llava)" className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs" />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <select value={hwAccel} onChange={(e) => setHwAccel(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs">
              <option value="auto">Watch HW Accel: Auto</option>
              <option value="nvenc">NVIDIA NVENC</option>
              <option value="qsv">Intel QuickSync (QSV)</option>
              <option value="amf">AMD AMF</option>
              <option value="cpu">CPU (libx264)</option>
            </select>
            <select value={dbBackupSchedule} onChange={(e) => setDbBackupSchedule(e.target.value)} className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs">
              <option value="daily">DB Backup: Daily</option>
              <option value="weekly">DB Backup: Weekly</option>
              <option value="off">DB Backup: Off</option>
            </select>
          </div>

          <input type="password" value={tmdbKey} onChange={(e) => setTmdbKey(e.target.value)} placeholder="Optional TMDB API Key..." className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs" />

          <div className="space-y-2 pt-1 border-t border-[#374151]">
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="flex items-center gap-2"><Power className="w-3.5 h-3.5 text-[#10B981]" /> Auto-start silently on Windows login</span>
              <input type="checkbox" checked={autostart} onChange={(e) => setAutostart(e.target.checked)} className="w-4 h-4 accent-[#3B82F6] rounded" />
            </label>
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="flex items-center gap-2"><KeyRound className="w-3.5 h-3.5 text-[#3B82F6]" /> Require QR Pairing Key for remote devices</span>
              <input type="checkbox" checked={requireApiKey} onChange={(e) => setRequireApiKey(e.target.checked)} className="w-4 h-4 accent-[#3B82F6] rounded" />
            </label>
          </div>

          <button type="submit" disabled={Boolean(folderError)} className="w-full py-2.5 rounded-xl lv-btn-primary text-xs font-semibold flex items-center justify-center gap-1.5">
            <Check className="w-4 h-4" /> Save Settings &amp; Update QR
          </button>
        </form>
      </div>

      {resetConfirmOpen &&
        createPortal(
          <div onClick={() => setResetConfirmOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#F59E0B]">Reset Sync State &amp; Re-Verify All Backups?</h3>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                This removes missing/deleted file records from the database and clears sync history so your iPhone re-verifies every photo &amp; video against what actually exists on your PC disk. Files already present on disk will not be deleted.
              </p>
              <div className="flex gap-2">
                <button onClick={() => setResetConfirmOpen(false)} className="flex-1 py-2.5 rounded-xl border border-[#374151] text-xs font-semibold">Cancel</button>
                <button onClick={handleResetSyncState} className="flex-1 py-2.5 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold">Reset &amp; Re-Verify</button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {dupConfirm &&
        createPortal(
          <div onClick={() => setDupConfirm(null)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#EF4444]">Delete {dupConfirm.count} Duplicate File(s)?</h3>
              <p className="text-xs text-[#94A3B8]">Frees {dupConfirm.bytesLabel}. One original copy is always kept.</p>
              <div className="flex gap-2">
                <button onClick={() => setDupConfirm(null)} className="flex-1 py-2.5 rounded-xl border border-[#374151] text-xs font-semibold">Cancel</button>
                <button onClick={executeCleanDuplicates} className="flex-1 py-2.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold">Yes, Delete</button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {folderToDelete &&
        createPortal(
          <div onClick={() => setFolderToDelete(null)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold">Remove "{folderToDelete.label}"?</h3>
              <div className="space-y-2">
                <button onClick={() => handleRemoveFolder(false)} className="w-full py-2.5 px-4 rounded-xl border border-[#374151] text-xs font-semibold text-left">Stop Watching Only</button>
                <button onClick={() => handleRemoveFolder(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">Remove Folder &amp; Clear Its Photos from App</button>
              </div>
              <button onClick={() => setFolderToDelete(null)} className="w-full py-1.5 text-xs text-[#94A3B8]">Cancel</button>
            </div>
          </div>,
          document.body
        )}

      {pickerOpen &&
        createPortal(
          <div onClick={() => setPickerOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-lg p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold">{pickerMode === "excluded" ? "Select Excluded Folder" : "Select Folder on Windows PC"}</h3>
                <button onClick={() => setPickerOpen(false)}><X className="w-5 h-5" /></button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {drives.map((d) => (
                  <button key={d.mountpoint} onClick={() => browseTo(d.mountpoint)} className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${browsePath.startsWith(d.mountpoint) ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]" : "border-[#374151]"}`}>{d.mountpoint}</button>
                ))}
              </div>
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0F172A] text-xs">
                {browseParent && <button onClick={() => browseTo(browseParent)} className="p-1"><ArrowUp className="w-3.5 h-3.5" /></button>}
                <span className="truncate font-mono text-[11px]">{browsePath}</span>
              </div>
              <div className="flex gap-2">
                <input value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} placeholder="New folder name..." className="flex-1 px-3 py-1.5 rounded-xl bg-[#0F172A] border border-[#374151] text-xs" />
                <button type="button" onClick={handleCreateSubfolder} className="px-3 py-1.5 rounded-xl bg-[#1E293B] text-white text-xs font-medium flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Create</button>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#374151] border border-[#374151] rounded-xl">
                {browseDirs.map((dir) => (
                  <button key={dir.path} onClick={() => browseTo(dir.path)} className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-[#3B82F6]/10 text-left">
                    <span className="flex items-center gap-2 truncate"><FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />{dir.name}</span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8]" />
                  </button>
                ))}
              </div>
              <div className={`grid ${pickerMode === "excluded" ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
                <input value={newLabel} onChange={(e) => setNewLabel(e.target.value)} placeholder="Label (auto)" className="px-3 py-2 rounded-xl bg-[#0F172A] border border-[#374151] text-xs" />
                {pickerMode !== "excluded" && (
                  <select value={newType} onChange={(e) => setNewType(e.target.value)} className="px-3 py-2 rounded-xl bg-[#0F172A] border border-[#374151] text-xs">
                    <option value="media">Phone Photos &amp; Videos</option>
                    <option value="movie">Movies / Torrent Folder</option>
                    <option value="private">Private Vault (Hide from Disk)</option>
                  </select>
                )}
              </div>
              <button onClick={handleConfirmPicker} className={`w-full py-2.5 rounded-xl text-white text-xs font-semibold ${pickerMode === "excluded" ? "bg-[#EF4444]" : "lv-btn-primary"}`}>
                {pickerMode === "excluded" ? "Exclude This Folder Permanently" : "Add Selected Folder"}
              </button>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}