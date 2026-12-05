import React, { useEffect, useState, useCallback } from "react";
import {
  Users,
  Pencil,
  Check,
  X,
  ArrowLeft,
  Sparkles,
  Image as ImageIcon,
  Play,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { mobileApi, withAuthUrl } from "../mobileApi";

const SMART_CATEGORIES = [
  { label: "Dogs", query: "dog" },
  { label: "Cats", query: "cat" },
  { label: "Pets & Animals", query: "animal" },
  { label: "Cars", query: "car" },
  { label: "Beaches", query: "beach ocean" },
  { label: "Food", query: "food meal" },
  { label: "Receipts", query: "receipt document screenshot" },
  { label: "Nature", query: "mountain trees sky" },
];

export default function MobilePeopleView({ pcOnline, onToast, onSearchSmart }) {
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(false);

  const [selectedPerson, setSelectedPerson] = useState(null);
  const [personMedia, setPersonMedia] = useState([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  const [lightboxIdx, setLightboxIdx] = useState(null);
  const [videoTranscode, setVideoTranscode] = useState(false);

  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");

  const loadPeople = useCallback(async () => {
    if (!pcOnline) return;
    setLoading(true);
    try {
      const res = await mobileApi.listPeople();
      setPeople(res.people || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [pcOnline, onToast]);

  useEffect(() => {
    loadPeople();
  }, [loadPeople]);

  useEffect(() => {
    setVideoTranscode(false);
  }, [lightboxIdx]);

  const openPersonFolder = async (person) => {
    setSelectedPerson(person);
    setLoadingMedia(true);
    try {
      const res = await mobileApi.listMedia({ person_id: person.id, limit: 250 });
      setPersonMedia(res.items || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoadingMedia(false);
    }
  };

  const handleRename = async (personId) => {
    if (!editName.trim()) return;
    try {
      await mobileApi.renamePerson(personId, editName.trim());
      setEditingId(null);
      setEditName("");
      if (selectedPerson?.id === personId) {
        setSelectedPerson((p) => ({ ...p, name: editName.trim(), is_named: true }));
      }
      loadPeople();
      onToast?.("Person named!", "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  if (!pcOnline) {
    return (
      <div className="ios-card p-8 text-center text-xs text-slate-400">
        Connect Tailscale &amp; wake your PC to browse People &amp; Smart AI Folders.
      </div>
    );
  }

  const lightboxItem = lightboxIdx !== null ? personMedia[lightboxIdx] : null;

  if (selectedPerson) {
    return (
      <div className="space-y-4">
        <div className="ios-card p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => {
                setSelectedPerson(null);
                setPersonMedia([]);
              }}
              className="p-2.5 rounded-2xl bg-slate-100 dark:bg-slate-800/80 text-indigo-400"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            {selectedPerson.avatar_url && (
              <img
                src={withAuthUrl(selectedPerson.avatar_url)}
                alt={selectedPerson.name}
                className="w-11 h-11 rounded-full object-cover border-2 border-indigo-500 shrink-0"
              />
            )}
            <div className="min-w-0">
              {editingId === selectedPerson.id ? (
                <div className="flex items-center gap-1.5">
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleRename(selectedPerson.id)}
                    autoFocus
                    placeholder="Enter name..."
                    className="w-32 px-2.5 py-1 rounded-xl bg-slate-900 border border-indigo-500 text-xs outline-none"
                  />
                  <button
                    onClick={() => handleRename(selectedPerson.id)}
                    className="p-1.5 rounded-xl bg-emerald-600 text-white"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h2 className="text-sm font-bold truncate">{selectedPerson.name}</h2>
                  <button
                    onClick={() => {
                      setEditingId(selectedPerson.id);
                      setEditName(selectedPerson.is_named ? selectedPerson.name : "");
                    }}
                    className="p-1 text-slate-400 hover:text-indigo-400"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <p className="text-[11px] text-slate-400">{personMedia.length} photos</p>
            </div>
          </div>
        </div>

        {loadingMedia ? (
          <div className="grid grid-cols-2 gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="aspect-square rounded-2xl bg-slate-800/50 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {personMedia.map((item, idx) => (
              <div
                key={item.id}
                onClick={() => setLightboxIdx(idx)}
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

        {lightboxItem && (
          <div
            onClick={() => setLightboxIdx(null)}
            className="fixed inset-0 z-[60] bg-black/95 flex flex-col justify-between pb-6"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-between gap-2 px-4 pt-[max(16px,env(safe-area-inset-top))] pb-2 shrink-0"
            >
              {lightboxItem.media_type === "video" ? (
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
                onClick={() => setLightboxIdx(null)}
                className="p-2.5 rounded-full bg-white/15 hover:bg-rose-600 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div
              onClick={(e) => e.stopPropagation()}
              className="flex-1 relative flex items-center justify-center px-3 min-h-0"
            >
              {lightboxIdx > 0 && (
                <button
                  onClick={() => setLightboxIdx((i) => i - 1)}
                  className="absolute left-3 z-10 p-2.5 rounded-full bg-white/15 text-white"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              {lightboxIdx < personMedia.length - 1 && (
                <button
                  onClick={() => setLightboxIdx((i) => i + 1)}
                  className="absolute right-3 z-10 p-2.5 rounded-full bg-white/15 text-white"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
              {lightboxItem.media_type === "video" ? (
                <video
                  key={`${lightboxItem.id}-${videoTranscode}`}
                  src={withAuthUrl(
                    videoTranscode ? `${lightboxItem.file_url}?transcode=1` : lightboxItem.file_url
                  )}
                  controls
                  autoPlay
                  playsInline
                  onError={() => {
                    if (!videoTranscode) setVideoTranscode(true);
                  }}
                  className="max-h-[74vh] max-w-full rounded-xl bg-black"
                />
              ) : (
                <img
                  src={withAuthUrl(`${lightboxItem.file_url}?web=1`)}
                  alt={lightboxItem.filename}
                  className="max-h-[74vh] max-w-full object-contain rounded-xl"
                />
              )}
            </div>
            <div className="h-2 shrink-0" />
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="px-1">
        <h2 className="text-base font-bold">People &amp; Face Folders</h2>
        <p className="text-[11px] text-slate-400">
          Tap a person to view their photos, or tap the pencil to name them.
        </p>
      </div>

      {loading ? (
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-3xl bg-slate-800/50 animate-pulse" />
          ))}
        </div>
      ) : people.length === 0 ? (
        <div className="ios-card p-8 text-center space-y-2">
          <Users className="w-9 h-9 text-indigo-500 mx-auto" />
          <h3 className="text-sm font-semibold">No face folders yet</h3>
          <p className="text-xs text-slate-400">
            Run the AI Indexer on your PC to automatically group faces here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {people.map((person) => (
            <div
              key={person.id}
              onClick={() => openPersonFolder(person)}
              className="ios-card p-3 cursor-pointer active:scale-[0.98] transition-transform"
            >
              <div className="relative aspect-square rounded-2xl overflow-hidden bg-slate-900 mb-2.5">
                {person.avatar_url ? (
                  <img
                    src={withAuthUrl(person.avatar_url)}
                    alt={person.name}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-slate-500">
                    <ImageIcon className="w-8 h-8" />
                  </div>
                )}
                <span className="absolute bottom-2 right-2 px-2.5 py-0.5 rounded-full bg-black/75 border border-indigo-500/30 text-indigo-300 text-[10px] font-semibold">
                  {person.photo_count}
                </span>
              </div>

              {editingId === person.id ? (
                <div
                  className="flex items-center gap-1"
                  onClick={(e) => e.stopPropagation()}
                >
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleRename(person.id)}
                    placeholder="Name..."
                    autoFocus
                    className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-indigo-500 text-xs outline-none"
                  />
                  <button
                    onClick={() => handleRename(person.id)}
                    className="p-1 text-emerald-500"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between gap-1 px-0.5">
                  <span className="text-xs font-semibold truncate">{person.name}</span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingId(person.id);
                      setEditName(person.is_named ? person.name : "");
                    }}
                    className="p-1 text-slate-400 hover:text-indigo-400"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Smart AI Discovery */}
      <div className="ios-card p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-400" />
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Smart AI Folders
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {SMART_CATEGORIES.map((cat) => (
            <button
              key={cat.label}
              onClick={() => onSearchSmart?.(cat.query)}
              className="px-3.5 py-2 rounded-2xl text-xs font-medium bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-indigo-500 active:scale-95 transition-transform"
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}