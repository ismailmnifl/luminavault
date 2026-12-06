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
  Settings,
  Sliders,
  Wifi,
  FolderCog,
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

function ToggleSwitch({ checked, onChange, accent = "bg-[#3B82F6]" }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ${
        checked ? accent : "bg-slate-300 dark:bg-[#334155]"
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ${
          checked ? "translate-x-[18px]" : "translate-x-[3px]"
        }`}
      />
    </button>
  );
}

function SettingRow({ icon: Icon, iconColor = "text-[#3B82F6]", iconBg = "bg-[#3B82F6]/12", title, description, right }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3.5 first:pt-1 last:pb-1">
      <div className="flex items-start gap-3 min-w-0">
        {Icon && (
          <div className={`w-8 h-8 rounded-xl ${iconBg} ${iconColor} flex items-center justify-center shrink-0 mt-0.5`}>
            <Icon className="w-4 h-4" />
          </div>
        )}
        <div className="min-w-0">
          <p className="text-[13px] font-semibold leading-snug">{title}</p>
          {description && <p className="text-[11px] text-[#94A3B8] mt-0.5 leading-relaxed">{description}</p>}
        </div>
      </div>
      <div className="shrink-0">{right}</div>
    </div>
  );
}

function DonutChart({ segments, centerValue, centerLabel, size = 112 }) {
  const strokeWidth = 12;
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

const SETTINGS_NAV = [
  { id: "general", label: "General & Pairing", desc: "QR, display & security", icon: Sliders },
  { id: "storage", label: "Storage & Drives", desc: "PC drives, folders & cleanup", icon: HardDrive },
  { id: "ai", label: "AI & Automation", desc: "Models, rules & shares", icon: Cpu },
  { id: "backups", label: "Backups & Import", desc: "Verify, snapshots & Takeout", icon: DatabaseBackup },
];

export default function SyncDrivesView({ onToast, onRefreshAll, onDisplaySettingsChanged, onAppLockChanged }) {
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
  const [docDrive, setDocDrive] = useState("D:\\");
  const [docFolder, setDocFolder] = useState("iPhone Documents");
  const [savingDocTarget, setSavingDocTarget] = useState(false);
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
  const [settingsTab, setSettingsTab] = useState("general");
  const [savingSettings, setSavingSettings] = useState(false);

  const [workflows, setWorkflows] = useState([]);
  const [wfForm, setWfForm] = useState({ name: "", filename_contains: "", action_type: "archive" });
  const [shares, setShares] = useState([]);
  const [shareForm, setShareForm] = useState({ title: "", password: "", is_photo_request: false, target_folder: "" });
  const [profiles, setProfiles] = useState([]);
  const [newProfileName, setNewProfileName] = useState("");
  const [appLockEnabled, setAppLockEnabled] = useState(false);
  const [appLockPin, setAppLockPin] = useState("");
  const [appLockCurrentPin, setAppLockCurrentPin] = useState("");
  const [savingAppLock, setSavingAppLock] = useState(false);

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
      const [drv, fld, excl, ai, setRes, stats, libStats, qr, hlth, bkpRes, wfRes, shRes, profRes, docCfg] = await Promise.all([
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
        api.getDocConfig().catch(() => null),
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
      if (docCfg) {
        setDocDrive(docCfg.drive || drv.drives?.[0]?.mountpoint || "D:\\");
        setDocFolder(docCfg.folder_name || "iPhone Documents");
      } else {
        setDocDrive(drv.drives?.[0]?.mountpoint || "D:\\");
      }
      setStorageTemplate(setRes.storage_template || "flat");
      setPhoneDisplayName(setRes.phone_display_name || "");
      api.getAppLockStatus().then((st) => setAppLockEnabled(Boolean(st?.enabled))).catch(() => {});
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
      onToast?.("Preference saved", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleToggleInstant = async (key, value, setter) => {
    setter(value);
    try {
      await api.updateSettings({ [key]: value });
      if (key === "require_api_key") {
        setQrInfo(await api.qrInfo());
      }
      onToast?.("Setting updated", "success");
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
    if (e) e.preventDefault();
    const err = validateFolderName(uploadFolder);
    if (err) {
      onToast?.(err, "error");
      return;
    }
    setSavingSettings(true);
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
      onToast?.("Settings saved & QR updated", "success");
    } catch (err2) {
      onToast?.(err2.message, "error");
    } finally {
      setSavingSettings(false);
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
    <div className="max-w-6xl mx-auto space-y-6 pb-8">
      {/* Top Settings Title Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl lv-btn-primary flex items-center justify-center shadow-glow">
            <Settings className="w-5 h-5 text-white" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">Settings</h1>
            <p className="text-xs text-[#94A3B8]">
              Configure device pairing, storage drives, AI indexing, and backups
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border ${
              ts.running
                ? "bg-[#10B981]/10 border-[#10B981]/30 text-[#10B981]"
                : "bg-[#F59E0B]/10 border-[#F59E0B]/30 text-[#F59E0B]"
            }`}
          >
            <Wifi className="w-3.5 h-3.5" />
            {ts.running ? `Tailscale • ${ts.self_ip || "Online"}` : "LAN Mode"}
          </span>
          <button
            type="button"
            onClick={() => handleSaveSettings()}
            disabled={savingSettings || Boolean(folderError)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold shadow-sm disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            {savingSettings ? "Saving..." : "Save Changes"}
          </button>
        </div>
      </div>

      {/* Horizontal Top Settings Navigation Bar */}
      <div className="glass-card p-1.5 grid grid-cols-2 md:grid-cols-4 gap-1.5">
        {SETTINGS_NAV.map((item) => {
          const Icon = item.icon;
          const active = settingsTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSettingsTab(item.id)}
              className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-left transition-all ${
                active
                  ? "bg-[#3B82F6]/12 text-[#3B82F6] border border-[#3B82F6]/25 shadow-sm"
                  : "text-slate-600 dark:text-[#94A3B8] hover:bg-slate-100 dark:hover:bg-[#0F172A]/60 border border-transparent"
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  active ? "bg-[#3B82F6] text-white" : "bg-slate-100 dark:bg-[#0F172A] text-[#94A3B8]"
                }`}
              >
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className={`text-xs font-semibold truncate ${active ? "text-[#3B82F6]" : "text-slate-900 dark:text-white"}`}>
                  {item.label}
                </p>
                <p className="text-[10px] text-[#94A3B8] truncate hidden sm:block">{item.desc}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* Settings Content Pane */}
      <div className="space-y-5 min-w-0">
          {/* ======================== GENERAL & PAIRING ======================== */}
          {settingsTab === "general" && (
            <>
              {/* QR Pairing Card */}
              {qrInfo && (
                <div className="glass-card p-6 flex flex-col sm:flex-row items-center gap-6 border-[#3B82F6]/25">
                  <div className="p-3.5 rounded-2xl bg-white shadow-md shrink-0 border border-slate-100">
                    <QRCodeSVG value={qrInfo.qr_url} size={132} level="M" />
                  </div>
                  <div className="flex-1 space-y-2.5 text-center sm:text-left min-w-0">
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      <QrCode className="w-4 h-4 text-[#3B82F6]" />
                      <h3 className="text-sm font-bold">Pair Your iPhone</h3>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          qrInfo.tailscale_ready
                            ? "bg-[#10B981]/15 text-[#10B981]"
                            : "bg-[#F59E0B]/15 text-[#F59E0B]"
                        }`}
                      >
                        {qrInfo.tailscale_ready ? "Tailscale HTTPS Ready" : "LAN Fallback"}
                      </span>
                    </div>
                    <p className="text-xs text-[#94A3B8] leading-relaxed">
                      Scan with the LuminaVault iOS app to auto-configure your server URL, backup drive (
                      <strong className="text-slate-700 dark:text-slate-200">{qrInfo.drive}</strong>), and folder (
                      <strong className="text-slate-700 dark:text-slate-200">{qrInfo.folder}</strong>).
                    </p>
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 pt-1">
                      <span className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] font-mono text-[11px] truncate max-w-full">
                        {qrInfo.pc_url}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.testPush();
                          onToast?.(`Sent notification to ${res.sent} device(s)`, "info");
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]/50 text-xs font-medium"
                      >
                        <Bell className="w-3.5 h-3.5 text-[#3B82F6]" /> Ping Phone
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Device & System Preferences Card */}
              <div className="glass-card p-6 space-y-2">
                <div className="pb-2 border-b border-slate-200 dark:border-[#374151]">
                  <h3 className="text-sm font-bold">Device &amp; System</h3>
                  <p className="text-[11px] text-[#94A3B8]">Customize device naming, startup behavior, and pairing security.</p>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-[#374151]">
                  <SettingRow
                    icon={Smartphone}
                    title="Phone Display Name"
                    description={`${syncStats.total_synced.toLocaleString()} file(s) synced so far`}
                    right={
                      <input
                        value={phoneDisplayName}
                        onChange={(e) => setPhoneDisplayName(e.target.value)}
                        maxLength={48}
                        placeholder={detectedPhoneName}
                        className="w-44 sm:w-52 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      />
                    }
                  />
                  <SettingRow
                    icon={Power}
                    iconColor="text-[#10B981]"
                    iconBg="bg-[#10B981]/12"
                    title="Auto-start on Windows login"
                    description="Launch LuminaVault silently in the system tray when your PC boots"
                    right={
                      <ToggleSwitch
                        checked={autostart}
                        onChange={(val) => handleToggleInstant("autostart", val, setAutostart)}
                        accent="bg-[#10B981]"
                      />
                    }
                  />
                  <SettingRow
                    icon={KeyRound}
                    title="Require QR Pairing Key"
                    description="Enforce an API security key for remote devices connecting over Tailscale"
                    right={
                      <ToggleSwitch
                        checked={requireApiKey}
                        onChange={(val) => handleToggleInstant("require_api_key", val, setRequireApiKey)}
                      />
                    }
                  />
                </div>
              </div>

              {/* Library Display Preferences */}
              <div className="glass-card p-6 space-y-2">
                <div className="pb-2 border-b border-slate-200 dark:border-[#374151]">
                  <h3 className="text-sm font-bold">Library Display</h3>
                  <p className="text-[11px] text-[#94A3B8]">Control how photos and memories are organized in your gallery.</p>
                </div>

                <div className="divide-y divide-slate-200 dark:divide-[#374151]">
                  <SettingRow
                    icon={Calendar}
                    title="Group by Date & Timeline Scrubber"
                    description="Show month headers and the right-side quick year scrubber"
                    right={
                      <ToggleSwitch
                        checked={showTimelineGrouping}
                        onChange={(val) => handleToggleDisplayPref("show_timeline_grouping", val)}
                      />
                    }
                  />
                  <SettingRow
                    icon={Sparkles}
                    iconColor="text-[#8B5CF6]"
                    iconBg="bg-[#8B5CF6]/12"
                    title='Show "On This Day" Memories'
                    description="Display the top carousel of memories from previous years"
                    right={
                      <ToggleSwitch
                        checked={showMemories}
                        onChange={(val) => handleToggleDisplayPref("show_memories", val)}
                        accent="bg-[#8B5CF6]"
                      />
                    }
                  />
                </div>
              </div>

              {/* App-Wide PIN Lock */}
              <div className="glass-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center">
                      <Lock className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">App-Wide PIN Lock</h3>
                      <p className="text-[11px] text-[#94A3B8]">
                        {appLockEnabled
                          ? "Enabled — PIN required when opening the desktop app"
                          : "Disabled — anyone on this PC can open LuminaVault"}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${
                      appLockEnabled ? "bg-[#10B981]/15 text-[#10B981]" : "bg-slate-200 dark:bg-[#334155] text-[#94A3B8]"
                    }`}
                  >
                    {appLockEnabled ? "Protected" : "Off"}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {appLockEnabled && (
                    <input
                      type="password"
                      inputMode="numeric"
                      value={appLockCurrentPin}
                      onChange={(e) => setAppLockCurrentPin(e.target.value)}
                      placeholder="Current PIN (required to change/disable)"
                      className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                    />
                  )}
                  <input
                    type="password"
                    inputMode="numeric"
                    value={appLockPin}
                    onChange={(e) => setAppLockPin(e.target.value)}
                    placeholder={appLockEnabled ? "New PIN (4-8 digits)" : "Set 4-8 digit App PIN"}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingAppLock || !appLockPin.trim()}
                    onClick={async () => {
                      setSavingAppLock(true);
                      try {
                        await api.setAppLock(true, appLockPin.trim(), appLockCurrentPin.trim() || null);
                        setAppLockEnabled(true);
                        sessionStorage.setItem("lv_app_unlocked", "1");
                        onAppLockChanged?.(true);
                        setAppLockPin("");
                        setAppLockCurrentPin("");
                        onToast?.("App-Wide PIN enabled!", "success");
                      } catch (err) {
                        onToast?.(err.message, "error");
                      } finally {
                        setSavingAppLock(false);
                      }
                    }}
                    className="px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold disabled:opacity-40"
                  >
                    {appLockEnabled ? "Update PIN" : "Enable App PIN"}
                  </button>

                  {appLockEnabled && (
                    <button
                      type="button"
                      disabled={savingAppLock || !appLockCurrentPin.trim()}
                      onClick={async () => {
                        setSavingAppLock(true);
                        try {
                          await api.setAppLock(false, null, appLockCurrentPin.trim());
                          setAppLockEnabled(false);
                          onAppLockChanged?.(false);
                          setAppLockPin("");
                          setAppLockCurrentPin("");
                          onToast?.("App-Wide PIN disabled", "info");
                        } catch (err) {
                          onToast?.(err.message, "error");
                        } finally {
                          setSavingAppLock(false);
                        }
                      }}
                      className="px-4 py-2 rounded-xl bg-[#EF4444]/15 text-[#EF4444] border border-[#EF4444]/30 text-xs font-semibold disabled:opacity-40"
                    >
                      Disable App PIN
                    </button>
                  )}
                </div>
              </div>

              {/* Family Profiles */}
              <div className="glass-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#10B981]/12 text-[#10B981] flex items-center justify-center">
                      <Users className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">Family Profiles ({profiles.length})</h3>
                      <p className="text-[11px] text-[#94A3B8]">Separate libraries and sync targets for family members</p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                      placeholder="New member name..."
                      className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#10B981]"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!newProfileName.trim()) return;
                        await api.createProfile({ name: newProfileName.trim() });
                        setNewProfileName("");
                        loadAll();
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-[#10B981] text-white text-xs font-semibold"
                    >
                      Add
                    </button>
                  </div>
                </div>
                {profiles.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {profiles.map((p) => (
                      <div
                        key={p.id}
                        className="px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] flex items-center justify-between text-xs"
                      >
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                          <span className="font-semibold">{p.name}</span>
                          {p.is_admin && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#3B82F6]/15 text-[#3B82F6]">
                              Owner
                            </span>
                          )}
                        </div>
                        {!p.is_admin && (
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteProfile(p.id);
                              loadAll();
                            }}
                            className="text-[#94A3B8] hover:text-[#EF4444]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ======================== STORAGE & DRIVES ======================== */}
          {settingsTab === "storage" && (
            <>
              {/* Storage Breakdown Donut Charts */}
              {pcStats && (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                  <div className="glass-card p-5 space-y-4">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center">
                        <Smartphone className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold">{phoneStats?.device_name || detectedPhoneName}</h3>
                        <p className="text-[11px] text-[#94A3B8]">
                          {phoneStats
                            ? `${phoneStats.phone_total.toLocaleString()} items • ${formatBytes(phoneStats.total_bytes || 0)}`
                            : "Waiting for iPhone scan"}
                        </p>
                      </div>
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
                            <span className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />
                              Photos ({(phoneStats.photos_count ?? 0).toLocaleString()})
                            </span>
                            <span className="font-mono font-semibold">{formatBytes(phoneStats.photos_bytes || 0)}</span>
                          </div>
                          <div className="flex items-center justify-between">
                            <span className="flex items-center gap-2">
                              <span className="w-2.5 h-2.5 rounded-full bg-[#06B6D4]" />
                              Videos ({(phoneStats.videos_count ?? 0).toLocaleString()})
                            </span>
                            <span className="font-mono font-semibold">{formatBytes(phoneStats.videos_bytes || 0)}</span>
                          </div>
                          {phoneStats.device_free_bytes > 0 && (
                            <div className="flex items-center justify-between text-[#10B981]">
                              <span className="flex items-center gap-2">
                                <span className="w-2.5 h-2.5 rounded-full bg-[#10B981]" />
                                Available
                              </span>
                              <span className="font-mono font-semibold">{formatBytes(phoneStats.device_free_bytes)}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-[#94A3B8] py-4">
                        Open the LuminaVault iPhone app and tap Scan Library to populate live device storage charts.
                      </p>
                    )}
                  </div>

                  <div className="glass-card p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-xl bg-[#06B6D4]/12 text-[#06B6D4] flex items-center justify-center">
                          <BarChart3 className="w-4 h-4" />
                        </div>
                        <div>
                          <h3 className="text-sm font-bold">PC Library Breakdown</h3>
                          <p className="text-[11px] text-[#94A3B8]">
                            {(pcStats.photos_count + pcStats.videos_count + pcStats.private_count).toLocaleString()} media •{" "}
                            {(pcStats.movies_count + pcStats.series_episodes_count + pcStats.anime_episodes_count).toLocaleString()} watch
                          </p>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-full bg-[#3B82F6]/15 text-[#3B82F6] text-[11px] font-semibold">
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
                          <span className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#3B82F6]" />
                            Photos ({pcStats.photos_count.toLocaleString()})
                          </span>
                          <span className="font-mono font-semibold">{formatBytes(pcStats.photos_bytes)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#06B6D4]" />
                            Videos ({pcStats.videos_count.toLocaleString()})
                          </span>
                          <span className="font-mono font-semibold">{formatBytes(pcStats.videos_bytes)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#EF4444]" />
                            Private Vault ({pcStats.private_count.toLocaleString()})
                          </span>
                          <span className="font-mono font-semibold">{formatBytes(pcStats.private_bytes)}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2">
                            <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                            Watch
                          </span>
                          <span className="font-mono font-semibold">{formatBytes(pcStats.watch_bytes)}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* PC Drives Grid */}
              <div
                className={`grid gap-4 ${
                  drives.length <= 1
                    ? "grid-cols-1"
                    : drives.length === 2
                    ? "grid-cols-1 md:grid-cols-2"
                    : "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
                }`}
              >
                {drives.map((d) => {
                  const isTarget = d.mountpoint === uploadDrive;
                  return (
                    <div
                      key={d.mountpoint}
                      className={`glass-card p-4 space-y-2.5 ${isTarget ? "border-[#3B82F6]/45" : ""}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center shrink-0">
                            <HardDrive className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-sm font-bold whitespace-nowrap">Drive {d.mountpoint}</h4>
                              {isTarget && (
                                <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#3B82F6]/15 text-[#3B82F6] whitespace-nowrap shrink-0">
                                  SYNC TARGET
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-[#94A3B8]">{d.fstype}</p>
                          </div>
                        </div>
                        <span className="text-xs font-semibold text-[#3B82F6] whitespace-nowrap shrink-0">{d.free_gb} GB free</span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#0F172A] overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: `${Math.min(100, d.used_percent)}%`, background: "var(--gradient-backup)" }}
                        />
                      </div>
                      <p className="text-[11px] text-[#94A3B8] text-right">
                        {d.total_gb} GB total ({d.used_percent}% used)
                      </p>
                    </div>
                  );
                })}
              </div>

              {/* Backup Destination & Organization */}
              <form onSubmit={handleSaveSettings} className="glass-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#374151]">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center">
                      <FolderCog className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">Backup Destination &amp; Folder Structure</h3>
                      <p className="text-[11px] text-[#94A3B8]">Choose where incoming phone photos &amp; videos are stored on your PC.</p>
                    </div>
                  </div>
                  <button type="submit" disabled={Boolean(folderError)} className="px-3.5 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold disabled:opacity-50">
                    Apply Target
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-semibold text-[#94A3B8]">Target PC Drive</label>
                    <select
                      value={uploadDrive}
                      onChange={(e) => setUploadDrive(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                    >
                      {drives.map((d) => (
                        <option key={d.mountpoint} value={d.mountpoint}>
                          {d.mountpoint} ({d.free_gb} GB free)
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-semibold text-[#94A3B8]">Device Backup Folder</label>
                    <input
                      value={uploadFolder}
                      onChange={(e) => setUploadFolder(e.target.value)}
                      maxLength={64}
                      placeholder={detectedPhoneName}
                      className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-[11px] font-semibold text-[#94A3B8]">Subfolder Template</label>
                    <select
                      value={storageTemplate}
                      onChange={(e) => setStorageTemplate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                    >
                      {STORAGE_TEMPLATE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {folderError ? (
                  <p className="text-xs text-[#EF4444]">{folderError}</p>
                ) : (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-[11px] font-mono truncate">
                    Preview:{" "}
                    <span className="text-[#3B82F6]">
                      {uploadDrive}LuminaVaultBackups\{uploadFolder.trim()}{activeTemplateSuffix}\IMG_001.HEIC
                    </span>
                  </div>
                )}

                {/* Phone Documents Destination */}
                <div className="pt-4 mt-2 border-t border-slate-200 dark:border-[#374151] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-xs font-bold">Phone Documents Destination</h4>
                      <p className="text-[11px] text-[#94A3B8]">
                        Choose where synced iPhone documents are saved on your PC.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={savingDocTarget}
                      onClick={async () => {
                        setSavingDocTarget(true);
                        try {
                          const saved = await api.saveDocConfig(
                            docDrive || "D:\\",
                            docFolder.trim() || "iPhone Documents"
                          );
                          setDocDrive(saved.drive || docDrive);
                          setDocFolder(saved.folder_name || docFolder);
                          onToast?.(`Documents destination saved (${saved.destination})`, "success");
                        } catch (err) {
                          onToast?.(err.message, "error");
                        } finally {
                          setSavingDocTarget(false);
                        }
                      }}
                      className="px-3.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] text-xs font-semibold disabled:opacity-50"
                    >
                      {savingDocTarget ? "Saving..." : "Apply Docs Target"}
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">Documents PC Drive</label>
                      <select
                        value={docDrive}
                        onChange={(e) => setDocDrive(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      >
                        {drives.map((d) => (
                          <option key={d.mountpoint} value={d.mountpoint}>
                            {d.mountpoint} ({d.free_gb} GB free)
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">Documents Folder Name</label>
                      <input
                        value={docFolder}
                        onChange={(e) => setDocFolder(e.target.value)}
                        maxLength={64}
                        placeholder="iPhone Documents"
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                  </div>
                  <div className="px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-[11px] font-mono truncate">
                    Docs Path:{" "}
                    <span className="text-[#06B6D4]">
                      {docDrive}LuminaVaultBackups\{docFolder.trim() || "iPhone Documents"}
                    </span>
                  </div>
                </div>
              </form>

              {/* Watched Folders */}
              <div className="glass-card p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold">Indexed PC Folders</h3>
                    <p className="text-[11px] text-[#94A3B8]">Add or remove local folders across drives — LuminaVault unifies them in-place.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openPicker("watched")}
                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold shadow-glow"
                  >
                    <FolderPlus className="w-4 h-4" /> Add Folder
                  </button>
                </div>
                {folders.length > 0 && (
                  <div className="divide-y divide-slate-200 dark:divide-[#374151]">
                    {folders.map((f) => (
                      <div key={f.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-[#0F172A] flex items-center justify-center shrink-0">
                            {f.folder_type === "movie" ? (
                              <Film className="w-4 h-4 text-[#06B6D4]" />
                            ) : f.is_private ? (
                              <Lock className="w-4 h-4 text-[#EF4444]" />
                            ) : (
                              <FolderOpen className="w-4 h-4 text-[#3B82F6]" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <span className="text-xs font-semibold">{f.label}</span>
                            <p className="text-[11px] text-[#94A3B8] truncate">
                              {f.path} • {(f.item_count || 0).toLocaleString()} items
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.scanFolder(f.id);
                              onToast?.(`Scanning "${f.label}"...`, "info");
                            }}
                            className="p-2 rounded-xl border border-slate-200 dark:border-[#374151] text-[#94A3B8] hover:text-[#3B82F6]"
                            title="Re-scan folder"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                          </button>
                          {!f.is_private && (
                            <button
                              type="button"
                              onClick={() => handleMarkPrivate(f)}
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-[#374151] text-[11px] text-[#94A3B8] hover:text-[#EF4444]"
                            >
                              <Lock className="w-3 h-3" /> Make Private
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setFolderToDelete(f)}
                            className="p-2 rounded-xl border border-slate-200 dark:border-[#374151] text-[#94A3B8] hover:text-[#EF4444]"
                            title="Remove folder"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Excluded Folders + Duplicate Finder */}
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <div className="glass-card p-5 space-y-4 border-[#EF4444]/20">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#EF4444]/12 text-[#EF4444] flex items-center justify-center">
                        <ShieldOff className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold">Excluded Folders</h3>
                        <p className="text-[11px] text-[#94A3B8]">Permanently ignored across the entire app.</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openPicker("excluded")}
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
                    >
                      <Plus className="w-3.5 h-3.5" /> Exclude
                    </button>
                  </div>
                  {excludedFolders.length > 0 ? (
                    <div className="divide-y divide-slate-200 dark:divide-[#374151]">
                      {excludedFolders.map((ef) => (
                        <div key={ef.id} className="py-2.5 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#EF4444]">{ef.label}</p>
                            <p className="text-[11px] text-[#94A3B8] truncate">{ef.path}</p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.removeExcludedFolder(ef.id);
                              loadAll();
                            }}
                            className="p-2 rounded-xl border border-slate-200 dark:border-[#374151] text-[#94A3B8] hover:text-[#EF4444]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#94A3B8]">No excluded folders configured.</p>
                  )}
                </div>

                <div className="glass-card p-5 space-y-4 border-[#F59E0B]/20">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-[#F59E0B]/12 text-[#F59E0B] flex items-center justify-center">
                        <CopyCheck className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold">Duplicate Finder</h3>
                        <p className="text-[11px] text-[#94A3B8]">Exact byte-identical files via SHA-256.</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {dupGroups.length > 0 && (
                        <button
                          type="button"
                          onClick={promptCleanAllDuplicates}
                          className="px-3 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
                        >
                          Clean ({formatBytes(dupReclaimable)})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={handleScanDuplicates}
                        disabled={dupLoading}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${dupLoading ? "animate-spin" : ""}`} />
                        {dupLoading ? "Checking..." : "Scan"}
                      </button>
                    </div>
                  </div>
                  {dupScanned && dupGroups.length === 0 ? (
                    <div className="p-3 rounded-xl border border-dashed border-slate-200 dark:border-[#374151] text-xs text-[#10B981] text-center">
                      No exact duplicate photos or videos found!
                    </div>
                  ) : dupGroups.length > 0 ? (
                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {dupGroups.map((grp) => (
                        <div
                          key={grp.file_hash}
                          className="p-2.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] flex items-center justify-between gap-3"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {grp.items[0]?.thumb_url && (
                              <img src={grp.items[0].thumb_url} alt="" className="w-9 h-9 rounded-lg object-cover shrink-0" />
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-semibold truncate">
                                {grp.items[0]?.filename} ({grp.count} copies)
                              </p>
                              <p className="text-[11px] text-[#94A3B8]">Save {formatBytes(grp.reclaimable_bytes)}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => promptCleanGroupDuplicates(grp)}
                            className="px-2.5 py-1 rounded-lg bg-[#EF4444]/15 text-[#EF4444] text-[11px] font-semibold"
                          >
                            Keep 1
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#94A3B8]">Run a scan to find and reclaim space from duplicate files.</p>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ======================== AI & AUTOMATION ======================== */}
          {settingsTab === "ai" && (
            <>
              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                {/* Local AI Engine */}
                <div className="glass-card p-6 space-y-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#06B6D4]/12 text-[#06B6D4] flex items-center justify-center">
                        <Cpu className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold">Local AI Engine</h3>
                        <p className="text-[11px] text-[#94A3B8]">Semantic Search • Face Clustering • OCR</p>
                      </div>
                    </div>
                    <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#3B82F6]/15 text-[#3B82F6]">
                      {aiStatus.running ? aiStatus.stage : "Idle"}
                    </span>
                  </div>
                  <div className="p-3.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] flex justify-between text-xs">
                    <span className="text-[#94A3B8]">Pending AI Queue</span>
                    <span className="font-bold font-mono">{(aiStatus.pending_queue || 0).toLocaleString()} items</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {aiStatus.running && !aiStatus.paused ? (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.pauseAi();
                          onToast?.("Pausing AI worker...", "info");
                        }}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause AI
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.runAi(100, true);
                          onToast?.("AI indexing started", "success");
                        }}
                        className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
                      >
                        <Play className="w-3.5 h-3.5" /> Run AI Indexer
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await api.reclusterPeople();
                        onToast?.(`Grouped ${res.groups_created} people`, "success");
                        onRefreshAll?.();
                      }}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-medium hover:border-[#3B82F6]/50"
                    >
                      <Users className="w-3.5 h-3.5" /> Re-cluster People
                    </button>
                  </div>
                </div>

                {/* Vision, Transcoding & Metadata */}
                <form onSubmit={handleSaveSettings} className="glass-card p-6 space-y-3.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-sm font-bold">Models, Transcoding &amp; Metadata</h3>
                      <p className="text-[11px] text-[#94A3B8]">Configure Ollama vision, hardware acceleration, and TMDB.</p>
                    </div>
                    <button type="submit" className="px-3 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold">
                      Save
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">Ollama URL</label>
                      <input
                        value={ollamaUrl}
                        onChange={(e) => setOllamaUrl(e.target.value)}
                        placeholder="http://127.0.0.1:11434"
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">Ollama Vision Model</label>
                      <input
                        value={ollamaModel}
                        onChange={(e) => setOllamaModel(e.target.value)}
                        placeholder="e.g. llava"
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">Watch HW Acceleration</label>
                      <select
                        value={hwAccel}
                        onChange={(e) => setHwAccel(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      >
                        <option value="auto">Auto Detect</option>
                        <option value="nvenc">NVIDIA NVENC</option>
                        <option value="qsv">Intel QuickSync (QSV)</option>
                        <option value="amf">AMD AMF</option>
                        <option value="cpu">CPU (libx264)</option>
                      </select>
                    </div>
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold text-[#94A3B8]">TMDB API Key (Optional)</label>
                      <input
                        type="password"
                        value={tmdbKey}
                        onChange={(e) => setTmdbKey(e.target.value)}
                        placeholder="TMDB key for movie posters..."
                        className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs outline-none focus:border-[#3B82F6]"
                      />
                    </div>
                  </div>
                </form>
              </div>

              {/* Automation Workflows & Share Links */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="glass-card p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#3B82F6] flex items-center gap-1.5">
                    <Workflow className="w-3.5 h-3.5" /> Automation Rules ({workflows.length})
                  </h3>
                  <div className="space-y-2 text-xs">
                    <input
                      value={wfForm.name}
                      onChange={(e) => setWfForm((f) => ({ ...f, name: e.target.value }))}
                      placeholder="Rule name (e.g. Archive Screenshots)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
                    />
                    <div className="flex gap-2">
                      <input
                        value={wfForm.filename_contains}
                        onChange={(e) => setWfForm((f) => ({ ...f, filename_contains: e.target.value }))}
                        placeholder="Filename contains..."
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
                      />
                      <select
                        value={wfForm.action_type}
                        onChange={(e) => setWfForm((f) => ({ ...f, action_type: e.target.value }))}
                        className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
                      >
                        <option value="archive">Archive</option>
                        <option value="move_to_vault">Move to Vault</option>
                      </select>
                    </div>
                    <button
                      type="button"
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
                      className="w-full py-2 rounded-xl lv-btn-primary font-semibold"
                    >
                      Add Rule
                    </button>
                    {workflows.map((w) => (
                      <div key={w.id} className="flex items-center justify-between text-[11px] pt-2 border-t border-slate-200 dark:border-[#374151]">
                        <span className="truncate font-medium">{w.name}</span>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteWorkflow(w.id);
                            loadAll();
                          }}
                          className="text-[#EF4444]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="glass-card p-5 space-y-3">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#06B6D4] flex items-center gap-1.5">
                    <Share2 className="w-3.5 h-3.5" /> Share &amp; Photo Request Links ({shares.length})
                  </h3>
                  <div className="space-y-2 text-xs">
                    <input
                      value={shareForm.title}
                      onChange={(e) => setShareForm((f) => ({ ...f, title: e.target.value }))}
                      placeholder="Title (e.g. Wedding Photo Request)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
                    />
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={shareForm.password}
                        onChange={(e) => setShareForm((f) => ({ ...f, password: e.target.value }))}
                        placeholder="Optional password"
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151]"
                      />
                      <label className="flex items-center gap-1.5 text-[11px] px-2">
                        <input
                          type="checkbox"
                          checked={shareForm.is_photo_request}
                          onChange={(e) => setShareForm((f) => ({ ...f, is_photo_request: e.target.checked }))}
                          className="accent-[#06B6D4]"
                        />
                        Request
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!shareForm.title.trim()) return;
                        const res = await api.createShare(shareForm);
                        const fullUrl = `${window.location.origin}/share/${res.token}`;
                        setShareForm({ title: "", password: "", is_photo_request: false, target_folder: "" });
                        loadAll();
                        await navigator.clipboard?.writeText(fullUrl).catch(() => {});
                        onToast?.(`Share link copied: ${fullUrl}`, "success");
                      }}
                      className="w-full py-2 rounded-xl bg-[#06B6D4] text-black font-semibold"
                    >
                      Create &amp; Copy Link
                    </button>
                    {shares.slice(0, 4).map((s) => (
                      <div key={s.id} className="flex items-center justify-between text-[11px] pt-2 border-t border-slate-200 dark:border-[#374151]">
                        <a href={`/share/${s.token}`} target="_blank" rel="noreferrer" className="truncate font-mono text-[#3B82F6] hover:underline">
                          /share/{s.token.slice(0, 10)}…
                        </a>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.deleteShare(s.id);
                            loadAll();
                          }}
                          className="text-[#EF4444]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ======================== BACKUPS & IMPORT ======================== */}
          {settingsTab === "backups" && (
            <>
              <div className="glass-card p-6 space-y-4 border-[#06B6D4]/25">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[#06B6D4]/12 text-[#06B6D4] flex items-center justify-center">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">Backup Verification &amp; Re-Sync Recovery</h3>
                      <p className="text-xs text-[#94A3B8]">
                        Verify which backed-up files exist on your PC disk and re-sync any missing items from your iPhone.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleVerifyBackupsOnDisk}
                      disabled={verifyingDisk}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${verifyingDisk ? "animate-spin" : ""}`} />
                      {verifyingDisk ? "Verifying Disk..." : "Verify Backups on Disk"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setResetConfirmOpen(true)}
                      disabled={verifyingDisk}
                      className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#F59E0B]/40 bg-[#F59E0B]/12 text-[#F59E0B] text-xs font-semibold hover:bg-[#F59E0B]/20"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reset Sync &amp; Re-Backup All
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                <form onSubmit={handleImportTakeout} className="glass-card p-6 space-y-3.5 border-[#10B981]/20">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#10B981]/12 text-[#10B981] flex items-center justify-center">
                      <FileArchive className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold">Google Takeout / iCloud Export Importer</h3>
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
                    <button
                      type="submit"
                      disabled={importingTakeout || !takeoutPath.trim()}
                      className="px-4 py-2 rounded-xl bg-[#10B981] text-white text-xs font-semibold disabled:opacity-40"
                    >
                      {importingTakeout ? "Importing..." : "Import Folder"}
                    </button>
                  </div>
                </form>

                <div className="glass-card p-6 space-y-3.5 border-[#3B82F6]/20">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-xl bg-[#3B82F6]/12 text-[#3B82F6] flex items-center justify-center">
                        <DatabaseBackup className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold">Database &amp; Config Backups</h3>
                        <p className="text-[11px] text-[#94A3B8]">
                          {backups.length} snapshot(s) saved • {dbBackupSchedule} schedule
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={dbBackupSchedule}
                        onChange={(e) => handleToggleInstant("db_backup_schedule", e.target.value, setDbBackupSchedule)}
                        className="px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] text-xs"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="off">Off</option>
                      </select>
                      <button
                        type="button"
                        onClick={async () => {
                          const res = await api.createBackup();
                          onToast?.(`Backup snapshot created: ${res.snapshot}`, "success");
                          loadAll();
                        }}
                        className="px-3.5 py-1.5 rounded-xl lv-btn-primary text-xs font-semibold"
                      >
                        Backup Now
                      </button>
                    </div>
                  </div>
                  {backups.length > 0 && (
                    <div className="max-h-28 overflow-y-auto space-y-1.5 text-[11px] text-[#94A3B8] pt-1">
                      {backups.slice(0, 5).map((b) => (
                        <div key={b.name} className="flex justify-between px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#0F172A]">
                          <span className="font-mono truncate">{b.name}</span>
                          <span className="shrink-0 ml-2">{formatBytes(b.size_bytes)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

      {/* ======================== MODALS ======================== */}
      {resetConfirmOpen &&
        createPortal(
          <div onClick={() => setResetConfirmOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-md flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#F59E0B]">Reset Sync State &amp; Re-Verify All Backups?</h3>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                This removes missing/deleted file records from the database and clears sync history so your iPhone re-verifies every photo &amp; video against what actually exists on your PC disk. Files already present on disk will not be deleted.
              </p>
              <div className="flex gap-2">
                <button onClick={() => setResetConfirmOpen(false)} className="flex-1 py-2.5 rounded-xl border border-[#374151] text-xs font-semibold">
                  Cancel
                </button>
                <button onClick={handleResetSyncState} className="flex-1 py-2.5 rounded-xl bg-[#F59E0B] text-black text-xs font-semibold">
                  Reset &amp; Re-Verify
                </button>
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
                <button onClick={() => setDupConfirm(null)} className="flex-1 py-2.5 rounded-xl border border-[#374151] text-xs font-semibold">
                  Cancel
                </button>
                <button onClick={executeCleanDuplicates} className="flex-1 py-2.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold">
                  Yes, Delete
                </button>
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
                <button onClick={() => handleRemoveFolder(false)} className="w-full py-2.5 px-4 rounded-xl border border-[#374151] text-xs font-semibold text-left">
                  Stop Watching Only
                </button>
                <button onClick={() => handleRemoveFolder(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">
                  Remove Folder &amp; Clear Its Photos from App
                </button>
              </div>
              <button onClick={() => setFolderToDelete(null)} className="w-full py-1.5 text-xs text-[#94A3B8]">
                Cancel
              </button>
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
                <button onClick={() => setPickerOpen(false)}>
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {drives.map((d) => (
                  <button
                    key={d.mountpoint}
                    onClick={() => browseTo(d.mountpoint)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-medium border ${
                      browsePath.startsWith(d.mountpoint) ? "border-[#3B82F6] bg-[#3B82F6]/15 text-[#3B82F6]" : "border-[#374151]"
                    }`}
                  >
                    {d.mountpoint}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0F172A] text-xs">
                {browseParent && (
                  <button onClick={() => browseTo(browseParent)} className="p-1">
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                )}
                <span className="truncate font-mono text-[11px]">{browsePath}</span>
              </div>
              <div className="flex gap-2">
                <input
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder name..."
                  className="flex-1 px-3 py-1.5 rounded-xl bg-[#0F172A] border border-[#374151] text-xs"
                />
                <button
                  type="button"
                  onClick={handleCreateSubfolder}
                  className="px-3 py-1.5 rounded-xl bg-[#1E293B] text-white text-xs font-medium flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" /> Create
                </button>
              </div>
              <div className="max-h-48 overflow-y-auto divide-y divide-[#374151] border border-[#374151] rounded-xl">
                {browseDirs.map((dir) => (
                  <button
                    key={dir.path}
                    onClick={() => browseTo(dir.path)}
                    className="w-full px-3 py-2 flex items-center justify-between text-xs hover:bg-[#3B82F6]/10 text-left"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <FolderOpen className="w-3.5 h-3.5 text-[#3B82F6]" />
                      {dir.name}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-[#94A3B8]" />
                  </button>
                ))}
              </div>
              <div className={`grid ${pickerMode === "excluded" ? "grid-cols-1" : "grid-cols-2"} gap-3`}>
                <input
                  value={newLabel}
                  onChange={(e) => setNewLabel(e.target.value)}
                  placeholder="Label (auto)"
                  className="px-3 py-2 rounded-xl bg-[#0F172A] border border-[#374151] text-xs"
                />
                {pickerMode !== "excluded" && (
                  <select
                    value={newType}
                    onChange={(e) => setNewType(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-[#0F172A] border border-[#374151] text-xs"
                  >
                    <option value="media">Phone Photos &amp; Videos</option>
                    <option value="movie">Movies / Torrent Folder</option>
                    <option value="private">Private Vault (Hide from Disk)</option>
                  </select>
                )}
              </div>
              <button
                onClick={handleConfirmPicker}
                className={`w-full py-2.5 rounded-xl text-white text-xs font-semibold ${
                  pickerMode === "excluded" ? "bg-[#EF4444]" : "lv-btn-primary"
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
