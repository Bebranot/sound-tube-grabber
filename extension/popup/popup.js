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
  const audioControls = document.getElementById("audio-controls");
  const videoControls = document.getElementById("video-controls");
  const audioFormatSelect = document.getElementById("audio-format-select");
  const videoQualitySelect = document.getElementById("video-quality-select");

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

  // Mode switching & text updates
  function updateDownloadButtonText() {
    const isPl = Boolean(playlistModeCheckbox && playlistModeCheckbox.checked);
    const isJam = Boolean(detectedPlaylist && detectedPlaylist.isJam);
    const prefix = isJam ? "Скачать весь джем" : "Скачать весь плейлист";
    if (currentMode === "audio") {
      const fmt = audioFormatSelect.options[audioFormatSelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = isPl ? `${prefix} (${fmt})` : `Скачать звук (${fmt})`;
    } else {
      const qual = videoQualitySelect.options[videoQualitySelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = isPl ? `${prefix} (${qual})` : `Скачать видео (${qual})`;
    }
  }

  function setMode(mode) {
    currentMode = mode;
    if (mode === "audio") {
      tabAudio.classList.add("active");
      tabVideo.classList.remove("active");
      audioControls.classList.remove("hidden");
      videoControls.classList.add("hidden");
    } else {
      tabVideo.classList.add("active");
      tabAudio.classList.remove("active");
      videoControls.classList.remove("hidden");
      audioControls.classList.add("hidden");
    }
    updateDownloadButtonText();
  }

  tabAudio.addEventListener("click", () => setMode("audio"));
  tabVideo.addEventListener("click", () => setMode("video"));

  audioFormatSelect.addEventListener("change", updateDownloadButtonText);
  videoQualitySelect.addEventListener("change", updateDownloadButtonText);

  if (playlistModeCheckbox) {
    playlistModeCheckbox.addEventListener("change", updateDownloadButtonText);
  }

  // Query Active Tab
  try {
    const tabs = await browser.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs.length > 0) {
      currentTab = tabs[0];
      inspectActiveTab(currentTab);
    }
  } catch (e) {
    console.error("Tab query failed:", e);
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

    } else if (url.includes("youtube.com/watch") || url.includes("youtube.com/shorts")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      const title = tab.title.replace(" - YouTube", "").trim();
      mediaTitle.textContent = title;
      mediaTitle.title = title;
      mediaChannel.textContent = "YouTube";
      mediaBadge.textContent = "YT";
      mediaBadge.style.backgroundColor = "#ff0000";

      let videoId = null;
      let listId = null;
      try {
        const u = new URL(url);
        if (u.pathname === "/watch") {
          videoId = u.searchParams.get("v");
          listId = u.searchParams.get("list");
        } else if (u.pathname.startsWith("/shorts/")) {
          videoId = u.pathname.split("/")[2];
        }
      } catch {}

      if (videoId) {
        mediaThumb.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      }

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

  // Download Trigger Action
  downloadBtn.addEventListener("click", async () => {
    let targetUrl = manualUrlInput.value.trim();
    const isPlaylistDownload = Boolean(playlistModeCheckbox && playlistModeCheckbox.checked);

    if (!targetUrl && currentTab && (currentTab.url.includes("youtube.com") || currentTab.url.includes("soundcloud.com"))) {
      targetUrl = isPlaylistDownload ? currentTab.url : cleanUrl(currentTab.url);
    } else if (targetUrl && !isPlaylistDownload) {
      targetUrl = cleanUrl(targetUrl);
    }

    if (!targetUrl) {
      alert("Укажите ссылку на YouTube или SoundCloud!");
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
          format: currentMode === "audio" ? audioFormatSelect.value : (userSettings.videoFormat || "mp4"),
          audio_quality: userSettings.audioQuality || "320",
          video_quality: videoQualitySelect.value,
          download_dir: currentMode === "video"
            ? (userSettings.videoDownloadDir || "")
            : (userSettings.audioDownloadDir || userSettings.downloadDir || "")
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
