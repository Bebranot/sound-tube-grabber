# SoundTube Grabber

> **Расширение для Mozilla Firefox (Manifest V3, v1.2.0) и локальный Python Native Messaging companion на базе `yt-dlp` и `ffmpeg` для скачивания видео, аудио, GIF и прямых медиафайлов в 1 клик с десятков сайтов.**

![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11-0078D6?style=flat-square&logo=windows)
![Firefox](https://img.shields.io/badge/Firefox-140%2B%20(MV3)-FF7139?style=flat-square&logo=firefox-browser)
![Python](https://img.shields.io/badge/Python-3.10%2B-3776AB?style=flat-square&logo=python)
![yt--dlp](https://img.shields.io/badge/Engine-yt--dlp-red?style=flat-square)
![FFmpeg](https://img.shields.io/badge/Muxer-FFmpeg-007808?style=flat-square&logo=ffmpeg)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

---

## О проекте

Обычные браузерные загрузчики ограничены песочницей JS: они не умеют сшивать DASH/HLS-потоки высокого качества, зависят от хрупких парсеров или грузят браузер сборкой видео через WebAssembly.

**SoundTube Grabber** выносит всю тяжёлую работу в локальный Native Companion на Python:

- **Мультисайтовость**: YouTube, SoundCloud, VK Video, Rutube, TikTok, Reddit, X (Twitter), Instagram, Twitch, Coub, Telegram, Imgur, Tenor, Giphy, Pinterest и сотни других площадок, поддерживаемых `yt-dlp`.
- **Нативная скорость**: скачивание потоков и сборка контейнеров выполняются системными `yt-dlp` и `ffmpeg` без нагрузки на вкладки браузера.
- **Полный контроль над форматами**: аудио с тегами и квадратными обложками, видео до 4K, оригинальные и конвертированные GIF, а также прямые медиафайлы.

---

## Требования и платформа

| Компонент | Требование | Примечание |
|---|---|---|
| ОС | **Windows 10 / 11** | Используются PowerShell-установщик, реестр Windows и Windows API (`explorer.exe /select`, `os.startfile`) |
| Браузер | **Mozilla Firefox 140+** | Поддержка Manifest V3 и `data_collection_permissions` |
| Python | **Python 3.10+** | Должен быть доступен в `PATH` |
| FFmpeg | **FFmpeg** | Должен быть доступен в `PATH` (обязателен для склейки DASH/HLS, извлечения аудио и конвертации GIF) |

---

## Возможности

### 1. Скачивание в 1 клик из Popup
- Определение текущей вкладки без копирования ссылки и бейдж распознанной платформы.
- Поле ручного ввода произвольного URL для загрузки любой ссылки.
- Отображение прогресса в реальном времени (проценты, скорость, ETA), кнопка отмены активной загрузки и история скачиваний с переходом к файлу в Проводнике.

### 2. Сканер медиа на странице («Найдено на странице»)
- По кнопке или при открытии popup сканирует активную вкладку (через `scripting` API) и находит встроенные `<video>`, `<audio>`, `.gif`/`.webp` и метатеги `og:video`.
- Позволяет скачать найденное видео, извлечь аудио или конвертировать ролик в GIF в 1 клик прямо из списка.

### 3. Контекстное меню и горячая клавиша
- **ПКМ на любом сайте**: быстрое скачивание видео, аудио, GIF или прямого файла по ссылке/медиаэлементу.
- **Меню плейлистов**: специальные пункты контекстного меню для плейлистов YouTube и SoundCloud.
- **Горячая клавиша `Alt+Shift+D`**: мгновенное скачивание текущей `http(s)://` вкладки в выбранном по умолчанию режиме.
- **Кнопки в плеере**: встроенные кнопки скачивания на страницах YouTube (включая Shorts) и SoundCloud.

### 4. Режимы и форматы

| Режим | Форматы и обработка | Папка по умолчанию |
|---|---|---|
| **Audio** | MP3 (320k), Opus, FLAC, WAV, M4A; запись ID3/Vorbis/MP4-тегов и квадратной обложки через `mutagen` и `Pillow`; опциональный SponsorBlock | `~/Downloads/SoundTube` |
| **Video** | MP4, MKV, WEBM (до 4K/8K с автосклейкой видео- и аудиопотоков) | `~/Downloads/SoundTube Videos` |
| **GIF** | Прямое сохранение `.gif` без потери качества либо конвертация видео в `.gif` через `ffmpeg` (`palettegen` / `paletteuse`) | `~/Downloads/SoundTube GIFs` |
| **Direct** | Прямое потоковое скачивание по HTTP/HTTPS URL с автоопределением расширения по URL или `Content-Type` | `~/Downloads/SoundTube Media` |

Все пути можно переопределить в настройках расширения.

### 5. Опциональная AI-нормализация тегов
Companion поддерживает опциональную очистку названий треков и разделение «Исполнитель — Название» через любой OpenAI-совместимый API. По умолчанию функция отключена и включается только при передаче переменных окружения (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` или соответствующих параметров в `.env` / настройках окружения). При отсутствии ключа или URL AI-обработка безопасно пропускается.

---

## Установка

### Шаг 1. Клонирование и зависимости Python

```powershell
git clone https://github.com/Bebranot/sound-tube-grabber.git
cd sound-tube-grabber
python -m pip install -U -r companion\requirements.txt
```

Убедитесь, что `ffmpeg` установлен и добавлен в `PATH`:

```powershell
ffmpeg -version
```

### Шаг 2. Регистрация Native Messaging Companion

Запустите PowerShell-установщик (или `companion\install_host.bat`):

```powershell
powershell -ExecutionPolicy Bypass -File .\companion\install_host.ps1
```

Скрипт проверит Python, зависимости и `ffmpeg`, сгенерирует локальный манифест `companion\sound_tube_companion.json` (на базе шаблона `companion\sound_tube_companion.example.json`) и пропишет его в реестре Windows по пути:

```text
HKCU\Software\Mozilla\NativeMessagingHosts\sound_tube_companion
```

Для удаления регистрации используйте `companion\uninstall_host.ps1`.

### Шаг 3. Установка расширения в Firefox

**Вариант А — временное дополнение (для разработки и локального запуска):**
1. Откройте `about:debugging#/runtime/this-firefox`.
2. Нажмите **«Загрузить временное дополнение...»**.
3. Выберите файл `extension\manifest.json`.

**Вариант Б — подписанный пакет `.xpi`:**
1. Соберите архив содержимого папки `extension/` (без вложенной папки, чтобы `manifest.json` лежал в корне) и подпишите его через `web-ext sign` / AMO.
2. Откройте `about:addons` и перетащите `.xpi` в окно Firefox.

> Gecko ID расширения: `soundtube-grabber@bebranot.github.io`.

---

## Структура проекта

```text
sound-tube-grabber/
├── LICENSE                                      # Лицензия MIT
├── README.md                                    # Документация проекта
├── companion/                                   # Нативный хост для Windows (Python + yt-dlp + ffmpeg)
│   ├── companion.py                             # Сервер Native Messaging (stdin/stdout JSON IPC)
│   ├── companion.bat                            # Точка запуска для Firefox
│   ├── install_host.ps1                         # Установщик в реестр Windows
│   ├── install_host.bat                         # Запуск install_host.ps1 в 1 клик
│   ├── uninstall_host.ps1                       # Удаление записи из реестра
│   ├── requirements.txt                         # Зависимости Python (yt-dlp, mutagen, Pillow)
│   └── sound_tube_companion.example.json        # Шаблон манифеста Native Messaging Host
├── extension/                                   # WebExtension (Manifest V3)
│   ├── manifest.json                            # Манифест Firefox (MV3, Gecko ID, права)
│   ├── icons/                                   # Иконки расширения (48, 96, 128 px)
│   ├── popup/                                   # Всплывающее окно (1-клик загрузка, сканер, история)
│   │   ├── popup.html
│   │   ├── popup.css
│   │   └── popup.js
│   ├── options/                                 # Страница настроек
│   │   ├── options.html
│   │   ├── options.css
│   │   └── options.js
│   └── scripts/                                 # Фоновый воркер и content scripts
│       ├── background.js                        # Мост к Companion, контекстное меню, команды, сканер
│       ├── content_youtube.js                   # Интеграция в плеер YouTube и Shorts
│       ├── content_youtube.css
│       ├── content_soundcloud.js                # Интеграция в интерфейс SoundCloud
│       └── content_soundcloud.css
└── docs/                                        # Техническая документация
    ├── ARCHITECTURE.md                          # Архитектура и потоки данных
    ├── FIREFOX_SETUP.md                         # Подробная настройка в Firefox
    └── PROTOCOL.md                              # Спецификация Native Messaging JSON IPC
```

---

## Решение проблем

- **В popup отображается «Companion не подключён»**:
  1. Убедитесь, что запускали `companion\install_host.ps1` и файл `companion\sound_tube_companion.json` существует с корректным путём к `companion.bat`.
  2. Проверьте, что в `allowed_extensions` указан актуальный Gecko ID `soundtube-grabber@bebranot.github.io`.
  3. Проверьте, что `python` доступен из обычного терминала (`cmd.exe` / PowerShell) без активации сторонних окружений.
- **Видео скачивается без звука или падает конвертация в MP3/GIF**:
  Убедитесь, что `ffmpeg` установлен и доступен в системной переменной `PATH` (`ffmpeg -version`). После добавления в `PATH` перезапустите Firefox.
- **Ошибка загрузки с YouTube / других сайтов после обновления площадки**:
  Обновите `yt-dlp` кнопкой обновления в настройках/popup или командой:
  ```powershell
  python -m pip install -U yt-dlp
  ```
- **Где посмотреть логи companion**:
  Логи пишутся в `%LOCALAPPDATA%\SoundTubeGrabber\companion.log` (файл можно открыть прямо из настроек расширения).

---

## Дополнительная документация

- [Архитектура и потоки данных](docs/ARCHITECTURE.md)
- [Пошаговая настройка в Firefox](docs/FIREFOX_SETUP.md)
- [Спецификация протокола Native Messaging](docs/PROTOCOL.md)

---

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
