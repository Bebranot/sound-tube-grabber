// SoundTube Grabber - Background Script (Firefox MV3)
// Bridges WebExtension UI / Content Scripts with the Native Messaging Companion

const HOST_NAME = "sound_tube_companion";

const DEFAULT_SETTINGS = {
  mode: "audio",               // "audio" or "video"
  audioFormat: "mp3",          // "mp3", "m4a", "opus", "flac", "wav"
  audioQuality: "320",         // "320", "256", "192", "best"
  videoQuality: "best",        // "best", "1080p", "720p", "1440p", "4k"
  videoFormat: "mp4",          // "mp4", "mkv"
  downloadDir: "",             // custom path or empty for default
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
  lastChecked: null,
  error: null
};

const activeDownloads = new Map();
const pendingRequests = new Map(); // id -> { resolve, reject }

// Retrieve current settings
async function getSettings() {
  const data = await browser.storage.sync.get("settings");
  return Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
}

// Connect or reconnect to Native Messaging Host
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

    // Send immediate ping to verify connectivity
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

// Handle all incoming events from Python companion
function handleCompanionMessage(msg) {
  const type = msg.type;

  // Ping response
  if (type === "pong") {
    companionStatus = {
      connected: true,
      ytdlp_available: msg.ytdlp_available,
      ytdlp_version: msg.ytdlp_version,
      ffmpeg_available: msg.ffmpeg_available,
      default_download_dir: msg.default_download_dir,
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

  // Metadata result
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

  // Download lifecycle events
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

    // Show desktop notification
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

    // Cleanup active downloads list after 15 seconds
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

// Broadcast message to popups and content tabs
function broadcastMessage(message) {
  // Broadcast to extension runtime (popups)
  browser.runtime.sendMessage(message).catch(() => {});

  // Broadcast to content scripts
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

  const payload = {
    action: "download",
    download_id: downloadId,
    url: params.url,
    mode: params.mode || settings.mode,
    format: params.format || (params.mode === "video" ? settings.videoFormat : settings.audioFormat),
    audio_quality: params.audio_quality || settings.audioQuality,
    video_quality: params.video_quality || settings.videoQuality,
    download_dir: params.download_dir || settings.downloadDir
  };

  sendToCompanion(payload);
  return { success: true, download_id: downloadId };
}

// Internal runtime message handler
browser.runtime.onMessage.addListener((req, sender, sendResponse) => {
  const action = req.action;

  if (action === "PING") {
    // Return cached status and refresh ping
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
    return browser.storage.sync.set({ settings: req.settings }).then(() => {
      return { success: true };
    });
  }

  if (action === "START_DOWNLOAD") {
    return triggerDownload(req.params);
  }

  if (action === "GET_ACTIVE_DOWNLOADS") {
    return Promise.resolve(Array.from(activeDownloads.values()));
  }

  if (action === "GET_INFO") {
    return new Promise((resolve, reject) => {
      const reqId = "info_" + Math.random().toString(36).substring(2, 9);
      pendingRequests.set(reqId, { resolve, reject });
      try {
        sendToCompanion({ action: "get_info", url: req.url, id: reqId });
      } catch (err) {
        pendingRequests.delete(reqId);
        reject(err);
      }
    });
  }

  if (action === "OPEN_FOLDER") {
    getSettings().then((s) => {
      sendToCompanion({ action: "open_folder", path: req.path || s.downloadDir });
    });
    return Promise.resolve({ success: true });
  }

  if (action === "OPEN_LOG") {
    try {
      sendToCompanion({ action: "open_log" });
    } catch (e) {
      console.error("Open log failed:", e);
    }
    return Promise.resolve({ success: true });
  }

  if (action === "UPDATE_YTDLP") {
    sendToCompanion({ action: "update_ytdlp" });
    return Promise.resolve({ success: true });
  }

  return false;
});

// Initial boot connection test
connectCompanion();
