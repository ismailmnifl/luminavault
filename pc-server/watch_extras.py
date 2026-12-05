import json
import os
import re
import secrets
import shutil
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional

_syncplay_lock = threading.Lock()
_syncplay_rooms: Dict[str, Dict[str, Any]] = {}
_hw_cache: Dict[str, List[str]] = {}

QUALITY_PRESETS = {
    "original": {"height": None, "bitrate": None, "label": "Original"},
    "1080p": {"height": 1080, "bitrate": "8000k", "label": "1080p (8 Mbps)"},
    "720p": {"height": 720, "bitrate": "4000k", "label": "720p (4 Mbps)"},
    "480p": {"height": 480, "bitrate": "1500k", "label": "480p (1.5 Mbps)"},
}


def find_ffprobe(ffmpeg_bin: Optional[str]) -> Optional[str]:
    found = shutil.which("ffprobe")
    if found:
        return found
    if ffmpeg_bin:
        cand = Path(ffmpeg_bin).with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.exists():
            return str(cand)
    return None


def detect_hw_encoders(ffmpeg_bin: Optional[str]) -> List[str]:
    if not ffmpeg_bin:
        return ["cpu"]
    if ffmpeg_bin in _hw_cache:
        return _hw_cache[ffmpeg_bin]
    encoders = []
    try:
        proc = subprocess.run(
            [ffmpeg_bin, "-hide_banner", "-encoders"],
            capture_output=True,
            text=True,
            timeout=3.0,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        out = proc.stdout or ""
        if "h264_nvenc" in out:
            encoders.append("nvenc")
        if "h264_qsv" in out:
            encoders.append("qsv")
        if "h264_amf" in out:
            encoders.append("amf")
    except Exception:
        pass
    encoders.append("cpu")
    _hw_cache[ffmpeg_bin] = encoders
    return encoders


def probe_media_tracks(ffmpeg_bin: Optional[str], file_path: Path) -> Dict[str, Any]:
    """Inspects video, audio, and subtitle tracks + recommends playback mode."""
    audio_tracks: List[Dict[str, Any]] = []
    subtitle_tracks: List[Dict[str, Any]] = []
    video_codec = ""
    video_pix_fmt = ""
    video_profile = ""
    ext = file_path.suffix.lower()

    ffprobe_bin = find_ffprobe(ffmpeg_bin)
    if ffprobe_bin and file_path.exists():
        try:
            proc = subprocess.run(
                [
                    ffprobe_bin,
                    "-v", "quiet",
                    "-print_format", "json",
                    "-show_streams",
                    str(file_path),
                ],
                capture_output=True,
                text=True,
                timeout=6.0,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if proc.returncode == 0 and proc.stdout:
                streams = json.loads(proc.stdout).get("streams") or []
                a_idx = 0
                s_idx = 0
                for st in streams:
                    ctype = st.get("codec_type")
                    cname = (st.get("codec_name") or "").lower()
                    tags = st.get("tags") or {}
                    lang = tags.get("language") or "und"
                    title = tags.get("title") or ""
                    if ctype == "video" and not video_codec:
                        video_codec = cname
                        video_pix_fmt = (st.get("pix_fmt") or "").lower()
                        video_profile = (st.get("profile") or "").lower()
                    elif ctype == "audio":
                        audio_tracks.append(
                            {
                                "index": a_idx,
                                "stream_index": st.get("index"),
                                "codec": cname,
                                "language": lang,
                                "title": title or f"Track {a_idx + 1} ({lang.upper()} • {cname.upper()})",
                            }
                        )
                        a_idx += 1
                    elif ctype == "subtitle":
                        subtitle_tracks.append(
                            {
                                "index": s_idx,
                                "stream_index": st.get("index"),
                                "codec": cname,
                                "language": lang,
                                "title": title or f"Sub {s_idx + 1} ({lang.upper()})",
                            }
                        )
                        s_idx += 1
        except Exception:
            pass
    elif ffmpeg_bin and file_path.exists():
        try:
            proc = subprocess.run(
                [ffmpeg_bin, "-hide_banner", "-i", str(file_path)],
                capture_output=True,
                text=True,
                timeout=5.0,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            stderr = proc.stderr or ""
            a_idx = 0
            s_idx = 0
            for line in stderr.splitlines():
                if "Stream #" in line:
                    if "Video:" in line and not video_codec:
                        m = re.search(r"Video:\s*([a-zA-Z0-9_]+)", line)
                        if m:
                            video_codec = m.group(1).lower()
                        if "10le" in line or "10be" in line or "high 10" in line.lower():
                            video_pix_fmt = "yuv420p10le"
                    elif "Audio:" in line:
                        m = re.search(r"Audio:\s*([a-zA-Z0-9_]+)", line)
                        cname = m.group(1).lower() if m else "audio"
                        audio_tracks.append(
                            {
                                "index": a_idx,
                                "codec": cname,
                                "language": "und",
                                "title": f"Audio {a_idx + 1} ({cname.upper()})",
                            }
                        )
                        a_idx += 1
                    elif "Subtitle:" in line:
                        m = re.search(r"Subtitle:\s*([a-zA-Z0-9_]+)", line)
                        cname = m.group(1).lower() if m else "sub"
                        subtitle_tracks.append(
                            {
                                "index": s_idx,
                                "codec": cname,
                                "language": "und",
                                "title": f"Subtitle {s_idx + 1} ({cname.upper()})",
                            }
                        )
                        s_idx += 1
        except Exception:
            pass

    # iOS AVPlayer cannot hardware-decode 10-bit H.264 (Hi10P) or non-standard pixel formats in HLS TS
    is_10bit_or_weird = ("10" in video_pix_fmt) or ("12" in video_pix_fmt) or ("high 10" in video_profile)
    ios_safe_video = (video_codec in {"h264", "hevc", "h265"}) and not is_10bit_or_weird
    first_audio = audio_tracks[0]["codec"] if audio_tracks else "aac"
    ios_safe_hls_audio = first_audio in {"aac", "mp3"}

    if ext in {".mp4", ".mov", ".m4v"} and ios_safe_video and first_audio in {"aac", "mp3", "alac", "ac3", "eac3"}:
        recommended = "direct"
    elif ios_safe_video and ios_safe_hls_audio:
        recommended = "remux"
    elif ios_safe_video:
        recommended = "audio_transcode"
    else:
        recommended = "full_transcode"

    return {
        "video_codec": video_codec or "unknown",
        "pix_fmt": video_pix_fmt or "unknown",
        "audio_tracks": audio_tracks,
        "subtitle_tracks": subtitle_tracks,
        "recommended_mode": recommended,
        "hw_encoders": detect_hw_encoders(ffmpeg_bin),
    }


def extract_embedded_subtitle_vtt(ffmpeg_bin: Optional[str], file_path: Path, sub_index: int = 0) -> Optional[str]:
    if not ffmpeg_bin or not file_path.exists():
        return None
    try:
        proc = subprocess.run(
            [
                ffmpeg_bin,
                "-v", "quiet",
                "-i", str(file_path),
                "-map", f"0:s:{sub_index}",
                "-f", "webvtt",
                "pipe:1",
            ],
            capture_output=True,
            text=True,
            timeout=15.0,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
        )
        if proc.returncode == 0 and proc.stdout and "WEBVTT" in proc.stdout:
            return proc.stdout
    except Exception:
        pass
    return None


def build_smart_hls_command(
    ffmpeg_bin: str,
    file_path: Path,
    playlist_path: Path,
    seg_pattern: str,
    start_at: float = 0.0,
    mode: str = "auto",          # 'auto' | 'remux' | 'audio_transcode' | 'full_transcode'
    quality: str = "original",   # 'original' | '1080p' | '720p' | '480p'
    hw_accel: str = "auto",      # 'auto' | 'nvenc' | 'qsv' | 'amf' | 'cpu'
    audio_track: int = 0,
    tone_map: bool = False,
) -> List[str]:
    cmd = [ffmpeg_bin, "-y", "-fflags", "+genpts"]
    if start_at > 0:
        cmd.extend(["-ss", f"{start_at:.2f}"])
    cmd.extend(["-i", str(file_path), "-map", "0:v:0", "-map", f"0:a:{max(0, audio_track)}?"])

    preset = QUALITY_PRESETS.get(quality, QUALITY_PRESETS["original"])
    is_copy_video = mode in ("remux", "audio_transcode") and quality == "original" and not tone_map

    if is_copy_video:
        cmd.extend(["-c:v", "copy"])
    else:
        vf_parts = []
        if preset["height"]:
            vf_parts.append(f"scale=-2:'min({preset['height']},ih)'")
        vf_parts.append("scale=trunc(iw/2)*2:trunc(ih/2)*2")
        if tone_map:
            vf_parts.append("eq=gamma=1.15:saturation=1.12")
        vf_parts.append("format=yuv420p")
        cmd.extend(["-vf", ",".join(vf_parts)])

        avail = detect_hw_encoders(ffmpeg_bin)
        chosen_hw = hw_accel if (hw_accel in avail) else (avail[0] if avail else "cpu")

        if chosen_hw == "nvenc":
            cmd.extend(["-c:v", "h264_nvenc", "-preset", "p4", "-cq", "23", "-pix_fmt", "yuv420p"])
        elif chosen_hw == "qsv":
            cmd.extend(["-c:v", "h264_qsv", "-preset", "veryfast", "-global_quality", "23", "-pix_fmt", "nv12"])
        elif chosen_hw == "amf":
            cmd.extend(["-c:v", "h264_amf", "-quality", "balanced", "-pix_fmt", "yuv420p"])
        else:
            cmd.extend(["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"])

        if preset["bitrate"]:
            cmd.extend(["-b:v", preset["bitrate"], "-maxrate", preset["bitrate"], "-bufsize", "16000k"])
        cmd.extend(["-g", "48", "-keyint_min", "48", "-sc_threshold", "0"])

    if mode == "remux" and quality == "original":
        cmd.extend(["-c:a", "copy"])
    else:
        cmd.extend(["-c:a", "aac", "-b:a", "192k", "-ac", "2"])

    cmd.extend([
        "-avoid_negative_ts", "make_zero",
        "-f", "hls",
        "-hls_time", "3",
        "-hls_list_size", "0",
        "-hls_flags", "independent_segments",
        "-hls_playlist_type", "event",
        "-hls_segment_filename", seg_pattern,
        str(playlist_path),
    ])
    return cmd


# ---------------- SyncPlay (Watch Together) ----------------
def create_syncplay_room(movie_id: int, host_name: str = "Host") -> Dict[str, Any]:
    code = secrets.token_hex(3).upper()
    with _syncplay_lock:
        _syncplay_rooms[code] = {
            "code": code,
            "movie_id": movie_id,
            "host": host_name,
            "playing": False,
            "position": 0.0,
            "updated_at": time.time(),
            "participants": [host_name],
        }
        return dict(_syncplay_rooms[code])


def update_syncplay_room(code: str, playing: bool, position: float, participant: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with _syncplay_lock:
        room = _syncplay_rooms.get(code.upper())
        if not room:
            return None
        room["playing"] = playing
        room["position"] = max(0.0, float(position))
        room["updated_at"] = time.time()
        if participant and participant not in room["participants"]:
            room["participants"].append(participant)
        return dict(room)


def get_syncplay_room(code: str, participant: Optional[str] = None) -> Optional[Dict[str, Any]]:
    with _syncplay_lock:
        room = _syncplay_rooms.get(code.upper())
        if not room:
            return None
        if participant and participant not in room["participants"]:
            room["participants"].append(participant)
        live_pos = room["position"]
        if room["playing"]:
            live_pos += max(0.0, time.time() - room["updated_at"])
        out = dict(room)
        out["live_position"] = round(live_pos, 2)
        return out