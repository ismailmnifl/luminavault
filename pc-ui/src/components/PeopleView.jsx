import React, { useEffect, useState, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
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
  Trash2,
  CheckSquare,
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

  // Delete all for a person
  const [personToDelete, setPersonToDelete] = useState(null);

  // Multi-select + drag-to-select inside a person's folder
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deleteSelectedModalOpen, setDeleteSelectedModalOpen] = useState(false);
  const [marqueeBox, setMarqueeBox] = useState(null);

  const gridAreaRef = useRef(null);
  const dragStateRef = useRef(null);
  const justDraggedRef = useRef(false);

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

  // Drag-to-Select (Marquee) Handlers
  const handleGridPointerDown = (e) => {
    if (!selectMode || e.button !== 0) return;
    if (e.target.closest("button, select, input, a")) return;
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      baseSelected: new Set(selectedIds),
      active: false,
    };
  };

  useEffect(() => {
    const onPointerMove = (e) => {
      const ds = dragStateRef.current;
      if (!ds) return;

      const dx = e.clientX - ds.startX;
      const dy = e.clientY - ds.startY;
      if (!ds.active && Math.hypot(dx, dy) < 6) return;
      ds.active = true;

      const left = Math.min(ds.startX, e.clientX);
      const top = Math.min(ds.startY, e.clientY);
      const right = Math.max(ds.startX, e.clientX);
      const bottom = Math.max(ds.startY, e.clientY);

      setMarqueeBox({ left, top, width: right - left, height: bottom - top });

      const container = gridAreaRef.current;
      if (!container) return;

      const nextSet = new Set(ds.baseSelected);
      const cards = container.querySelectorAll("[data-media-id]");
      for (const card of cards) {
        const rect = card.getBoundingClientRect();
        if (rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom) {
          const id = Number(card.getAttribute("data-media-id"));
          if (!Number.isNaN(id)) nextSet.add(id);
        }
      }
      setSelectedIds(nextSet);
    };

    const onPointerUp = () => {
      const ds = dragStateRef.current;
      if (!ds) return;
      if (ds.active) {
        justDraggedRef.current = true;
        setTimeout(() => {
          justDraggedRef.current = false;
        }, 0);
      }
      dragStateRef.current = null;
      setMarqueeBox(null);
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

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
    setSelectMode(false);
    setSelectedIds(new Set());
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

  const toggleSelectId = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === personMedia.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(personMedia.map((i) => i.id)));
    }
  };

  const handleDeleteSelected = async (deleteFromDisk) => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    try {
      const res = await api.deleteMedia(ids, deleteFromDisk);
      setPersonMedia((prev) => prev.filter((item) => !selectedIds.has(item.id)));
      setSelectedIds(new Set());
      setSelectMode(false);
      setDeleteSelectedModalOpen(false);
      loadPeople();
      onToast?.(
        deleteFromDisk
          ? `Deleted ${res.deleted} item(s) permanently from PC disk`
          : `Removed ${res.deleted} item(s) from LuminaVault`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const handleDeleteAllForPerson = async (deleteFromDisk) => {
    if (!personToDelete) return;
    try {
      const res = await api.deletePersonMedia(personToDelete.id, deleteFromDisk);
      if (selectedPerson?.id === personToDelete.id) {
        setSelectedPerson(null);
        setPersonMedia([]);
      }
      setPersonToDelete(null);
      loadPeople();
      onToast?.(
        deleteFromDisk
          ? `Deleted ${res.deleted} photo(s) permanently from PC disk`
          : `Removed ${res.deleted} photo(s) from LuminaVault`,
        "success"
      );
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const lightboxItem = lightboxIdx !== null ? personMedia[lightboxIdx] : null;

  const deletePersonModal =
    personToDelete &&
    createPortal(
      <div
        onClick={() => setPersonToDelete(null)}
        className="fixed inset-0 z-[100] bg-slate-900/45 dark:bg-black/75 backdrop-blur-xl flex items-center justify-center p-4"
      >
        <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
          <div className="flex items-center gap-3 text-rose-500">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Delete All Photos of "{personToDelete.name}"?
              </h3>
              <p className="text-xs text-slate-500">
                Affects {personToDelete.photo_count} photo(s) associated with this face.
              </p>
            </div>
          </div>

          <div className="space-y-2.5 pt-2">
            <button
              onClick={() => handleDeleteAllForPerson(false)}
              className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
            >
              Remove from LuminaVault App Only
              <span className="block text-[11px] font-normal text-slate-500">
                Keeps the original files safely on your Windows hard drive.
              </span>
            </button>
            <button
              onClick={() => handleDeleteAllForPerson(true)}
              className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
            >
              Delete Permanently from App &amp; PC Disk
              <span className="block text-[11px] font-normal text-rose-100">
                Deletes the actual image/video files from your drive permanently.
              </span>
            </button>
          </div>

          <button
            onClick={() => setPersonToDelete(null)}
            className="w-full py-2 rounded-xl text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
          >
            Cancel
          </button>
        </div>
      </div>,
      document.body
    );

  if (selectedPerson) {
    return (
      <div className="space-y-5">
        <div className="glass-card p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <button
              onClick={() => {
                setSelectedPerson(null);
                setPersonMedia([]);
                setSelectMode(false);
                setSelectedIds(new Set());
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

          <div className="flex flex-wrap items-center gap-2">
            {personMedia.length > 0 && (
              <button
                onClick={() => {
                  setSelectMode((m) => !m);
                  setSelectedIds(new Set());
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                  selectMode
                    ? "border-indigo-500 bg-indigo-600 text-white"
                    : "border-slate-200 dark:border-slate-800 hover:border-indigo-500"
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectMode ? "Done" : "Select"}
              </button>
            )}

            <button
              onClick={() => setPersonToDelete(selectedPerson)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-rose-600/15 hover:bg-rose-600 text-rose-400 hover:text-white border border-rose-500/30 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete All Photos
            </button>
          </div>
        </div>

        {/* Multi-select Action Bar */}
        {selectMode && (
          <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-indigo-500/40 bg-indigo-500/5">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-indigo-400">
                {selectedIds.size} selected
              </span>
              <button
                onClick={handleSelectAll}
                className="text-xs font-medium px-3 py-1 rounded-lg bg-slate-200/70 dark:bg-slate-800 hover:bg-indigo-500/15"
              >
                {selectedIds.size === personMedia.length ? "Deselect All" : "Select All"}
              </button>
              <span className="hidden sm:inline text-[11px] text-slate-500">
                Tip: Click &amp; drag across photos to select multiple
              </span>
            </div>

            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDeleteSelectedModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Selected ({selectedIds.size})
            </button>
          </div>
        )}

        <div
          ref={gridAreaRef}
          onPointerDown={handleGridPointerDown}
          className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 ${
            selectMode ? "select-none" : ""
          }`}
        >
          {personMedia.map((item, idx) => {
            const isChecked = selectedIds.has(item.id);
            return (
              <div
                key={item.id}
                data-media-id={item.id}
                onClick={() => {
                  if (justDraggedRef.current) return;
                  if (selectMode) toggleSelectId(item.id);
                  else setLightboxIdx(idx);
                }}
                className={`relative aspect-square rounded-2xl overflow-hidden bg-slate-900 border cursor-pointer transition-all ${
                  isChecked
                    ? "border-indigo-500 ring-2 ring-indigo-500 scale-[0.98]"
                    : "border-slate-800 hover:border-indigo-500"
                }`}
              >
                {item.thumb_url && (
                  <img
                    src={item.thumb_url}
                    alt={item.filename}
                    draggable={false}
                    className="w-full h-full object-cover pointer-events-none"
                  />
                )}
                {selectMode && (
                  <div className="absolute top-2.5 right-2.5 z-10">
                    {isChecked ? (
                      <div className="w-5 h-5 rounded-full bg-indigo-500 text-white flex items-center justify-center shadow-lg">
                        <Check className="w-3.5 h-3.5" />
                      </div>
                    ) : (
                      <div className="w-5 h-5 rounded-full bg-black/45 border border-white/70" />
                    )}
                  </div>
                )}
                {!selectMode && item.media_type === "video" && (
                  <div className="absolute top-2 right-2 p-1 rounded-full bg-black/70 text-white">
                    <Play className="w-3 h-3 fill-current" />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Marquee Drag-Select Overlay Box */}
        {marqueeBox &&
          createPortal(
            <div
              style={{
                left: marqueeBox.left,
                top: marqueeBox.top,
                width: marqueeBox.width,
                height: marqueeBox.height,
              }}
              className="fixed z-[90] pointer-events-none border-2 border-indigo-400 bg-indigo-500/20 rounded-md"
            />,
            document.body
          )}

        {/* Delete Selected Confirmation Modal */}
        {deleteSelectedModalOpen &&
          createPortal(
            <div
              onClick={() => setDeleteSelectedModalOpen(false)}
              className="fixed inset-0 z-[100] bg-slate-900/45 dark:bg-black/70 backdrop-blur-xl flex items-center justify-center p-4"
            >
              <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
                <div className="flex items-center gap-3 text-rose-500">
                  <div className="w-10 h-10 rounded-xl bg-rose-500/15 flex items-center justify-center">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Delete {selectedIds.size} Selected Item(s)?
                    </h3>
                    <p className="text-xs text-slate-500">Choose how you want to delete them.</p>
                  </div>
                </div>

                <div className="space-y-2.5 pt-2">
                  <button
                    onClick={() => handleDeleteSelected(false)}
                    className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-left"
                  >
                    Remove from LuminaVault App Only
                    <span className="block text-[11px] font-normal text-slate-500">
                      Keeps the original files safely on your Windows hard drive.
                    </span>
                  </button>
                  <button
                    onClick={() => handleDeleteSelected(true)}
                    className="w-full py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold text-left"
                  >
                    Delete Permanently from App &amp; PC Disk
                    <span className="block text-[11px] font-normal text-rose-100">
                      Deletes the actual image/video files from your drive permanently.
                    </span>
                  </button>
                </div>

                <button
                  onClick={() => setDeleteSelectedModalOpen(false)}
                  className="w-full py-2 rounded-xl text-xs text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
                >
                  Cancel
                </button>
              </div>
            </div>,
            document.body
          )}

        {deletePersonModal}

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
            Click any face folder to view, select &amp; delete photos, or use the trash icon to delete all photos for a face.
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

                  {!mergeMode && (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setPersonToDelete(person);
                      }}
                      title={`Delete all photos of ${person.name}`}
                      className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/70 hover:bg-rose-600 text-white opacity-0 group-hover:opacity-100 transition-opacity"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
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

      {deletePersonModal}
    </div>
  );
}