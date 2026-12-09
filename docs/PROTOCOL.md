# Спецификация Протокола Native Messaging

SoundTube Grabber использует стандартный протокол обмена сообщениями Mozilla Native Messaging по стандартным потокам ввода/вывода (`stdin` / `stdout`).

## Формат фрейма
Каждое сообщение состоит из:
1. **4 байт (uint32, little-endian)**: длина тела сообщения в байтах.
2. **N байт тела**: JSON-объект в кодировке UTF-8.

---

## 1. Запросы от расширения к Companion

### 1.1. `ping`
Проверка доступности хоста, версии companion, `yt-dlp`, `ffmpeg` и путей по умолчанию.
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
  "id": "info_456",
  "referer": "https://www.youtube.com/",
  "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0"
}
```
- **`referer`** и **`user_agent`** *(опционально)*: пробрасываются в заголовки `yt-dlp`.

### 1.3. `download`
Запуск асинхронного скачивания медиа. Поддерживаются режимы `audio`, `video`, `gif` и `direct`.
```json
{
  "action": "download",
  "download_id": "dl_abc123",
  "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  "mode": "audio",
  "format": "mp3",
  "audio_quality": "320",
  "video_quality": "best",
  "download_dir": "",
  "referer": "https://www.youtube.com/",
  "user_agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0"
}
```
- **`mode`**:
  - `"audio"` — извлечение аудио через `yt-dlp` + `FFmpegExtractAudio` (или прямое скачивание для прямых аудио-URL). Папка по умолчанию: `~/Downloads/SoundTube`.
  - `"video"` — скачивание видео через `yt-dlp` (или прямое скачивание для `.mp4`/`.webm`/`.mov`/`.m4v`). Папка по умолчанию: `~/Downloads/SoundTube Videos`.
  - `"gif"` — прямое скачивание `.gif` без перекодирования, либо загрузка видео/клипа и конвертация в `.gif` через `ffmpeg` (`palettegen`/`paletteuse`). Папка по умолчанию: `~/Downloads/SoundTube GIFs`.
  - `"direct"` — прямое потоковое скачивание файла по HTTP/HTTPS URL с определением расширения по URL или `Content-Type`. Папка по умолчанию: `~/Downloads/SoundTube Media`.
- **`referer`** *(опционально)* и **`user_agent`** *(опционально)*: передаются в `http_headers` для `yt-dlp` и прямого загрузчика.

### 1.4. `cancel_download`
Отмена активного скачивания по `download_id` (или всех активных загрузок, если `download_id` не передан).
```json
{
  "action": "cancel_download",
  "download_id": "dl_abc123"
}
```

### 1.5. `open_folder`
Открытие папки скачивания в Проводнике Windows.
```json
{
  "action": "open_folder",
  "path": "C:\\Users\\User\\Downloads\\SoundTube",
  "mode": "audio"
}
```
*(Если `path` пустой или папка не существует, открывается папка по умолчанию для указанного `mode`: `~/Downloads/SoundTube` для `audio`, `~/Downloads/SoundTube Videos` для `video`, `~/Downloads/SoundTube GIFs` для `gif`, `~/Downloads/SoundTube Media` для `direct`).*

### 1.6. `show_in_folder`
Выделение конкретного скачанного файла в Проводнике Windows (`explorer.exe /select,<file_path>`).
```json
{
  "action": "show_in_folder",
  "file_path": "C:\\Users\\User\\Downloads\\SoundTube\\Track.mp3"
}
```

### 1.7. `open_log`
Открытие файла логов companion (`%LOCALAPPDATA%\SoundTubeGrabber\companion.log`) в приложении по умолчанию.
```json
{
  "action": "open_log"
}
```

### 1.8. `update_ytdlp`
Фоновое обновление пакета `yt-dlp` через `pip install -U yt-dlp`.
```json
{
  "action": "update_ytdlp"
}
```

### 1.9. `fix_library`
Фоновая проверка и нормализация тегов и квадратных обложек для уже скачанных треков в указанной папке (или папке `audio` по умолчанию).
```json
{
  "action": "fix_library",
  "id": "fix_789",
  "path": ""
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
  "default_video_dir": "C:\\Users\\User\\Downloads\\SoundTube Videos",
  "default_gif_dir": "C:\\Users\\User\\Downloads\\SoundTube GIFs",
  "default_media_dir": "C:\\Users\\User\\Downloads\\SoundTube Media",
  "log_file": "C:\\Users\\User\\AppData\\Local\\SoundTubeGrabber\\companion.log",
  "status": "ready"
}
```

### 2.2. `info_result`
Ответ на `get_info` с метаданными медиа либо ошибкой извлечения.
```json
{
  "type": "info_result",
  "reply_to": "info_456",
  "success": true,
  "title": "Video Title",
  "uploader": "Channel Name",
  "duration": 212
}
```

### 2.3. `download_started`
```json
{
  "type": "download_started",
  "download_id": "dl_abc123",
  "url": "...",
  "mode": "audio",
  "format": "mp3",
  "target_dir": "C:\\Users\\User\\Downloads\\SoundTube"
}
```

### 2.4. `progress`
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

### 2.5. `download_complete`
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

### 2.6. `download_cancelled`
```json
{
  "type": "download_cancelled",
  "download_id": "dl_abc123",
  "success": false,
  "cancelled": true,
  "error": "Скачивание отменено"
}
```

### 2.7. `download_error`
```json
{
  "type": "download_error",
  "download_id": "dl_abc123",
  "success": false,
  "error": "Video unavailable"
}
```

### 2.8. Служебные ответы
- `folder_opened` — результат `open_folder` (`success`, `path` или `error`).
- `file_highlighted` — результат `show_in_folder` (`success`, `path` или `error`).
- `log_opened` — результат `open_log` (`success`, `path` или `error`).
- `update_result` — результат `update_ytdlp` (`success`, `output` или `error`).
- `fix_library_result` — результат `fix_library` (`reply_to`, `success`, `total`, `fixed`, `message`).
- `error` — ошибка при неизвестном `action` (`reply_to`, `error`).
