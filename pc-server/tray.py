import os
import sys
from pathlib import Path


def _resolve_log_dir() -> Path:
    """Pick a writable place for pythonw.exe logs before config is imported."""
    candidates: list[Path] = []
    env_dir = os.environ.get("LUMINAVAULT_DATA_DIR", "").strip()
    if env_dir:
        candidates.append(Path(env_dir))
    local = os.environ.get("LOCALAPPDATA", "").strip()
    if local:
        candidates.append(Path(local) / "LuminaVault")
    candidates.append(Path(__file__).resolve().parent / "data")
    candidates.append(Path(os.environ.get("TEMP", ".")) / "LuminaVault")
    for candidate in candidates:
        try:
            candidate.mkdir(parents=True, exist_ok=True)
            probe = candidate / ".write_test"
            probe.write_text("", encoding="utf-8")
            probe.unlink(missing_ok=True)
            return candidate
        except Exception:
            continue
    return Path(os.environ.get("TEMP", "."))


# Fix pythonw.exe (zero-terminal mode) where sys.stdout / sys.stderr are None
if sys.stdout is None or sys.stderr is None:
    _log_dir = _resolve_log_dir()
    _log_path = _log_dir / "tray.log"
    try:
        if _log_path.exists() and _log_path.stat().st_size > 5 * 1024 * 1024:
            _log_path.replace(_log_dir / "tray.log.old")
    except Exception:
        pass
    _log_file = open(_log_path, "a", encoding="utf-8", buffering=1)
    if sys.stdout is None:
        sys.stdout = _log_file
    if sys.stderr is None:
        sys.stderr = _log_file

import shutil
import socket
import subprocess
import threading
import time
import webbrowser

import pystray
import uvicorn
from PIL import Image, ImageDraw

import ai_engine
import push_service
import scanner
from config import BASE_DIR, DATA_DIR, HOST, PORT, STATIC_DIR
from main import app

AUTOSTART_REG_PATH = r"Software\Microsoft\Windows\CurrentVersion\Run"
AUTOSTART_VALUE_NAME = "LuminaVault"

SKIP_INSTALL_HOOKS = os.environ.get("LUMINAVAULT_SKIP_INSTALL_HOOKS") == "1"
APP_MUTEX_NAME = "LuminaVaultTraySingleton" + os.environ.get("LUMINAVAULT_INSTANCE_SUFFIX", "")
_APP_MUTEX_HANDLE = None
_SERVER_STOP = threading.Event()


def _is_installed_build() -> bool:
    if os.environ.get("LUMINAVAULT_INSTALLED") == "1":
        return True
    return (BASE_DIR.parent / "python" / "pythonw.exe").exists()


def _acquire_single_instance() -> bool:
    """Return False when another LuminaVault tray/server already owns the mutex."""
    if os.name != "nt":
        return True
    try:
        import ctypes

        global _APP_MUTEX_HANDLE
        kernel32 = ctypes.windll.kernel32
        _APP_MUTEX_HANDLE = kernel32.CreateMutexW(None, False, APP_MUTEX_NAME)
        return kernel32.GetLastError() != 183  # ERROR_ALREADY_EXISTS
    except Exception:
        return True


