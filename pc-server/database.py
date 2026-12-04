import sqlite3
from contextlib import contextmanager
from typing import Any, Dict, List, Optional
from config import DB_PATH


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False, timeout=30.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


@contextmanager
def db_session():
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS watched_folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                label TEXT NOT NULL,
                folder_type TEXT NOT NULL DEFAULT 'media', -- 'media' | 'movie' | 'private'
                is_private INTEGER NOT NULL DEFAULT 0,
                hidden_on_disk INTEGER NOT NULL DEFAULT 0,
                last_scanned_at TEXT,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS excluded_folders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                path TEXT UNIQUE NOT NULL,
                label TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS media_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_hash TEXT,
                filename TEXT NOT NULL,
                original_path TEXT NOT NULL,
                current_path TEXT UNIQUE NOT NULL,
                drive_root TEXT NOT NULL,
                source_folder_id INTEGER REFERENCES watched_folders(id) ON DELETE SET NULL,
                source_label TEXT NOT NULL DEFAULT 'Uncategorized',
                media_type TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                width INTEGER DEFAULT 0,
                height INTEGER DEFAULT 0,
                duration REAL DEFAULT 0,
                taken_at TEXT,
                camera_model TEXT,
                latitude REAL,
                longitude REAL,
                thumb_path TEXT,
                clip_embedding BLOB,
                nsfw_score REAL NOT NULL DEFAULT 0.0,
                is_private INTEGER NOT NULL DEFAULT 0,
                is_hidden_on_disk INTEGER NOT NULL DEFAULT 0,
                vault_review_status TEXT NOT NULL DEFAULT 'none',
                ai_processed INTEGER NOT NULL DEFAULT 0,
                live_video_path TEXT,
                is_live_companion INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE INDEX IF NOT EXISTS idx_media_private ON media_items(is_private, taken_at DESC);
            CREATE INDEX IF NOT EXISTS idx_media_hash ON media_items(file_hash);
            CREATE INDEX IF NOT EXISTS idx_media_source ON media_items(source_label);
            CREATE INDEX IF NOT EXISTS idx_media_ai ON media_items(ai_processed);

            CREATE TABLE IF NOT EXISTS people (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL DEFAULT 'Unnamed Person',
                is_named INTEGER NOT NULL DEFAULT 0,
                cover_face_id INTEGER,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS faces (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                media_id INTEGER NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
                person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
                bbox_json TEXT NOT NULL,
                embedding BLOB NOT NULL,
                crop_path TEXT
            );

            CREATE INDEX IF NOT EXISTS idx_faces_media ON faces(media_id);
            CREATE INDEX IF NOT EXISTS idx_faces_person ON faces(person_id);

            CREATE TABLE IF NOT EXISTS movies (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                file_hash TEXT,
                filename TEXT NOT NULL,
                original_path TEXT NOT NULL,
                current_path TEXT UNIQUE NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                duration REAL DEFAULT 0,
                clean_title TEXT NOT NULL,
                release_year INTEGER,
                tmdb_id INTEGER,
                title TEXT,
                overview TEXT,
                poster_url TEXT,
                backdrop_url TEXT,
                genres_json TEXT DEFAULT '[]',
                rating REAL DEFAULT 0.0,
                runtime INTEGER DEFAULT 0,
                cast_json TEXT DEFAULT '[]',
                media_kind TEXT NOT NULL DEFAULT 'movie', -- 'movie' | 'series' | 'anime'
                series_title TEXT,
                season_number INTEGER,
                episode_number INTEGER,
                episode_title TEXT,
                manual_kind_override INTEGER NOT NULL DEFAULT 0,
                watch_progress REAL NOT NULL DEFAULT 0.0,
                watch_completed INTEGER NOT NULL DEFAULT 0,
                last_watched_at TEXT,
                is_private INTEGER NOT NULL DEFAULT 0,
                is_hidden_on_disk INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS push_subscriptions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint TEXT UNIQUE NOT NULL,
                p256dh TEXT NOT NULL,
                auth TEXT NOT NULL,
                device_name TEXT NOT NULL DEFAULT 'iPhone',
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS sync_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_name TEXT NOT NULL,
                filename TEXT NOT NULL,
                file_hash TEXT,
                file_size INTEGER NOT NULL DEFAULT 0,
                target_path TEXT NOT NULL,
                synced_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE INDEX IF NOT EXISTS idx_sync_hash ON sync_history(file_hash);
            CREATE INDEX IF NOT EXISTS idx_sync_name_size ON sync_history(filename, file_size);

            CREATE TABLE IF NOT EXISTS sync_aliases (
                filename TEXT PRIMARY KEY,
                stem TEXT NOT NULL,
                file_hash TEXT NOT NULL,
                created_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE INDEX IF NOT EXISTS idx_sync_aliases_hash ON sync_aliases(file_hash);

            CREATE TABLE IF NOT EXISTS phone_sync_state (
                device_name TEXT PRIMARY KEY,
                folder_name TEXT NOT NULL,
                phone_total INTEGER NOT NULL DEFAULT 0,
                synced_count INTEGER,
                pending_count INTEGER,
                phone_photos_count INTEGER,
                phone_videos_count INTEGER,
                phone_photos_bytes INTEGER,
                phone_videos_bytes INTEGER,
                phone_total_bytes INTEGER,
                device_total_bytes INTEGER,
                device_free_bytes INTEGER,
                reported_at TEXT NOT NULL DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS phone_large_videos (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                device_name TEXT NOT NULL,
                filename TEXT NOT NULL,
                file_size INTEGER NOT NULL DEFAULT 0,
                reported_at TEXT NOT NULL DEFAULT (datetime('now')),
                UNIQUE(device_name, filename)
            );
            """
        )

        # Safe in-place migrations for existing databases
        for alter_sql in [
            "ALTER TABLE movies ADD COLUMN media_kind TEXT NOT NULL DEFAULT 'movie'",
            "ALTER TABLE movies ADD COLUMN series_title TEXT",
            "ALTER TABLE movies ADD COLUMN season_number INTEGER",
            "ALTER TABLE movies ADD COLUMN episode_number INTEGER",
            "ALTER TABLE movies ADD COLUMN episode_title TEXT",
            "ALTER TABLE movies ADD COLUMN manual_kind_override INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE movies ADD COLUMN watch_progress REAL NOT NULL DEFAULT 0.0",
            "ALTER TABLE movies ADD COLUMN watch_completed INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE movies ADD COLUMN last_watched_at TEXT",
            "ALTER TABLE media_items ADD COLUMN live_video_path TEXT",
            "ALTER TABLE media_items ADD COLUMN is_live_companion INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE phone_sync_state ADD COLUMN synced_count INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN pending_count INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN phone_photos_count INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN phone_videos_count INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN phone_photos_bytes INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN phone_videos_bytes INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN phone_total_bytes INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN device_total_bytes INTEGER",
            "ALTER TABLE phone_sync_state ADD COLUMN device_free_bytes INTEGER",
            "ALTER TABLE media_items ADD COLUMN latitude REAL",
            "ALTER TABLE media_items ADD COLUMN longitude REAL",
        ]:
            try:
                conn.execute(alter_sql)
            except Exception:
                pass

        try:
            conn.execute("CREATE INDEX IF NOT EXISTS idx_media_gps ON media_items(latitude, longitude)")
        except Exception:
            pass


def get_setting(key: str, default: Optional[str] = None) -> Optional[str]:
    with db_session() as conn:
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else default


def set_setting(key: str, value: str) -> None:
    with db_session() as conn:
        conn.execute(
            """
            INSERT INTO app_settings (key, value) VALUES (?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
            """,
            (key, value),
        )


def get_all_settings() -> Dict[str, str]:
    with db_session() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
        return {row["key"]: row["value"] for row in rows}


def row_to_dict(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if row is None:
        return None
    return dict(row)


def rows_to_dicts(rows: List[sqlite3.Row]) -> List[Dict[str, Any]]:
    return [dict(r) for r in rows]