#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
SoundTube Grabber - Native Messaging Companion Host for Mozilla Firefox
Handles yt-dlp downloading, stream muxing via ffmpeg, format inspection, progress reporting,
ID3 cover embedding, SponsorBlock clipping, and Explorer file highlighting.
"""

import sys
import os
import json
import struct
import threading
import logging
import traceback
import subprocess
import time
from pathlib import Path
from urllib.parse import urlparse, parse_qs
from typing import Dict, Any, Optional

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


def clean_url(raw_url: str) -> str:
    """Strip playlist and mix parameters from single video URLs."""
    try:
        parsed = urlparse(raw_url)
        if "youtube.com" in parsed.netloc and parsed.path == "/watch":
            qs = parse_qs(parsed.query)
            video_id = qs.get("v", [None])[0]
            if video_id:
                return f"https://www.youtube.com/watch?v={video_id}"
        return raw_url
    except Exception:
        return raw_url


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


def get_default_download_dir(mode: str = "audio") -> Path:
    """Return default download directory depending on media mode."""
    if mode == "video":
        return get_default_video_dir()
    return get_default_audio_dir()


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


def get_base_ydl_opts() -> Dict[str, Any]:
    """Base high-performance options shared across all operations."""
    return {
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": True,
        "restrictfilenames": False,
        "noplaylist": True,
        "logger": YtDlpFileLogger(),
        "js_runtimes": {"node": {}},
        "buffersize": 65536,
        "http_chunk_size": 10485760,
        "concurrent_fragment_downloads": 5,
    }


class NativeMessagingHost:
    """Handles standard I/O framed messaging with Firefox."""

    def __init__(self):
        self.lock = threading.Lock()
        self.active_downloads: Dict[str, Any] = {}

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
            "default_download_dir": str(get_default_audio_dir()),
            "default_audio_dir": str(get_default_audio_dir()),
            "default_video_dir": str(get_default_video_dir()),
            "log_file": str(LOG_FILE),
            "status": "ready"
        })

    def handle_get_info(self, url: str, msg_id: Optional[str] = None) -> None:
        """Fetch video/audio metadata without downloading."""
        clean = clean_url(url)
        def worker():
            try:
                ydl_opts = get_base_ydl_opts()
                ydl_opts["skip_download"] = True
                ydl_opts["extract_flat"] = False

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
        """Initiate video or audio download in background thread."""
        download_id = req.get("download_id", os.urandom(6).hex())
        raw_url = req.get("url")
        url = clean_url(raw_url)
        mode = req.get("mode", "audio")
        fmt = req.get("format", "mp3" if mode == "audio" else "best")
        audio_quality = req.get("audio_quality", "320")
        video_quality = req.get("video_quality", "best")
        custom_dir = req.get("download_dir")
        embed_thumbnail = req.get("embed_thumbnail", True)
        embed_metadata = req.get("embed_metadata", True)
        sponsorblock = req.get("sponsorblock", False)
        filename_pattern = req.get("filename_template", "%(title)s.%(ext)s")

        if custom_dir:
            try:
                out_dir = Path(custom_dir)
                out_dir.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                logging.warning(f"Could not use custom_dir '{custom_dir}': {e}. Falling back to default.")
                out_dir = get_default_download_dir(mode=mode)
        else:
            out_dir = get_default_download_dir(mode=mode)

        out_template = str(out_dir / filename_pattern)

        last_progress_time = 0.0

        def progress_hook(d):
            nonlocal last_progress_time
            now = time.time()
            status = d.get("status")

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
                    "status": "processing",
                    "percent": 100.0,
                    "message": "Converting / Muxing..."
                })

        def worker():
            logging.info(f"Starting download {download_id}: mode={mode}, fmt={fmt}, url={url}, thumb={embed_thumbnail}, sponsor={sponsorblock}")
            ydl_opts = get_base_ydl_opts()
            ydl_opts["outtmpl"] = out_template
            ydl_opts["progress_hooks"] = [progress_hook]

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

            try:
                self.send_message({
                    "type": "download_started",
                    "download_id": download_id,
                    "url": url,
                    "mode": mode,
                    "format": fmt,
                    "target_dir": str(out_dir)
                })

                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    info = ydl.extract_info(url, download=True)
                    filename = ydl.prepare_filename(info)
                    if mode == "audio":
                        base, _ = os.path.splitext(filename)
                        filename = f"{base}.{fmt}"

                self.send_message({
                    "type": "download_complete",
                    "download_id": download_id,
                    "success": True,
                    "title": info.get("title", "Unknown"),
                    "filename": filename,
                    "mode": mode,
                    "format": fmt,
                    "target_dir": str(out_dir)
                })
                logging.info(f"Download {download_id} finished successfully: {filename}")

            except Exception as err:
                logging.error(f"Download {download_id} failed: {err}\n{traceback.format_exc()}")
                self.send_message({
                    "type": "download_error",
                    "download_id": download_id,
                    "success": False,
                    "error": str(err)
                })
            finally:
                self.active_downloads.pop(download_id, None)

        thread = threading.Thread(target=worker, daemon=True, name=f"DL-{download_id[:6]}")
        self.active_downloads[download_id] = thread
        thread.start()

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
        """Highlight exact file in Windows Explorer."""
        try:
            if os.name == "nt" and os.path.exists(file_path):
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
                    self.handle_get_info(msg.get("url", ""), msg_id)
                elif action == "download":
                    self.handle_download(msg)
                elif action == "open_folder":
                    self.handle_open_folder(msg.get("path"), mode=msg.get("mode", "audio"))
                elif action == "show_in_folder":
                    self.handle_show_in_folder(msg.get("file_path", ""))
                elif action == "open_log":
                    self.handle_open_log()
                elif action == "update_ytdlp":
                    self.handle_update_ytdlp()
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