def _is_port_open(host: str = "127.0.0.1", port: int = PORT, timeout: float = 0.4) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def _create_fintech_tray_icon(size: int = 256) -> Image.Image:
    """Generates a sleek minimalist geometric vault/aperture icon."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    pad = int(size * 0.06)
    radius = int(size * 0.25)
    stroke_outer = max(2, int(size * 0.045))
    stroke_inner = max(3, int(size * 0.065))

    draw.rounded_rectangle(
        [pad, pad, size - pad, size - pad],
        radius=radius,
        fill=(15, 23, 42, 255),
        outline=(99, 102, 241, 255),
        width=stroke_outer,
    )
    ring_pad = int(size * 0.25)
    draw.ellipse(
        [ring_pad, ring_pad, size - ring_pad, size - ring_pad],
        outline=(56, 189, 248, 255),
        width=stroke_inner,
    )
    core_pad = int(size * 0.41)
    draw.ellipse(
        [core_pad, core_pad, size - core_pad, size - core_pad],
        fill=(129, 140, 248, 255),
    )
    return img


def _ensure_web_icons():
    """Creates favicon.ico and favicon.png in static/ for the PC Web UI."""
    try:
        STATIC_DIR.mkdir(parents=True, exist_ok=True)
        icon_img = _create_fintech_tray_icon(512)
        ico_path = STATIC_DIR / "favicon.ico"
        png_path = STATIC_DIR / "favicon.png"
        icon_img.resize((256, 256), Image.Resampling.LANCZOS).save(str(png_path), format="PNG")
        icon_img.resize((256, 256), Image.Resampling.LANCZOS).save(
            str(ico_path),
            format="ICO",
            sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
        )
    except Exception:
        pass


def _get_silent_launcher_command() -> tuple[str, str]:
    py_exe = Path(sys.executable)
    pythonw = py_exe.with_name("pythonw.exe")
    launcher = str(pythonw if pythonw.exists() else py_exe)
    script = str(Path(__file__).resolve())
    return launcher, script


def _get_windows_desktop_dirs() -> list[Path]:
    dirs: list[Path] = []
    if os.name == "nt":
        try:
            import winreg

            with winreg.OpenKey(
                winreg.HKEY_CURRENT_USER,
                r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders",
            ) as k:
                val, _ = winreg.QueryValueEx(k, "Desktop")
                expanded = os.path.expandvars(val)
                if expanded:
                    dirs.append(Path(expanded))
        except Exception:
            pass

    for candidate in (
        Path.home() / "Desktop",
        Path.home() / "OneDrive" / "Desktop",
        Path.home() / "OneDrive" / "Bureau",
    ):
        if candidate not in dirs:
            dirs.append(candidate)

    return [d for d in dirs if d.exists()]


def ensure_desktop_shortcut() -> bool:
    """Creates a silent zero-terminal Desktop shortcut (LuminaVault.lnk) using pythonw.exe."""
    if os.name != "nt":
        return False
    try:
        launcher, script = _get_silent_launcher_command()
        ico_path = str((STATIC_DIR / "favicon.ico").resolve())
        workdir = str(BASE_DIR)

        desktop_candidates = _get_windows_desktop_dirs()
        created = False
        for desk in desktop_candidates:
            lnk_path = desk / "LuminaVault.lnk"
            ps_script = (
                f'$ws = New-Object -ComObject WScript.Shell; '
                f'$sc = $ws.CreateShortcut("{str(lnk_path)}"); '
                f'$sc.TargetPath = "{launcher}"; '
                f'$sc.Arguments = \'"{script}"\'; '
                f'$sc.WorkingDirectory = "{workdir}"; '
                f'$sc.IconLocation = "{ico_path}"; '
                f'$sc.Description = "LuminaVault Personal Media & Private Hub"; '
                f'$sc.Save()'
            )
            subprocess.run(
                ["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps_script],
                capture_output=True,
                timeout=8,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            if lnk_path.exists():
                created = True
        return created
    except Exception:
        return False


def is_autostart_enabled() -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, AUTOSTART_REG_PATH, 0, winreg.KEY_READ) as k:
            winreg.QueryValueEx(k, AUTOSTART_VALUE_NAME)
            return True
    except Exception:
        return False


def set_autostart_enabled(enabled: bool) -> bool:
    if os.name != "nt":
        return False
    try:
        import winreg

        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, AUTOSTART_REG_PATH) as k:
            if enabled:
                launcher, script = _get_silent_launcher_command()
                winreg.SetValueEx(k, AUTOSTART_VALUE_NAME, 0, winreg.REG_SZ, f'"{launcher}" "{script}" --silent')
            else:
                try:
                    winreg.DeleteValue(k, AUTOSTART_VALUE_NAME)
                except FileNotFoundError:
                    pass
        return True
    except Exception:
        return False


def _register_windows_protocol():
    """Registers luminavault://start in Windows Registry (no Admin needed)."""
    if os.name != "nt":
        return
    try:
        import winreg

        launcher, script = _get_silent_launcher_command()
        cmd = f'"{launcher}" "{script}"'

        base_key = r"Software\Classes\luminavault"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, base_key) as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, "URL:LuminaVault Protocol")
            winreg.SetValueEx(k, "URL Protocol", 0, winreg.REG_SZ, "")
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, rf"{base_key}\shell\open\command") as k:
            winreg.SetValueEx(k, "", 0, winreg.REG_SZ, cmd)
    except Exception:
        pass


def _open_borderless_window():
    url = f"http://127.0.0.1:{PORT}"
    browser_paths = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for bpath in browser_paths:
        if Path(bpath).exists():
            try:
                subprocess.Popen([bpath, f"--app={url}", "--window-size=1360,860"])
                return
            except Exception:
                pass
    webbrowser.open(url)


