// SoundTube Grabber - Background Script (Firefox MV3)
// Bridges WebExtension UI / Content Scripts with the Native Messaging Companion

const HOST_NAME = "sound_tube_companion";

const DEFAULT_SETTINGS = {
  mode: "audio",               // "audio", "video" или "gif"
  audioFormat: "mp3",          // "mp3", "m4a", "opus", "flac", "wav"
  audioQuality: "320",         // "320", "256", "192", "best"
  videoQuality: "best",        // "best", "1080p", "720p", "1440p", "4k"
  videoFormat: "mp4",          // "mp4", "mkv"
  audioDownloadDir: "",        // пользовательская папка для аудио или пусто (~/Downloads/SoundTube)
  videoDownloadDir: "",        // пользовательская папка для видео или пусто (~/Downloads/SoundTube Videos)
  gifDownloadDir: "",          // пользовательская папка для GIF или пусто (~/Downloads/SoundTube GIFs)
  downloadDir: "",             // обратная совместимость
  embedThumbnail: true,        // обложка внутри файла
  embedMetadata: true,         // ID3-теги (исполнитель, название и т.д.)
  sponsorBlock: false,         // вырезать рекламные интеграции
  filenameTemplate: "%(title)s.%(ext)s",
  notifications: true,
  injectYouTube: true,
  injectSoundCloud: true
};

let companionPort = null;
let companionStatus = {
  connected: false,
  ytdlp_version: "unknown",
  ffmpeg_available: false,
  default_download_dir: "",
  default_audio_dir: "",
  default_video_dir: "",
  default_gif_dir: "",
  lastChecked: null,
  error: null
};

const activeDownloads = new Map();
const pendingRequests = new Map();

// Retrieve current settings
async function getSettings() {
  const data = await browser.storage.sync.get("settings");
  const s = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
  if (!s.audioDownloadDir && s.downloadDir) {
    s.audioDownloadDir = s.downloadDir;
  }
  return s;
}

// Connect to Native Messaging Host
function connectCompanion() {
  if (companionPort) {
    return companionPort;
  }

  try {
    companionPort = browser.runtime.connectNative(HOST_NAME);

    companionPort.onMessage.addListener((message) => {
      handleCompanionMessage(message);
    });

    companionPort.onDisconnect.addListener((p) => {
      const err = p.error ? p.error.message : browser.runtime.lastError?.message || "Port disconnected";
      console.warn("Companion port disconnected:", err);
      companionPort = null;
      companionStatus.connected = false;
      companionStatus.error = err;
      broadcastMessage({ type: "COMPANION_STATUS_CHANGED", status: companionStatus });
    });

    sendToCompanion({ action: "ping", id: "init_ping" });
    return companionPort;
  } catch (e) {
    console.error("Failed to connect to native companion:", e);
    companionPort = null;
    companionStatus.connected = false;
    companionStatus.error = e.message;
    return null;
  }
}

// Send framed command to companion
function sendToCompanion(payload) {
  const port = connectCompanion();
  if (!port) {
    throw new Error("Не удалось подключиться к SoundTube Companion. Проверьте установку через install_host.bat.");
  }
  port.postMessage(payload);
}

// Manage Recent Downloads History
async function saveToHistory(item) {
  try {
    const data = await browser.storage.local.get("downloadHistory");
    const history = data.downloadHistory || [];
    history.unshift({
      id: item.download_id,
      title: item.title,
      filename: item.filename,
      mode: item.mode,
      format: item.format,
      is_playlist: Boolean(item.is_playlist),
      timestamp: Date.now()
    });
    // Keep max 20 items
    if (history.length > 20) history.pop();
    await browser.storage.local.set({ downloadHistory: history });
    broadcastMessage({ type: "HISTORY_UPDATED", history });
  } catch (e) {
    console.error("Failed to save history:", e);
  }
}

