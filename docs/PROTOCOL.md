# Спецификация Протокола Native Messaging

SoundTube Grabber использует стандартный протокол обмена сообщениями Mozilla Native Messaging по стандартным потокам ввода/вывода (`stdin` / `stdout`).

## Формат фрейма
Каждое сообщение состоит из:
1. **4 байт (uint32, little-endian)**: длина тела сообщения в байтах.
2. **N байт тела**: JSON-объект в кодировке UTF-8.

---

## 1. Запросы от расширения к Companion

### 1.1. `ping`
Проверка доступности хоста, версии `yt-dlp` и наличия FFmpeg.
```json
{
  "action": "ping",
  "id": "req_123"
}
```

### 1.2. `get_info`
Получение метаданных без запуска скачивания.
```json
{
  "action": "get_info",
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "id": "info_456"
}
```

### 1.3. `download`
Запуск асинхронного скачивания медиа.
```json
{
  "action": "download",
  "download_id": "dl_abc123",
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "mode": "audio",
  "format": "mp3",
  "audio_quality": "320",
  "video_quality": "best",
  "download_dir": ""
}
```

### 1.4. `open_folder`
Открытие папки скачивания в проводнике Windows.
```json
{
  "action": "open_folder",
  "path": "C:\\Users\\User\\Downloads\\SoundTube",
  "mode": "audio"
}
```
*(Если `path` пустой, открывается папка по умолчанию: `~/Downloads/SoundTube` для audio или `~/Downloads` для video).*

### 1.5. `update_ytdlp`
Фоновое обновление пакета `yt-dlp` через `pip install -U yt-dlp`.
```json
{
  "action": "update_ytdlp"
}
```

---

## 2. Ответы от Companion к расширению

### 2.1. `pong`
```json
{
  "type": "pong",
  "reply_to": "req_123",
  "version": "1.2.0",
  "ytdlp_available": true,
  "ytdlp_version": "2026.10.15",
  "ffmpeg_available": true,
  "default_download_dir": "C:\\Users\\User\\Downloads\\SoundTube",
  "default_audio_dir": "C:\\Users\\User\\Downloads\\SoundTube",
  "default_video_dir": "C:\\Users\\User\\Downloads",
  "log_file": "C:\\Users\\User\\...\\companion.log",
  "status": "ready"
}
  "ytdlp_version": "2026.08.19",
  "ffmpeg_available": true,
  "default_download_dir": "C:\\Users\\User\\Downloads\\SoundTube",
  "status": "ready"
}
```

### 2.2. `download_started`
```json
{
  "type": "download_started",
  "download_id": "dl_abc123",
  "url": "...",
  "mode": "audio",
  "format": "mp3",
  "target_dir": "..."
}
```

### 2.3. `progress`
```json
{
  "type": "progress",
  "download_id": "dl_abc123",
  "status": "downloading",
  "percent": 45.2,
  "downloaded_bytes": 10485760,
  "total_bytes": 23185920,
  "speed": "4.5 MiB/s",
  "eta": "00:03"
}
```

### 2.4. `download_complete`
```json
{
  "type": "download_complete",
  "download_id": "dl_abc123",
  "success": true,
  "title": "Rick Astley - Never Gonna Give You Up",
  "filename": "C:\\Users\\User\\Downloads\\SoundTube\\Rick Astley - Never Gonna Give You Up.mp3",
  "target_dir": "C:\\Users\\User\\Downloads\\SoundTube"
}
```

### 2.5. `download_error`
```json
{
  "type": "download_error",
  "download_id": "dl_abc123",
  "success": false,
  "error": "Video unavailable"
}
```
