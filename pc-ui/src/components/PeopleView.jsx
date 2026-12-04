import React, { useEffect, useState, useCallback } from "react";
import {
  Users,
  Pencil,
  Check,
  X,
  ArrowLeft,
  Sparkles,
  Merge,
  RefreshCw,
  Image as ImageIcon,
  Play,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { api } from "../api";

const SMART_CATEGORIES = [
  { label: "Dogs", query: "dog" },
  { label: "Cats", query: "cat" },
  { label: "Pets & Animals", query: "animal" },
  { label: "Cars & Vehicles", query: "car" },
  { label: "Beaches & Sea", query: "beach ocean" },
  { label: "Food & Drinks", query: "food meal" },
  { label: "Documents & Receipts", query: "receipt document screenshot" },
  { label: "Nature & Mountains", query: "mountain trees sky" },
];

export default function PeopleView({ onToast, onSearchSmart, refreshTick }) {
  const [people, setPeople] = useState([]);
  const [loading, setLoading] = useState(false);

  const [selectedPerson, setSelectedPerson] = useState(null);
  const [personMedia, setPersonMedia] = useState([]);
  const [lightboxIdx, setLightboxIdx] = useState(null);

  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState("");

  // Merge mode: pick source -> target
  const [mergeMode, setMergeMode] = useState(false);
  const [mergeSource, setMergeSource] = useState(null);

  const loadPeople = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listPeople();
      setPeople(res.people || []);
    } catch (err) {
      onToast?.(err.message, "error");
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    loadPeople();
  }, [loadPeople, refreshTick]);

  useEffect(() => {
    if (lightboxIdx === null) return;
    const onKey = (e) => {
      if (e.key === "Escape") setLightboxIdx(null);
      if (e.key === "ArrowRight")
        setLightboxIdx((i) => (i < personMedia.length - 1 ? i + 1 : i));
      if (e.key === "ArrowLeft") setLightboxIdx((i) => (i > 0 ? i - 1 : i));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxIdx, personMedia.length]);

  const openPersonFolder = async (person) => {
    if (mergeMode) {
      if (!mergeSource) {
        setMergeSource(person);
        onToast?.(`Now click the person to merge "${person.name}" into`, "info");
      } else if (mergeSource.id === person.id) {
        setMergeSource(null);
      } else {
        try {
          await api.mergePeople(mergeSource.id, person.id);
          onToast?.(`Merged "${mergeSource.name}" into "${person.name}"`, "success");
          setMergeSource(null);
          setMergeMode(false);
          loadPeople();
        } catch (err) {
          onToast?.(err.message, "error");
        }
      }
      return;
    }

    setSelectedPerson(person);
    try {
      const res = await api.listMedia({ person_id: person.id, limit: 300 });
      setPersonMedia(res.items || []);
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleRename = async (personId) => {
    if (!editName.trim()) return;
    try {
      await api.renamePerson(personId, editName.trim());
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

  const lightboxItem = lightboxIdx !== null ? personMedia[lightboxIdx] : null;

  if (selectedPerson) {
    return (
      <div className="space-y-5">
        <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              onClick={() => {
                setSelectedPerson(null);
                setPersonMedia([]);
              }}
              className="p-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-indigo-500/20"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            {selectedPerson.avatar_url && (
              <img
                src={selectedPerson.avatar_url}
                alt={selectedPerson.name}
                className="w-12 h-12 rounded-full object-cover border-2 border-indigo-500"
              />
            )}
            <div>
              {editingId === selectedPerson.id ? (
                <div className="flex items-center gap-2">
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleRename(selectedPerson.id)}
                    autoFocus
                    placeholder="Enter name..."
                    className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-indigo-500 text-sm outline-none"
                  />
                  <button
                    onClick={() => handleRename(selectedPerson.id)}
                    className="p-1.5 rounded-lg bg-emerald-600 text-white"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold">{selectedPerson.name}</h2>
                  <button
                    onClick={() => {
                      setEditingId(selectedPerson.id);
                      setEditName(selectedPerson.is_named ? selectedPerson.name : "");
                    }}
                    className="p-1 text-slate-400 hover:text-indigo-500"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <p className="text-xs text-slate-500">{personMedia.length} photos with this person</p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3">
          {personMedia.map((item, idx) => (
            <div
              key={item.id}
              onClick={() => setLightboxIdx(idx)}
              className="relative aspect-square rounded-2xl overflow-hidden bg-slate-900 border border-slate-800 cursor-pointer hover:border-indigo-500"
            >
              {item.thumb_url && (
                <img src={item.thumb_url} alt={item.filename} className="w-full h-full object-cover" />
              )}
              {item.media_type === "video" && (
                <div className="absolute top-2 right-2 p-1 rounded-full bg-black/70 text-white">
                  <Play className="w-3 h-3 fill-current" />
                </div>
              )}
            </div>
          ))}
        </div>

        {lightboxItem && (
          <div
            onClick={() => setLightboxIdx(null)}
            className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4"
          >
            <button
              onClick={() => setLightboxIdx(null)}
              className="absolute top-5 right-5 z-10 p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
            >
              <X className="w-5 h-5" />
            </button>
            {lightboxIdx > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((i) => i - 1);
                }}
                className="absolute left-4 z-10 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            {lightboxIdx < personMedia.length - 1 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setLightboxIdx((i) => i + 1);
                }}
                className="absolute right-4 z-10 p-3 rounded-full bg-white/10 hover:bg-white/20 text-white"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
            <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center">
              {lightboxItem.media_type === "video" ? (
                <video
                  key={lightboxItem.id}
                  src={lightboxItem.file_url}
                  controls
                  autoPlay
                  className="max-h-[88vh] max-w-full rounded-xl"
                />
              ) : (
                <img
                  src={`${lightboxItem.file_url}?web=1`}
                  alt={lightboxItem.filename}
                  className="max-h-[88vh] max-w-full object-contain rounded-xl"
                />
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-7">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">People &amp; Face Folders</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Click any face folder to view all their photos, or click the pencil icon to name them.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setMergeMode((m) => !m);
              setMergeSource(null);
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border ${
              mergeMode
                ? "border-indigo-500 bg-indigo-600 text-white"
                : "border-slate-200 dark:border-slate-800 hover:border-indigo-500"
            }`}
          >
            <Merge className="w-3.5 h-3.5" />
            {mergeMode ? (mergeSource ? `Merge "${mergeSource.name}" into...` : "Select First Face") : "Merge Faces"}
          </button>

          <button
            onClick={async () => {
              const res = await api.reclusterPeople();
              onToast?.(`Updated ${res.groups_created} people groups`, "success");
              loadPeople();
            }}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-800 hover:border-indigo-500"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Re-cluster
          </button>
        </div>
      </div>

      {/* People Folder Cards */}
      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-3xl bg-slate-200 dark:bg-slate-800/60 animate-pulse" />
          ))}
        </div>
      ) : people.length === 0 ? (
        <div className="glass-card p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-indigo-500 mx-auto" />
          <h3 className="text-sm font-semibold">No face folders recognized yet</h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Click <strong>Run AI</strong> in the top bar (or in <strong>Drives &amp; Sync</strong>) to detect faces and group everyone automatically.
          </p>
          <button
            onClick={async () => {
              await api.runAi(100, true);
              onToast?.("AI Face Recognition & Semantic Indexing started!", "success");
            }}
            className="px-4 py-2 rounded-xl bg-indigo-600 text-white text-xs font-semibold"
          >
            Start AI Face Recognition
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {people.map((person) => {
            const isMergeFirst = mergeSource?.id === person.id;
            return (
              <div
                key={person.id}
                onClick={() => openPersonFolder(person)}
                className={`group glass-card p-3 cursor-pointer hover:-translate-y-0.5 transition-all ${
                  isMergeFirst ? "border-indigo-500 ring-4 ring-indigo-500/30" : "hover:border-indigo-500/60"
                }`}
              >
                <div className="relative aspect-square rounded-2xl overflow-hidden bg-slate-800 mb-3">
                  {person.avatar_url ? (
                    <img
                      src={person.avatar_url}
                      alt={person.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-500">
                      <ImageIcon className="w-8 h-8" />
                    </div>
                  )}
                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-semibold">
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
                      className="w-full px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-indigo-500 text-xs outline-none"
                    />
                    <button
                      onClick={() => handleRename(person.id)}
                      className="p-1 text-emerald-500"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold truncate">{person.name}</span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setEditingId(person.id);
                        setEditName(person.is_named ? person.name : "");
                      }}
                      className="p-1 text-slate-400 hover:text-indigo-500"
                      title="Name this person"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Smart Discovery (Animals, Objects, Scenes) */}
      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-indigo-500" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Smart Folders — Animals, Objects &amp; Scenes (AI Search)
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {SMART_CATEGORIES.map((cat) => (
            <button
              key={cat.label}
              onClick={() => onSearchSmart?.(cat.query)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-indigo-500 hover:text-indigo-400 transition-colors"
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}