// Handle incoming messages from Python companion
function handleCompanionMessage(msg) {
  const type = msg.type;

  if (type === "pong") {
    companionStatus = {
      connected: true,
      ytdlp_available: msg.ytdlp_available,
      ytdlp_version: msg.ytdlp_version,
      ffmpeg_available: msg.ffmpeg_available,
      default_download_dir: msg.default_download_dir,
      default_audio_dir: msg.default_audio_dir || msg.default_download_dir,
      default_video_dir: msg.default_video_dir || "",
      default_gif_dir: msg.default_gif_dir || "",
      lastChecked: Date.now(),
      error: null
    };
    broadcastMessage({ type: "COMPANION_STATUS_CHANGED", status: companionStatus });

    const pending = pendingRequests.get(msg.reply_to);
    if (pending) {
      pending.resolve(msg);
      pendingRequests.delete(msg.reply_to);
    }
    return;
  }

  if (type === "info_result") {
    const pending = pendingRequests.get(msg.reply_to);
    if (pending) {
      if (msg.success) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(msg.error || "Metadata extraction failed"));
      }
      pendingRequests.delete(msg.reply_to);
    }
    return;
  }

  if (type === "download_started") {
    activeDownloads.set(msg.download_id, {
      id: msg.download_id,
      url: msg.url,
      mode: msg.mode,
      format: msg.format,
      is_playlist: Boolean(msg.is_playlist),
      playlist_title: msg.playlist_title || "",
      status: "started",
      percent: 0,
      speed: "...",
      eta: "...",
      startTime: Date.now()
    });
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: activeDownloads.get(msg.download_id) });
  } else if (type === "progress") {
    const dl = activeDownloads.get(msg.download_id) || { id: msg.download_id };
    dl.status = msg.status;
    dl.percent = msg.percent;
    dl.speed = msg.speed || dl.speed;
    dl.eta = msg.eta || dl.eta;
    if (msg.is_playlist) {
      dl.is_playlist = true;
      dl.playlist_title = msg.playlist_title || dl.playlist_title;
      dl.playlist_index = msg.playlist_index;
      dl.playlist_count = msg.playlist_count;
      dl.item_title = msg.item_title;
    }
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });
  } else if (type === "download_complete") {
    const dl = activeDownloads.get(msg.download_id) || { id: msg.download_id };
    dl.status = "complete";
    dl.percent = 100;
    dl.title = msg.title;
    dl.filename = msg.filename;
    dl.is_playlist = Boolean(msg.is_playlist);
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });

    // Save to download history
    saveToHistory(msg);

    getSettings().then((s) => {
      if (s.notifications) {
        const notifTitle = msg.is_playlist
          ? "SoundTube: Плейлист загружен"
          : "SoundTube: Загрузка завершена";
        const notifMsg = msg.is_playlist
          ? `Плейлист «${msg.title || "Альбом"}» сохранен в:\n${msg.filename || msg.target_dir}`
          : `${msg.title || "Файл"}\nСохранено в ${msg.filename || "папку загрузок"}`;

        browser.notifications.create({
          type: "basic",
          iconUrl: "icons/icon-96.png",
          title: notifTitle,
          message: notifMsg
        });
      }
    });

    setTimeout(() => {
      activeDownloads.delete(msg.download_id);
      broadcastMessage({ type: "DOWNLOAD_REMOVED", download_id: msg.download_id });
    }, 15000);
  } else if (type === "download_cancelled") {
    const dl = activeDownloads.get(msg.download_id) || { id: msg.download_id };
    dl.status = "cancelled";
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });

    getSettings().then((s) => {
      if (s.notifications) {
        browser.notifications.create({
          type: "basic",
          iconUrl: "icons/icon-96.png",
          title: "SoundTube: Загрузка отменена",
          message: `Скачивание ${msg.title || "файла"} было отменено.`
        });
      }
    });

    setTimeout(() => {
      activeDownloads.delete(msg.download_id);
      broadcastMessage({ type: "DOWNLOAD_REMOVED", download_id: msg.download_id });
    }, 2500);
  } else if (type === "download_error") {
    const dl = activeDownloads.get(msg.download_id) || { id: msg.download_id };
    dl.status = "error";
    dl.error = msg.error;
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });

    getSettings().then((s) => {
      if (s.notifications) {
        browser.notifications.create({
          type: "basic",
          iconUrl: "icons/icon-96.png",
          title: "SoundTube: Ошибка загрузки",
          message: `Ошибка: ${msg.error || "Неизвестный сбой"}`
        });
      }
    });
  } else if (type === "update_result") {
    broadcastMessage({ type: "YTDLP_UPDATED", result: msg });
  } else if (type === "fix_library_result") {
    const pending = pendingRequests.get(msg.reply_to);
    if (pending) {
      pending.resolve(msg);
      pendingRequests.delete(msg.reply_to);
    }
  }
}

function broadcastMessage(message) {
  browser.runtime.sendMessage(message).catch(() => {});
  browser.tabs.query({}).then((tabs) => {
    for (const tab of tabs) {
      if (tab.id) {
        browser.tabs.sendMessage(tab.id, message).catch(() => {});
      }
    }
  });
}

// Проверка, что URL использует http:// или https:// (исключаем blob:, data: и т.п.)
function isHttpUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

