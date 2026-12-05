const URL_STORAGE_KEY = "lv_pc_base_url";
const DEVICE_STORAGE_KEY = "lv_device_name";
const DRIVE_STORAGE_KEY = "lv_target_drive";
const FOLDER_STORAGE_KEY = "lv_target_folder";
const API_KEY_STORAGE_KEY = "lv_api_key";

export function getPcBaseUrl() {
  return (localStorage.getItem(URL_STORAGE_KEY) || "").replace(/\/+$/, "");
}

export function setPcBaseUrl(url) {
  const clean = (url || "").trim().replace(/\/+$/, "");
  localStorage.setItem(URL_STORAGE_KEY, clean);
  return clean;
}

export function getApiKey() {
  return localStorage.getItem(API_KEY_STORAGE_KEY) || "";
}

export function getSavedDeviceConfig() {
  return {
    pcUrl: getPcBaseUrl(),
    deviceName: localStorage.getItem(DEVICE_STORAGE_KEY) || "iPhone 17 Pro Max",
    drive: localStorage.getItem(DRIVE_STORAGE_KEY) || "D:\\",
    folderName: localStorage.getItem(FOLDER_STORAGE_KEY) || "iPhone 17 Pro Max",
    apiKey: getApiKey(),
  };
}

export function saveDeviceConfig({ pcUrl, deviceName, drive, folderName, apiKey }) {
  if (pcUrl !== undefined) setPcBaseUrl(pcUrl);
  if (deviceName !== undefined) localStorage.setItem(DEVICE_STORAGE_KEY, deviceName);
  if (drive !== undefined) localStorage.setItem(DRIVE_STORAGE_KEY, drive);
  if (folderName !== undefined) localStorage.setItem(FOLDER_STORAGE_KEY, folderName);
  if (apiKey !== undefined) localStorage.setItem(API_KEY_STORAGE_KEY, apiKey);
}

