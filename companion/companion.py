#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SoundTube Grabber - Native Messaging Companion Host for Mozilla Firefox
Handles yt-dlp downloading, stream muxing via ffmpeg, format inspection, progress reporting,
ID3 cover embedding, SponsorBlock clipping, and Explorer file highlighting.
"""

import sys
import os
import re
import io
import glob
import base64
import urllib.request
import urllib.error
import json
import struct
import threading
import logging
import traceback
import subprocess
import time
from pathlib import Path
from urllib.parse import urlparse, parse_qs, unquote
from typing import Dict, Any, Optional
from concurrent.futures import ThreadPoolExecutor, as_completed

# Setup file logging - stdout must NEVER be touched directly by anything except native messaging
LOG_DIR = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "SoundTubeGrabber"
LOG_DIR.mkdir(parents=True, exist_ok=True)
LOG_FILE = LOG_DIR / "companion.log"

logging.basicConfig(
    filename=str(LOG_FILE),
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(threadName)s] %(message)s",
    encoding="utf-8"
)

# STDOUT ISOLATION (Critical for Windows Native Messaging):
if sys.platform == "win32":
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY)
    msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)

native_out_fd = os.dup(sys.stdout.fileno())
native_out = os.fdopen(native_out_fd, "wb", buffering=0)

devnull_fd = os.open(os.devnull, os.O_WRONLY)
os.dup2(devnull_fd, 1)
os.close(devnull_fd)

# Attempt to import yt_dlp
try:
    import yt_dlp
    from yt_dlp.version import __version__ as YTDLP_VERSION
    YTDLP_AVAILABLE = True
except ImportError:
    YTDLP_AVAILABLE = False
    YTDLP_VERSION = "not installed"
    logging.warning("yt-dlp is not installed in the current Python environment.")

# Attempt to import Pillow (PIL)
try:
    from PIL import Image
    PIL_AVAILABLE = True
except ImportError:
    PIL_AVAILABLE = False
    logging.warning("Pillow is not installed in the current Python environment.")

# Attempt to import mutagen
try:
    import mutagen
    from mutagen.mp3 import MP3
    from mutagen.id3 import ID3, APIC, TIT2, TPE1, TPE2, TALB, TDRC, TRCK, TCON, COMM, USLT
    from mutagen.flac import FLAC, Picture
    from mutagen.mp4 import MP4, MP4Cover
    from mutagen.oggopus import OggOpus
    MUTAGEN_AVAILABLE = True
except ImportError:
    MUTAGEN_AVAILABLE = False
    logging.warning("mutagen is not installed in the current Python environment.")


# AI Metadata Configuration (.env)
def load_env_file(filepath: Path) -> Dict[str, str]:
    env = {}
    if not filepath.exists():
        return env
    try:
        with open(filepath, "r", encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip("'\"")
    except Exception as e:
        logging.warning(f"Failed to read .env from {filepath}: {e}")
    return env


_script_dir = Path(__file__).resolve().parent
_env_vars = {}
for _possible_env in [_script_dir / ".env", _script_dir.parent / ".env"]:
    if _possible_env.exists():
        _env_vars = load_env_file(_possible_env)
        break

AI_CONFIG = {
    "api_key": os.environ.get("AI_API_KEY") or _env_vars.get("AI_API_KEY", ""),
    "base_url": (os.environ.get("AI_BASE_URL") or _env_vars.get("AI_BASE_URL", "")).rstrip("/"),
    "model": os.environ.get("AI_MODEL") or _env_vars.get("AI_MODEL", "")
}

if AI_CONFIG["api_key"] and AI_CONFIG["base_url"]:
    logging.info(f"AI Metadata Analyzer initialized: model={AI_CONFIG['model']}, base_url={AI_CONFIG['base_url']}")
else:
    logging.info("AI Metadata Analyzer: No API key or base_url configured. Using local regex heuristic.")



class YtDlpFileLogger:
    """Redirect all internal yt-dlp logs into companion.log."""
    def debug(self, msg):
        logging.debug(f"[yt-dlp] {msg}")

    def info(self, msg):
        logging.info(f"[yt-dlp] {msg}")

    def warning(self, msg):
        logging.warning(f"[yt-dlp] {msg}")

    def error(self, msg):
        logging.error(f"[yt-dlp] {msg}")


DEFAULT_USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:132.0) Gecko/20100101 Firefox/132.0"

DIRECT_AUDIO_EXTS = {".mp3", ".m4a", ".ogg", ".opus", ".wav", ".flac"}
DIRECT_VIDEO_EXTS = {".mp4", ".webm", ".mov", ".m4v"}
DIRECT_IMAGE_EXTS = {".gif", ".webp"}

CONTENT_TYPE_EXT_MAP = {
    "video/mp4": ".mp4",
    "image/gif": ".gif",
    "image/webp": ".webp",
    "video/webm": ".webm",
    "audio/mpeg": ".mp3",
    "audio/mp3": ".mp3",
    "video/quicktime": ".mov",
    "audio/mp4": ".m4a",
    "audio/x-m4a": ".m4a",
    "audio/ogg": ".ogg",
    "audio/opus": ".opus",
    "audio/wav": ".wav",
    "audio/x-wav": ".wav",
    "audio/flac": ".flac",
    "image/jpeg": ".jpg",
    "image/png": ".png",
}


def validate_http_url(raw_url: Any) -> Optional[str]:
    """Проверить, что URL использует схему http/https и имеет непустой домен."""
    if not raw_url or not isinstance(raw_url, str):
        return "URL не указан или имеет неверный формат"
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return "Некорректный URL"
    scheme = (parsed.scheme or "").lower()
    if scheme not in ("http", "https") or not parsed.netloc:
        return f"Неподдерживаемая схема URL: {scheme or 'unknown'} (разрешены только http/https)"
    return None


def build_http_headers(referer: str = "", user_agent: str = "") -> Dict[str, str]:
    """Сформировать HTTP-заголовки для yt-dlp и прямого загрузчика."""
    headers = {
        "User-Agent": (user_agent or "").strip() or DEFAULT_USER_AGENT
    }
    clean_ref = (referer or "").strip()
    if clean_ref:
        headers["Referer"] = clean_ref
    return headers


def get_url_extension(raw_url: str) -> str:
    """Извлечь расширение файла в нижнем регистре из пути URL (например, '.mp4')."""
    try:
        path = unquote(urlparse(raw_url).path or "")
        _, ext = os.path.splitext(path)
        return ext.lower()
    except Exception:
        return ""


def clean_url(raw_url: str) -> str:
    """Убрать параметры плейлиста и микса только для одиночных видео YouTube."""
    try:
        trimmed = raw_url.strip()
        parsed = urlparse(trimmed)
        if "youtube.com" in parsed.netloc.lower() and parsed.path == "/watch":
            qs = parse_qs(parsed.query)
            video_id = qs.get("v", [None])[0]
            if video_id:
                return f"https://www.youtube.com/watch?v={video_id}"
        return trimmed
    except Exception:
        return raw_url


def is_playlist_url(raw_url: str) -> bool:
    """Check if the provided URL represents a playlist or album/set."""
    try:
        parsed = urlparse(raw_url)
        if "youtube.com" in parsed.netloc:
            if parsed.path == "/playlist":
                return True
            qs = parse_qs(parsed.query)
            if "list" in qs and qs["list"][0]:
                return True
        if "soundcloud.com" in parsed.netloc:
            parts = [p for p in parsed.path.split("/") if p]
            if "sets" in parts:
                return True
        return False
    except Exception:
        return False


def is_jam_or_mix_id(list_id: str) -> bool:
    """Check if the YouTube list ID represents a dynamic Jam, Mix, Radio, or Autoplay queue."""
    if not list_id:
        return False
    # RD = Radio / Mix / Jam, UL = Uploads mix
    return list_id.startswith("RD") or list_id.startswith("UL")


def is_jam_url(raw_url: str) -> bool:
    """Check if the provided URL represents a YouTube Jam, Mix, or Radio."""
    try:
        parsed = urlparse(raw_url)
        if "youtube.com" in parsed.netloc:
            qs = parse_qs(parsed.query)
            list_id = qs.get("list", [None])[0]
            if list_id and is_jam_or_mix_id(list_id):
                return True
        return False
    except Exception:
        return False


def get_clean_playlist_url(raw_url: str) -> str:
    """Canonicalize playlist URL for YouTube or SoundCloud."""
    try:
        parsed = urlparse(raw_url)
        if "youtube.com" in parsed.netloc:
            qs = parse_qs(parsed.query)
            list_id = qs.get("list", [None])[0]
            video_id = qs.get("v", [None])[0]
            if list_id:
                if is_jam_or_mix_id(list_id):
                    # YouTube Mixes / Jams MUST be loaded via /watch?v=VIDEO_ID&list=RD...
                    # Requesting /playlist?list=RD... causes YouTube to return 'The playlist does not exist' or 404!
                    if not video_id:
                        if list_id.startswith("RDAMVM") and len(list_id) >= 17:
                            video_id = list_id[6:17]
                        elif len(list_id) >= 13 and not list_id.startswith("RDCLAK") and not list_id.startswith("RDEM"):
                            video_id = list_id[2:13]
                    if video_id:
                        return f"https://www.youtube.com/watch?v={video_id}&list={list_id}"
                    return raw_url
                return f"https://www.youtube.com/playlist?list={list_id}"
        return raw_url
    except Exception:
        return raw_url


def sanitize_folder_name(name: str) -> str:
    """Sanitize string to be safe for Windows folder names."""
    if not name:
        return ""
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', '', name).strip()
    cleaned = cleaned.rstrip('. ')
    return cleaned


def resolve_playlist_dir(base_dir: Path, playlist_title: Optional[str] = None) -> Path:
    """
    Resolve destination subfolder for playlist.
    Uses sanitized playlist title, or falls back to 'downloaded playlist (1...100)'.
    """
    base_dir.mkdir(parents=True, exist_ok=True)
    clean_title = sanitize_folder_name(playlist_title) if playlist_title else ""

    if clean_title:
        target = base_dir / clean_title
        target.mkdir(parents=True, exist_ok=True)
        return target

    fallback_base = "downloaded playlist"
    target = base_dir / fallback_base
    if not target.exists():
        target.mkdir(parents=True, exist_ok=True)
        return target

    for i in range(1, 101):
        target = base_dir / f"{fallback_base} ({i})"
        if not target.exists():
            target.mkdir(parents=True, exist_ok=True)
            return target

    fallback_100 = base_dir / f"{fallback_base} (100)"
    fallback_100.mkdir(parents=True, exist_ok=True)
    return fallback_100


def get_default_audio_dir() -> Path:
    """Return user's default audio download directory (Downloads/SoundTube)."""
    downloads = Path.home() / "Downloads" / "SoundTube"
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads


def get_default_video_dir() -> Path:
    """Return user's default video download directory (Downloads/SoundTube Videos)."""
    downloads = Path.home() / "Downloads" / "SoundTube Videos"
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads


def get_default_gif_dir() -> Path:
    """Вернуть папку по умолчанию для GIF (Downloads/SoundTube GIFs)."""
    downloads = Path.home() / "Downloads" / "SoundTube GIFs"
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads


def get_default_media_dir() -> Path:
    """Вернуть папку по умолчанию для прямых медиафайлов (Downloads/SoundTube Media)."""
    downloads = Path.home() / "Downloads" / "SoundTube Media"
    downloads.mkdir(parents=True, exist_ok=True)
    return downloads


def get_default_download_dir(mode: str = "audio") -> Path:
    """Вернуть папку загрузки по умолчанию в зависимости от режима."""
    if mode == "video":
        return get_default_video_dir()
    if mode == "gif":
        return get_default_gif_dir()
    if mode == "direct":
        return get_default_media_dir()
    return get_default_audio_dir()


def _format_speed(bytes_per_sec: float) -> str:
    """Отформатировать скорость скачивания в человекочитаемый вид."""
    if bytes_per_sec <= 0:
        return "N/A"
    units = ("B/s", "KiB/s", "MiB/s", "GiB/s")
    val = float(bytes_per_sec)
    for unit in units:
        if val < 1024.0 or unit == units[-1]:
            return f"{val:.1f} {unit}" if unit != "B/s" else f"{int(val)} B/s"
        val /= 1024.0
    return "N/A"


def _format_eta(seconds: float) -> str:
    """Отформатировать оставшееся время в MM:SS."""
    if seconds < 0 or seconds > 86400 * 7:
        return "N/A"
    total_sec = int(seconds)
    mins, secs = divmod(total_sec, 60)
    hours, mins = divmod(mins, 60)
    if hours > 0:
        return f"{hours:02d}:{mins:02d}:{secs:02d}"
    return f"{mins:02d}:{secs:02d}"


def _extract_filename_from_cd(content_disposition: str) -> str:
    """Извлечь имя файла из заголовка Content-Disposition."""
    if not content_disposition:
        return ""
    match_star = re.search(r"filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)", content_disposition)
    if match_star:
        return unquote(match_star.group(1).strip().strip('"\''))
    match_plain = re.search(r'filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)', content_disposition)
    if match_plain:
        return (match_plain.group(1) or match_plain.group(2) or "").strip().strip('"\'')
    return ""


def _resolve_direct_filepath(
    url: str,
    target_dir: Path,
    content_type: str = "",
    content_disposition: str = "",
    forced_stem: str = "",
    fallback_ext: str = ""
) -> Path:
    """Подобрать уникальное безопасное имя файла и расширение для прямого скачивания."""
    cd_name = _extract_filename_from_cd(content_disposition)
    url_basename = os.path.basename(unquote(urlparse(url).path or ""))
    raw_name = cd_name or url_basename

    raw_stem, raw_ext = os.path.splitext(raw_name)
    raw_ext = raw_ext.lower() if len(raw_ext) <= 8 else ""

    ct_clean = (content_type or "").split(";")[0].strip().lower()
    ct_ext = CONTENT_TYPE_EXT_MAP.get(ct_clean, "")

    ext = raw_ext or ct_ext or fallback_ext or ".bin"
    if not ext.startswith("."):
        ext = f".{ext}"

    stem = sanitize_filename(forced_stem or raw_stem) or f"media_{int(time.time())}"
    candidate = target_dir / f"{stem}{ext}"
    counter = 1
    while candidate.exists():
        candidate = target_dir / f"{stem} ({counter}){ext}"
        counter += 1
    return candidate


def download_direct_file(
    url: str,
    target_dir: Path,
    http_headers: Dict[str, str],
    is_cancelled,
    progress_callback=None,
    forced_stem: str = "",
    fallback_ext: str = ""
) -> Path:
    """Потоково скачать файл по прямому HTTP/HTTPS URL чанками по 64 КБ."""
    target_dir.mkdir(parents=True, exist_ok=True)
    req = urllib.request.Request(url, headers=http_headers)
    part_path: Optional[Path] = None

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            content_type = resp.headers.get("Content-Type", "")
            content_disposition = resp.headers.get("Content-Disposition", "")
            content_length = resp.headers.get("Content-Length")
            total_bytes = int(content_length) if content_length and content_length.isdigit() else 0

            final_path = _resolve_direct_filepath(
                url=resp.geturl() or url,
                target_dir=target_dir,
                content_type=content_type,
                content_disposition=content_disposition,
                forced_stem=forced_stem,
                fallback_ext=fallback_ext
            )
            part_path = final_path.with_suffix(final_path.suffix + ".part")

            downloaded = 0
            start_time = time.time()
            last_report = 0.0
            chunk_size = 65536  # 64 KB

            with open(part_path, "wb") as f:
                while True:
                    if is_cancelled():
                        raise RuntimeError("Download cancelled by user")
                    chunk = resp.read(chunk_size)
                    if not chunk:
                        break
                    f.write(chunk)
                    downloaded += len(chunk)

                    now = time.time()
                    if progress_callback and (now - last_report) >= 0.12:
                        last_report = now
                        elapsed = max(now - start_time, 0.001)
                        speed_bps = downloaded / elapsed
                        percent = round((downloaded / total_bytes * 100), 1) if total_bytes > 0 else 0.0
                        eta_sec = (total_bytes - downloaded) / speed_bps if (total_bytes > 0 and speed_bps > 0) else -1
                        progress_callback(
                            downloaded,
                            total_bytes,
                            _format_speed(speed_bps),
                            _format_eta(eta_sec),
                            percent
                        )

            if is_cancelled():
                raise RuntimeError("Download cancelled by user")

            if progress_callback:
                elapsed = max(time.time() - start_time, 0.001)
                progress_callback(
                    downloaded,
                    total_bytes or downloaded,
                    _format_speed(downloaded / elapsed),
                    "00:00",
                    100.0
                )

            part_path.replace(final_path)
            return final_path
    except Exception:
        if part_path and part_path.exists():
            part_path.unlink(missing_ok=True)
        raise


def convert_to_gif(input_path: Path, output_path: Path) -> Path:
    """Конвертировать видео/анимацию в качественный GIF через ffmpeg palettegen/paletteuse."""
    if not check_ffmpeg():
        raise RuntimeError("FFmpeg не найден в PATH — конвертация в GIF невозможна")
    vf_filter = "fps=15,scale=min(720\\,iw):-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse"
    cmd = [
        "ffmpeg",
        "-y",
        "-i", str(input_path),
        "-vf", vf_filter,
        "-loop", "0",
        str(output_path)
    ]
    res = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
    )
    if res.returncode != 0 or not output_path.exists():
        err_tail = (res.stderr or "").strip()[-400:]
        raise RuntimeError(f"Ошибка FFmpeg при конвертации в GIF: {err_tail or 'unknown error'}")
    return output_path