def _wait_and_open_window():
    """Polls until uvicorn is listening on 127.0.0.1:8000 before opening Edge."""
    deadline = time.time() + 25.0
    while time.time() < deadline:
        if _is_port_open("127.0.0.1", PORT, timeout=0.3):
            _open_borderless_window()
            return
        time.sleep(0.25)


def _start_tailscale_serve():
    if os.environ.get("LUMINAVAULT_SKIP_TAILSCALE") == "1":
        return
    if shutil.which("tailscale"):
        try:
            subprocess.Popen(
                ["tailscale", "serve", "--bg", f"http://127.0.0.1:{PORT}"],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
        except Exception:
            pass


def _run_server():
    while not _SERVER_STOP.is_set():
        try:
            uvicorn.run(app, host=HOST, port=PORT, log_level="warning", use_colors=False)
            if _SERVER_STOP.is_set():
                return
            print("[LuminaVault] Server stopped unexpectedly; restarting in 3s", flush=True)
        except Exception as exc:
            print(f"[LuminaVault] Server crashed: {exc!r}; restarting in 3s", flush=True)
        time.sleep(3)


def main():
    if "--wait-restart" in sys.argv:
        deadline = time.time() + 6.0
        while time.time() < deadline and _is_port_open("127.0.0.1", PORT, timeout=0.25):
            time.sleep(0.2)

    # Single-instance check: if already running, just open the app window and exit.
    # The named mutex covers the small window before uvicorn starts listening.
    already_running = _is_port_open("127.0.0.1", PORT, timeout=0.35) or not _acquire_single_instance()
    if already_running:
        if "--silent" not in sys.argv:
            _open_borderless_window()
        return

    print(
        f"[LuminaVault] Starting tray (installed={_is_installed_build()}, data={DATA_DIR}, port={PORT})",
        flush=True,
    )
    _ensure_web_icons()
    if not SKIP_INSTALL_HOOKS:
        _register_windows_protocol()
        ensure_desktop_shortcut()

    server_thread = threading.Thread(target=_run_server, daemon=True)
    server_thread.start()

    _start_tailscale_serve()
    if "--silent" not in sys.argv:
        threading.Thread(target=_wait_and_open_window, daemon=True).start()

    def on_open(icon, item):
        _open_borderless_window()

    def on_scan(icon, item):
        threading.Thread(target=scanner.scan_all_watched_folders, daemon=True).start()

    def on_ai(icon, item):
        ai_engine.set_ai_paused(False)
        threading.Thread(target=ai_engine.run_ai_pipeline, args=(250,), daemon=True).start()

    def on_ping_phone(icon, item):
        threading.Thread(
            target=push_service.send_push_to_all,
            args=("LuminaVault Ready", "PC is online. Open the LuminaVault iOS app to sync.", "/"),
            daemon=True,
        ).start()

    def on_shortcut(icon, item):
        ensure_desktop_shortcut()

    def on_toggle_autostart(icon, item):
        set_autostart_enabled(not is_autostart_enabled())

    def on_open_data(icon, item):
        try:
            os.startfile(str(DATA_DIR))
        except Exception:
            pass

    def on_restart(icon, item):
        launcher, script = _get_silent_launcher_command()
        flags = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        subprocess.Popen(
            [launcher, script, "--silent", "--wait-restart"],
            cwd=str(BASE_DIR),
            creationflags=flags,
        )
        _SERVER_STOP.set()
        icon.stop()
        os._exit(0)

    def on_quit(icon, item):
        _SERVER_STOP.set()
        icon.stop()
        os._exit(0)

    menu = pystray.Menu(
        pystray.MenuItem("Open LuminaVault", on_open, default=True),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Scan All Folders", on_scan),
        pystray.MenuItem("Run AI Face & Search Indexer", on_ai),
        pystray.MenuItem("Send Online Ping to iPhone", on_ping_phone),
        pystray.MenuItem("Start with Windows", on_toggle_autostart, checked=lambda item: is_autostart_enabled()),
        pystray.MenuItem("Open Data Folder", on_open_data),
        pystray.MenuItem("Refresh Desktop Shortcut", on_shortcut),
        pystray.Menu.SEPARATOR,
        pystray.MenuItem("Restart Server", on_restart),
        pystray.MenuItem("Quit LuminaVault", on_quit),
    )

    tray_icon = pystray.Icon(
        "LuminaVault",
        _create_fintech_tray_icon(64),
        "LuminaVault Media Hub",
        menu,
    )
    tray_icon.run()


if __name__ == "__main__":
    main()