export function withAuthUrl(pathOrUrl) {
  if (!pathOrUrl) return "";
  if (pathOrUrl.startsWith("http://") || pathOrUrl.startsWith("https://")) {
    return pathOrUrl;
  }
  const base = getPcBaseUrl();
  const key = getApiKey();
  const full = `${base}${pathOrUrl}`;
  if (!key) return full;
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}key=${encodeURIComponent(key)}`;
}

async function apiFetch(path, options = {}) {
  const base = getPcBaseUrl();
  if (!base) {
    throw new Error("Scan your PC QR code or enter your PC URL in Connect.");
  }

  const deviceName = localStorage.getItem(DEVICE_STORAGE_KEY) || "iPhone 17 Pro Max";
  const apiKey = getApiKey();

  const res = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      "X-Client-Device": deviceName,
      ...(apiKey ? { "X-API-Key": apiKey } : {}),
      ...(options.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let detail = `PC returned ${res.status}`;
    try {
      const data = await res.json();
      detail = data.detail || detail;
    } catch {
      // ignore
    }
    throw new Error(detail);
  }
  return res.json();
}

export async function computeFastHash(file) {
  if (file.size > 80 * 1024 * 1024 || !window.crypto?.subtle) {
    return null;
  }
  const buf = await file.arrayBuffer();
  const digest = await window.crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function createSmallPreviewDataUrl(file) {
  return new Promise((resolve) => {
    if (!file || !file.type.startsWith("image/")) {
      resolve(null);
      return;
    }
    const img = new Image();
    const objUrl = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxSide = 180;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", 0.72));
      } catch {
        resolve(null);
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve(null);
    };
    img.src = objUrl;
  });
}

// ---------------- IndexedDB Persistent Sync Queue ----------------
const IDB_NAME = "luminavault_pwa_db";
const IDB_STORE = "sync_queue";

function openQueueDb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const queueStore = {
  async loadAll() {
    try {
      const db = await openQueueDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, "readonly");
        const req = tx.objectStore(IDB_STORE).getAll();
        req.onsuccess = () => {
          const rows = (req.result || []).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          resolve(rows.slice(0, 80));
        };
        req.onerror = () => resolve([]);
      });
    } catch {
      return [];
    }
  },
  async saveItems(items) {
    try {
      const db = await openQueueDb();
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      store.clear();
      items.slice(0, 80).forEach((item) => {
        store.put({
          id: item.id,
          filename: item.filename,
          file_size: item.file_size,
          isVideo: item.isVideo,
          synced: Boolean(item.synced),
          progress: item.progress || 0,
          error: item.error || null,
          previewDataUrl: item.previewDataUrl || null,
          createdAt: item.createdAt || Date.now(),
        });
      });
    } catch {
      // ignore storage quota errors
    }
  },
  async clearAll() {
    try {
      const db = await openQueueDb();
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
    } catch {
      // ignore
    }
  },
};

export const mobileApi = {
  health: () => apiFetch("/api/health"),
  drives: () => apiFetch("/api/drives"),
  getSyncConfig: () => apiFetch("/api/sync/config"),
  saveSyncConfig: (drive, folder_name) =>
    apiFetch("/api/sync/config", {
      method: "POST",
      body: JSON.stringify({ drive, folder_name }),
    }),
  syncStats: () => apiFetch("/api/sync/stats"),
  syncCheck: (items) =>
    apiFetch("/api/sync/check", {
      method: "POST",
      body: JSON.stringify({ items }),
    }),
  reportPhoneTotal: (phone_total, device_name, folder_name) =>
    apiFetch("/api/sync/phone-report", {
      method: "POST",
      body: JSON.stringify({ phone_total, device_name, folder_name }),
    }),
  getVapidKey: () => apiFetch("/api/push/vapid-key"),
  subscribePush: (sub) =>
    apiFetch("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(sub),
    }),

  // Media Library
  listSources: () => apiFetch("/api/sources"),
  listMedia: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    });
    return apiFetch(`/api/media?${qs.toString()}`);
  },
  deleteMedia: (ids, delete_from_disk = true) =>
    apiFetch("/api/media/delete", {
      method: "POST",
      body: JSON.stringify({ ids, delete_from_disk }),
    }),

  // People & Faces
  listPeople: () => apiFetch("/api/people"),
  renamePerson: (id, name) =>
    apiFetch(`/api/people/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ name }),
    }),

  // Watch (Movies, Series, Anime)
  listMovies: (q = "") =>
    apiFetch(`/api/movies${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  setMovieKind: (movieId, media_kind, series_title = null) =>
    apiFetch(`/api/movies/${movieId}/kind`, {
      method: "POST",
      body: JSON.stringify({ media_kind, series_title }),
    }),
  excludeMovieFolder: (movie_id) =>
    apiFetch("/api/movies/exclude-folder", {
      method: "POST",
      body: JSON.stringify({ movie_id }),
    }),
  saveMovieProgress: (movieId, progress, duration = 0, completed = null) =>
    apiFetch(`/api/movies/${movieId}/progress`, {
      method: "POST",
      body: JSON.stringify({ progress, duration, completed }),
    }),

  // Private Vault
  vaultStatus: (token) =>
    apiFetch("/api/vault/status", {
      headers: token ? { "X-Vault-Token": token } : {},
    }),
  setVaultPin: (new_pin, current_pin = null) =>
    apiFetch("/api/vault/pin", {
      method: "POST",
      body: JSON.stringify({ new_pin, current_pin }),
    }),
  unlockVault: (pin) =>
    apiFetch("/api/vault/unlock", {
      method: "POST",
      body: JSON.stringify({ pin }),
    }),
  lockVault: (token) =>
    apiFetch("/api/vault/lock", {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
    }),
  listVaultItems: (token) =>
    apiFetch("/api/vault/items", {
      headers: { "X-Vault-Token": token },
    }),
  reviewVaultItem: (mediaId, decision, token) =>
    apiFetch(`/api/vault/review/${mediaId}`, {
      method: "POST",
      headers: token ? { "X-Vault-Token": token } : {},
      body: JSON.stringify({ decision }),
    }),

  // Smart Upload
  uploadFileSmart: async (file, { drive, folderName, deviceName, onProgress }) => {
    const base = getPcBaseUrl();
    if (!base) throw new Error("PC URL not configured");

    const apiKey = getApiKey();
    const commonHeaders = {
      "X-Client-Device": deviceName || "iPhone 17 Pro Max",
      ...(apiKey ? { "X-API-Key": apiKey } : {}),
    };

    const CHUNK_THRESHOLD = 20 * 1024 * 1024;
    const CHUNK_SIZE = 10 * 1024 * 1024;
    const takenAt = file.lastModified ? new Date(file.lastModified).toISOString() : "";

    if (file.size <= CHUNK_THRESHOLD) {
      const form = new FormData();
      form.append("file", file, file.name);
      if (drive) form.append("drive", drive);
      if (folderName) form.append("folder_name", folderName);
      form.append("device_name", deviceName || "iPhone 17 Pro Max");
      if (takenAt) form.append("taken_at", takenAt);

      onProgress?.(25);
      const res = await fetch(`${base}/api/sync/upload`, {
        method: "POST",
        headers: commonHeaders,
        body: form,
      });
      if (!res.ok) throw new Error(`Upload failed (${res.status})`);
      onProgress?.(100);
      return res.json();
    }

    const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
    const initForm = new FormData();
    initForm.append("filename", file.name);
    initForm.append("total_chunks", String(totalChunks));
    if (drive) initForm.append("drive", drive);
    if (folderName) initForm.append("folder_name", folderName);

    const initRes = await fetch(`${base}/api/sync/chunk/init`, {
      method: "POST",
      headers: commonHeaders,
      body: initForm,
    });
    if (!initRes.ok) throw new Error("Failed to start chunk upload");
    const { upload_id } = await initRes.json();

    for (let i = 0; i < totalChunks; i++) {
      const start = i * CHUNK_SIZE;
      const end = Math.min(file.size, start + CHUNK_SIZE);
      const slice = file.slice(start, end);

      const partForm = new FormData();
      partForm.append("upload_id", upload_id);
      partForm.append("chunk_index", String(i));
      partForm.append("chunk", slice, `part_${i}`);

      const partRes = await fetch(`${base}/api/sync/chunk/part`, {
        method: "POST",
        headers: commonHeaders,
        body: partForm,
      });
      if (!partRes.ok) throw new Error(`Chunk ${i + 1}/${totalChunks} failed`);
      onProgress?.(Math.round(((i + 1) / totalChunks) * 95));
    }

    const doneForm = new FormData();
    doneForm.append("upload_id", upload_id);
    doneForm.append("device_name", deviceName || "iPhone 17 Pro Max");
    if (takenAt) doneForm.append("taken_at", takenAt);

    const doneRes = await fetch(`${base}/api/sync/chunk/complete`, {
      method: "POST",
      headers: commonHeaders,
      body: doneForm,
    });
    if (!doneRes.ok) throw new Error("Failed to finalize video upload");
    onProgress?.(100);
    return doneRes.json();
  },
};