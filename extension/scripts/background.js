// SoundTube Grabber - Background Script (Firefox MV3)
// Bridges WebExtension UI / Content Scripts with the Native Messaging Companion

const HOST_NAME = "sound_tube_companion";

const DEFAULT_SETTINGS = {
  mode: "audio",               // "audio" or "video"
  audioFormat: "mp3",          // "mp3", "m4a", "opus", "flac", "wav"
  audioQuality: "320",         // "320", "256", "192", "best"
  videoQuality: "best",        // "best", "1080p", "720p", "1440p", "4k"
  videoFormat: "mp4",          // "mp4", "mkv"
  audioDownloadDir: "",        // custom audio path or empty for default (~/Downloads/SoundTube)
  videoDownloadDir: "",        // custom video path or empty for default (~/Downloads/SoundTube Videos)
  downloadDir: "",             // backward compatibility fallback
  embedThumbnail: true,        // in-file cover art
  embedMetadata: true,         // ID3 tags (artist, title, etc.)
  sponsorBlock: false,         // cut filler/sponsor segments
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
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });
  } else if (type === "download_complete") {
    const dl = activeDownloads.get(msg.download_id) || { id: msg.download_id };
    dl.status = "complete";
    dl.percent = 100;
    dl.title = msg.title;
    dl.filename = msg.filename;
    activeDownloads.set(msg.download_id, dl);
    broadcastMessage({ type: "DOWNLOAD_UPDATE", download: dl });

    // Save to download history
    saveToHistory(msg);

    getSettings().then((s) => {
      if (s.notifications) {
        browser.notifications.create({
          type: "basic",
          iconUrl: "icons/icon-96.png",
          title: "SoundTube: Загрузка завершена",
          message: `${msg.title || "Файл"}\nСохранено в ${msg.filename || "папку загрузок"}`
        });
      }
    });

    setTimeout(() => {
      activeDownloads.delete(msg.download_id);
      broadcastMessage({ type: "DOWNLOAD_REMOVED", download_id: msg.download_id });
    }, 15000);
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

// Dispatch download task
async function triggerDownload(params) {
  const settings = await getSettings();
  const downloadId = "dl_" + Math.random().toString(36).substring(2, 9);
  const mode = params.mode || settings.mode;

  let downloadDir = params.download_dir;
  if (!downloadDir) {
    if (mode === "video") {
      downloadDir = settings.videoDownloadDir || "";
    } else {
      downloadDir = settings.audioDownloadDir || settings.downloadDir || "";
    }
  }

  const payload = {
    action: "download",
    download_id: downloadId,
    url: params.url,
    mode: mode,
    format: params.format || (mode === "video" ? settings.videoFormat : settings.audioFormat),
    audio_quality: params.audio_quality || settings.audioQuality,
    video_quality: params.video_quality || settings.videoQuality,
    download_dir: downloadDir,
    embed_thumbnail: params.embed_thumbnail !== undefined ? params.embed_thumbnail : settings.embedThumbnail,
    embed_metadata: params.embed_metadata !== undefined ? params.embed_metadata : settings.embedMetadata,
    sponsorblock: params.sponsorblock !== undefined ? params.sponsorblock : settings.sponsorBlock,
    filename_template: params.filename_template || settings.filenameTemplate
  };

  sendToCompanion(payload);
  return { success: true, download_id: downloadId };
}

// Browser Context Menu Registration
function setupContextMenus() {
  try {
    browser.menus.removeAll().then(() => {
      browser.menus.create({
        id: "soundtube_dl_audio",
        title: "🎧 Скачать аудио (MP3/FLAC)",
        contexts: ["link", "page"],
        targetUrlPatterns: ["*://*.youtube.com/*", "*://*.soundcloud.com/*"]
      });

      browser.menus.create({
        id: "soundtube_dl_video",
        title: "🎬 Скачать видео (1080p/4K)",
        contexts: ["link", "page"],
        targetUrlPatterns: ["*://*.youtube.com/*"]
      });
    });

    browser.menus.onClicked.addListener((info, tab) => {
      const targetUrl = info.linkUrl || info.pageUrl || tab?.url;
      if (!targetUrl) return;

      if (info.menuItemId === "soundtube_dl_audio") {
        triggerDownload({ url: targetUrl, mode: "audio" });
      } else if (info.menuItemId === "soundtube_dl_video") {
        triggerDownload({ url: targetUrl, mode: "video" });
      }
    });
  } catch (e) {
    console.warn("Context menu setup skipped:", e);
  }
}

// Keyboard Shortcut Handler (Alt+Shift+D)
if (browser.commands) {
  browser.commands.onCommand.addListener(async (command) => {
    if (command === "quick_download") {
      const tabs = await browser.tabs.query({ active: true, currentWindow: true });
      if (tabs && tabs[0] && tabs[0].url) {
        const url = tabs[0].url;
        if (url.includes("youtube.com") || url.includes("soundcloud.com")) {
          triggerDownload({ url });
        }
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

  return false;
});

// Boot initialization
setupContextMenus();
connectCompanion();
