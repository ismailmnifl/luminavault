import React, { useEffect, useState, useCallback, useMemo } from "react";
import { createPortal } from "react-dom";
import {
  Lock,
  Unlock,
  KeyRound,
  Eye,
  EyeOff,
  ShieldCheck,
  ShieldAlert,
  FolderLock,
  Check,
  X,
  Play,
  Image as ImageIcon,
  Delete,
  UnlockKeyhole,
  ChevronLeft,
  ChevronRight,
  CheckSquare,
  Square,
  Trash2,
} from "lucide-react";
import { api } from "../api";

export default function PrivateVaultView({ vaultToken, setVaultToken, onToast, onVaultChanged }) {
  const [status, setStatus] = useState({
    has_pin: true,
    unlocked: false,
    private_count: 0,
    pending_review_count: 0,
  });
  const [pinInput, setPinInput] = useState("");
  const [confirmPinInput, setConfirmPinInput] = useState("");
  const [pinError, setPinError] = useState("");
  const [loading, setLoading] = useState(false);

  const [vaultData, setVaultData] = useState({ items: [], folders: [], movies: [] });
  const [selectedIndex, setSelectedIndex] = useState(null);
  const [showChangePin, setShowChangePin] = useState(false);
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");

  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const pendingItems = useMemo(
    () => vaultData.items.filter((i) => i.vault_review_status === "pending"),
    [vaultData.items]
  );
  const confirmedItems = useMemo(
    () => vaultData.items.filter((i) => i.vault_review_status !== "pending"),
    [vaultData.items]
  );
  const orderedItems = useMemo(
    () => [...pendingItems, ...confirmedItems],
    [pendingItems, confirmedItems]
  );

  const selectedItem = selectedIndex !== null ? orderedItems[selectedIndex] : null;

  const loadStatus = useCallback(async () => {
    try {
      const res = await api.vaultStatus(vaultToken);
      setStatus(res);
      if (!res.unlocked && vaultToken) {
        setVaultToken(null);
      }
    } catch {
      // ignore
    }
  }, [vaultToken, setVaultToken]);

  const loadVaultContents = useCallback(async () => {
    if (!vaultToken) return;
    setLoading(true);
    try {
      const data = await api.listVaultItems(vaultToken);
      setVaultData(data);
    } catch (err) {
      setVaultToken(null);
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [vaultToken, setVaultToken, onToast]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (vaultToken) {
      loadVaultContents();
    } else {
      setSelectMode(false);
      setSelectedIds(new Set());
      setSelectedIndex(null);
    }
  }, [vaultToken, loadVaultContents]);

  useEffect(() => {
    if (selectedIndex === null) return;
    const onKey = (e) => {
      if (e.key === "Escape") setSelectedIndex(null);
      if (e.key === "ArrowRight")
        setSelectedIndex((i) => (i !== null && i < orderedItems.length - 1 ? i + 1 : i));
      if (e.key === "ArrowLeft")
        setSelectedIndex((i) => (i !== null && i > 0 ? i - 1 : i));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedIndex, orderedItems.length]);

  const handleDigit = (digit) => {
    setPinError("");
    if (pinInput.length < 8) {
      setPinInput((p) => p + digit);
    }
  };

  const handleCreatePin = async (e) => {
    e?.preventDefault();
    if (pinInput.length < 4) {
      setPinError("PIN must be at least 4 digits.");
      return;
    }
    if (pinInput !== confirmPinInput) {
      setPinError("PINs do not match.");
      return;
    }
    try {
      await api.setVaultPin(pinInput);
      const unlockRes = await api.unlockVault(pinInput);
      setVaultToken(unlockRes.token);
      setPinInput("");
      setConfirmPinInput("");
      onToast?.("Private Vault PIN created & unlocked", "success");
      loadStatus();
    } catch (err) {
      setPinError(err.message);
    }
  };

  const handleUnlock = async (e) => {
    e?.preventDefault();
    if (!pinInput) return;
    try {
      const res = await api.unlockVault(pinInput);
      setVaultToken(res.token);
      setPinInput("");
      setPinError("");
      loadStatus();
    } catch (err) {
      setPinError(err.message || "Incorrect PIN");
      setPinInput("");
    }
  };

  const handleLock = async () => {
    try {
      await api.lockVault(vaultToken);
    } catch {
      // ignore
    }
    setVaultToken(null);
    setVaultData({ items: [], folders: [], movies: [] });
    loadStatus();
  };

  const handleToggleFolderDisk = async (folder) => {
    const showOnDisk = Boolean(folder.hidden_on_disk);
    try {
      await api.toggleFolderDiskVisibility(folder.id, showOnDisk, vaultToken);
      onToast?.(
        showOnDisk
          ? `"${folder.label}" is now visible in its folder on disk`
          : `"${folder.label}" is hidden from disk again`,
        "success"
      );
      loadVaultContents();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleUnprivateFolder = async (folder) => {
    try {
      await api.setFolderPrivacy(folder.id, false, false, vaultToken);
      onToast?.(`"${folder.label}" restored to public library & disk`, "success");
      loadVaultContents();
      loadStatus();
      onVaultChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleReviewDecision = async (mediaId, decision) => {
    try {
      await api.reviewVaultItem(mediaId, decision, vaultToken);
      onToast?.(
        decision === "confirm_private"
          ? "Confirmed private & hidden from disk"
          : "Marked safe & moved back to Photos",
        "success"
      );
      loadVaultContents();
      loadStatus();
      onVaultChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const toggleSelectId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === orderedItems.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(orderedItems.map((i) => i.id)));
    }
  };

  const handleBatchRestore = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      for (const id of ids) {
        await api.reviewVaultItem(id, "mark_safe", vaultToken);
      }
      setSelectedIds(new Set());
      setSelectMode(false);
      onToast?.(`Restored ${ids.length} item(s) to public library & disk`, "success");
      loadVaultContents();
      loadStatus();
      onVaultChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleBatchDelete = async (deleteFromDisk) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.deleteMedia(ids, deleteFromDisk);
      setSelectedIds(new Set());
      setSelectMode(false);
      setDeleteModalOpen(false);
      onToast?.(
        deleteFromDisk
          ? `Deleted ${res.deleted} item(s) permanently from PC disk`
          : `Removed ${res.deleted} item(s) from LuminaVault`,
        "success"
      );
      loadVaultContents();
      loadStatus();
      onVaultChanged?.();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleChangePin = async (e) => {
    e.preventDefault();
    try {
      await api.setVaultPin(newPin, oldPin);
      setShowChangePin(false);
      setOldPin("");
      setNewPin("");
      onToast?.("Vault PIN updated", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  // ---------------- LOCKED / SETUP VIEW ----------------
  if (!vaultToken) {
    return (
      <div className="min-h-[70vh] flex items-center justify-center p-4">
        <div className="glass-card w-full max-w-sm p-8 text-center space-y-6">
          <div className="w-16 h-16 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center mx-auto text-indigo-500">
            {status.has_pin ? <Lock className="w-7 h-7" /> : <KeyRound className="w-7 h-7" />}
          </div>

          <div>
            <h2 className="text-xl font-bold">
              {status.has_pin ? "Private Vault Locked" : "Create Vault PIN"}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {status.has_pin
                ? `${status.private_count} protected items hidden from gallery & disk`
                : "Set a 4–8 digit PIN to hide private folders & adult content"}
            </p>
          </div>

          {!status.has_pin ? (
            <form onSubmit={handleCreatePin} className="space-y-3 text-left">
              <div>
                <label className="text-[11px] font-medium text-slate-500">New PIN (4-8 digits)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 w-full px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center tracking-[0.5em] font-semibold outline-none focus:border-indigo-500"
                />
              </div>
              <div>
                <label className="text-[11px] font-medium text-slate-500">Confirm PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={8}
                  value={confirmPinInput}
                  onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, ""))}
                  className="mt-1 w-full px-4 py-2.5 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center tracking-[0.5em] font-semibold outline-none focus:border-indigo-500"
                />
              </div>
              {pinError && <p className="text-xs text-rose-500 text-center">{pinError}</p>}
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-glow"
              >
                Create PIN &amp; Open Vault
              </button>
            </form>
          ) : (
            <form onSubmit={handleUnlock} className="space-y-4">
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                value={pinInput}
                onChange={(e) => {
                  setPinError("");
                  setPinInput(e.target.value.replace(/\D/g, ""));
                }}
                placeholder="••••"
                autoFocus
                className="w-full px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-lg tracking-[0.6em] font-bold outline-none focus:border-indigo-500"
              />

              <div className="grid grid-cols-3 gap-2">
                {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => handleDigit(d)}
                    className="py-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 hover:bg-indigo-500/15 text-sm font-semibold transition-colors"
                  >
                    {d}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPinInput("")}
                  className="py-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 hover:bg-rose-500/15 text-xs font-medium text-slate-500"
                >
                  Clear
                </button>
                <button
                  type="button"
                  onClick={() => handleDigit("0")}
                  className="py-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 hover:bg-indigo-500/15 text-sm font-semibold"
                >
                  0
                </button>
                <button
                  type="button"
                  onClick={() => setPinInput((p) => p.slice(0, -1))}
                  className="py-3 rounded-xl bg-slate-100 dark:bg-slate-800/70 hover:bg-indigo-500/15 flex items-center justify-center text-slate-500"
                >
                  <Delete className="w-4 h-4" />
                </button>
              </div>

              {pinError && <p className="text-xs text-rose-500">{pinError}</p>}

              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-glow flex items-center justify-center gap-2"
              >
                <Unlock className="w-4 h-4" /> Unlock Private Vault
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Security Bar */}
      <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold">Private Vault Unlocked</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {vaultData.items.length} protected media items • Auto-locks after 15 mins inactivity
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {orderedItems.length > 0 && (
            <button
              onClick={() => {
                setSelectMode((m) => !m);
                setSelectedIds(new Set());
              }}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border transition-all ${
                selectMode
                  ? "border-indigo-500 bg-indigo-600 text-white"
                  : "border-slate-200 dark:border-slate-800 hover:border-indigo-500"
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" />
              {selectMode ? "Done Selecting" : "Select"}
            </button>
          )}
          <button
            onClick={() => setShowChangePin((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 hover:border-indigo-500"
          >
            <KeyRound className="w-3.5 h-3.5" /> Change PIN
          </button>
          <button
            onClick={handleLock}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white"
          >
            <Lock className="w-3.5 h-3.5" /> Lock Now
          </button>
        </div>
      </div>

      {/* Multi-Select Action Bar */}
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
              {selectedIds.size === orderedItems.length ? "Deselect All" : "Select All"}
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              disabled={selectedIds.size === 0}
              onClick={handleBatchRestore}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-medium bg-emerald-600/15 hover:bg-emerald-600 text-emerald-500 hover:text-white border border-emerald-500/30 disabled:opacity-40 transition-colors"
            >
              <UnlockKeyhole className="w-3.5 h-3.5" /> Restore to Public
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

      {showChangePin && (
        <form onSubmit={handleChangePin} className="glass-card p-4 flex flex-wrap items-end gap-3">
          <div>
            <label className="text-[11px] text-slate-500 block">Current PIN</label>
            <input
              type="password"
              value={oldPin}
              onChange={(e) => setOldPin(e.target.value.replace(/\D/g, ""))}
              className="mt-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-500 block">New PIN (4-8 digits)</label>
            <input
              type="password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
              className="mt-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium"
          >
            Save PIN
          </button>
        </form>
      )}

      {/* Private Folders with Disk Visibility Toggle */}
      {vaultData.folders.length > 0 && (
        <div className="glass-card p-5 space-y-3">
          <div className="flex items-center gap-2">
            <FolderLock className="w-4 h-4 text-indigo-500" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Private Folders — Disk Visibility Toggle
            </h3>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {vaultData.folders.map((folder) => {
              const hiddenOnDisk = Boolean(folder.hidden_on_disk);
              return (
                <div
                  key={folder.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-xs font-semibold">{folder.label}</p>
                    <p className="text-[11px] text-slate-500 break-all">
                      {folder.path} • {folder.item_count} items
                    </p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleToggleFolderDisk(folder)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                        hiddenOnDisk
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-500 hover:bg-amber-500/20"
                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-500 hover:bg-emerald-500/20"
                      }`}
                    >
                      {hiddenOnDisk ? (
                        <>
                          <EyeOff className="w-3.5 h-3.5" /> Hidden on Disk (Click to Reveal)
                        </>
                      ) : (
                        <>
                          <Eye className="w-3.5 h-3.5" /> Visible on Disk (Click to Hide)
                        </>
                      )}
                    </button>

                    <button
                      onClick={() => handleUnprivateFolder(folder)}
                      title="Remove from Private Vault & return to main library"
                      className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs border border-slate-200 dark:border-slate-800 hover:border-indigo-500 text-slate-500 hover:text-indigo-400"
                    >
                      <UnlockKeyhole className="w-3.5 h-3.5" /> Un-Private
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* AI Needs Review Tray */}
      {pendingItems.length > 0 && (
        <div className="glass-card p-5 border-amber-500/30 space-y-3">
          <div className="flex items-center gap-2 text-amber-500">
            <ShieldAlert className="w-4 h-4" />
            <h3 className="text-xs font-semibold uppercase tracking-wider">
              AI Flagged for Review ({pendingItems.length})
            </h3>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {pendingItems.map((item, idx) => {
              const isChecked = selectedIds.has(item.id);
              return (
                <div
                  key={item.id}
                  className={`rounded-2xl overflow-hidden border bg-slate-900 transition-all ${
                    isChecked
                      ? "border-indigo-500 ring-4 ring-indigo-500/30"
                      : "border-slate-200 dark:border-slate-800"
                  }`}
                >
                  <div
                    onClick={() => (selectMode ? toggleSelectId(item.id) : setSelectedIndex(idx))}
                    className="aspect-square relative cursor-pointer"
                  >
                    <img
                      src={item.thumb_url}
                      alt={item.filename}
                      className="w-full h-full object-cover"
                    />
                    {selectMode && (
                      <div className="absolute top-2 left-2 z-10">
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
                    {!selectMode && (
                      <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-black/70 text-[10px] text-amber-400">
                        {Math.round((item.nsfw_score || 0) * 100)}%
                      </span>
                    )}
                  </div>
                  <div className="p-2 flex gap-1.5">
                    <button
                      onClick={() => handleReviewDecision(item.id, "confirm_private")}
                      className="flex-1 py-1 rounded-lg bg-rose-600/80 hover:bg-rose-600 text-white text-[10px] font-medium flex items-center justify-center gap-1"
                    >
                      <Lock className="w-3 h-3" /> Hide
                    </button>
                    <button
                      onClick={() => handleReviewDecision(item.id, "mark_safe")}
                      className="flex-1 py-1 rounded-lg bg-emerald-600/80 hover:bg-emerald-600 text-white text-[10px] font-medium flex items-center justify-center gap-1"
                    >
                      <Check className="w-3 h-3" /> Safe
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Private Media Grid */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-2xl bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      ) : confirmedItems.length === 0 ? (
        <div className="glass-card p-10 text-center text-slate-500">
          <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-60" />
          <p className="text-xs">No confirmed private photos or videos yet.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {confirmedItems.map((item, idx) => {
            const globalIdx = pendingItems.length + idx;
            const isChecked = selectedIds.has(item.id);
            return (
              <div
                key={item.id}
                onClick={() => (selectMode ? toggleSelectId(item.id) : setSelectedIndex(globalIdx))}
                className={`group relative aspect-square rounded-2xl overflow-hidden bg-slate-900 border cursor-pointer transition-all ${
                  isChecked
                    ? "border-indigo-500 ring-4 ring-indigo-500/30 scale-[0.97]"
                    : "border-slate-800 hover:border-indigo-500"
                }`}
              >
                {item.thumb_url && (
                  <img
                    src={item.thumb_url}
                    alt={item.filename}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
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
                {item.media_type === "video" && (
                  <div className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 text-white">
                    <Play className="w-3 h-3 fill-current" />
                  </div>
                )}
                <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-full bg-black/70 text-[10px] text-slate-200">
                  {item.is_hidden_on_disk ? "Hidden on disk" : "Visible on disk"}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Batch Delete Confirmation Modal */}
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
                    Delete {selectedIds.size} Vault Item(s)?
                  </h3>
                  <p className="text-xs text-slate-500">Choose how you want to delete them.</p>
                </div>
              </div>

              <div className="space-y-2.5 pt-2">
                <button
                  onClick={() => handleBatchDelete(false)}
                  className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
                >
                  Remove from LuminaVault App Only
                  <span className="block text-[11px] font-normal text-slate-500">
                    Keeps the original files on your Windows hard drive.
                  </span>
                </button>
                <button
                  onClick={() => handleBatchDelete(true)}
                  className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
                >
                  Delete Permanently from App &amp; PC Disk
                  <span className="block text-[11px] font-normal text-rose-100">
                    Deletes the actual files from your drive permanently.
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

      {/* Private Lightbox with Arrow Key Navigation */}
      {selectedItem &&
        createPortal(
          <div
            onClick={() => setSelectedIndex(null)}
            className="fixed inset-0 z-[100] bg-black/95 backdrop-blur-xl flex flex-col items-center justify-center p-6"
          >
            <button
              onClick={() => setSelectedIndex(null)}
              className="absolute top-5 right-5 z-10 p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>

            {selectedIndex > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex((i) => i - 1);
                }}
                className="absolute left-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}

            {selectedIndex < orderedItems.length - 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedIndex((i) => i + 1);
                }}
                className="absolute right-4 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}

            <div onClick={(e) => e.stopPropagation()} className="flex flex-col items-center">
              {selectedItem.media_type === "video" ? (
                <video
                  key={selectedItem.id}
                  src={selectedItem.file_url}
                  controls
                  autoPlay
                  className="max-h-[80vh] max-w-full rounded-xl"
                />
              ) : (
                <img
                  src={`${selectedItem.file_url}&web=1`}
                  alt={selectedItem.filename}
                  className="max-h-[80vh] max-w-full object-contain rounded-xl"
                />
              )}

              <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                {selectedItem.vault_review_status === "pending" && (
                  <button
                    onClick={async () => {
                      await handleReviewDecision(selectedItem.id, "confirm_private");
                      setSelectedIndex(null);
                    }}
                    className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium flex items-center gap-1.5"
                  >
                    <Lock className="w-3.5 h-3.5" /> Confirm Private &amp; Hide
                  </button>
                )}
                <button
                  onClick={async () => {
                    await handleReviewDecision(selectedItem.id, "mark_safe");
                    setSelectedIndex(null);
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium flex items-center gap-1.5"
                >
                  <UnlockKeyhole className="w-3.5 h-3.5" /> Restore to Public Gallery &amp; Disk
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}