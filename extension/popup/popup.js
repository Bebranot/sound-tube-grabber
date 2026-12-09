// SoundTube Grabber - Popup Controller

document.addEventListener("DOMContentLoaded", async () => {
  let currentTab = null;
  let currentMode = "audio";
  let userSettings = {};

  const companionCard = document.getElementById("companion-status-card");
  const companionText = document.getElementById("companion-status-text");
  const recheckBtn = document.getElementById("recheck-companion-btn");
  const optionsBtn = document.getElementById("open-options-btn");
  const openLogBtn = document.getElementById("open-log-btn");

  const mediaCard = document.getElementById("media-card");
  const noMediaCard = document.getElementById("no-media-placeholder");
  const mediaThumb = document.getElementById("media-thumb");
  const mediaBadge = document.getElementById("media-platform-badge");
  const mediaTitle = document.getElementById("media-title");
  const mediaChannel = document.getElementById("media-channel");
  const mediaPlaylistBadge = document.getElementById("media-playlist-badge");
  const playlistToggleCard = document.getElementById("playlist-toggle-card");
  const playlistModeCheckbox = document.getElementById("playlist-mode-checkbox");
  const playlistToggleSub = document.getElementById("playlist-toggle-sub");
  const manualUrlInput = document.getElementById("manual-url-input");

  let detectedPlaylist = null;

  const tabAudio = document.getElementById("tab-audio");
  const tabVideo = document.getElementById("tab-video");
  const tabGif = document.getElementById("tab-gif");
  const audioControls = document.getElementById("audio-controls");
  const videoControls = document.getElementById("video-controls");
  const gifControls = document.getElementById("gif-controls");
  const audioFormatSelect = document.getElementById("audio-format-select");
  const videoQualitySelect = document.getElementById("video-quality-select");

  const detectedMediaSection = document.getElementById("detected-media-section");
  const detectedMediaList = document.getElementById("detected-media-list");
  const detectedMediaCount = document.getElementById("detected-media-count");

  const downloadBtn = document.getElementById("download-action-btn");
  const downloadBtnText = document.getElementById("download-btn-text");
  const downloadsList = document.getElementById("downloads-list");
  const emptyDownloadsHint = document.getElementById("empty-downloads-hint");
  const openFolderBtn = document.getElementById("open-folder-btn");
  const cancelAllBtn = document.getElementById("cancel-all-btn");

  const historyList = document.getElementById("history-list");
  const emptyHistoryHint = document.getElementById("empty-history-hint");
  const clearHistoryBtn = document.getElementById("clear-history-btn");

  // Load user settings
  try {
    userSettings = await browser.runtime.sendMessage({ action: "GET_SETTINGS" });
    if (userSettings) {
      currentMode = userSettings.mode || "audio";
      if (userSettings.audioFormat) audioFormatSelect.value = userSettings.audioFormat;
      if (userSettings.videoQuality) videoQualitySelect.value = userSettings.videoQuality;
      setMode(currentMode);
    }
  } catch (e) {
    console.warn("Could not read settings:", e);
  }

  // Render Companion Status in UI
  function renderCompanionStatus(status) {
    if (status && status.connected) {
      companionCard.className = "status-card connected";
      companionText.textContent = `Companion: OK (yt-dlp v${status.ytdlp_version})`;
    } else {
      companionCard.className = "status-card disconnected";
      companionText.textContent = "Companion не найден. Запустите install_host.bat";
    }
  }

  // Check Companion Status
  async function checkCompanion() {
    companionText.textContent = "Связь с Companion...";
    try {
      const status = await browser.runtime.sendMessage({ action: "PING" });
      renderCompanionStatus(status);
    } catch (err) {
      companionCard.className = "status-card disconnected";
      companionText.textContent = "Ошибка связи с Native Companion";
    }
  }

  recheckBtn.addEventListener("click", checkCompanion);
  checkCompanion();

  // Переключение режимов и обновление текста кнопки
  function updateDownloadButtonText() {
    const isPl = Boolean(playlistModeCheckbox && playlistModeCheckbox.checked);
    const isJam = Boolean(detectedPlaylist && detectedPlaylist.isJam);
    const prefix = isJam ? "Скачать весь джем" : "Скачать весь плейлист";
    if (currentMode === "audio") {
      const fmt = audioFormatSelect.options[audioFormatSelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = isPl ? `${prefix} (${fmt})` : `Скачать звук (${fmt})`;
    } else if (currentMode === "gif") {
      downloadBtnText.textContent = "Скачать как GIF";
    } else {
      const qual = videoQualitySelect.options[videoQualitySelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = isPl ? `${prefix} (${qual})` : `Скачать видео (${qual})`;
    }
  }

  function setMode(mode) {
    currentMode = (mode === "video" || mode === "gif") ? mode : "audio";
    tabAudio.classList.toggle("active", currentMode === "audio");
    tabVideo.classList.toggle("active", currentMode === "video");
    if (tabGif) tabGif.classList.toggle("active", currentMode === "gif");

    audioControls.classList.toggle("hidden", currentMode !== "audio");
    videoControls.classList.toggle("hidden", currentMode !== "video");
    if (gifControls) gifControls.classList.toggle("hidden", currentMode !== "gif");

    updateDownloadButtonText();
  }

  tabAudio.addEventListener("click", () => setMode("audio"));
  tabVideo.addEventListener("click", () => setMode("video"));
  if (tabGif) tabGif.addEventListener("click", () => setMode("gif"));

  audioFormatSelect.addEventListener("change", updateDownloadButtonText);
  videoQualitySelect.addEventListener("change", updateDownloadButtonText);

  if (playlistModeCheckbox) {
    playlistModeCheckbox.addEventListener("change", updateDownloadButtonText);
  }

  // Опрос активной вкладки и сканирование медиа на странице
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs.length > 0) {
      currentTab = tabs[0];
      inspectActiveTab(currentTab);
      scanActiveTabMedia(currentTab);
    }
  } catch (e) {
    console.error("Tab query failed:", e);
  }

  function isHttpUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }

  function getDownloadDirForMode(mode) {
    if (mode === "video") return userSettings.videoDownloadDir || "";
    if (mode === "gif") return userSettings.gifDownloadDir || "";
    if (mode === "direct") return "";
    return userSettings.audioDownloadDir || userSettings.downloadDir || "";
  }

  function detectPlatform(rawUrl) {
    let host = "";
    try {
      host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
    } catch {
      return { badge: "WEB", name: "Веб-страница", color: "#48485a", host: "" };
    }

    const match = (domains) => domains.some((d) => host === d || host.endsWith("." + d));
    if (match(["youtube.com", "youtu.be"])) return { badge: "YT", name: "YouTube", color: "#ff0000", host };
    if (match(["soundcloud.com"])) return { badge: "SC", name: "SoundCloud", color: "#ff5500", host };
    if (match(["vk.com", "vkvideo.ru"])) return { badge: "VK", name: "VK", color: "#0077ff", host };
    if (match(["rutube.ru"])) return { badge: "RT", name: "Rutube", color: "#00a8e8", host };
    if (match(["tiktok.com"])) return { badge: "TT", name: "TikTok", color: "#fe2c55", host };
    if (match(["reddit.com", "redd.it"])) return { badge: "RD", name: "Reddit", color: "#ff4500", host };
    if (match(["x.com", "twitter.com"])) return { badge: "X", name: "X / Twitter", color: "#1da1f2", host };
    if (match(["instagram.com"])) return { badge: "IG", name: "Instagram", color: "#e1306c", host };
    if (match(["twitch.tv"])) return { badge: "TW", name: "Twitch", color: "#9146ff", host };
    if (match(["coub.com"])) return { badge: "CB", name: "Coub", color: "#2b59ff", host };
    if (match(["t.me", "web.telegram.org"])) return { badge: "TG", name: "Telegram", color: "#2aabee", host };
    if (match(["imgur.com"])) return { badge: "IMG", name: "Imgur", color: "#1bb76e", host };
    if (match(["pinterest.com", "pin.it"])) return { badge: "IMG", name: "Pinterest", color: "#e60023", host };
    if (match(["tenor.com"])) return { badge: "GIF", name: "Tenor", color: "#7b2cbf", host };
    if (match(["giphy.com"])) return { badge: "GIF", name: "Giphy", color: "#7b2cbf", host };

    return { badge: "WEB", name: host || "Веб-страница", color: "#48485a", host };
  }

  function cleanUrl(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.hostname.includes("youtube.com") && u.pathname === "/watch") {
        const v = u.searchParams.get("v");
        if (v) return `https://www.youtube.com/watch?v=${v}`;
      }
      return rawUrl;
    } catch {
      return rawUrl;
    }
  }

  function inspectActiveTab(tab) {
    const url = tab.url || "";
    detectedPlaylist = null;

    if (url.includes("youtube.com/playlist")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      const title = tab.title.replace(" - YouTube", "").trim();
      mediaTitle.textContent = title;
      mediaTitle.title = title;
      mediaChannel.textContent = "YouTube • Плейлист";
      mediaBadge.textContent = "YT";
      mediaBadge.style.backgroundColor = "#ff0000";
      mediaThumb.src = "../icons/icon-96.png";

      mediaPlaylistBadge.classList.remove("hidden");
      playlistToggleCard.classList.remove("hidden");
      playlistModeCheckbox.checked = true;
      playlistModeCheckbox.disabled = true;
      playlistToggleSub.textContent = "Страница плейлиста YouTube — будет скачана вся подборка в подпапку";

      detectedPlaylist = { isPlaylist: true, isPurePlaylist: true, title: title, url: url };

    } else if (url.includes("youtube.com/watch") || url.includes("youtube.com/shorts") || url.includes("youtu.be/")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      const title = (tab.title || "").replace(" - YouTube", "").trim() || "YouTube";
      mediaTitle.textContent = title;
      mediaTitle.title = title;
      mediaChannel.textContent = "YouTube";
      mediaBadge.textContent = "YT";
      mediaBadge.style.backgroundColor = "#ff0000";

      let videoId = null;
      let listId = null;
      try {
        const u = new URL(url);
        if (u.hostname.includes("youtu.be")) {
          videoId = u.pathname.split("/").filter(Boolean)[0] || null;
          listId = u.searchParams.get("list");
        } else if (u.pathname === "/watch") {
          videoId = u.searchParams.get("v");
          listId = u.searchParams.get("list");
        } else if (u.pathname.startsWith("/shorts/")) {
          videoId = u.pathname.split("/")[2];
        }
      } catch {}

      mediaThumb.onerror = () => { mediaThumb.src = "../icons/icon-96.png"; };
      mediaThumb.src = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : "../icons/icon-96.png";

      if (listId) {
        const isJam = listId.startsWith("RD") || listId.startsWith("UL") || /джем|jam|микс|mix/i.test(title);
        mediaPlaylistBadge.classList.remove("hidden");
        mediaPlaylistBadge.textContent = isJam ? "🔥 Джем" : "📑 Плейлист";
        playlistToggleCard.classList.remove("hidden");
        playlistModeCheckbox.checked = false;
        playlistModeCheckbox.disabled = false;
        const toggleTitle = document.getElementById("playlist-toggle-title");
        if (toggleTitle) {
          toggleTitle.textContent = isJam ? "🔥 Скачать весь джем" : "📑 Скачать весь плейлист";
        }
        playlistToggleSub.textContent = isJam
          ? "Обнаружен джем (Mix). Отметьте, чтобы скачать все треки джема в подпапку"
          : "Видео находится в плейлисте. Отметьте, чтобы скачать все треки в подпапку";
        detectedPlaylist = { isPlaylist: true, isPurePlaylist: false, isJam: isJam, title: title, url: url, listId: listId };

        // Fetch exact Jam/Playlist title from DOM in the active tab
        if (tab.id) {
          browser.tabs.sendMessage(tab.id, { action: "GET_PAGE_INFO" }).then((res) => {
            if (res && res.playlistTitle) {
              detectedPlaylist.title = res.playlistTitle;
              if (res.isJam) {
                detectedPlaylist.isJam = true;
                mediaPlaylistBadge.textContent = "🔥 Джем";
                if (toggleTitle) toggleTitle.textContent = "🔥 Скачать весь джем";
                playlistToggleSub.textContent = `Джем: «${res.playlistTitle}». Скачать все треки в подпапку`;
              }
              updateDownloadButtonText();
            }
          }).catch(() => {});
        }
      } else {
        mediaPlaylistBadge.classList.add("hidden");
        playlistToggleCard.classList.add("hidden");
        playlistModeCheckbox.checked = false;
        playlistModeCheckbox.disabled = false;
      }

    } else if (url.includes("soundcloud.com/")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      const isSet = url.includes("/sets/");
      const title = tab.title.replace("Stream ", "").replace(" | Listen online for free on SoundCloud", "").trim();
      mediaTitle.textContent = title;
      mediaTitle.title = title;
      mediaChannel.textContent = isSet ? "SoundCloud • Альбом / Плейлист" : "SoundCloud";
      mediaBadge.textContent = "SC";
      mediaBadge.style.backgroundColor = "#ff5500";
      mediaThumb.src = "../icons/icon-96.png";

      if (isSet) {
        mediaPlaylistBadge.classList.remove("hidden");
        playlistToggleCard.classList.remove("hidden");
        playlistModeCheckbox.checked = true;
        playlistModeCheckbox.disabled = true;
        playlistToggleSub.textContent = "Плейлист SoundCloud — треки будут сохранены в подпапку";
        detectedPlaylist = { isPlaylist: true, isPurePlaylist: true, title: title, url: url };
      } else {
        mediaPlaylistBadge.classList.add("hidden");
        playlistToggleCard.classList.add("hidden");
        playlistModeCheckbox.checked = false;
        playlistModeCheckbox.disabled = false;
      }
    } else if (isHttpUrl(url)) {
      const platform = detectPlatform(url);
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      const title = (tab.title || "").trim() || platform.name;
      mediaTitle.textContent = title;
      mediaTitle.title = title;
      mediaChannel.textContent = platform.name === platform.host ? platform.host : `${platform.name} • ${platform.host}`;
      mediaBadge.textContent = platform.badge;
      mediaBadge.style.backgroundColor = platform.color;
      mediaThumb.onerror = () => { mediaThumb.src = "../icons/icon-96.png"; };
      mediaThumb.src = (tab.favIconUrl && /^(https?:|data:image\/)/i.test(tab.favIconUrl))
        ? tab.favIconUrl
        : "../icons/icon-96.png";

      mediaPlaylistBadge.classList.add("hidden");
      playlistToggleCard.classList.add("hidden");
      playlistModeCheckbox.checked = false;
      playlistModeCheckbox.disabled = false;
    } else {
      mediaCard.classList.add("hidden");
      noMediaCard.classList.remove("hidden");
      playlistToggleCard.classList.add("hidden");
      playlistModeCheckbox.checked = false;
      playlistModeCheckbox.disabled = false;
    }

    updateDownloadButtonText();
  }

  manualUrlInput.addEventListener("input", () => {
    const val = manualUrlInput.value.trim();
    if (val.includes("list=") || val.includes("/sets/")) {
      const isJam = val.includes("list=RD") || val.includes("list=UL");
      playlistToggleCard.classList.remove("hidden");
      playlistModeCheckbox.disabled = false;
      playlistModeCheckbox.checked = true;
      const toggleTitle = document.getElementById("playlist-toggle-title");
      if (toggleTitle) {
        toggleTitle.textContent = isJam ? "🔥 Скачать весь джем" : "📑 Скачать весь плейлист";
      }
      playlistToggleSub.textContent = isJam
        ? "Обнаружена ссылка на джем — все треки будут скачаны в подпапку"
        : "Обнаружена ссылка на плейлист — загрузка будет в подпапку";
      detectedPlaylist = { isPlaylist: true, isJam: isJam, url: val };
    } else if (!currentTab || (!currentTab.url?.includes("list=") && !currentTab.url?.includes("/sets/"))) {
      playlistToggleCard.classList.add("hidden");
      playlistModeCheckbox.checked = false;
      playlistModeCheckbox.disabled = false;
      detectedPlaylist = null;
    }
    updateDownloadButtonText();
  });

  // Сканер медиа на активной странице (выполняется в контексте страницы)
  function scanPageMedia() {
    const MAX_ITEMS = 20;
    const results = [];
    const seen = new Set();

    const isHttp = (u) => typeof u === "string" && /^https?:\/\//i.test(u);
    const filenameFromUrl = (raw) => {
      try {
        const pathname = new URL(raw).pathname;
        const part = pathname.split("/").filter(Boolean).pop() || "";
        return decodeURIComponent(part).slice(0, 60);
      } catch {
        return "";
      }
    };

    const addItem = (item) => {
      if (results.length >= MAX_ITEMS) return;
      if (!item || !isHttp(item.url)) return;
      const key = `${item.type}:${item.url}`;
      if (seen.has(key)) return;
      seen.add(key);
      results.push(item);
    };

    // 1. Видео (<video> и <video><source>)
    document.querySelectorAll("video").forEach((video) => {
      if (results.length >= MAX_ITEMS) return;
      const poster = isHttp(video.poster) ? video.poster : "";
      const candidates = [video.currentSrc, video.src];
      video.querySelectorAll("source").forEach((s) => candidates.push(s.src));

      for (const raw of candidates) {
        if (!raw) continue;
        if (raw.startsWith("blob:")) {
          addItem({
            type: "video",
            url: location.href,
            isBlob: true,
            label: "Видео со страницы (yt-dlp)",
            thumb: poster
          });
          break;
        } else if (isHttp(raw)) {
          addItem({
            type: "video",
            url: raw,
            isBlob: false,
            label: video.getAttribute("title") || filenameFromUrl(raw) || "Видео",
            thumb: poster
          });
          break;
        }
      }
    });

    // 2. Анимации и GIF (<img> и <picture><source>)
    const gifCdnHosts = [
      "tenor.com", "giphy.com", "imgur.com",
      "vk.com", "vk.me", "userapi.com",
      "telegram.org", "t.me", "cdn-telegram.org", "telesco.pe"
    ];
    const isAnimatedCandidate = (rawUrl) => {
      if (!isHttp(rawUrl)) return false;
      try {
        const u = new URL(rawUrl);
        const path = u.pathname.toLowerCase();
        if (path.endsWith(".gif") || path.endsWith(".webp")) return true;
        const host = u.hostname.toLowerCase();
        return gifCdnHosts.some((d) => host === d || host.endsWith("." + d));
      } catch {
        return false;
      }
    };

    document.querySelectorAll("img").forEach((img) => {
      if (results.length >= MAX_ITEMS) return;
      // Пропускаем мелкие иконки/трекеры
      if (img.naturalWidth > 0 && img.naturalWidth < 32 && img.naturalHeight > 0 && img.naturalHeight < 32) {
        return;
      }
      const src = img.currentSrc || img.src || "";
      if (isAnimatedCandidate(src)) {
        addItem({
          type: "gif",
          url: src,
          isBlob: false,
          label: (img.alt || "").trim() || filenameFromUrl(src) || "GIF / Анимация",
          thumb: src
        });
      }
    });

    document.querySelectorAll("picture source").forEach((source) => {
      if (results.length >= MAX_ITEMS) return;
      const srcset = (source.srcset || "").split(",")[0].trim().split(" ")[0];
      if (isAnimatedCandidate(srcset)) {
        addItem({
          type: "gif",
          url: srcset,
          isBlob: false,
          label: filenameFromUrl(srcset) || "GIF / WebP",
          thumb: srcset
        });
      }
    });

    // 3. Аудио (<audio>)
    document.querySelectorAll("audio").forEach((audio) => {
      if (results.length >= MAX_ITEMS) return;
      const candidates = [audio.currentSrc, audio.src];
      audio.querySelectorAll("source").forEach((s) => candidates.push(s.src));
      for (const raw of candidates) {
        if (isHttp(raw)) {
          addItem({
            type: "audio",
            url: raw,
            isBlob: false,
            label: audio.getAttribute("title") || filenameFromUrl(raw) || "Аудиодорожка",
            thumb: ""
          });
          break;
        }
      }
    });

    // 4. Meta-теги (og:video, twitter:player:stream)
    const metaSelectors = [
      'meta[property="og:video"]',
      'meta[property="og:video:url"]',
      'meta[property="og:video:secure_url"]',
      'meta[name="twitter:player:stream"]',
      'meta[property="twitter:player:stream"]'
    ];
    document.querySelectorAll(metaSelectors.join(",")).forEach((meta) => {
      if (results.length >= MAX_ITEMS) return;
      const content = meta.getAttribute("content") || "";
      if (isHttp(content)) {
        addItem({
          type: "video",
          url: content,
          isBlob: false,
          label: "Видео (meta-тег)",
          thumb: ""
        });
      }
    });

    return results;
  }

  async function scanActiveTabMedia(tab) {
    if (!detectedMediaSection || !detectedMediaList) return;
    if (!tab || !tab.id || !isHttpUrl(tab.url || "")) {
      detectedMediaSection.classList.add("hidden");
      return;
    }
    if (!browser.scripting || typeof browser.scripting.executeScript !== "function") {
      detectedMediaSection.classList.add("hidden");
      return;
    }

    try {
      const results = await browser.scripting.executeScript({
        target: { tabId: tab.id },
        func: scanPageMedia
      });
      const items = (results && results[0] && Array.isArray(results[0].result)) ? results[0].result : [];
      renderDetectedMedia(items);
    } catch {
      // Игнорируем защищённые страницы (about:, moz-extension:, CSP/ограничения)
      detectedMediaSection.classList.add("hidden");
    }
  }

  function triggerQuickMediaDownload(item, mode, btn) {
    const originalText = btn.textContent;
    btn.disabled = true;
    btn.textContent = "✓";

    browser.runtime.sendMessage({
      action: "START_DOWNLOAD",
      params: {
        url: item.url,
        is_playlist: false,
        playlist_title: "",
        mode: mode,
        format: mode === "audio"
          ? audioFormatSelect.value
          : (mode === "gif" ? "gif" : (userSettings.videoFormat || "mp4")),
        audio_quality: userSettings.audioQuality || "320",
        video_quality: videoQualitySelect.value,
        download_dir: getDownloadDirForMode(mode),
        referer: currentTab?.url || ""
      }
    }).catch(() => {}).finally(() => {
      setTimeout(() => {
        btn.disabled = false;
        btn.textContent = originalText;
      }, 1200);
    });
  }

  function renderDetectedMedia(items) {
    detectedMediaList.innerHTML = "";
    if (!items || items.length === 0) {
      detectedMediaSection.classList.add("hidden");
      return;
    }

    detectedMediaSection.classList.remove("hidden");
    if (detectedMediaCount) detectedMediaCount.textContent = String(items.length);

    items.forEach((item) => {
      const row = document.createElement("div");
      row.className = "detected-media-item";

      const left = document.createElement("div");
      left.className = "detected-item-left";

      const thumbWrap = document.createElement("div");
      thumbWrap.className = "detected-thumb-wrap";

      if (item.thumb && isHttpUrl(item.thumb)) {
        const img = document.createElement("img");
        img.className = "detected-thumb";
        img.src = item.thumb;
        img.alt = "";
        img.onerror = () => {
          thumbWrap.textContent = item.type === "gif" ? "🎞️" : (item.type === "audio" ? "🎵" : "🎬");
        };
        thumbWrap.appendChild(img);
      } else {
        const icon = document.createElement("span");
        icon.className = "detected-type-icon";
        icon.textContent = item.type === "gif" ? "🎞️" : (item.type === "audio" ? "🎵" : "🎬");
        thumbWrap.appendChild(icon);
      }

      const info = document.createElement("div");
      info.className = "detected-info";

      const title = document.createElement("div");
      title.className = "detected-title";
      title.textContent = item.label || "Медиа";
      title.title = item.url;

      const sub = document.createElement("div");
      sub.className = "detected-sub";
      let subText = item.type === "gif" ? "GIF / Изображение" : (item.type === "audio" ? "Аудио" : "Видео");
      if (item.isBlob) {
        subText = "Поток страницы (yt-dlp)";
      } else {
        try {
          subText += ` • ${new URL(item.url).hostname.replace(/^www\./, "")}`;
        } catch {}
      }
      sub.textContent = subText;

      info.appendChild(title);
      info.appendChild(sub);
      left.appendChild(thumbWrap);
      left.appendChild(info);

      const actions = document.createElement("div");
      actions.className = "detected-actions";

      const dlMode = item.type === "audio" ? "audio" : (item.type === "video" ? "video" : "direct");
      const dlBtn = document.createElement("button");
      dlBtn.className = "detected-btn";
      dlBtn.textContent = "⬇";
      dlBtn.title = item.type === "gif" ? "Скачать оригинал" : "Скачать";
      dlBtn.addEventListener("click", () => triggerQuickMediaDownload(item, dlMode, dlBtn));
      actions.appendChild(dlBtn);

      if (item.type === "video" || item.type === "gif") {
        const gifBtn = document.createElement("button");
        gifBtn.className = "detected-btn detected-btn-gif";
        gifBtn.textContent = "GIF";
        gifBtn.title = "Скачать и конвертировать в GIF";
        gifBtn.addEventListener("click", () => triggerQuickMediaDownload(item, "gif", gifBtn));
        actions.appendChild(gifBtn);
      }

      row.appendChild(left);
      row.appendChild(actions);
      detectedMediaList.appendChild(row);
    });
  }

  // Download Trigger Action
  downloadBtn.addEventListener("click", async () => {
    let targetUrl = manualUrlInput.value.trim();
    const isPlaylistDownload = Boolean(playlistModeCheckbox && playlistModeCheckbox.checked);

    if (!targetUrl && currentTab && isHttpUrl(currentTab.url || "")) {
      targetUrl = isPlaylistDownload ? currentTab.url : cleanUrl(currentTab.url);
    } else if (targetUrl && !isPlaylistDownload) {
      targetUrl = cleanUrl(targetUrl);
    }

    if (!targetUrl || !isHttpUrl(targetUrl)) {
      alert("Укажите корректную http:// или https:// ссылку!");
      return;
    }

    downloadBtn.disabled = true;
    downloadBtn.style.opacity = "0.7";

    const playlistTitle = (isPlaylistDownload && detectedPlaylist) ? detectedPlaylist.title : "";

    try {
      const res = await browser.runtime.sendMessage({
        action: "START_DOWNLOAD",
        params: {
          url: targetUrl,
          is_playlist: isPlaylistDownload,
          playlist_title: playlistTitle,
          mode: currentMode,
          format: currentMode === "audio"
            ? audioFormatSelect.value
            : (currentMode === "gif" ? "gif" : (userSettings.videoFormat || "mp4")),
          audio_quality: userSettings.audioQuality || "320",
          video_quality: videoQualitySelect.value,
          download_dir: getDownloadDirForMode(currentMode),
          referer: currentTab?.url || ""
        }
      });
      if (res && res.success) {
        manualUrlInput.value = "";
      }
    } catch (e) {
      alert("Ошибка отправки загрузки: " + e.message);
    } finally {
      downloadBtn.disabled = false;
      downloadBtn.style.opacity = "1";
    }
  });

  if (cancelAllBtn) {
    cancelAllBtn.addEventListener("click", () => {
      if (confirm("Отменить все текущие загрузки?")) {
        browser.runtime.sendMessage({ action: "CANCEL_ALL_DOWNLOADS" });
      }
    });
  }

  downloadsList.addEventListener("click", (e) => {
    const cancelBtn = e.target.closest(".dl-cancel-btn");
    if (cancelBtn) {
      const id = cancelBtn.dataset.id;
      if (id) {
        cancelBtn.disabled = true;
        cancelBtn.textContent = "Отмена...";
        browser.runtime.sendMessage({ action: "CANCEL_DOWNLOAD", download_id: id });
      }
    }
  });

  // Downloads List Sync
  async function refreshDownloads() {
    try {
      const active = await browser.runtime.sendMessage({ action: "GET_ACTIVE_DOWNLOADS" });
      renderDownloads(active || []);
    } catch (e) {}
  }

  function renderDownloads(list) {
    if (!list || list.length === 0) {
      emptyDownloadsHint.style.display = "block";
      if (cancelAllBtn) cancelAllBtn.classList.add("hidden");
      const items = downloadsList.querySelectorAll(".download-item");
      items.forEach((i) => i.remove());
      return;
    }

    emptyDownloadsHint.style.display = "none";
    if (cancelAllBtn) cancelAllBtn.classList.remove("hidden");

    list.forEach((dl) => {
      let item = document.getElementById(`dl-item-${dl.id}`);
      if (!item) {
        item = document.createElement("div");
        item.id = `dl-item-${dl.id}`;
        item.className = "download-item";
        downloadsList.appendChild(item);
      }

      const percent = dl.percent || 0;
      let statusLabel = `${percent}%`;
      const isRunning = dl.status === "downloading" || dl.status === "processing" || dl.status === "starting";
      if (dl.status === "processing") statusLabel = "Склейка / Теги...";
      if (dl.status === "complete") statusLabel = "Готово ✓";
      if (dl.status === "error") statusLabel = "Ошибка ✕";
      if (dl.status === "cancelled") statusLabel = "Отменено ✕";

      let displayTitle = dl.title || dl.url;
      if (dl.is_playlist) {
        displayTitle = `📑 ${dl.playlist_title || dl.title || "Плейлист"}`;
      }

      let subInfo = `${dl.speed || "..."} • ETA: ${dl.eta || "..."}`;
      if (dl.is_playlist && dl.playlist_index && dl.playlist_count) {
        subInfo = `[${dl.playlist_index}/${dl.playlist_count}] ${dl.item_title || ""} (${dl.speed || "..."})`;
      } else if (dl.is_playlist && dl.playlist_index) {
        subInfo = `[${dl.playlist_index}] ${dl.item_title || ""} (${dl.speed || "..."})`;
      }

      item.innerHTML = `
        <div class="dl-item-header">
          <span class="dl-item-title" title="${displayTitle}">${displayTitle}</span>
          <div class="dl-item-actions">
            <span class="dl-status-label">${statusLabel}</span>
            ${isRunning ? `<button class="dl-cancel-btn" data-id="${dl.id}" title="Отменить скачивание">✕ Отмена</button>` : ""}
          </div>
        </div>
        <div class="dl-progress-bar-bg">
          <div class="dl-progress-bar-fill" style="width: ${percent}%;"></div>
        </div>
        <div class="dl-item-footer">
          <span>${subInfo}</span>
        </div>
      `;
    });
  }

  // History List Sync
  async function refreshHistory() {
    try {
      const history = await browser.runtime.sendMessage({ action: "GET_HISTORY" });
      renderHistory(history || []);
    } catch (e) {}
  }

  function renderHistory(history) {
    if (!history || history.length === 0) {
      emptyHistoryHint.style.display = "block";
      const items = historyList.querySelectorAll(".history-item");
      items.forEach((i) => i.remove());
      return;
    }

    emptyHistoryHint.style.display = "none";
    const existing = historyList.querySelectorAll(".history-item");
    existing.forEach((i) => i.remove());

    history.forEach((h) => {
      const div = document.createElement("div");
      div.className = "history-item";

      const left = document.createElement("div");
      left.className = "history-item-left";

      const badge = document.createElement("span");
      if (h.is_playlist) {
        badge.className = "history-badge playlist-badge";
        badge.textContent = "📑 ПЛЕЙЛИСТ";
      } else {
        badge.className = "history-badge";
        badge.textContent = h.format || "MP3";
      }

      const title = document.createElement("span");
      title.className = "history-title";
      title.textContent = h.title || "Трек";
      title.title = h.title || "";

      left.appendChild(badge);
      left.appendChild(title);

      const btn = document.createElement("button");
      btn.className = "history-item-btn";
      btn.innerHTML = "📂";
      btn.title = h.is_playlist ? "Открыть папку плейлиста в проводнике Windows" : "Показать файл в проводнике Windows";
      btn.addEventListener("click", () => {
        browser.runtime.sendMessage({ action: "SHOW_IN_FOLDER", filePath: h.filename });
      });

      div.appendChild(left);
      div.appendChild(btn);
      historyList.appendChild(div);
    });
  }

  clearHistoryBtn.addEventListener("click", async () => {
    await browser.runtime.sendMessage({ action: "CLEAR_HISTORY" });
    refreshHistory();
  });

  // Handle broadcasts from background
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "DOWNLOAD_UPDATE" || msg.type === "DOWNLOAD_REMOVED") {
      refreshDownloads();
    }
    if (msg.type === "HISTORY_UPDATED") {
      refreshHistory();
    }
    if (msg.type === "COMPANION_STATUS_CHANGED") {
      renderCompanionStatus(msg.status);
    }
  });

  refreshDownloads();
  refreshHistory();

  // Footer Actions
  openFolderBtn.addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "OPEN_FOLDER", mode: currentMode });
  });

  openLogBtn.addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "OPEN_LOG" });
  });

  optionsBtn.addEventListener("click", () => {
    browser.runtime.openOptionsPage();
  });
});
