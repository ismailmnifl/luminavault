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
  // System, QR, Stats & Drives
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

  // Media, Memories, Places, Duplicates, Cleanup, Delete, Search & People
  listSources: () => request("/api/sources"),
  listMemories: (limit = 30) => request(`/api/memories?limit=${limit}`),
  listPlaces: (limit = 500) => request(`/api/places?limit=${limit}`),
  listDuplicates: () => request("/api/media/duplicates"),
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
  listPeople: () => request("/api/people"),
  renamePerson: (id, name) =>
    request(`/api/people/${id}`, { method: "PATCH", body: JSON.stringify({ name }) }),
  mergePeople: (source_id, target_id) =>
    request("/api/people/merge", {
      method: "POST",
      body: JSON.stringify({ source_id, target_id }),
    }),
  deletePersonMedia: (personId, delete_from_disk = false) =>
    request(`/api/people/${personId}/delete-media?delete_from_disk=${delete_from_disk}`, {
      method: "POST",
    }),

  // AI Engine
  aiStatus: () => request("/api/ai/status"),
  runAi: (batch = 100, continuous = true) =>
    request(`/api/ai/run?batch=${batch}&continuous=${continuous}`, { method: "POST" }),
  pauseAi: () => request("/api/ai/pause", { method: "POST" }),
  reclusterPeople: () => request("/api/ai/recluster", { method: "POST" }),

  // Movies, TV Series & Anime
  listMovies: (q = "") =>
    request(`/api/movies${q ? `?q=${encodeURIComponent(q)}` : ""}`),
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
  saveMovieProgress: (movieId, progress, duration = 0, completed = null) =>
    request(`/api/movies/${movieId}/progress`, {
      method: "POST",
      body: JSON.stringify({ progress, duration, completed }),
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
  syncStats: () => request("/api/sync/stats"),
  testPush: () => request("/api/push/test", { method: "POST" }),
};