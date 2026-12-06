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
  UserCheck,
  UserPlus,
  UserMinus,
  ArrowUpDown,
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

  // Manual face tagging & cover photo modals
  const [tagPickerOpen, setTagPickerOpen] = useState(false);
  const [coverPickerOpen, setCoverPickerOpen] = useState(false);
  const [sortOrder, setSortOrder] = useState("most_photos");
  const [recentLibrary, setRecentLibrary] = useState([]);

  // Delete all for a person
  const [personToDelete, setPersonToDelete] = useState(null);

  // Multi-select + drag-to-select inside a person's folder
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [deleteSelectedModalOpen, setDeleteSelectedModalOpen] = useState(false);
  const [marqueeBox, setMarqueeBox] = useState(null);

  // Multi-select faces on the main People grid (long-click or Select button)
  const [peopleSelectMode, setPeopleSelectMode] = useState(false);
  const [selectedPeopleIds, setSelectedPeopleIds] = useState(() => new Set());
  const [removeFacesModalOpen, setRemoveFacesModalOpen] = useState(false);
  const longPressTimerRef = useRef(null);
  const longPressedRef = useRef(false);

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
      for (const card of container.querySelectorAll("[data-media-id]")) {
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
        setTimeout(() => { justDraggedRef.current = false; }, 0);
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

  const toggleSelectPersonId = (id) => {
    setSelectedPeopleIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleRemoveFacesOnly = async (ids) => {
    if (!ids?.length) return;
    try {
      const res = await api.removePeopleClusters(ids);
      setPeople((prev) => prev.filter((p) => !ids.includes(p.id)));
      setSelectedPeopleIds(new Set());
      setPeopleSelectMode(false);
      setRemoveFacesModalOpen(false);
      onToast?.(`Removed ${res.removed} face(s) — all photos kept in library`, "success");
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const openPersonFolder = async (person) => {
    if (longPressedRef.current) {
      longPressedRef.current = false;
      return;
    }
    if (peopleSelectMode) {
      toggleSelectPersonId(person.id);
      return;
    }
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

  const handleSetCover = async (mediaId) => {
    if (!selectedPerson) return;
    try {
      await api.setPersonCover(selectedPerson.id, mediaId);
      onToast?.("Updated person cover avatar!", "success");
      loadPeople();
    } catch (err) {
      onToast?.(err.message, "error");
    }
  };

  const openManualTagPicker = async () => {
    setTagPickerOpen(true);
    try {
      const res = await api.listMedia({ media_type: "photo", limit: 60 });
      setRecentLibrary(res.items || []);
    } catch {
      // ignore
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
    if (selectedIds.size === personMedia.length) setSelectedIds(new Set());
    else setSelectedIds(new Set(personMedia.map((i) => i.id)));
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
      <div onClick={() => setPersonToDelete(null)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
        <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
          <div className="flex items-center gap-3 text-[#EF4444]">
            <div className="w-10 h-10 rounded-xl bg-[#EF4444]/15 flex items-center justify-center"><Trash2 className="w-5 h-5" /></div>
            <div>
              <h3 className="text-sm font-bold">Delete All Photos of "{personToDelete.name}"?</h3>
              <p className="text-xs text-[#94A3B8]">Affects {personToDelete.photo_count} photo(s) associated with this face.</p>
            </div>
          </div>
          <div className="space-y-2.5 pt-2">
            <button onClick={() => handleDeleteAllForPerson(false)} className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-semibold text-left">
              Remove from LuminaVault App Only
            </button>
            <button onClick={() => handleDeleteAllForPerson(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">
              Delete Permanently from App &amp; PC Disk
            </button>
          </div>
          <button onClick={() => setPersonToDelete(null)} className="w-full py-2 text-xs text-[#94A3B8]">Cancel</button>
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
              className="p-2 rounded-xl bg-slate-100 dark:bg-[#0F172A] hover:bg-[#3B82F6]/20"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            {selectedPerson.avatar_url && (
              <img src={selectedPerson.avatar_url} alt={selectedPerson.name} className="w-12 h-12 rounded-full object-cover border-2 border-[#3B82F6]" />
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
                    className="px-3 py-1 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-[#3B82F6] text-sm outline-none"
                  />
                  <button onClick={() => handleRename(selectedPerson.id)} className="p-1.5 rounded-lg bg-[#10B981] text-white"><Check className="w-3.5 h-3.5" /></button>
                </div>
              ) : (
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold">{selectedPerson.name}</h2>
                  <button
                    onClick={() => {
                      setEditingId(selectedPerson.id);
                      setEditName(selectedPerson.is_named ? selectedPerson.name : "");
                    }}
                    className="p-1 text-[#94A3B8] hover:text-[#3B82F6]"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <p className="text-xs text-[#94A3B8]">{personMedia.length} photos with this person</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={openManualTagPicker}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
            >
              <UserPlus className="w-3.5 h-3.5 text-[#3B82F6]" /> Tag Photo
            </button>
            {personMedia.length > 0 && (
              <button
                onClick={() => setCoverPickerOpen(true)}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
              >
                <UserCheck className="w-3.5 h-3.5 text-[#10B981]" /> Change Cover
              </button>
            )}
            {personMedia.length > 0 && (
              <button
                onClick={() => {
                  setSelectMode((m) => !m);
                  setSelectedIds(new Set());
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border transition-colors ${
                  selectMode ? "border-[#3B82F6] bg-[#3B82F6] text-white" : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                {selectMode ? "Done" : "Select"}
              </button>
            )}
            <button
              onClick={() => setPersonToDelete(selectedPerson)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#EF4444]/15 hover:bg-[#EF4444] text-[#EF4444] hover:text-white border border-[#EF4444]/30 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete All Photos
            </button>
          </div>
        </div>

        {selectMode && (
          <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-[#3B82F6]/40 bg-[#3B82F6]/5">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-[#3B82F6]">{selectedIds.size} selected</span>
              <button onClick={handleSelectAll} className="text-xs font-medium px-3 py-1 rounded-lg bg-slate-200 dark:bg-[#334155]">
                {selectedIds.size === personMedia.length ? "Deselect All" : "Select All"}
              </button>
            </div>
            <button
              disabled={selectedIds.size === 0}
              onClick={() => setDeleteSelectedModalOpen(true)}
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-[#EF4444] text-white disabled:opacity-40"
            >
              <Trash2 className="w-3.5 h-3.5" /> Delete Selected ({selectedIds.size})
            </button>
          </div>
        )}

        <div
          ref={gridAreaRef}
          onPointerDown={handleGridPointerDown}
          className={`grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 ${selectMode ? "select-none" : ""}`}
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
                className={`group relative aspect-square rounded-2xl overflow-hidden bg-[#1E293B] border cursor-pointer transition-all ${
                  isChecked ? "border-[#3B82F6] ring-2 ring-[#3B82F6] scale-[0.98]" : "border-transparent hover:border-[#3B82F6]"
                }`}
              >
                {item.thumb_url && (
                  <img src={item.thumb_url} alt={item.filename} draggable={false} className="w-full h-full object-cover pointer-events-none" />
                )}
                {selectMode && (
                  <div className="absolute top-2.5 right-2.5 z-10">
                    {isChecked ? (
                      <div className="w-5 h-5 rounded-full bg-[#3B82F6] text-white flex items-center justify-center"><Check className="w-3.5 h-3.5" /></div>
                    ) : (
                      <div className="w-5 h-5 rounded-full bg-black/45 border border-white/70" />
                    )}
                  </div>
                )}
                {!selectMode && item.media_type === "video" && (
                  <div className="absolute top-2 right-2 p-1 rounded-full bg-black/70 text-white"><Play className="w-3 h-3 fill-current" /></div>
                )}
              </div>
            );
          })}
        </div>

        {tagPickerOpen &&
          createPortal(
            <div onClick={() => setTagPickerOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
              <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-3xl h-[80vh] flex flex-col p-5 gap-3 overflow-hidden">
                <div className="flex items-center justify-between shrink-0">
                  <h3 className="text-sm font-bold">Tag &ldquo;{selectedPerson.name}&rdquo; in a Photo</h3>
                  <button onClick={() => setTagPickerOpen(false)} className="p-1 rounded-lg text-[#94A3B8] hover:text-white"><X className="w-5 h-5" /></button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                    {recentLibrary.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={async () => {
                          await api.tagFace(selectedPerson.id, m.id);
                          setTagPickerOpen(false);
                          onToast?.(`Tagged ${selectedPerson.name} in ${m.filename}`, "success");
                          openPersonFolder(selectedPerson);
                        }}
                        className="relative block w-full aspect-square rounded-xl overflow-hidden bg-[#0F172A] border border-[#374151] hover:border-[#3B82F6] transition-colors"
                      >
                        {m.thumb_url && <img src={m.thumb_url} alt={m.filename} className="w-full h-full object-cover" />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>,
            document.body
          )}

        {coverPickerOpen &&
          createPortal(
            <div onClick={() => setCoverPickerOpen(false)} className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
              <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-3xl h-[80vh] flex flex-col p-5 gap-3 overflow-hidden">
                <div className="flex items-center justify-between shrink-0">
                  <h3 className="text-sm font-bold">Choose Cover Photo for &ldquo;{selectedPerson.name}&rdquo;</h3>
                  <button onClick={() => setCoverPickerOpen(false)} className="p-1 rounded-lg text-[#94A3B8] hover:text-white"><X className="w-5 h-5" /></button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto pr-1">
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
                    {personMedia.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={async () => {
                          await handleSetCover(m.id);
                          setCoverPickerOpen(false);
                        }}
                        className="relative block w-full aspect-square rounded-xl overflow-hidden bg-[#0F172A] border border-[#374151] hover:border-[#10B981] transition-colors"
                      >
                        {m.thumb_url && <img src={m.thumb_url} alt={m.filename} className="w-full h-full object-cover" />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>,
            document.body
          )}

        {marqueeBox &&
          createPortal(
            <div style={{ left: marqueeBox.left, top: marqueeBox.top, width: marqueeBox.width, height: marqueeBox.height }} className="fixed z-[90] pointer-events-none border-2 border-[#3B82F6] bg-[#3B82F6]/20 rounded-md" />,
            document.body
          )}

        {deleteSelectedModalOpen &&
          createPortal(
            <div onClick={() => setDeleteSelectedModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
              <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
                <h3 className="text-sm font-bold text-[#EF4444]">Delete {selectedIds.size} Selected Item(s)?</h3>
                <div className="space-y-2.5">
                  <button onClick={() => handleDeleteSelected(false)} className="w-full py-2.5 px-4 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-semibold text-left">Remove from LuminaVault App Only</button>
                  <button onClick={() => handleDeleteSelected(true)} className="w-full py-2.5 px-4 rounded-xl bg-[#EF4444] text-white text-xs font-semibold text-left">Delete Permanently from App &amp; PC Disk</button>
                </div>
                <button onClick={() => setDeleteSelectedModalOpen(false)} className="w-full py-2 text-xs text-[#94A3B8]">Cancel</button>
              </div>
            </div>,
            document.body
          )}

        {deletePersonModal}

        {lightboxItem && (
          <div onClick={() => setLightboxIdx(null)} className="fixed inset-0 z-50 bg-black/95 flex items-center justify-center p-4">
            <button onClick={() => setLightboxIdx(null)} className="absolute top-5 right-5 z-10 p-2.5 rounded-xl bg-white/10 text-white"><X className="w-5 h-5" /></button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleSetCover(lightboxItem.id);
              }}
              className="absolute top-5 left-5 z-10 flex items-center gap-1.5 px-3.5 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
            >
              <UserCheck className="w-4 h-4" /> Set as Cover
            </button>
            {lightboxIdx > 0 && (
              <button onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => i - 1); }} className="absolute left-4 z-10 p-3 rounded-full bg-white/10 text-white"><ChevronLeft className="w-5 h-5" /></button>
            )}
            {lightboxIdx < personMedia.length - 1 && (
              <button onClick={(e) => { e.stopPropagation(); setLightboxIdx((i) => i + 1); }} className="absolute right-4 z-10 p-3 rounded-full bg-white/10 text-white"><ChevronRight className="w-5 h-5" /></button>
            )}
            <div onClick={(e) => e.stopPropagation()} className="flex items-center justify-center">
              {lightboxItem.media_type === "video" ? (
                <video key={lightboxItem.id} src={lightboxItem.file_url} controls autoPlay className="max-h-[88vh] max-w-full rounded-xl" />
              ) : (
                <img src={`${lightboxItem.file_url}?web=1`} alt={lightboxItem.filename} className="max-h-[88vh] max-w-full object-contain rounded-xl" />
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold">People &amp; Face Folders</h2>
          <p className="text-xs text-[#94A3B8]">
            Click any face folder to view, set cover photo, tag missing faces, or merge clusters.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-[#374151] bg-white dark:bg-[#1E293B]">
            <ArrowUpDown className="w-3.5 h-3.5 text-[#94A3B8]" />
            <select
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="bg-transparent outline-none text-xs font-medium cursor-pointer"
            >
              <option value="most_photos" className="bg-[#0F172A] text-white">Most Photos</option>
              <option value="fewest_photos" className="bg-[#0F172A] text-white">Fewest Photos</option>
              <option value="name_asc" className="bg-[#0F172A] text-white">Name (A-Z)</option>
              <option value="name_desc" className="bg-[#0F172A] text-white">Name (Z-A)</option>
            </select>
          </div>

          <button
            onClick={() => {
              setPeopleSelectMode((m) => {
                if (m) setSelectedPeopleIds(new Set());
                return !m;
              });
              setMergeMode(false);
              setMergeSource(null);
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border ${
              peopleSelectMode ? "border-[#3B82F6] bg-[#3B82F6] text-white" : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {peopleSelectMode ? "Done" : "Select Faces"}
          </button>

          <button
            onClick={() => {
              setMergeMode((m) => !m);
              setMergeSource(null);
              setPeopleSelectMode(false);
              setSelectedPeopleIds(new Set());
            }}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border ${
              mergeMode ? "border-[#3B82F6] bg-[#3B82F6] text-white" : "border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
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
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-medium border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6]"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Re-cluster
          </button>
        </div>
      </div>

      {peopleSelectMode && (
        <div className="glass-card p-3 flex flex-wrap items-center justify-between gap-3 border-[#3B82F6]/35">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-bold text-[#3B82F6]">{selectedPeopleIds.size} face(s) selected</span>
            <button
              onClick={() => {
                if (selectedPeopleIds.size === people.length) setSelectedPeopleIds(new Set());
                else setSelectedPeopleIds(new Set(people.map((p) => p.id)));
              }}
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#374151] font-medium hover:border-[#3B82F6]"
            >
              {selectedPeopleIds.size === people.length ? "Deselect All" : "Select All"}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setRemoveFacesModalOpen(true)}
              disabled={selectedPeopleIds.size === 0}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold disabled:opacity-40"
            >
              <UserMinus className="w-3.5 h-3.5" /> Remove Face(s) (Keep Photos)
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-4">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="aspect-square rounded-3xl bg-slate-200 dark:bg-[#1E293B] animate-pulse" />
          ))}
        </div>
      ) : people.length === 0 ? (
        <div className="glass-card p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-[#3B82F6] mx-auto" />
          <h3 className="text-sm font-semibold">No face folders recognized yet</h3>
          <button
            onClick={async () => {
              await api.runAi(100, true);
              onToast?.("AI Face Recognition & Semantic Indexing started!", "success");
            }}
            className="px-4 py-2 rounded-xl lv-btn-primary text-xs font-semibold"
          >
            Start AI Face Recognition
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
          {[...people].sort((a, b) => {
            if (sortOrder === "fewest_photos") return (a.photo_count || 0) - (b.photo_count || 0);
            if (sortOrder === "name_asc") return (a.name || "").localeCompare(b.name || "");
            if (sortOrder === "name_desc") return (b.name || "").localeCompare(a.name || "");
            return (b.photo_count || 0) - (a.photo_count || 0);
          }).map((person) => {
            const isMergeFirst = mergeSource?.id === person.id;
            const isPersonSelected = peopleSelectMode && selectedPeopleIds.has(person.id);
            return (
              <div
                key={person.id}
                onPointerDown={(e) => {
                  if (e.button !== 0 || mergeMode) return;
                  if (e.target.closest("button, input")) return;
                  longPressedRef.current = false;
                  clearTimeout(longPressTimerRef.current);
                  longPressTimerRef.current = setTimeout(() => {
                    longPressedRef.current = true;
                    setPeopleSelectMode(true);
                    setSelectedPeopleIds((prev) => {
                      const next = new Set(prev);
                      next.add(person.id);
                      return next;
                    });
                  }, 450);
                }}
                onPointerUp={() => clearTimeout(longPressTimerRef.current)}
                onPointerLeave={() => clearTimeout(longPressTimerRef.current)}
                onPointerCancel={() => clearTimeout(longPressTimerRef.current)}
                onClick={() => openPersonFolder(person)}
                className={`group glass-card p-3 cursor-pointer hover:-translate-y-0.5 transition-all select-none ${
                  isMergeFirst || isPersonSelected
                    ? "border-[#3B82F6] ring-4 ring-[#3B82F6]/30"
                    : "hover:border-[#3B82F6]/60"
                }`}
              >
                <div className="relative aspect-square rounded-2xl overflow-hidden bg-[#0F172A] mb-3">
                  {person.avatar_url ? (
                    <img src={person.avatar_url} alt={person.name} className="w-full h-full object-cover group-hover:scale-105 transition-transform" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-[#94A3B8]"><ImageIcon className="w-8 h-8" /></div>
                  )}
                  {peopleSelectMode && (
                    <div
                      className={`absolute top-2 left-2 w-6 h-6 rounded-full flex items-center justify-center border-2 ${
                        isPersonSelected
                          ? "bg-[#3B82F6] border-white text-white"
                          : "bg-black/50 border-white/80 text-transparent"
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  )}
                  {!mergeMode && !peopleSelectMode && (
                    <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        title="Remove Face Only (Keep Photos)"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleRemoveFacesOnly([person.id]);
                        }}
                        className="p-1.5 rounded-lg bg-black/75 hover:bg-[#F59E0B] text-white"
                      >
                        <UserMinus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        title="Delete Person Photos"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPersonToDelete(person);
                        }}
                        className="p-1.5 rounded-lg bg-black/75 hover:bg-[#EF4444] text-white"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-black/75 text-white text-[10px] font-semibold">
                    {person.photo_count}
                  </span>
                </div>

                {editingId === person.id ? (
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && handleRename(person.id)}
                      placeholder="Name..."
                      autoFocus
                      className="w-full px-2 py-1 rounded-lg bg-slate-100 dark:bg-[#0F172A] border border-[#3B82F6] text-xs outline-none"
                    />
                    <button onClick={() => handleRename(person.id)} className="p-1 text-[#10B981]"><Check className="w-4 h-4" /></button>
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
                      className="p-1 text-[#94A3B8] hover:text-[#3B82F6]"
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

      <div className="glass-card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-[#8B5CF6]" />
          <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
            Smart Folders — Animals, Objects &amp; Scenes (AI Search)
          </h3>
        </div>
        <div className="flex flex-wrap gap-2">
          {SMART_CATEGORIES.map((cat) => (
            <button
              key={cat.label}
              onClick={() => onSearchSmart?.(cat.query)}
              className="px-3.5 py-2 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#0F172A] border border-slate-200 dark:border-[#374151] hover:border-[#3B82F6] hover:text-[#3B82F6] transition-colors"
            >
              {cat.label}
            </button>
          ))}
        </div>
      </div>

      {deletePersonModal}

      {removeFacesModalOpen &&
        createPortal(
          <div onClick={() => setRemoveFacesModalOpen(false)} className="fixed inset-0 z-[100] bg-black/75 backdrop-blur-xl flex items-center justify-center p-4">
            <div onClick={(e) => e.stopPropagation()} className="glass-card w-full max-w-md p-6 space-y-4">
              <h3 className="text-sm font-bold text-[#EF4444]">
                Remove {selectedPeopleIds.size} Face(s)?
              </h3>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Your photos and videos will remain untouched in your library. Only the selected face clusters will be removed.
              </p>
              <div className="flex gap-2">
                <button
                  onClick={() => setRemoveFacesModalOpen(false)}
                  className="flex-1 py-2.5 rounded-xl border border-slate-200 dark:border-[#374151] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  onClick={() => handleRemoveFacesOnly(Array.from(selectedPeopleIds))}
                  className="flex-1 py-2.5 rounded-xl bg-[#EF4444] text-white text-xs font-semibold"
                >
                  Remove Faces Only
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}