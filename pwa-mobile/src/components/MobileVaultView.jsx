import React, { useEffect, useState, useCallback } from "react";
import {
  Lock,
  Unlock,
  KeyRound,
  ShieldCheck,
  ShieldAlert,
  Check,
  X,
  Play,
  Image as ImageIcon,
  Delete,
  UnlockKeyhole,
} from "lucide-react";
import { mobileApi, withAuthUrl } from "../mobileApi";

export default function MobileVaultView({ pcOnline, vaultToken, setVaultToken, onToast }) {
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
  const [selectedItem, setSelectedItem] = useState(null);
  const [videoTranscode, setVideoTranscode] = useState(false);

  const loadStatus = useCallback(async () => {
    if (!pcOnline) return;
    try {
      const res = await mobileApi.vaultStatus(vaultToken);
      setStatus(res);
      if (!res.unlocked && vaultToken) {
        setVaultToken(null);
      }
    } catch {
      // ignore
    }
  }, [pcOnline, vaultToken, setVaultToken]);

  const loadVaultContents = useCallback(async () => {
    if (!pcOnline || !vaultToken) return;
    setLoading(true);
    try {
      const data = await mobileApi.listVaultItems(vaultToken);
      setVaultData(data);
    } catch (err) {
      setVaultToken(null);
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [pcOnline, vaultToken, setVaultToken, onToast]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (vaultToken) {
      loadVaultContents();
    }
  }, [vaultToken, loadVaultContents]);

  useEffect(() => {
    setVideoTranscode(false);
  }, [selectedItem]);

  if (!pcOnline) {
    return (
      <div className="ios-card p-8 text-center text-xs text-slate-400">
        Connect Tailscale &amp; wake your PC to unlock your Private Vault.
      </div>
    );
  }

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
      await mobileApi.setVaultPin(pinInput);
      const unlockRes = await mobileApi.unlockVault(pinInput);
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
      const res = await mobileApi.unlockVault(pinInput);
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
      await mobileApi.lockVault(vaultToken);
    } catch {
      // ignore
    }
    setVaultToken(null);
    setVaultData({ items: [], folders: [], movies: [] });
    loadStatus();
  };

  const handleReviewDecision = async (mediaId, decision) => {
    try {
      await mobileApi.reviewVaultItem(mediaId, decision, vaultToken);
      onToast?.(
        decision === "confirm_private" ? "Confirmed private" : "Restored to public library",
        "success"
      );
      loadVaultContents();
      loadStatus();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  if (!vaultToken) {
    return (
      <div className="ios-card p-6 text-center space-y-5">
        <div className="w-14 h-14 rounded-2xl bg-indigo-600/15 border border-indigo-500/30 flex items-center justify-center mx-auto text-indigo-500">
          {status.has_pin ? <Lock className="w-6 h-6" /> : <KeyRound className="w-6 h-6" />}
        </div>

        <div>
          <h2 className="text-base font-bold">
            {status.has_pin ? "Private Vault Locked" : "Create Vault PIN"}
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            {status.has_pin
              ? `${status.private_count} protected items on your PC`
              : "Set a 4–8 digit PIN to protect private media"}
          </p>
        </div>

        {!status.has_pin ? (
          <form onSubmit={handleCreatePin} className="space-y-3 text-left">
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ""))}
              placeholder="New PIN (4-8 digits)"
              className="w-full px-4 py-3 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center tracking-[0.4em] font-semibold outline-none focus:border-indigo-500"
            />
            <input
              type="password"
              inputMode="numeric"
              maxLength={8}
              value={confirmPinInput}
              onChange={(e) => setConfirmPinInput(e.target.value.replace(/\D/g, ""))}
              placeholder="Confirm PIN"
              className="w-full px-4 py-3 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center tracking-[0.4em] font-semibold outline-none focus:border-indigo-500"
            />
            {pinError && <p className="text-xs text-rose-500 text-center">{pinError}</p>}
            <button type="submit" className="w-full py-3 rounded-2xl primary-btn text-xs">
              Create PIN &amp; Unlock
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
              className="w-full px-4 py-3 rounded-2xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-lg tracking-[0.6em] font-bold outline-none focus:border-indigo-500"
            />

            <div className="grid grid-cols-3 gap-2.5">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleDigit(d)}
                  className="py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 active:bg-indigo-600 active:text-white text-base font-semibold transition-colors"
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => setPinInput("")}
                className="py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-xs font-medium text-slate-400"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => handleDigit("0")}
                className="py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 active:bg-indigo-600 active:text-white text-base font-semibold"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => setPinInput((p) => p.slice(0, -1))}
                className="py-3.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 flex items-center justify-center text-slate-400"
              >
                <Delete className="w-5 h-5" />
              </button>
            </div>

            {pinError && <p className="text-xs text-rose-500">{pinError}</p>}

            <button
              type="submit"
              className="w-full py-3 rounded-2xl primary-btn text-xs flex items-center justify-center gap-2"
            >
              <Unlock className="w-4 h-4" /> Unlock Vault
            </button>
          </form>
        )}
      </div>
    );
  }

  const pendingItems = vaultData.items.filter((i) => i.vault_review_status === "pending");
  const confirmedItems = vaultData.items.filter((i) => i.vault_review_status !== "pending");

  return (
    <div className="space-y-4">
      <div className="ios-card p-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold">Vault Unlocked</h3>
            <p className="text-[11px] text-slate-400">{vaultData.items.length} protected items</p>
          </div>
        </div>
        <button
          onClick={handleLock}
          className="px-3.5 py-2 rounded-xl bg-rose-600 text-white text-xs font-semibold flex items-center gap-1.5"
        >
          <Lock className="w-3.5 h-3.5" /> Lock
        </button>
      </div>

      {pendingItems.length > 0 && (
        <div className="ios-card p-4 border-amber-500/30 space-y-3">
          <div className="flex items-center gap-2 text-amber-400">
            <ShieldAlert className="w-4 h-4" />
            <h4 className="text-xs font-semibold uppercase tracking-wider">
              AI Flagged Review ({pendingItems.length})
            </h4>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            {pendingItems.map((item) => (
              <div key={item.id} className="rounded-2xl overflow-hidden border border-slate-800 bg-slate-900">
                <div
                  onClick={() => setSelectedItem(item)}
                  className="aspect-square relative cursor-pointer"
                >
                  <img
                    src={withAuthUrl(item.thumb_url)}
                    alt={item.filename}
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-2 flex gap-1.5">
                  <button
                    onClick={() => handleReviewDecision(item.id, "confirm_private")}
                    className="flex-1 py-1.5 rounded-xl bg-rose-600 text-white text-[11px] font-semibold flex items-center justify-center gap-1"
                  >
                    <Lock className="w-3 h-3" /> Hide
                  </button>
                  <button
                    onClick={() => handleReviewDecision(item.id, "mark_safe")}
                    className="flex-1 py-1.5 rounded-xl bg-emerald-600 text-white text-[11px] font-semibold flex items-center justify-center gap-1"
                  >
                    <Check className="w-3 h-3" /> Safe
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-2xl bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      ) : confirmedItems.length === 0 ? (
        <div className="ios-card p-8 text-center text-slate-400">
          <ImageIcon className="w-8 h-8 mx-auto mb-2 opacity-60" />
          <p className="text-xs">No confirmed private photos or videos yet.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {confirmedItems.map((item) => (
            <div
              key={item.id}
              onClick={() => setSelectedItem(item)}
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
              {item.media_type === "video" && (
                <div className="absolute top-2 right-2 p-1.5 rounded-full bg-black/70 text-white">
                  <Play className="w-3 h-3 fill-current" />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {selectedItem && (
        <div
          onClick={() => setSelectedItem(null)}
          className="fixed inset-0 z-[60] bg-black/95 flex flex-col justify-between pb-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-2 shrink-0"
          >
            {selectedItem.media_type === "video" ? (
              <button
                onClick={() => setVideoTranscode((v) => !v)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border ${
                  videoTranscode
                    ? "bg-indigo-600 text-white border-indigo-400"
                    : "bg-white/10 text-slate-200 border-white/20"
                }`}
              >
                {videoTranscode ? "Transcode: ON" : "Direct Stream"}
              </button>
            ) : (
              <span />
            )}

            <button
              onClick={() => setSelectedItem(null)}
              className="p-2.5 rounded-full bg-white/15 hover:bg-rose-600 text-white"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="flex-1 flex items-center justify-center px-3 min-h-0"
          >
            {selectedItem.media_type === "video" ? (
              <video
                key={`${selectedItem.id}-${videoTranscode}`}
                src={withAuthUrl(
                  videoTranscode ? `${selectedItem.file_url}&transcode=1` : selectedItem.file_url
                )}
                controls
                autoPlay
                playsInline
                onError={() => {
                  if (!videoTranscode) setVideoTranscode(true);
                }}
                className="max-h-[68vh] max-w-full rounded-xl bg-black"
              />
            ) : (
              <img
                src={withAuthUrl(`${selectedItem.file_url}&web=1`)}
                alt={selectedItem.filename}
                className="max-h-[68vh] max-w-full object-contain rounded-xl"
              />
            )}
          </div>

          <div onClick={(e) => e.stopPropagation()} className="flex justify-center gap-3 pt-2 shrink-0">
            <button
              onClick={async () => {
                await handleReviewDecision(selectedItem.id, "mark_safe");
                setSelectedItem(null);
              }}
              className="px-4 py-2.5 rounded-2xl bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5"
            >
              <UnlockKeyhole className="w-4 h-4" /> Restore to Public Gallery
            </button>
          </div>
        </div>
      )}
    </div>
  );
}