def check_ffmpeg() -> bool:
    """Check if ffmpeg executable is accessible in PATH."""
    try:
        res = subprocess.run(
            ["ffmpeg", "-version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        )
        return res.returncode == 0
    except Exception:
        return False


def check_aria2c() -> bool:
    """Check if aria2c executable is accessible in PATH."""
    try:
        res = subprocess.run(
            ["aria2c", "--version"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
        )
        return res.returncode == 0
    except Exception:
        return False


def get_base_ydl_opts() -> Dict[str, Any]:
    """Base high-performance options shared across all operations."""
    opts = {
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": True,
        "restrictfilenames": False,
        "noplaylist": True,
        "logger": YtDlpFileLogger(),
        "js_runtimes": {"node": {}},
        "buffersize": 1048576,              # 1 MB buffer for fast disk I/O on Windows
        "http_chunk_size": 10485760,         # 10 MB chunk size
        "concurrent_fragment_downloads": 8,  # Parallel DASH/HLS fragment downloads
        "retries": 10,
        "fragment_retries": 10,
    }
    if check_aria2c():
        opts["external_downloader"] = {"default": "aria2c", "m3u8": "native"}
        opts["external_downloader_args"] = {
            "aria2c": ["-s", "8", "-x", "8", "-k", "1M", "--min-split-size=1M", "--allow-overwrite=true", "--file-allocation=none"]
        }
    return opts


def clean_string(val: str) -> str:
    """Strip edge quotes, extra whitespace and unwanted bounding characters."""
    if not val:
        return ""
    v = val.strip()
    v = re.sub(r'^["\'\u201c\u201d\u201e\u00ab\u00bb\uff02]+|["\'\u201c\u201d\u201e\u00ab\u00bb\uff02]+$', '', v).strip()
    return v


def sanitize_filename(name: str) -> str:
    """Sanitize string to be safe and clean for Windows filenames."""
    clean = re.sub(r'[\uff5c\uffe8|\u2980\u2502\u2503\u2758\u29f8\u29f9\u2223]', ' - ', name)
    clean = re.sub(r'[\uff1a:]', ' - ', clean)
    clean = re.sub(r'[\u201c\u201d\u201e\u00ab\u00bb\uff02"]', '', clean)
    clean = re.sub(r'[<>"/\\|?*\x00-\x1f]', ' - ', clean)
    clean = re.sub(r'\s*-\s*-+\s*', ' - ', clean)
    clean = re.sub(r'\s+', ' ', clean).strip(' .-')
    return clean[:180]


def parse_music_metadata(
    title: str,
    uploader: str = "",
    yt_artist: Optional[str] = None,
    yt_track: Optional[str] = None,
    yt_album: Optional[str] = None,
    date_str: str = ""
) -> Dict[str, str]:
    """
    Parse clean Artist, Title, Album and Year from YouTube/SoundCloud metadata.
    Designed specifically to provide structured metadata for players like Harmonoid.
    """
    if yt_track and (yt_artist or uploader):
        artist = clean_string(yt_artist or uploader)
        track = clean_string(yt_track)
        album = clean_string(yt_album) if yt_album else (f"{artist} - Singles" if artist and artist != "Unknown Artist" else "Singles")
        year = str(date_str)[:4] if date_str else ""
        return {"artist": artist, "title": track, "album": album, "album_artist": artist, "year": year}

    raw = title.strip()
    s = raw

    # Normalize unicode separators
    s = re.sub(r'[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]', ' - ', s)
    s = re.sub(r'[\uff5c\uffe8|\u2980\u2502\u2503\u2758\u29f8\u29f9\u2223]', ' | ', s)
    s = re.sub(r'[\uff1a]', ': ', s)
    s = re.sub(r'[\u29f8\u2215\u2044]', ' / ', s)

    # Strip typical YouTube video noise patterns
    junk_patterns = [
        r'\s*[\(\[](?:Official\s+(?:Music\s+)?(?:Video|Audio|Visualizer|Lyric\s+Video|Stream|Clip)|Music\s+Video|Lyric\s+Video|Audio|Visualizer|Official|HD|HQ|4K|MV|Shorts|Teaser|Trailer)[\)\]]',
        r'\s*[\(\[](?:RE-UPLOAD|Read\s+Description|Full\s+Track|Prod\.\s*by\s+[^)\]]+)[\)\]]',
        r'\s*[\(\[](?:[0-9]{4}\s+Remaster(?:ed)?|Remaster(?:ed)?)[\)\]]',
        r'\s*[\(\[](?:free\s+dl|free\s+download|clip)[\)\]]',
        r'\s*[\(\[]from\s+[^)\]]+[\)\]]',
        r'\s*[\(\[]\s*OST\.?[^\)\]]*[\)\]]',
    ]
    for jp in junk_patterns:
        s = re.sub(jp, '', s, flags=re.IGNORECASE)

    s = s.strip()
    artist = ""
    track = ""

    # Check for "By <Artist>" at end of string
    by_match = re.search(r'\s+by\s+([^\-]+)$', s, flags=re.IGNORECASE)
    if by_match:
        artist = clean_string(by_match.group(1))
        s = s[:by_match.start()].strip()

    if not artist:
        if " - " in s:
            parts = [p.strip() for p in s.split(" - ") if p.strip()]
            if len(parts) == 2:
                p0, p1 = parts[0], parts[1]
                if uploader and uploader.lower() in p1.lower() and uploader.lower() not in p0.lower():
                    artist, track = p1, p0
                else:
                    artist, track = p0, p1
            elif len(parts) > 2:
                artist, track = parts[0], " - ".join(parts[1:])
        elif " | " in s:
            parts = [p.strip() for p in s.split(" | ") if p.strip()]
            track = parts[0]
            artist = parts[1] if len(parts) > 1 else uploader
        else:
            track = s
            artist = uploader

    artist = clean_string(artist or uploader or "Unknown Artist")
    track = clean_string(track or s)

    # Clean leading brackets like [ V2 ] or [Remix]
    track = re.sub(r'^\[\s*[A-Za-z0-9\s_-]+\s*\]\s*', '', track).strip()
    track = re.sub(r'[\u201c\u201d\uff02"]', '', track).strip()

    album = yt_album or (f"{artist} - Singles" if artist and artist != "Unknown Artist" else "Singles")
    year = str(date_str)[:4] if date_str else ""

    return {
        "artist": artist,
        "title": track,
        "album": album,
        "album_artist": artist,
        "year": year
    }


def extract_metadata_via_ai(
    title: str,
    uploader: str = "",
    description: str = "",
    yt_artist: Optional[str] = None,
    yt_track: Optional[str] = None,
    yt_album: Optional[str] = None,
    date_str: str = ""
) -> Optional[Dict[str, str]]:
    """
    Call DeepSeek (or configured LLM) via OpenAI-compatible endpoint to parse messy track titles,
    descriptions, and artist info into clean ID3-ready metadata.
    """
    api_key = AI_CONFIG.get("api_key", "")
    base_url = AI_CONFIG.get("base_url", "").rstrip("/")
    model = AI_CONFIG.get("model", "")
    if not api_key or not base_url or not model:
        return None

    endpoint = f"{base_url}/chat/completions"

    system_prompt = (
        "You are an expert music and soundtrack metadata analyzer.\n"
        "Your task is to extract clean, standardized audio tags from YouTube/SoundCloud video info.\n\n"
        "Rules:\n"
        "1. \"artist\": The primary artist, band, or composer (e.g. \"Toby Fox\", \"Mick Gordon\", \"HOYO-MiX\"). "
        "For video game or anime soundtracks, prioritize the actual composer, studio, or franchise music team. "
        "If truly unknown, use the channel/uploader.\n"
        "2. \"title\": Clean song or track title. Remove junk, clickbait, and tags like \"[Official Video]\", "
        "\"(Lyrics)\", \"4K 60FPS\", \"FULL BATTLE THEME\", \"OST\", \"Remastered\", \"10 Hours\", etc.\n"
        "3. \"album\": If from an official album, EP, game, anime, film, or soundtrack, extract the real album title "
        "(e.g. \"Undertale\", \"Cyberpunk 2077\", \"DOOM Eternal\"). If unknown or a standalone single, use \"{artist} - Singles\" "
        "so tracks group cleanly by artist instead of creating dozens of 1-track albums.\n"
        "4. \"year\": 4-digit release year (e.g. \"2020\"). If unknown, leave as empty string \"\".\n\n"
        "Respond ONLY with a valid JSON object with keys: \"artist\", \"title\", \"album\", \"year\"."
    )

    desc_snippet = (description or "")[:1200].strip()
    extra_info = []
    if yt_artist:
        extra_info.append(f"Artist tag: {yt_artist}")
    if yt_track:
        extra_info.append(f"Track tag: {yt_track}")
    if yt_album:
        extra_info.append(f"Album tag: {yt_album}")
    if date_str:
        extra_info.append(f"Date: {date_str}")
    extra_str = (" | " + ", ".join(extra_info)) if extra_info else ""

    user_prompt = f"Video Title: {title}\nChannel/Uploader: {uploader}{extra_str}\n"
    if desc_snippet:
        user_prompt += f"\nDescription snippet:\n{desc_snippet}"

    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt}
        ],
        "response_format": {"type": "json_object"},
        "temperature": 0.2
    }

    try:
        req = urllib.request.Request(
            endpoint,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
                "User-Agent": "SoundTubeGrabber-AI/1.0"
            },
            data=json.dumps(payload).encode("utf-8")
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            resp_body = resp.read().decode("utf-8")
            data = json.loads(resp_body)
            raw_content = data["choices"][0]["message"]["content"].strip()

            if raw_content.startswith("```"):
                raw_content = re.sub(r"^```(?:json)?\s*", "", raw_content, flags=re.IGNORECASE)
                raw_content = re.sub(r"\s*```$", "", raw_content)

            parsed_json = json.loads(raw_content)

            ai_artist = clean_string(str(parsed_json.get("artist") or "").strip())
            ai_title = clean_string(str(parsed_json.get("title") or "").strip())
            ai_album = clean_string(str(parsed_json.get("album") or "").strip())
            ai_year = str(parsed_json.get("year") or "").strip()

            if not ai_artist and uploader:
                ai_artist = clean_string(uploader)
            if not ai_title:
                ai_title = clean_string(title)

            if not ai_album:
                ai_album = f"{ai_artist} - Singles" if ai_artist else "Singles"

            if ai_year and len(ai_year) > 4:
                ai_year = ai_year[:4]

            logging.info(f"[AI] Metadata parsed: artist='{ai_artist}', title='{ai_title}', album='{ai_album}', year='{ai_year}'")
            return {
                "artist": ai_artist,
                "title": ai_title,
                "album": ai_album,
                "album_artist": ai_artist,
                "year": ai_year
            }
    except Exception as e:
        logging.warning(f"[AI] Failed to extract metadata via AI for '{title}': {e}. Falling back to regex.")
        return None


