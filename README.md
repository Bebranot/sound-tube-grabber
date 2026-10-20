# 🎧 SoundTube Grabber

> **Ультимативный загрузчик музыки и видео с YouTube и SoundCloud для Mozilla Firefox с нативным компаньоном.**

![Firefox](https://img.shields.io/badge/Firefox-Manifest%20V3-FF7139?style=flat-square&logo=firefox-browser)
![Python](https://img.shields.io/badge/Python-3.8+-3776AB?style=flat-square&logo=python)
![yt--dlp](https://img.shields.io/badge/Engine-yt--dlp-red?style=flat-square)
![FFmpeg](https://img.shields.io/badge/Muxer-FFmpeg-007808?style=flat-square&logo=ffmpeg)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

---

## 🚀 Почему именно SoundTube Grabber?

Большинство расширений браузера для скачивания либо режут качество до 720p, либо ломаются каждые две недели из-за изменений плеера YouTube, либо пытаются сшивать видео внутри вкладки через тяжеленный `ffmpeg.wasm`, пожирающий гигабайты памяти.

**SoundTube Grabber** использует архитектуру **WebExtension + Native Messaging Host**:
- ⚡ **Нативная производительность**: скачивание и склейка выполняются напрямую через `yt-dlp` и системный `FFmpeg` с параллельными потоками.
- 🎨 **Авто-теги и обложки**: скачиваемая музыка автоматически получает ID3-теги и квадратную обложку альбома в MP3/FLAC/M4A для автомобильных и мобильных плееров.
- ✂️ **SponsorBlock**: опциональный вырез интро, спонсорских вставок и болтовни из музыкальных клипов.
- 🖱️ **Контекстное меню**: клик правой кнопкой мыши по любой ссылке или превью на YouTube/SoundCloud -> мгновенное скачивание без открытия страницы.
- ⌨️ **Быстрая клавиша `Alt+Shift+D`**: скачивание текущего трека/видео одним нажатием.
- 📂 **Интеграция с Проводником**: история загрузок в попапе с кнопкой моментального перехода к файлу (`explorer.exe /select`).

---

## 📁 Структура проекта

```text
sound-tube-grabber/
├── companion/                 # Нативный хост для Windows (Python + yt-dlp)
│   ├── companion.py          # Основной скрипт Native Messaging
│   ├── companion.bat         # Запусковой файл для Firefox
│   ├── install_host.ps1      # Автоматическая регистрация в реестре Windows
│   ├── install_host.bat      # 1-клик установщик хоста
│   ├── uninstall_host.ps1    # Удаление регистрации хоста
│   └── requirements.txt      # Зависимости Python
├── extension/                 # WebExtension дополнение (Manifest V3)
│   ├── manifest.json         # Манифест дополнения для Firefox
│   ├── icons/                # Иконки расширения
│   ├── popup/                # Всплывающее окно плагина
│   │   ├── popup.html
│   │   ├── popup.css
│   │   └── popup.js
│   ├── options/              # Страница настроек
│   │   ├── options.html
│   │   ├── options.css
│   │   └── options.js
│   └── scripts/              # Скрипты интеграции
│       ├── background.js     # Фоновый воркер и мост к Companion
│       ├── content_youtube.js # Кнопка в плеере YouTube и Shorts
│       ├── content_youtube.css
│       ├── content_soundcloud.js # Кнопка в треках SoundCloud
│       └── content_soundcloud.css
└── docs/                      # Документация
    ├── ARCHITECTURE.md       # Подробное описание архитектуры и Data Flow
    ├── FIREFOX_SETUP.md      # Пошаговая инструкция установки в Firefox
    └── PROTOCOL.md           # Спецификация Native Messaging JSON IPC
```

---

## ⚡ Быстрый старт за 2 минуты

### 1. Требования
- Установленный **Python 3.8+** и **FFmpeg** в переменной `PATH`.

### 2. Регистрация Native Companion
Запустите файл:
```bat
companion\install_host.bat
```
*(Или выполните `powershell -ExecutionPolicy Bypass -File .\companion\install_host.ps1`)*.  
Скрипт сам проверит окружение, установит `yt-dlp` при необходимости и зарегистрирует Native Messaging Host в реестре Windows.

### 3. Подключение в Firefox
1. Перейдите по адресу: `about:debugging#/runtime/this-firefox`
2. Нажмите **«Загрузить временное дополнение...»**
3. Выберите файл `extension/manifest.json`.

Готово! Откройте любое видео на [YouTube](https://www.youtube.com) или трек на [SoundCloud](https://soundcloud.com) и качайте в один клик.

---

## 🛠 Настройки

Нажмите на иконку шестерёнки в расширении, чтобы открыть панель настроек:
- **Основной режим**: Только звук (по умолчанию) или Видео + Звук.
- **Форматы аудио**: MP3 (320k), FLAC, M4A, Opus, WAV.
- **Разрешение видео**: Лучшее (до 4K), 1080p Full HD, 720p HD.
- **Папка загрузок**: Раздельные пути для аудио и видео. По умолчанию аудио сохраняется в `~/Downloads/SoundTube`, а видео — в отдельную подпапку `~/Downloads/SoundTube Videos`. Обе папки можно изменить в настройках.
- **Тумблеры интерфейса**: включение/отключение кнопок на YouTube, SoundCloud и уведомлений Windows.

---

## 📖 Дополнительная документация

- [Архитектура и потоки данных](docs/ARCHITECTURE.md)
- [Пошаговая настройка в Firefox](docs/FIREFOX_SETUP.md)
- [Спецификация протокола сообщений](docs/PROTOCOL.md)

---

## 📄 Лицензия

Распространяется под лицензией MIT. Исходный код предназначен для личного использования.
