# Инструкция по установке и запуску в Mozilla Firefox

## 1. Платформа и предварительные требования

SoundTube Grabber v1.2.0 предназначен для **Windows 10 / 11** (установка в реестр через PowerShell, открытие файлов через `explorer.exe /select` и `os.startfile`).

Перед установкой убедитесь, что в системе доступны в `PATH`:
- **Mozilla Firefox 140+**
- **Python 3.10+** (`python --version`)
- **FFmpeg** (`ffmpeg -version`)

Зависимости Python (`yt-dlp`, `mutagen`, `Pillow`) перечислены в `companion/requirements.txt`.

---

## 2. Шаг 1: Установка зависимостей и регистрация Native Companion

1. Установите Python-пакеты (или доверьте это установщику на следующем шаге):
   ```powershell
   python -m pip install -U -r .\companion\requirements.txt
   ```
2. Запустите скрипт регистрации хоста:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\companion\install_host.ps1
   ```
   *(Либо запустите двойным кликом `companion\install_host.bat`.)*
3. Скрипт выполнит следующие действия:
   - Проверит наличие `python`, `yt-dlp`, `mutagen` и `ffmpeg`.
   - Сгенерирует локальный манифест `companion\sound_tube_companion.json` (по структуре аналогичный шаблону `companion\sound_tube_companion.example.json`) с абсолютным путём к `companion\companion.bat` и разрешённым Gecko ID `soundtube-grabber@bebranot.github.io`.
   - Пропишет путь к манифесту в реестре Windows:
     ```text
     HKCU\Software\Mozilla\NativeMessagingHosts\sound_tube_companion
     ```

> При ручной настройке можно скопировать `companion\sound_tube_companion.example.json` в `companion\sound_tube_companion.json`, заменить `path` на реальный путь к `companion.bat` и зарегистрировать ключ в реестре вручную.

---

## 3. Шаг 2: Установка расширения в Firefox

### Вариант А — временное дополнение (из исходников)
1. Откройте в Firefox адрес:
   ```text
   about:debugging#/runtime/this-firefox
   ```
2. Нажмите **«Загрузить временное дополнение...»** (Load Temporary Add-on).
3. Перейдите в папку `extension\` и выберите файл **`manifest.json`**.

### Вариант Б — подписанный `.xpi`
1. Упакуйте содержимое каталога `extension/` (в корне архива должен находиться `manifest.json`) и подпишите пакет через `web-ext sign` / AMO.
2. Откройте `about:addons` и установите `.xpi` из файла.

> Расширение использует Gecko ID `soundtube-grabber@bebranot.github.io` и требует Firefox `140.0` или выше.

---

## 4. Шаг 3: Проверка работоспособности

1. Нажмите на иконку **SoundTube Grabber** на панели инструментов Firefox.
2. В шапке popup должен отображаться активный статус companion и версия `yt-dlp`.
3. Проверьте работу на разных площадках:
   - Откройте видео или трек на **YouTube**, **SoundCloud**, **VK Video**, **Rutube**, **TikTok**, **Reddit**, **X/Twitter**, **Twitch** или другом поддерживаемом сайте.
   - Скачайте текущий медиаконтент в 1 клик через popup, горячую клавишу **`Alt+Shift+D`** или контекстное меню ПКМ.
   - На страницах с встроенным видео/GIF откройте в popup блок **«Найдено на странице»**, чтобы скачать медиаэлемент или конвертировать его в GIF.
4. По умолчанию файлы сохраняются в подпапки внутри `C:\Users\<Пользователь>\Downloads\`:
   - `SoundTube` — аудио (MP3, Opus, FLAC, WAV, M4A)
   - `SoundTube Videos` — видео (MP4, MKV, WEBM)
   - `SoundTube GIFs` — GIF-анимации
   - `SoundTube Media` — прямые медиафайлы