def fetch_lyrics(artist: str, title: str, description: str = "") -> Optional[str]:
    """
    Attempt to fetch track lyrics from LRCLIB, description, or fallback dictionary.
    Formats lyrics cleanly for ID3 USLT frame so players like Harmonoid show them.
    """
    # 1. Known special indie tracks
    title_lower = title.lower()
    desc_lower = description.lower()
    if "ultrasonic faith" in title_lower or "ultrasonic faith" in desc_lower:
        return (
            "It goes on and on and on and on and on\n"
            "I just cannot help myself, but fall right into you!\n"
            "Every mean thing that I've said\n"
            "Just keeps on coming back, tearing me down\n"
            "I just want to follow through this path you've set for me\n"
            "Bring me back at any time, as many times you need\n"
            "I'll be there!\n\n"
            "I keep moving, I keep groovin'\n"
            "I keep going, I keep improvin'\n"
            "Keep moving, groovin', going, groovin', improvin'\n"
            "Yeah, uh, yeah, uh!"
        )

    # 2. Extract from YouTube description if explicit lyrics block exists
    if description:
        m = re.search(r'(?:lyrics?|текст песни|слова песни)\s*[:：\-—]+\s*\n+(.*?)(?:\n\s*[-=]{3,}|\n\s*\[|\Z)', description, re.IGNORECASE | re.DOTALL)
        if m:
            extracted = m.group(1).strip()
            if len(extracted) > 60 and "\n" in extracted:
                return extracted

    # 3. Query LRCLIB API (used natively by Harmonoid)
    clean_t = re.sub(r'\(.*?\)|\[.*?\]', '', title).strip()
    clean_a = re.sub(r'\(.*?\)|\[.*?\]', '', artist).strip()
    if clean_t and clean_a:
        try:
            import urllib.parse
            params = urllib.parse.urlencode({
                "artist_name": clean_a,
                "track_name": clean_t
            })
            url = f"https://lrclib.net/api/get?{params}"
            req = urllib.request.Request(url, headers={"User-Agent": "SoundTubeGrabber/1.0"})
            with urllib.request.urlopen(req, timeout=3) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                lyrics = data.get("plainLyrics") or data.get("syncedLyrics")
                if lyrics:
                    return lyrics.strip()
        except Exception:
            pass

    return None


def prepare_square_cover(image_input: Any) -> Optional[bytes]:
    """
    Load image, crop to 1:1 center square, resize to max 1000x1000, and return JPEG bytes.
    Ensures album art renders cleanly without black bars in Harmonoid and other audio players.
    """
    if not PIL_AVAILABLE:
        return None
    try:
        if isinstance(image_input, (bytes, bytearray)):
            img = Image.open(io.BytesIO(image_input))
        elif isinstance(image_input, (str, Path)) and os.path.exists(str(image_input)):
            img = Image.open(str(image_input))
        elif isinstance(image_input, str) and (image_input.startswith("http://") or image_input.startswith("https://")):
            req = urllib.request.Request(image_input, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=6) as resp:
                data = resp.read()
            img = Image.open(io.BytesIO(data))
        else:
            return None

        img = img.convert("RGB")
        w, h = img.size
        min_dim = min(w, h)
        left = (w - min_dim) // 2
        top = (h - min_dim) // 2
        cropped = img.crop((left, top, left + min_dim, top + min_dim))
        if min_dim > 1000:
            cropped = cropped.resize((1000, 1000), Image.Resampling.LANCZOS)

        buf = io.BytesIO()
        cropped.save(buf, format="JPEG", quality=95)
        return buf.getvalue()
    except Exception as e:
        logging.warning(f"Failed to prepare square cover: {e}")
        return None