// Отправка задачи загрузки в companion
async function triggerDownload(params) {
  const settings = await getSettings();
  const downloadId = "dl_" + Math.random().toString(36).substring(2, 9);
  const mode = params.mode || settings.mode;

  let downloadDir = params.download_dir;
  if (!downloadDir) {
    if (mode === "video") {
      downloadDir = settings.videoDownloadDir || "";
    } else if (mode === "gif") {
      downloadDir = settings.gifDownloadDir || "";
    } else if (mode === "direct") {
      downloadDir = "";
    } else {
      downloadDir = settings.audioDownloadDir || settings.downloadDir || "";
    }
  }

  let defaultFormat = settings.audioFormat;
  if (mode === "video") {
    defaultFormat = settings.videoFormat;
  } else if (mode === "gif") {
    defaultFormat = "gif";
  } else if (mode === "direct") {
    defaultFormat = "";
  }

  const payload = {
    action: "download",
    download_id: downloadId,
    url: params.url,
    mode: mode,
    format: params.format || defaultFormat,
    audio_quality: params.audio_quality || settings.audioQuality,
    video_quality: params.video_quality || settings.videoQuality,
    download_dir: downloadDir,
    referer: params.referer || "",
    user_agent: params.user_agent || (typeof navigator !== "undefined" ? navigator.userAgent : ""),
    embed_thumbnail: params.embed_thumbnail !== undefined ? params.embed_thumbnail : settings.embedThumbnail,
    embed_metadata: params.embed_metadata !== undefined ? params.embed_metadata : settings.embedMetadata,
    sponsorblock: params.sponsorblock !== undefined ? params.sponsorblock : settings.sponsorBlock,
    filename_template: params.filename_template || settings.filenameTemplate,
    is_playlist: params.is_playlist !== undefined ? Boolean(params.is_playlist) : undefined,
    playlist_title: params.playlist_title || "",
    playlist_items_count: params.playlist_items_count
  };

  sendToCompanion(payload);
  return { success: true, download_id: downloadId };
}

// Регистрация контекстного меню браузера (ПКМ на любых сайтах)
function setupContextMenus() {
  try {
    browser.menus.removeAll().then(() => {
      browser.menus.create({
        id: "soundtube_dl_video",
        title: "🎬 Скачать видео",
        contexts: ["video", "link", "page"]
      });

      browser.menus.create({
        id: "soundtube_dl_audio",
        title: "🎧 Скачать аудио",
        contexts: ["audio", "link", "page"]
      });

      browser.menus.create({
        id: "soundtube_dl_gif",
        title: "🎞️ Скачать как GIF",
        contexts: ["image", "video", "link"]
      });

      browser.menus.create({
        id: "soundtube_dl_direct",
        title: "💾 Скачать файл напрямую",
        contexts: ["image", "video", "audio", "link"]
      });

      browser.menus.create({
        id: "soundtube_dl_playlist_audio",
        title: "📑 Скачать весь плейлист (Аудио)",
        contexts: ["link", "page"],
        targetUrlPatterns: ["*://*.youtube.com/*", "*://*.soundcloud.com/*"]
      });

      browser.menus.create({
        id: "soundtube_dl_playlist_video",
        title: "📑 Скачать весь плейлист (Видео)",
        contexts: ["link", "page"],
        targetUrlPatterns: ["*://*.youtube.com/*"]
      });
    });

    browser.menus.onClicked.addListener((info, tab) => {
      // Никогда не передаём blob:/data: URL в companion — откатываемся к ссылке или странице
      const fallbackUrl = [info.linkUrl, info.pageUrl, tab?.url].find(isHttpUrl) || "";
      const referer = info.pageUrl || tab?.url || "";
      let targetUrl = "";

      if (info.menuItemId === "soundtube_dl_gif" || info.menuItemId === "soundtube_dl_direct") {
        if (info.mediaType === "image" || info.mediaType === "video" || info.mediaType === "audio") {
          targetUrl = isHttpUrl(info.srcUrl) ? info.srcUrl : fallbackUrl;
        } else {
          targetUrl = [info.linkUrl, info.srcUrl, info.pageUrl, tab?.url].find(isHttpUrl) || "";
        }
      } else {
        targetUrl = [info.linkUrl, info.srcUrl, info.pageUrl, tab?.url].find(isHttpUrl) || "";
      }

      if (!targetUrl) return;

      if (info.menuItemId === "soundtube_dl_audio") {
        triggerDownload({ url: targetUrl, mode: "audio", referer, is_playlist: false });
      } else if (info.menuItemId === "soundtube_dl_video") {
        triggerDownload({ url: targetUrl, mode: "video", referer, is_playlist: false });
      } else if (info.menuItemId === "soundtube_dl_gif") {
        triggerDownload({ url: targetUrl, mode: "gif", referer, is_playlist: false });
      } else if (info.menuItemId === "soundtube_dl_direct") {
        triggerDownload({ url: targetUrl, mode: "direct", referer, is_playlist: false });
      } else if (info.menuItemId === "soundtube_dl_playlist_audio") {
        triggerDownload({ url: targetUrl, mode: "audio", referer, is_playlist: true });
      } else if (info.menuItemId === "soundtube_dl_playlist_video") {
        triggerDownload({ url: targetUrl, mode: "video", referer, is_playlist: true });
      }
    });
  } catch (e) {
    console.warn("Context menu setup skipped:", e);
  }
}

