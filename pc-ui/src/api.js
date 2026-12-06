const BASE = "";

async function request(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: {
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const err = await res.json();
      detail = err.detail || detail;
    } catch {
      // ignore json parse error
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  // System, QR, Stats, Backups, Takeout & Drives
  health: () => request("/api/health"),
  stats: () => request("/api/stats"),
  qrInfo: () => request("/api/qr-info"),
  drives: () => request("/api/drives"),
  browseFs: (path) => request(`/api/fs/browse?path=${encodeURIComponent(path)}`),
  mkdir: (parent_path, folder_name) =>
    request("/api/fs/mkdir", {
      method: "POST",
      body: JSON.stringify({ parent_path, folder_name }),
    }),
  getSettings: () => request("/api/settings"),
  updateSettings: (payload) =>
    request("/api/settings", { method: "POST", body: JSON.stringify(payload) }),
  listBackups: () => request("/api/backups"),
  createBackup: () => request("/api/backups/create", { method: "POST" }),
  importTakeout: (folder_path, label = "Google Takeout") =>
    request("/api/import/takeout", {
      method: "POST",
      body: JSON.stringify({ folder_path, label }),
    }),

  // Excluded (Adult/Hidden) Folders
  listExcludedFolders: () => request("/api/excluded-folders"),
  addExcludedFolder: (payload) =>
    request("/api/excluded-folders", { method: "POST", body: JSON.stringify(payload) }),
  removeExcludedFolder: (id) =>
    request(`/api/excluded-folders/${id}`, { method: "DELETE" }),

  // Folders & Scanning
  listFolders: () => request("/api/folders"),
  addFolder: (payload) =>
    request("/api/folders", { method: "POST", body: JSON.stringify(payload) }),
  removeFolder: (id, remove_media = false) =>
    request(`/api/folders/${id}?remove_media=${remove_media}`, { method: "DELETE" }),
  scanFolder: (id) => request(`/api/folders/${id}/scan`, { method: "POST" }),
  scanAll: () => request("/api/scan-all", { method: "POST" }),
  stopScan: () => request("/api/scan-stop", { method: "POST" }),

  // Media, Memories, Places, Trips, Year-in-Review, Stacks, Favorites, Archive, Trash, Edits & Cleanup
  listSources: () => request("/api/sources"),
  listMemories: (limit = 30) => request(`/api/memories?limit=${limit}`),
  listPlaces: (limit = 500) => request(`/api/places?limit=${limit}`),
  geocodePlaces: (limit = 40) => request(`/api/places/geocode?limit=${limit}`, { method: "POST" }),
  listTrips: () => request("/api/trips"),
  yearInReview: (year = null) =>
    request(`/api/year-in-review${year ? `?year=${year}` : ""}`),
  listDuplicates: () => request("/api/media/duplicates"),
  listSimilar: (max_distance = 8) => request(`/api/media/similar?max_distance=${max_distance}`),
  rebuildStacks: () => request("/api/media/stacks/rebuild", { method: "POST" }),
  favoriteMedia: (ids, favorite = true) =>
    request(`/api/media/favorite?favorite=${favorite}`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archiveMedia: (ids, archived = true) =>
    request(`/api/media/archive?archived=${archived}`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  trashMedia: (ids) =>
    request("/api/media/trash", { method: "POST", body: JSON.stringify({ ids }) }),
  restoreMedia: (ids) =>
    request("/api/media/restore", { method: "POST", body: JSON.stringify({ ids }) }),
  emptyTrash: () => request("/api/media/trash/empty", { method: "POST" }),
  uploadBrowserFiles: (files, folderName = "PC Uploads") => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    if (folderName) fd.append("folder_name", folderName);
    return request("/api/media/upload", { method: "POST", body: fd });
  },
  downloadZip: async (ids) => {
    const res = await fetch(`${BASE}/api/media/download-zip`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) throw new Error("Failed to prepare download");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "LuminaVault_Export.zip";
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  bulkMetadata: (payload) =>
    request("/api/media/bulk-metadata", { method: "POST", body: JSON.stringify(payload) }),
  savePhotoEdit: (mediaId, payload) =>
    request(`/api/media/${mediaId}/edit`, { method: "POST", body: JSON.stringify(payload) }),
  cleanupCategories: (category = "screenshots", limit = 250) =>
    request(`/api/media/cleanup-categories?category=${encodeURIComponent(category)}&limit=${limit}`),
  listMedia: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request(`/api/media?${qs.toString()}`);
  },
  revealMedia: (id) => request(`/api/media/${id}/reveal`, { method: "POST" }),
  deleteMedia: (ids, delete_from_disk = false) =>
    request("/api/media/delete", {
      method: "POST",
      body: JSON.stringify({ ids, delete_from_disk }),
    }),

  // Documents
  documentsStatus: () => request("/api/documents/status"),
  getDocConfig: () => request("/api/documents/config"),
  saveDocConfig: (drive, folder_name, excluded_extensions = null, enabled_categories = null) =>
    request("/api/documents/config", {
      method: "POST",
      body: JSON.stringify({
        drive,
        folder_name,
        ...(excluded_extensions !== null ? { excluded_extensions } : {}),
        ...(enabled_categories !== null ? { enabled_categories } : {}),
      }),
    }),
  listDocumentSources: () => request("/api/documents/sources"),
  listDuplicateDocuments: () => request("/api/documents/duplicates"),
  scourDocuments: (drives = null) =>
    request("/api/documents/scour", {
      method: "POST",
      body: JSON.stringify({ drives }),
    }),
  stopDocumentsScour: () =>
    request("/api/documents/scour/stop", {
      method: "POST",
    }),
  listDocuments: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request(`/api/documents?${qs.toString()}`);
  },
  uploadDocuments: (files, folderName = "Documents", drive = null) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    if (folderName) fd.append("folder_name", folderName);
    if (drive) fd.append("drive", drive);
    return request("/api/documents/upload", { method: "POST", body: fd });
  },
  revealDocument: (id) => request(`/api/documents/${id}/reveal`, { method: "POST" }),
  previewDocument: (id) => request(`/api/documents/${id}/preview`),
  favoriteDocuments: (ids, favorite = true) =>
    request(`/api/documents/favorite?favorite=${favorite}`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  archiveDocuments: (ids, archived = true) =>
    request(`/api/documents/archive?archived=${archived}`, {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  trashDocuments: (ids) =>
    request("/api/documents/trash", { method: "POST", body: JSON.stringify({ ids }) }),
  restoreDocuments: (ids) =>
    request("/api/documents/restore", { method: "POST", body: JSON.stringify({ ids }) }),
  deleteDocuments: (ids, delete_from_disk = false) =>
    request("/api/documents/delete", {
      method: "POST",
      body: JSON.stringify({ ids, delete_from_disk }),
    }),

  // Albums & Smart Albums
  listAlbums: () => request("/api/albums"),
  createAlbum: (payload) =>
    request("/api/albums", { method: "POST", body: JSON.stringify(payload) }),
  getAlbumMedia: (albumId) => request(`/api/albums/${albumId}/media`),
  addAlbumItems: (albumId, media_ids) =>
    request(`/api/albums/${albumId}/items`, {
      method: "POST",
      body: JSON.stringify({ media_ids }),
    }),
  deleteAlbum: (albumId) => request(`/api/albums/${albumId}`, { method: "DELETE" }),

  // People
  listPeople: () => request("/api/people"),
  renamePerson: (id, name) =>
    request(`/api/people/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  setPersonCover: (personId, media_id) =>
    request(`/api/people/${personId}/cover`, {
      method: "PATCH",
      body: JSON.stringify({ media_id }),
    }),
  tagFace: (personId, media_id, bbox = null) =>
    request(`/api/people/${personId}/tag-face`, {
      method: "POST",
      body: JSON.stringify({ media_id, bbox }),
    }),
  mergePeople: (source_id, target_id) =>
    request("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ source_id, target_id }),
    }),
  removePeopleClusters: (ids) =>
    request("/api/people/remove-clusters", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  deletePersonMedia: (personId, delete_from_disk = false) =>
    request(`/api/people/${personId}/delete-media?delete_from_disk=${delete_from_disk}`, {
      method: "POST",
    }),

  // Workflows, Shares & Profiles
  listWorkflows: () => request("/api/workflows"),
  createWorkflow: (payload) =>
    request("/api/workflows", { method: "POST", body: JSON.stringify(payload) }),
  deleteWorkflow: (id) => request(`/api/workflows/${id}`, { method: "DELETE" }),
  listShares: () => request("/api/shares"),
  createShare: (payload) =>
    request("/api/shares", { method: "POST", body: JSON.stringify(payload) }),
  deleteShare: (id) => request(`/api/shares/${id}`, { method: "DELETE" }),
  accessShare: (token, password = null) =>
    request(`/api/share/${encodeURIComponent(token)}${password ? `?password=${encodeURIComponent(password)}` : ""}`),
  uploadToShare: (token, file, password = null) => {
    const fd = new FormData();
    fd.append("file", file);
    if (password) fd.append("password", password);
    return request(`/api/share/${encodeURIComponent(token)}/upload`, { method: "POST", body: fd });
  },
  listProfiles: () => request("/api/profiles"),
  createProfile: (payload) =>
    request("/api/profiles", { method: "POST", body: JSON.stringify(payload) }),
  deleteProfile: (id) => request(`/api/profiles/${id}`, { method: "DELETE" }),

  // AI Engine
  aiStatus: () => request("/api/ai/status"),
  runAi: (batch = 100, continuous = true) =>
    request(`/api/ai/run?batch=${batch}&continuous=${continuous}`, { method: "POST" }),
  pauseAi: () => request("/api/ai/pause", { method: "POST" }),
  reclusterPeople: () => request("/api/ai/recluster", { method: "POST" }),

  // Movies, TV Series, Anime, Tracks & SyncPlay
  listMovies: (q = "", profileId = null) => {
    const qs = new URLSearchParams();
    if (q) qs.set("q", q);
    if (profileId) qs.set("profile_id", String(profileId));
    const s = qs.toString();
    return request(`/api/movies${s ? `?${s}` : ""}`);
  },
  getMovieTracks: (movieId) => request(`/api/movies/${movieId}/tracks`),
  setMovieIntro: (movieId, intro_start, intro_end) =>
    request(`/api/movies/${movieId}/intro`, {
      method: "POST",
      body: JSON.stringify({ intro_start, intro_end }),
    }),
  startMovieHls: (movieId, params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return request(`/api/movies/${movieId}/hls?${qs.toString()}`, { method: "POST" });
  },
  createSyncPlay: (movie_id, host_name = "Host") =>
    request("/api/syncplay/room", {
      method: "POST",
      body: JSON.stringify({ movie_id, host_name }),
    }),
  getSyncPlay: (code, participant = "") =>
    request(`/api/syncplay/room/${encodeURIComponent(code)}${participant ? `?participant=${encodeURIComponent(participant)}` : ""}`),
  updateSyncPlay: (code, payload) =>
    request(`/api/syncplay/room/${encodeURIComponent(code)}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  scourMovies: (drives = null) =>
    request("/api/movies/scour", {
      method: "POST",
      body: JSON.stringify({ drives }),
    }),
  refreshTmdb: () => request("/api/movies/refresh-tmdb", { method: "POST" }),
  setMovieKind: (movieId, media_kind, series_title = null) =>
    request(`/api/movies/${movieId}/kind`, {
      method: "POST",
      body: JSON.stringify({ media_kind, series_title }),
    }),
  excludeMovieFolder: (movie_id) =>
    request("/api/movies/exclude-folder", {
      method: "POST",
      body: JSON.stringify({ movie_id }),
    }),
  saveMovieProgress: (movieId, progress, duration = 0, completed = null, profile_id = null) =>
    request(`/api/movies/${movieId}/progress`, {
      method: "POST",
      body: JSON.stringify({ progress, duration, completed, profile_id }),
    }),

  // Private Vault
  vaultStatus: (token) =>
    request("/api/vault/status", {
      headers: token ? { "X-Vault-Token": token } : {},
    }),
  setVaultPin: (new_pin, current_pin = null) =>
    request("/api/vault/pin", {
      method: "POST",
      body: JSON.stringify({ new_pin, current_pin }),
    }),
  setDecoyPin: (decoy_pin, current_pin) =>
    request("/api/vault/decoy-pin", {
      method: "POST",
      body: JSON.stringify({ decoy_pin, current_pin }),
    }),
  setVaultEncryption: (enabled) =>
    request("/api/vault/encryption", {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }),
  unlockVault: (pin) =>
    request("/api/vault/unlock", { method: "POST", body: JSON.stringify({ pin }) }),
  lockVault: (token) =>
    request("/api/vault/lock", {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
    }),
  listVaultItems: (token) =>
    request("/api/vault/items", {
      headers: { "X-Vault-Token": token },
    }),
  setFolderPrivacy: (folderId, make_private, hide_on_disk = true, token = null) =>
    request(`/api/vault/folder/${folderId}/privacy`, {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
      body: JSON.stringify({ make_private, hide_on_disk }),
    }),
  toggleFolderDiskVisibility: (folderId, show_on_disk, token) =>
    request(`/api/vault/folder/${folderId}/disk-visibility`, {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
      body: JSON.stringify({ show_on_disk }),
    }),
  hideMediaItem: (mediaId) =>
    request(`/api/vault/media/${mediaId}/hide`, { method: "POST" }),
  reviewVaultItem: (mediaId, decision, token) =>
    request(`/api/vault/review/${mediaId}`, {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
      body: JSON.stringify({ decision }),
    }),

  // Sync & Push
  getSyncConfig: () => request("/api/sync/config"),
  saveSyncConfig: (drive, folder_name) =>
    request("/api/sync/config", {
      method: "POST",
      body: JSON.stringify({ drive, folder_name }),
    }),
  verifySyncDisk: (folder_name = null, force_all = true) =>
    request("/api/sync/verify-disk", {
      method: "POST",
      body: JSON.stringify({ folder_name, force_all }),
    }),
  resetSyncState: (folder_name = null) =>
    request("/api/sync/reset", {
      method: "POST",
      body: JSON.stringify({ folder_name }),
    }),
  syncStats: () => request("/api/sync/stats"),
  testPush: () => request("/api/push/test", { method: "POST" }),

  // App-Wide PIN Lock
  getAppLockStatus: () => request("/api/app-lock/status"),
  setAppLock: (enabled, pin = null, current_pin = null) =>
    request("/api/app-lock/set", {
      method: "POST",
      body: JSON.stringify({ enabled, pin, current_pin }),
    }),
  verifyAppLock: (pin) =>
    request("/api/app-lock/verify", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
};