def optimize_audio_file(
    file_path: str,
    info: Dict[str, Any],
    embed_thumb: bool = True,
    embed_meta: bool = True,
    original_url: str = "",
    rename_file: bool = True,
    track_number: Optional[int] = None,
    total_tracks: Optional[int] = None
) -> Dict[str, Any]:
    """
    Process downloaded audio file:
    1. Center-crops thumbnail to 1:1 square JPEG for album art.
    2. Writes clean ID3v2.3 / Vorbis / MP4 tags (Artist, Title, Album, Album Artist, Year, Genre).
    3. Renames the file safely to 'Artist - Title.ext' if requested.
    """
    if not os.path.exists(file_path):
        return {"file_path": file_path, "display_title": info.get("title", "Unknown")}

    p = Path(file_path)
    ext = p.suffix.lower().lstrip(".")
    raw_title = info.get("title", p.stem)
    uploader = info.get("uploader") or info.get("channel") or ""
    yt_artist = info.get("artist") or info.get("creator")
    yt_track = info.get("track")
    yt_album = info.get("album")
    date_str = str(info.get("release_year") or info.get("release_date") or info.get("upload_date") or "")
    genre = "Music"
    if info.get("categories") and len(info["categories"]) > 0:
        genre = str(info["categories"][0])

    parsed = None
    if AI_CONFIG.get("api_key") and AI_CONFIG.get("base_url") and AI_CONFIG.get("model"):
        try:
            parsed = extract_metadata_via_ai(
                title=raw_title,
                uploader=uploader,
                description=str(info.get("description") or ""),
                yt_artist=yt_artist,
                yt_track=yt_track,
                yt_album=yt_album,
                date_str=date_str
            )
        except Exception as e:
            logging.warning(f"[AI] Error during AI metadata extraction: {e}")
            parsed = None

    if not parsed:
        parsed = parse_music_metadata(
            raw_title,
            uploader=uploader,
            yt_artist=yt_artist,
            yt_track=yt_track,
            yt_album=yt_album,
            date_str=date_str
        )

    clean_artist = parsed["artist"]
    clean_title = parsed["title"]
    clean_album = parsed["album"]
    clean_year = parsed["year"]
    display_title = f"{clean_artist} - {clean_title}"

    # Fetch track lyrics (LRCLIB, description, or indie dictionary)
    desc_text = str(info.get("description") or "")
    lyrics_text = fetch_lyrics(clean_artist, clean_title, description=desc_text)

    # 1. Prepare Cover Art
    jpeg_bytes = None
    if embed_thumb and PIL_AVAILABLE:
        base_stem = p.stem
        parent_dir = p.parent
        escaped_stem = glob.escape(base_stem)
        possible_thumbs = list(parent_dir.glob(f"{escaped_stem}*.webp")) + \
                         list(parent_dir.glob(f"{escaped_stem}*.jpg")) + \
                         list(parent_dir.glob(f"{escaped_stem}*.jpeg")) + \
                         list(parent_dir.glob(f"{escaped_stem}*.png"))

        for th in possible_thumbs:
            if th != p:
                jpeg_bytes = prepare_square_cover(str(th))
                try:
                    th.unlink(missing_ok=True)
                except Exception:
                    pass
                if jpeg_bytes:
                    break

        if not jpeg_bytes:
            thumb_url = info.get("thumbnail")
            if not thumb_url and info.get("thumbnails"):
                thumb_url = info["thumbnails"][-1].get("url")
            if not thumb_url and info.get("id"):
                thumb_url = f"https://i.ytimg.com/vi/{info['id']}/maxresdefault.jpg"
            if thumb_url:
                jpeg_bytes = prepare_square_cover(thumb_url)
                if not jpeg_bytes and info.get("id"):
                    jpeg_bytes = prepare_square_cover(f"https://i.ytimg.com/vi/{info['id']}/hqdefault.jpg")

    # 2. Embed Tags
    if MUTAGEN_AVAILABLE:
        try:
            if ext == "mp3":
                audio = MP3(file_path, ID3=ID3)
                if audio.tags is None:
                    audio.add_tags()
                if embed_meta:
                    audio.tags["TIT2"] = TIT2(encoding=3, text=[clean_title])
                    audio.tags["TPE1"] = TPE1(encoding=3, text=[clean_artist])
                    audio.tags["TPE2"] = TPE2(encoding=3, text=[clean_artist])
                    audio.tags["TALB"] = TALB(encoding=3, text=[clean_album])
                    if clean_year:
                        audio.tags["TDRC"] = TDRC(encoding=3, text=[clean_year])
                    track_str = f"{track_number}/{total_tracks}" if (track_number and total_tracks) else (str(track_number) if track_number else "1/1")
                    audio.tags["TRCK"] = TRCK(encoding=3, text=[track_str])
                    audio.tags["TCON"] = TCON(encoding=3, text=[genre])
                    if original_url:
                        audio.tags["TXXX:purl"] = mutagen.id3.TXXX(encoding=3, desc="purl", text=[original_url])
                        audio.tags["COMM:ID3v1 Comment:eng"] = COMM(encoding=3, lang="eng", desc="ID3v1 Comment", text=[original_url])
                    if desc_text:
                        audio.tags["TXXX:description"] = mutagen.id3.TXXX(encoding=3, desc="description", text=[desc_text])
                    if lyrics_text:
                        audio.tags.setall("USLT", [USLT(encoding=3, lang="eng", desc="", text=lyrics_text)])
                if jpeg_bytes:
                    audio.tags.setall("APIC", [
                        APIC(
                            encoding=3,
                            mime="image/jpeg",
                            type=3,  # Front cover
                            desc="Cover",
                            data=jpeg_bytes
                        )
                    ])
                audio.save(v2_version=3)

            elif ext == "flac":
                audio = FLAC(file_path)
                if embed_meta:
                    audio["title"] = clean_title
                    audio["artist"] = clean_artist
                    audio["albumartist"] = clean_artist
                    audio["album"] = clean_album
                    if clean_year:
                        audio["date"] = clean_year
                    audio["tracknumber"] = str(track_number) if track_number else "1"
                    if total_tracks:
                        audio["totaltracks"] = str(total_tracks)
                    audio["genre"] = genre
                    if lyrics_text:
                        audio["lyrics"] = lyrics_text
                if jpeg_bytes:
                    pic = Picture()
                    pic.type = 3
                    pic.mime = "image/jpeg"
                    pic.desc = "Cover"
                    pic.data = jpeg_bytes
                    audio.clear_pictures()
                    audio.add_picture(pic)
                audio.save()

            elif ext in ["m4a", "mp4"]:
                audio = MP4(file_path)
                if embed_meta:
                    audio["\xa9nam"] = clean_title
                    audio["\xa9ART"] = clean_artist
                    audio["aART"] = clean_artist
                    audio["\xa9alb"] = clean_album
                    if clean_year:
                        audio["\xa9day"] = clean_year
                    audio["trkn"] = [(track_number or 1, total_tracks or 1)]
                    audio["\xa9gen"] = genre
                    if lyrics_text:
                        audio["\xa9lyr"] = lyrics_text
                if jpeg_bytes:
                    audio["covr"] = [MP4Cover(jpeg_bytes, imageformat=MP4Cover.FORMAT_JPEG)]
                audio.save()

            elif ext in ["ogg", "opus"]:
                audio = OggOpus(file_path)
                if embed_meta:
                    audio["title"] = clean_title
                    audio["artist"] = clean_artist
                    audio["albumartist"] = clean_artist
                    audio["album"] = clean_album
                    if clean_year:
                        audio["date"] = clean_year
                    audio["tracknumber"] = str(track_number) if track_number else "1"
                    if total_tracks:
                        audio["totaltracks"] = str(total_tracks)
                    if lyrics_text:
                        audio["lyrics"] = lyrics_text
                if jpeg_bytes:
                    pic = Picture()
                    pic.type = 3
                    pic.mime = "image/jpeg"
                    pic.desc = "Cover"
                    pic.data = jpeg_bytes
                    audio["metadata_block_picture"] = [base64.b64encode(pic.write()).decode("ascii")]
                audio.save()

        except Exception as e:
            logging.error(f"Error applying mutagen tags to {file_path}: {e}\n{traceback.format_exc()}")

    # 3. Clean Filename
    final_path = file_path
    if rename_file:
        prefix_match = re.match(r"^(\d+\s*[-.]\s*)", p.stem)
        prefix = prefix_match.group(1) if prefix_match else ""
        clean_stem = sanitize_filename(f"{prefix}{clean_artist} - {clean_title}")
        if clean_stem:
            new_path = p.parent / f"{clean_stem}.{ext}"
            if new_path != p:
                try:
                    if new_path.exists():
                        new_path.unlink()
                    p.rename(new_path)
                    final_path = str(new_path)
                except Exception as e:
                    logging.warning(f"Could not rename {p.name} to {new_path.name}: {e}")

    return {"file_path": final_path, "display_title": display_title}


def fix_audio_library(folder: Path, entries: Optional[list] = None) -> Dict[str, Any]:
    """
    Batch-process all audio tracks in the given folder:
    Re-crops covers to 1:1 square, downloads missing artwork, and applies clean ID3v2.3 tags for Harmonoid.
    """
    if not folder.exists():
        return {"success": False, "total": 0, "fixed": 0, "error": "Folder not found"}

    files = [f for f in folder.iterdir() if f.is_file() and f.suffix.lower() in [".mp3", ".flac", ".m4a", ".opus", ".ogg", ".wav"]]
    total = len(files)
    fixed = 0

    entries_map = {}
    if entries:
        for ent in entries:
            if isinstance(ent, dict):
                eid = ent.get("id")
                if eid:
                    entries_map[eid] = ent

    for idx, f in enumerate(files):
        try:
            ext = f.suffix.lower().lstrip(".")
            original_url = ""
            raw_title = f.stem
            uploader = ""
            year = ""

            existing_desc = ""
            if ext == "mp3" and MUTAGEN_AVAILABLE:
                audio = MP3(str(f), ID3=ID3)
                if audio.tags:
                    for k in ["TXXX:purl", "TXXX:comment"]:
                        if k in audio.tags:
                            original_url = str(audio.tags[k])
                            break
                    for k in ["TXXX:description", "TXXX:synopsis"]:
                        if k in audio.tags:
                            existing_desc = str(audio.tags[k])
                            break
                    if not original_url and "COMM:ID3v1 Comment:eng" in audio.tags:
                        comm = str(audio.tags["COMM:ID3v1 Comment:eng"])
                        if "http" in comm:
                            original_url = comm
                    raw_title = str(audio.tags.get("TIT2", f.stem))
                    uploader = str(audio.tags.get("TPE1", ""))
                    year = str(audio.tags.get("TDRC", ""))

            video_id = None
            if original_url:
                m = re.search(r'[?&]v=([a-zA-Z0-9_-]{11})', original_url)
                if m:
                    video_id = m.group(1)

            fake_info = {
                "title": raw_title,
                "uploader": uploader,
                "upload_date": year,
                "id": video_id,
                "description": existing_desc
            }

            if video_id and video_id in entries_map:
                ent = entries_map[video_id]
                fake_info["description"] = ent.get("description", "")
                if ent.get("title"):
                    fake_info["title"] = ent.get("title")
                if ent.get("uploader") or ent.get("channel"):
                    fake_info["uploader"] = ent.get("uploader") or ent.get("channel")
                if ent.get("artist") or ent.get("creator"):
                    fake_info["artist"] = ent.get("artist") or ent.get("creator")
                if ent.get("track"):
                    fake_info["track"] = ent.get("track")
                if ent.get("album"):
                    fake_info["album"] = ent.get("album")
            elif entries and idx < len(entries) and isinstance(entries[idx], dict):
                ent = entries[idx]
                if ent.get("description"):
                    fake_info["description"] = ent.get("description")
                if ent.get("title"):
                    fake_info["title"] = ent.get("title")
                if ent.get("uploader") or ent.get("channel"):
                    fake_info["uploader"] = ent.get("uploader") or ent.get("channel")

            if video_id:
                fake_info["thumbnail"] = f"https://i.ytimg.com/vi/{video_id}/maxresdefault.jpg"

            optimize_audio_file(
                file_path=str(f),
                info=fake_info,
                embed_thumb=True,
                embed_meta=True,
                original_url=original_url,
                rename_file=True
            )
            fixed += 1
        except Exception as err:
            logging.warning(f"Error in fix_audio_library for {f.name}: {err}")

    return {"success": True, "total": total, "fixed": fixed}