// Обработчик горячей клавиши (Alt+Shift+D) для любого http(s) URL
if (browser.commands) {
  browser.commands.onCommand.addListener(async (command) => {
    if (command === "quick_download") {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && isHttpUrl(tabs[0].url)) {
        triggerDownload({ url: tabs[0].url, referer: tabs[0].url });
      }
    }
  });
}

// Internal message router
browser.runtime.onMessage.addListener((req, sender, sendResponse) => {
  const action = req.action;

  if (action === "PING") {
    try {
      sendToCompanion({ action: "ping" });
    } catch (e) {
      companionStatus.connected = false;
      companionStatus.error = e.message;
    }
    return Promise.resolve(companionStatus);
  }

  if (action === "GET_SETTINGS") {
    return getSettings();
  }

  if (action === "SAVE_SETTINGS") {
    return browser.storage.sync.set({ settings: req.settings }).then(() => ({ success: true }));
  }

  if (action === "START_DOWNLOAD") {
    return triggerDownload(req.params);
  }

  if (action === "CANCEL_DOWNLOAD") {
    const downloadId = req.download_id;
    if (downloadId) {
      const dl = activeDownloads.get(downloadId);
      if (dl) {
        dl.status = "cancelled";
        broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });
      }
      try {
        sendToCompanion({ action: "cancel_download", download_id: downloadId });
      } catch (e) {
        console.warn("Could not send cancel to companion:", e);
      }
      setTimeout(() => {
        activeDownloads.delete(downloadId);
        broadcastMessage({ type: "DOWNLOAD_REMOVED", download_id: downloadId });
      }, 2500);
    }
    return Promise.resolve({ success: true });
  }

  if (action === "CANCEL_ALL_DOWNLOADS") {
    for (const [id, dl] of activeDownloads.entries()) {
      dl.status = "cancelled";
      broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });
      try {
        sendToCompanion({ action: "cancel_download", download_id: id });
      } catch (e) {}
    }
    setTimeout(() => {
      activeDownloads.clear();
      broadcastMessage({ type: "DOWNLOADS_CLEARED" });
    }, 2500);
    return Promise.resolve({ success: true });
  }

  if (action === "GET_ACTIVE_DOWNLOADS") {
    return Promise.resolve(Array.from(activeDownloads.values()));
  }

  if (action === "GET_HISTORY") {
    return browser.storage.local.get("downloadHistory").then((d) => d.downloadHistory || []);
  }

  if (action === "CLEAR_HISTORY") {
    return browser.storage.local.remove("downloadHistory").then(() => ({ success: true }));
  }

  if (action === "SHOW_IN_FOLDER") {
    sendToCompanion({ action: "show_in_folder", file_path: req.filePath });
    return Promise.resolve({ success: true });
  }

  if (action === "OPEN_FOLDER") {
    getSettings().then((s) => {
      const mode = req.mode || s.mode;
      const defaultDir = mode === "video"
        ? s.videoDownloadDir
        : mode === "gif"
          ? s.gifDownloadDir
          : mode === "direct"
            ? ""
            : (s.audioDownloadDir || s.downloadDir);
      sendToCompanion({
        action: "open_folder",
        path: req.path || defaultDir || "",
        mode: mode
      });
    });
    return Promise.resolve({ success: true });
  }

  if (action === "OPEN_LOG") {
    try {
      sendToCompanion({ action: "open_log" });
    } catch (e) {}
    return Promise.resolve({ success: true });
  }

  if (action === "UPDATE_YTDLP") {
    sendToCompanion({ action: "update_ytdlp" });
    return Promise.resolve({ success: true });
  }

  if (action === "FIX_LIBRARY") {
    return new Promise((resolve) => {
      const reqId = "fix_lib_" + Date.now();
      pendingRequests.set(reqId, { resolve, reject: resolve });
      getSettings().then((s) => {
        sendToCompanion({
          action: "fix_library",
          id: reqId,
          path: req.path || s.audioDownloadDir || s.downloadDir || ""
        });
      }).catch((err) => {
        pendingRequests.delete(reqId);
        resolve({ success: false, message: err.message });
      });
      setTimeout(() => {
        if (pendingRequests.has(reqId)) {
          pendingRequests.delete(reqId);
          resolve({ success: true, message: "Фоновая обработка запущена..." });
        }
      }, 60000);
    });
  }

  return false;
});

// Boot initialization
setupContextMenus();
connectCompanion();
