import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
DATA_LOCATION_FILE = BASE_DIR / "data_location.txt"


def is_installed_build() -> bool:
    """True when running from the packaged Windows installer.

    The installed layout keeps a private, relocatable Python runtime next to
    the application folder::

        <install dir>\\python\\pythonw.exe
        <install dir>\\pc-server\\config.py
    """
    if os.environ.get("LUMINAVAULT_INSTALLED") == "1":
        return True
    return (BASE_DIR.parent / "python" / "pythonw.exe").exists()


def _default_user_data_dir() -> Path:
    """Writable per-user location that survives app upgrades and moves."""
    if os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA")
        if base:
            return Path(base) / "LuminaVault" / "Data"
    return Path.home() / ".luminavault"


def resolve_data_dir() -> Path:
    env_override = os.environ.get("LUMINAVAULT_DATA_DIR", "").strip()
    if env_override:
        return Path(env_override)
    if DATA_LOCATION_FILE.exists():
        custom = DATA_LOCATION_FILE.read_text(encoding="utf-8").strip()
        if custom:
            return Path(custom)
    # Installed builds keep data outside the install folder so that upgrades
    # and moving the app never touch the user's library.
    if is_installed_build():
        return _default_user_data_dir()
    if Path("D:\\").exists() and not (BASE_DIR / "data" / "luminavault.db").exists():
        return Path("D:\\LuminaVaultData")
    return BASE_DIR / "data"


DATA_DIR = resolve_data_dir()
THUMBS_DIR = DATA_DIR / "thumbs"
FACES_DIR = DATA_DIR / "faces"
VAULT_THUMBS_DIR = DATA_DIR / "vault_thumbs"
MOVIE_POSTERS_DIR = DATA_DIR / "movie_posters"
TEMP_CHUNKS_DIR = DATA_DIR / "temp_chunks"
AI_MODELS_DIR = DATA_DIR / "ai_models"
STATIC_DIR = BASE_DIR / "static"
DB_PATH = DATA_DIR / "luminavault.db"

for directory in [
    DATA_DIR,
    THUMBS_DIR,
    FACES_DIR,
    VAULT_THUMBS_DIR,
    MOVIE_POSTERS_DIR,
    TEMP_CHUNKS_DIR,
    AI_MODELS_DIR,
    STATIC_DIR,
]:
    directory.mkdir(parents=True, exist_ok=True)

# Keep heavy AI model downloads off C:\ SSD
os.environ.setdefault("HF_HOME", str(AI_MODELS_DIR / "huggingface"))
os.environ.setdefault("TORCH_HOME", str(AI_MODELS_DIR / "torch"))
os.environ.setdefault("INSIGHTFACE_HOME", str(AI_MODELS_DIR / "insightface"))
os.environ.setdefault("ORT_LOGGING_LEVEL", "3")

VAULT_STORE_FOLDER = ".LuminaVaultStore"

HOST = "0.0.0.0"
PORT = int(os.environ.get("LUMINAVAULT_PORT", "8000"))

PHOTO_EXTENSIONS = {
    ".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif",
    ".bmp", ".tiff", ".tif", ".dng", ".gif"
}
VIDEO_EXTENSIONS = {
    ".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm",
    ".wmv", ".flv", ".3gp", ".ts", ".mts"
}
MOVIE_EXTENSIONS = {
    ".mkv", ".mp4", ".avi", ".m4v", ".mov", ".wmv", ".ts"
}

LIVE_PHOTO_MAX_DURATION = 4.5  # seconds for iPhone Live Photo companion clips

MOVIE_MIN_DURATION_SECONDS = 1500  # 25 minutes (catches episodes too)
MOVIE_MIN_FILE_SIZE_BYTES = 180 * 1024 * 1024  # 180 MB
DEFAULT_MOVIE_FOLDER_KEYWORDS = {
    "torrent", "torrents", "movie", "movies", "films", "cinema",
    "series", "tv", "shows", "tv shows", "seasons", "anime", "animes"
}

ANIME_KEYWORDS = {
    "anime", "animes", "crunchyroll", "horriblesubs", "subsplease",
    "erai-raws", "nyaa", "judas", "ember", "10bit", "hi10p",
    "dual audio", "dual-audio", "subbed", "ova", "ona"
}

# Explicit/adult filename & folder filter (never shown in Movies, Series, or Anime)
ADULT_KEYWORDS = {
    "xxx", "porn", "nsfw", "18+", "adult", "brazzers", "bangbros",
    "naughtyamerica", "realitykings", "blacked", "vixen", "tushy",
    "pornhub", "xvideos", "xnxx", "xhamster", "onlyfans", "chaturbate",
    "erotic", "hentai", "jav", "playboy", "penthouse", "sex"
}

NSFW_AUTO_HIDE_THRESHOLD = 0.72
NSFW_REVIEW_THRESHOLD = 0.45
FACE_CLUSTER_EPS = 0.46
FACE_CLUSTER_MIN_SAMPLES = 2

IGNORED_DIR_NAMES = {
    "$recycle.bin", "system volume information", "windows",
    "program files", "program files (x86)", "programdata",
    "appdata", "node_modules", ".git", "__pycache__",
    VAULT_STORE_FOLDER.lower(), "luminavaultdata"
}

VAPID_CLAIMS_SUB = "mailto:admin@luminavault.local"