class NativeMessagingHost:
    """Handles standard I/O framed messaging with Firefox."""

    def __init__(self):
        self.lock = threading.Lock()
        self.active_downloads: Dict[str, Any] = {}
        self.cancelled_downloads: set = set()

    def read_message(self) -> Optional[Dict[str, Any]]:
        """Read 4-byte native-endian message length followed by JSON string."""
        raw_length = sys.stdin.buffer.read(4)
        if not raw_length or len(raw_length) < 4:
            return None
        msg_length = struct.unpack("@I", raw_length)[0]
        if msg_length == 0:
            return None
        raw_msg = sys.stdin.buffer.read(msg_length)
        if len(raw_msg) < msg_length:
            return None
        return json.loads(raw_msg.decode("utf-8"))

    def send_message(self, message: Dict[str, Any]) -> None:
        """Send message back to browser with 4-byte length prefix through isolated descriptor."""
        with self.lock:
            try:
                encoded = json.dumps(message, ensure_ascii=False).encode("utf-8")
                length = len(encoded)
                header = struct.pack("@I", length)
                native_out.write(header)
                native_out.write(encoded)
                native_out.flush()
            except Exception as e:
                logging.error(f"Failed to send message: {e}")

    def handle_ping(self, msg_id: Optional[str] = None) -> None:
        """Handle health check request."""
        self.send_message({
            "type": "pong",
            "reply_to": msg_id,
            "version": "1.2.0",
            "ytdlp_available": YTDLP_AVAILABLE,
            "ytdlp_version": YTDLP_VERSION,
            "ffmpeg_available": check_ffmpeg(),
            "aria2c_available": check_aria2c(),
            "ai_enabled": bool(AI_CONFIG.get("api_key") and AI_CONFIG.get("base_url") and AI_CONFIG.get("model")),
            "ai_model": AI_CONFIG.get("model", ""),
            "default_download_dir": str(get_default_audio_dir()),
            "default_audio_dir": str(get_default_audio_dir()),
            "default_video_dir": str(get_default_video_dir()),
            "default_gif_dir": str(get_default_gif_dir()),
            "default_media_dir": str(get_default_media_dir()),
            "log_file": str(LOG_FILE),
            "status": "ready"
        })

    def handle_get_info(self, url: str, msg_id: Optional[str] = None, referer: str = "", user_agent: str = "") -> None:
        """Fetch video/audio metadata without downloading."""
        url_err = validate_http_url(url)
        if url_err:
            self.send_message({
                "type": "info_result",
                "reply_to": msg_id,
                "success": False,
                "error": url_err
            })
            return

        clean = clean_url(url)
        http_headers = build_http_headers(referer, user_agent)

        def worker():
            try:
                ydl_opts = get_base_ydl_opts()
                ydl_opts["skip_download"] = True
                ydl_opts["extract_flat"] = False
                ydl_opts["http_headers"] = http_headers

                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    info = ydl.extract_info(clean, download=False)

                formats_summary = []
                if "formats" in info:
                    for f in info["formats"]:
                        formats_summary.append({
                            "format_id": f.get("format_id"),
                            "ext": f.get("ext"),
                            "resolution": f.get("resolution") or (f"{f.get('height')}p" if f.get('height') else "audio"),
                            "vcodec": f.get("vcodec"),
                            "acodec": f.get("acodec"),
                            "filesize": f.get("filesize") or f.get("filesize_approx"),
                            "fps": f.get("fps"),
                        })

                self.send_message({
                    "type": "info_result",
                    "reply_to": msg_id,
                    "success": True,
                    "data": {
                        "id": info.get("id"),
                        "title": info.get("title"),
                        "duration": info.get("duration"),
                        "duration_string": info.get("duration_string"),
                        "thumbnail": info.get("thumbnail"),
                        "uploader": info.get("uploader"),
                        "formats": formats_summary[:30]
                    }
                })
            except Exception as err:
                logging.error(f"Error fetching info for {clean}: {err}\n{traceback.format_exc()}")
                self.send_message({
                    "type": "info_result",
                    "reply_to": msg_id,
                    "success": False,
                    "error": str(err)
                })

        threading.Thread(target=worker, daemon=True, name="InfoWorker").start()

    def handle_download(self, req: Dict[str, Any]) -> None:
        """Initiate video, audio, GIF or direct media download in background thread."""
        download_id = req.get("download_id", os.urandom(6).hex())
        raw_url = req.get("url")
        url_err = validate_http_url(raw_url)
        if url_err:
            logging.warning(f"Rejected invalid URL for download {download_id}: {raw_url!r} ({url_err})")
            self.send_message({
                "type": "download_error",
                "download_id": download_id,
                "success": False,
                "error": url_err
            })
            return

        mode = req.get("mode", "audio")
        default_fmt = "mp3" if mode == "audio" else ("gif" if mode == "gif" else "best")
        fmt = req.get("format", default_fmt)
        audio_quality = req.get("audio_quality", "320")
        video_quality = req.get("video_quality", "best")
        custom_dir = req.get("download_dir")
        referer = (req.get("referer") or "").strip()
        user_agent = (req.get("user_agent") or "").strip()
        http_headers = build_http_headers(referer, user_agent)
        embed_thumbnail = req.get("embed_thumbnail", True)
        embed_metadata = req.get("embed_metadata", True)
        sponsorblock = req.get("sponsorblock", False)
        filename_pattern = req.get("filename_template", "%(title)s.%(ext)s")

        # Плейлисты поддерживаются только для режимов audio и video
        is_playlist_req = req.get("is_playlist", None)
        if mode in ("gif", "direct"):
            is_playlist = False
        elif is_playlist_req is not None:
            is_playlist = bool(is_playlist_req)
        else:
            is_playlist = is_playlist_url(raw_url) and ("/watch" not in raw_url)

        if is_playlist:
            url = get_clean_playlist_url(raw_url)
        else:
            url = clean_url(raw_url)

        if custom_dir:
            try:
                base_dir = Path(custom_dir)
                base_dir.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                logging.warning(f"Could not use custom_dir '{custom_dir}': {e}. Falling back to default.")
                base_dir = get_default_download_dir(mode=mode)
        else:
            base_dir = get_default_download_dir(mode=mode)

        playlist_title_param = req.get("playlist_title")

        if is_playlist:
            if not playlist_title_param:
                try:
                    info_opts = get_base_ydl_opts()
                    info_opts["extract_flat"] = True
                    info_opts["playlist_items"] = "1"
                    info_opts["noplaylist"] = False
                    with yt_dlp.YoutubeDL(info_opts) as ydl_info:
                        pre_info = ydl_info.extract_info(url, download=False)
                        if pre_info:
                            playlist_title_param = pre_info.get("title")
                except Exception as e:
                    logging.warning(f"Could not extract playlist title in advance: {e}")

            target_dir = resolve_playlist_dir(base_dir, playlist_title_param)
            out_template = str(target_dir / "%(playlist_index&{:02d} - |)s%(title)s.%(ext)s")
        else:
            target_dir = base_dir
            out_template = str(target_dir / filename_pattern)

        last_progress_time = 0.0

        def progress_hook(d):
            nonlocal last_progress_time
            now = time.time()
            status = d.get("status")

            info_dict = d.get("info_dict", {})
            pl_index = info_dict.get("playlist_index")
            pl_count = info_dict.get("n_entries") or info_dict.get("playlist_count")
            item_title = info_dict.get("title")

            if download_id in self.cancelled_downloads:
                raise RuntimeError("Download cancelled by user")

            if status == "downloading":
                if (now - last_progress_time) < 0.12:
                    return
                last_progress_time = now

                total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                downloaded = d.get("downloaded_bytes") or 0
                percent = round((downloaded / total * 100), 1) if total > 0 else 0
                speed = d.get("_speed_str", "N/A")
                eta = d.get("_eta_str", "N/A")

                self.send_message({
                    "type": "progress",
                    "download_id": download_id,
                    "is_playlist": is_playlist,
                    "playlist_title": playlist_title_param,
                    "playlist_index": pl_index,
                    "playlist_count": pl_count,
                    "item_title": item_title,
                    "status": "downloading",
                    "percent": percent,
                    "downloaded_bytes": downloaded,
                    "total_bytes": total,
                    "speed": speed,
                    "eta": eta
                })
            elif status == "finished":
                self.send_message({
                    "type": "progress",
                    "download_id": download_id,
                    "is_playlist": is_playlist,
                    "playlist_title": playlist_title_param,
                    "playlist_index": pl_index,
                    "playlist_count": pl_count,
                    "item_title": item_title,
                    "status": "processing",
                    "percent": 100.0,
                    "message": "Converting / Muxing..."
                })

        def send_direct_progress(downloaded: int, total: int, speed: str, eta: str, percent: float, item_title: str = "") -> None:
            self.send_message({
                "type": "progress",
                "download_id": download_id,
                "is_playlist": False,
                "item_title": item_title,
                "status": "downloading",
                "percent": percent,
                "downloaded_bytes": downloaded,
                "total_bytes": total,
                "speed": speed,
                "eta": eta
            })

        def is_cancelled_fn() -> bool:
            return download_id in self.cancelled_downloads

        def worker():
            nonlocal target_dir
            logging.info(f"Starting download {download_id}: is_playlist={is_playlist}, mode={mode}, fmt={fmt}, url={url}, referer={referer}")
            url_ext = get_url_extension(url)

            # Прямой или GIF-режим обрабатываются отдельно от стандартного audio/video пайплайна
            is_direct_only = (mode == "direct")
            is_direct_audio = (mode == "audio" and not is_playlist and url_ext in DIRECT_AUDIO_EXTS)
            is_direct_video = (mode == "video" and not is_playlist and url_ext in DIRECT_VIDEO_EXTS)
            is_gif_mode = (mode == "gif")

            try:
                self.send_message({
                    "type": "download_started",
                    "download_id": download_id,
                    "url": url,
                    "mode": mode,
                    "format": fmt,
                    "is_playlist": is_playlist,
                    "playlist_title": playlist_title_param,
                    "target_dir": str(target_dir)
                })

                if is_direct_only or is_direct_audio or is_direct_video:
                    final_path = download_direct_file(
                        url=url,
                        target_dir=target_dir,
                        http_headers=http_headers,
                        is_cancelled=is_cancelled_fn,
                        progress_callback=send_direct_progress
                    )
                    final_filename = str(final_path)
                    final_title = final_path.stem
                    actual_fmt = final_path.suffix.lstrip(".") or fmt

                    self.send_message({
                        "type": "download_complete",
                        "download_id": download_id,
                        "is_playlist": False,
                        "success": True,
                        "title": final_title,
                        "filename": final_filename,
                        "mode": mode,
                        "format": actual_fmt,
                        "target_dir": str(target_dir)
                    })
                    logging.info(f"Direct download {download_id} finished: {final_filename}")
                    return

                if is_gif_mode:
                    if url_ext == ".gif":
                        # Прямой .gif скачиваем без перекодирования
                        final_path = download_direct_file(
                            url=url,
                            target_dir=target_dir,
                            http_headers=http_headers,
                            is_cancelled=is_cancelled_fn,
                            progress_callback=send_direct_progress,
                            fallback_ext=".gif"
                        )
                        final_filename = str(final_path)
                        final_title = final_path.stem
                    else:
                        temp_file: Optional[Path] = None
                        gif_title = ""
                        try:
                            if url_ext in (DIRECT_VIDEO_EXTS | DIRECT_IMAGE_EXTS):
                                temp_file = download_direct_file(
                                    url=url,
                                    target_dir=target_dir,
                                    http_headers=http_headers,
                                    is_cancelled=is_cancelled_fn,
                                    progress_callback=send_direct_progress,
                                    forced_stem=f"_tmp_{download_id}"
                                )
                                raw_url_name = os.path.splitext(os.path.basename(unquote(urlparse(url).path or "")))[0]
                                gif_title = sanitize_filename(raw_url_name) or f"gif_{download_id[:6]}"
                            else:
                                if not YTDLP_AVAILABLE:
                                    raise RuntimeError("yt-dlp не установлен")
                                ydl_gif_opts = get_base_ydl_opts()
                                ydl_gif_opts["http_headers"] = http_headers
                                ydl_gif_opts["outtmpl"] = str(target_dir / f"_tmp_{download_id}.%(ext)s")
                                ydl_gif_opts["progress_hooks"] = [progress_hook]
                                ydl_gif_opts["format"] = "bestvideo[height<=1080]/best[height<=1080]/best"
                                ydl_gif_opts["match_filter"] = lambda info_dict, incomplete=False: (
                                    "Download cancelled by user" if is_cancelled_fn() else None
                                )
                                with yt_dlp.YoutubeDL(ydl_gif_opts) as ydl:
                                    info = ydl.extract_info(url, download=True)
                                    if info:
                                        temp_file = Path(ydl.prepare_filename(info))
                                        gif_title = sanitize_filename(info.get("title") or "") or f"gif_{download_id[:6]}"
                                    if not temp_file or not temp_file.exists():
                                        matches = list(target_dir.glob(f"_tmp_{download_id}.*"))
                                        if matches:
                                            temp_file = matches[0]

                            if is_cancelled_fn():
                                raise RuntimeError("Download cancelled by user")
                            if not temp_file or not temp_file.exists():
                                raise RuntimeError("Не удалось загрузить исходное видео для конвертации в GIF")

                            self.send_message({
                                "type": "progress",
                                "download_id": download_id,
                                "is_playlist": False,
                                "status": "processing",
                                "percent": 100.0,
                                "message": "Converting to GIF..."
                            })

                            output_gif = target_dir / f"{gif_title}.gif"
                            counter = 1
                            while output_gif.exists():
                                output_gif = target_dir / f"{gif_title} ({counter}).gif"
                                counter += 1

                            convert_to_gif(temp_file, output_gif)
                            final_filename = str(output_gif)
                            final_title = output_gif.stem
                        finally:
                            if temp_file and temp_file.exists():
                                temp_file.unlink(missing_ok=True)
                            for leftover in target_dir.glob(f"_tmp_{download_id}*"):
                                leftover.unlink(missing_ok=True)

                    self.send_message({
                        "type": "download_complete",
                        "download_id": download_id,
                        "is_playlist": False,
                        "success": True,
                        "title": final_title,
                        "filename": final_filename,
                        "mode": "gif",
                        "format": "gif",
                        "target_dir": str(target_dir)
                    })
                    logging.info(f"GIF download {download_id} finished: {final_filename}")
                    return

                ydl_opts = get_base_ydl_opts()
                ydl_opts["http_headers"] = http_headers
                ydl_opts["outtmpl"] = out_template
                ydl_opts["progress_hooks"] = [progress_hook]

                if is_playlist:
                    ydl_opts["noplaylist"] = False
                    ydl_opts["ignoreerrors"] = True

                    # Limit Jam/Mix to prevent downloading endless unrelated algorithmic recommendations
                    items_limit = req.get("playlist_items_count") or req.get("playlist_end")
                    if items_limit and str(items_limit).lower() != "all":
                        try:
                            ydl_opts["playlist_items"] = f"1-{int(items_limit)}"
                        except Exception:
                            pass
                    elif is_jam_url(url) or (playlist_title_param and any(k in playlist_title_param.lower() for k in ["джем", "jam", "микс", "mix"])):
                        # YouTube Jams are by default 25 tracks in the initial queue
                        ydl_opts["playlist_items"] = "1-25"

                def cancel_filter(info_dict, incomplete=False):
                    if download_id in self.cancelled_downloads:
                        return "Download cancelled by user"
                    return None
                ydl_opts["match_filter"] = cancel_filter

                def postprocessor_hook(d):
                    if download_id in self.cancelled_downloads:
                        raise RuntimeError("Download cancelled by user")
                ydl_opts["postprocessor_hooks"] = [postprocessor_hook]

                ydl_opts["postprocessor_args"] = {
                    "FFmpegExtractAudio": ["-threads", "0"],
                    "FFmpegMerger": ["-threads", "0"]
                }

                # Optional SponsorBlock integration (removes sponsor & filler segments)
                if sponsorblock:
                    ydl_opts["sponsorblock_remove"] = ["sponsor", "music_offtopic"]

                # Cover Art Thumbnail embedding
                if embed_thumbnail:
                    ydl_opts["writethumbnail"] = True

                postprocessors = []

                if mode == "audio":
                    ydl_opts["format"] = "bestaudio/best"
                    postprocessors.append({
                        "key": "FFmpegExtractAudio",
                        "preferredcodec": fmt if fmt in ["mp3", "m4a", "opus", "flac", "wav"] else "mp3",
                        "preferredquality": audio_quality if audio_quality != "best" else "0"
                    })
                    if embed_thumbnail:
                        postprocessors.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg"})
                        postprocessors.append({"key": "EmbedThumbnail"})
                    if embed_metadata:
                        postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})
                else:
                    if video_quality == "1080p":
                        ydl_opts["format"] = "bestvideo[height<=1080]+bestaudio/best[height<=1080]/best"
                    elif video_quality == "720p":
                        ydl_opts["format"] = "bestvideo[height<=720]+bestaudio/best[height<=720]/best"
                    elif video_quality == "1440p":
                        ydl_opts["format"] = "bestvideo[height<=1440]+bestaudio/best[height<=1440]/best"
                    elif video_quality == "4k":
                        ydl_opts["format"] = "bestvideo[height<=2160]+bestaudio/best[height<=2160]/best"
                    else:
                        ydl_opts["format"] = "bestvideo+bestaudio/best"

                    if fmt in ["mp4", "mkv"]:
                        ydl_opts["merge_output_format"] = fmt
                    else:
                        ydl_opts["merge_output_format"] = "mp4"

                    if embed_thumbnail:
                        postprocessors.append({"key": "FFmpegThumbnailsConvertor", "format": "jpg"})
                        postprocessors.append({"key": "EmbedThumbnail"})
                    if embed_metadata:
                        postprocessors.append({"key": "FFmpegMetadata", "add_metadata": True})

                ydl_opts["postprocessors"] = postprocessors

                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    info = ydl.extract_info(url, download=True)
                    if is_playlist:
                        real_title = (info.get("title") if info else None) or playlist_title_param or "Плейлист"
                        final_title = playlist_title_param or real_title
                        final_filename = str(target_dir)

                        # Validate that files were actually downloaded; do not leave empty folders
                        downloaded_files = [f for f in target_dir.iterdir() if f.is_file()]
                        if not downloaded_files:
                            try:
                                target_dir.rmdir()
                            except Exception:
                                pass
                            raise RuntimeError(f"Не удалось скачать треки из плейлиста/джема. Проверьте URL: {url}")

                        # If folder had fallback name, rename it to real title if available
                        if real_title and (not playlist_title_param or target_dir.name.startswith("downloaded playlist")):
                            clean_real = sanitize_folder_name(real_title)
                            if clean_real and target_dir.name != clean_real:
                                new_target = target_dir.parent / clean_real
                                try:
                                    if not new_target.exists():
                                        target_dir.rename(new_target)
                                        target_dir = new_target
                                        final_filename = str(target_dir)
                                        final_title = real_title
                                except Exception as e:
                                    logging.warning(f"Could not rename folder to {clean_real}: {e}")

                        if mode == "audio":
                            entries = info.get("entries") if info else None
                            fix_audio_library(target_dir, entries=entries)
                    else:
                        final_filename = ydl.prepare_filename(info)
                        if mode == "audio":
                            base, _ = os.path.splitext(final_filename)
                            final_filename = f"{base}.{fmt}"
                            opt_res = optimize_audio_file(
                                file_path=final_filename,
                                info=info,
                                embed_thumb=embed_thumbnail,
                                embed_meta=embed_metadata,
                                original_url=url,
                                rename_file=True
                            )
                            final_filename = opt_res["file_path"]
                            final_title = opt_res.get("display_title", info.get("title", "Unknown") if info else "Unknown")
                        else:
                            final_title = info.get("title", "Unknown") if info else "Unknown"

                self.send_message({
                    "type": "download_complete",
                    "download_id": download_id,
                    "is_playlist": is_playlist,
                    "success": True,
                    "title": final_title,
                    "filename": final_filename,
                    "mode": mode,
                    "format": fmt,
                    "target_dir": str(target_dir)
                })
                logging.info(f"Download {download_id} finished successfully: {final_filename}")

            except Exception as err:
                if download_id in self.cancelled_downloads or "cancelled" in str(err).lower():
                    logging.info(f"Download {download_id} was cancelled by user.")
                    self.send_message({
                        "type": "download_cancelled",
                        "download_id": download_id,
                        "title": playlist_title_param or "Загрузка"
                    })
                    try:
                        if is_playlist and target_dir.exists():
                            for part in target_dir.glob("*.part"):
                                part.unlink(missing_ok=True)
                            for ytdl in target_dir.glob("*.ytdl"):
                                ytdl.unlink(missing_ok=True)
                            files = [f for f in target_dir.iterdir() if f.is_file()]
                            if not files:
                                target_dir.rmdir()
                    except Exception as e:
                        logging.warning(f"Error cleaning up cancelled files: {e}")
                else:
                    logging.error(f"Download {download_id} failed: {err}\n{traceback.format_exc()}")
                    self.send_message({
                        "type": "download_error",
                        "download_id": download_id,
                        "success": False,
                        "error": str(err)
                    })
            finally:
                self.active_downloads.pop(download_id, None)
                self.cancelled_downloads.discard(download_id)

        thread = threading.Thread(target=worker, daemon=True, name=f"DL-{download_id[:6]}")
        self.active_downloads[download_id] = thread
        thread.start()

    def handle_cancel_download(self, download_id: Optional[str] = None) -> None:
        """Cancel an active download thread by marking it in cancelled_downloads."""
        if download_id:
            logging.info(f"Received cancel request for download {download_id}")
            self.cancelled_downloads.add(download_id)
            self.send_message({
                "type": "download_cancelled",
                "download_id": download_id
            })
        else:
            logging.info("Received cancel request for all downloads")
            for did in list(self.active_downloads.keys()):
                self.cancelled_downloads.add(did)
                self.send_message({
                    "type": "download_cancelled",
                    "download_id": did
                })

    def handle_open_folder(self, target_dir: Optional[str] = None, mode: str = "audio") -> None:
        """Open download directory in Windows Explorer."""
        if target_dir and os.path.isdir(target_dir):
            folder = Path(target_dir)
        else:
            folder = get_default_download_dir(mode=mode)
        try:
            folder.mkdir(parents=True, exist_ok=True)
            if os.name == "nt":
                os.startfile(str(folder))
            else:
                subprocess.run(["xdg-open", str(folder)])
            self.send_message({"type": "folder_opened", "path": str(folder), "success": True})
        except Exception as e:
            self.send_message({"type": "folder_opened", "success": False, "error": str(e)})

    def handle_show_in_folder(self, file_path: str) -> None:
        """Highlight exact file or open directory in Windows Explorer."""
        try:
            if os.name == "nt" and os.path.exists(file_path):
                if os.path.isdir(file_path):
                    subprocess.run(["explorer.exe", file_path])
                else:
                    subprocess.run(["explorer.exe", f"/select,{file_path}"])
                self.send_message({"type": "file_highlighted", "path": file_path, "success": True})
            elif os.path.exists(file_path):
                self.handle_open_folder(str(Path(file_path).parent))
            else:
                self.send_message({"type": "file_highlighted", "success": False, "error": "File does not exist"})
        except Exception as e:
            self.send_message({"type": "file_highlighted", "success": False, "error": str(e)})

    def handle_open_log(self) -> None:
        """Open companion.log in Notepad."""
        try:
            if os.name == "nt":
                os.startfile(str(LOG_FILE))
            self.send_message({"type": "log_opened", "path": str(LOG_FILE), "success": True})
        except Exception as e:
            self.send_message({"type": "log_opened", "success": False, "error": str(e)})

    def handle_fix_library(self, msg_id: Optional[str] = None, target_dir: Optional[str] = None) -> None:
        """Scan and fix tags and square covers for all existing audio tracks."""
        def worker():
            folder = Path(target_dir) if target_dir and os.path.isdir(target_dir) else get_default_audio_dir()
            res = fix_audio_library(folder)
            self.send_message({
                "type": "fix_library_result",
                "reply_to": msg_id,
                "success": res.get("success", True),
                "total": res.get("total", 0),
                "fixed": res.get("fixed", 0),
                "message": f"Готово! Обработано {res.get('fixed', 0)} из {res.get('total', 0)} треков в папке."
            })
        threading.Thread(target=worker, daemon=True, name="FixLibWorker").start()

    def handle_update_ytdlp(self) -> None:
        """Update yt-dlp package via pip."""
        def worker():
            try:
                res = subprocess.run(
                    [sys.executable, "-m", "pip", "install", "-U", "yt-dlp"],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0
                )
                success = res.returncode == 0
                self.send_message({
                    "type": "update_result",
                    "success": success,
                    "output": res.stdout if success else res.stderr
                })
            except Exception as err:
                self.send_message({
                    "type": "update_result",
                    "success": False,
                    "error": str(err)
                })
        threading.Thread(target=worker, daemon=True, name="UpdateWorker").start()

    def run(self):
        """Main event loop listening on standard input."""
        logging.info("SoundTube Native Companion started.")
        while True:
            try:
                msg = self.read_message()
                if msg is None:
                    logging.info("Standard input EOF received. Companion exiting.")
                    break

                action = msg.get("action")
                msg_id = msg.get("id")

                if action == "ping":
                    self.handle_ping(msg_id)
                elif action == "get_info":
                    self.handle_get_info(
                        msg.get("url", ""),
                        msg_id,
                        referer=msg.get("referer", ""),
                        user_agent=msg.get("user_agent", "")
                    )
                elif action == "download":
                    self.handle_download(msg)
                elif action == "cancel_download":
                    self.handle_cancel_download(msg.get("download_id"))
                elif action == "open_folder":
                    self.handle_open_folder(msg.get("path"), mode=msg.get("mode", "audio"))
                elif action == "show_in_folder":
                    self.handle_show_in_folder(msg.get("file_path", ""))
                elif action == "open_log":
                    self.handle_open_log()
                elif action == "update_ytdlp":
                    self.handle_update_ytdlp()
                elif action == "fix_library":
                    self.handle_fix_library(msg_id=msg_id, target_dir=msg.get("path"))
                else:
                    logging.warning(f"Unknown action received: {action}")
                    self.send_message({
                        "type": "error",
                        "reply_to": msg_id,
                        "error": f"Unknown action: {action}"
                    })

            except Exception as e:
                logging.error(f"Error in main loop: {e}\n{traceback.format_exc()}")
                break


if __name__ == "__main__":
    host = NativeMessagingHost()
    host.run()
