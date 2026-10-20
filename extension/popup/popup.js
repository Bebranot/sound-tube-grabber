// SoundTube Grabber - Popup Controller

document.addEventListener("DOMContentLoaded", async () => {
  let currentTab = null;
  let currentMode = "audio"; // "audio" or "video"
  let userSettings = {};

  const companionCard = document.getElementById("companion-status-card");
  const companionText = document.getElementById("companion-status-text");
  const recheckBtn = document.getElementById("recheck-companion-btn");
  const optionsBtn = document.getElementById("open-options-btn");

  const mediaCard = document.getElementById("media-card");
  const noMediaCard = document.getElementById("no-media-placeholder");
  const mediaThumb = document.getElementById("media-thumb");
  const mediaBadge = document.getElementById("media-platform-badge");
  const mediaTitle = document.getElementById("media-title");
  const mediaChannel = document.getElementById("media-channel");
  const manualUrlInput = document.getElementById("manual-url-input");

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

  // Render Companion Status in UI (Without triggering network loop)
  function renderCompanionStatus(status) {
    if (status && status.connected) {
      companionCard.className = "status-card connected";
      companionText.textContent = `Companion: OK (yt-dlp v${status.ytdlp_version})`;
    } else {
      companionCard.className = "status-card disconnected";
      companionText.textContent = "Companion не найден. Запустите install_host.bat";
    }
  }

  // Check Companion Status (one-shot check)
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

  // Mode switching
  function setMode(mode) {
    currentMode = mode;
    if (mode === "audio") {
      tabAudio.classList.add("active");
      tabVideo.classList.remove("active");
      audioControls.classList.remove("hidden");
      videoControls.classList.add("hidden");
      const fmt = audioFormatSelect.options[audioFormatSelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = `Скачать звук (${fmt})`;
    } else {
      tabVideo.classList.add("active");
      tabAudio.classList.remove("active");
      videoControls.classList.remove("hidden");
      audioControls.classList.add("hidden");
      const qual = videoQualitySelect.options[videoQualitySelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = `Скачать видео (${qual})`;
    }
  }

  tabAudio.addEventListener("click", () => setMode("audio"));
  tabVideo.addEventListener("click", () => setMode("video"));

  audioFormatSelect.addEventListener("change", () => {
    if (currentMode === "audio") {
      const fmt = audioFormatSelect.options[audioFormatSelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = `Скачать звук (${fmt})`;
    }
  });

  videoQualitySelect.addEventListener("change", () => {
    if (currentMode === "video") {
      const qual = videoQualitySelect.options[videoQualitySelect.selectedIndex].text.split(" ")[0];
      downloadBtnText.textContent = `Скачать видео (${qual})`;
    }
  });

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
    if (url.includes("youtube.com/watch") || url.includes("youtube.com/shorts")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      mediaTitle.textContent = tab.title.replace(" - YouTube", "");
      mediaTitle.title = mediaTitle.textContent;
      mediaChannel.textContent = "YouTube";
      mediaBadge.textContent = "YT";
      mediaBadge.style.backgroundColor = "#ff0000";

      let videoId = null;
      try {
        const u = new URL(url);
        if (u.pathname === "/watch") videoId = u.searchParams.get("v");
        else if (u.pathname.startsWith("/shorts/")) videoId = u.pathname.split("/")[2];
      } catch {}

      if (videoId) {
        mediaThumb.src = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
      }
    } else if (url.includes("soundcloud.com/")) {
      mediaCard.classList.remove("hidden");
      noMediaCard.classList.add("hidden");
      mediaTitle.textContent = tab.title.replace("Stream ", "").replace(" | Listen online for free on SoundCloud", "");
      mediaTitle.title = mediaTitle.textContent;
      mediaChannel.textContent = "SoundCloud";
      mediaBadge.textContent = "SC";
      mediaBadge.style.backgroundColor = "#ff5500";
      mediaThumb.src = "../icons/icon-96.png";
    } else {
      mediaCard.classList.add("hidden");
      noMediaCard.classList.remove("hidden");
    }
  }

  // Download Trigger Action
  downloadBtn.addEventListener("click", async () => {
    let targetUrl = manualUrlInput.value.trim();
    if (!targetUrl && currentTab && (currentTab.url.includes("youtube.com") || currentTab.url.includes("soundcloud.com"))) {
      targetUrl = cleanUrl(currentTab.url);
    }

    if (!targetUrl) {
      alert("Укажите ссылку на YouTube или SoundCloud!");
      return;
    }

    downloadBtn.disabled = true;
    downloadBtn.style.opacity = "0.7";

    try {
      const res = await browser.runtime.sendMessage({
        action: "START_DOWNLOAD",
        params: {
          url: cleanUrl(targetUrl),
          mode: currentMode,
          format: currentMode === "audio" ? audioFormatSelect.value : (userSettings.videoFormat || "mp4"),
          audio_quality: userSettings.audioQuality || "320",
          video_quality: videoQualitySelect.value,
          download_dir: userSettings.downloadDir || ""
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
      const items = downloadsList.querySelectorAll(".download-item");
      items.forEach((i) => i.remove());
      return;
    }

    emptyDownloadsHint.style.display = "none";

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
      if (dl.status === "processing") statusLabel = "Склейка...";
      if (dl.status === "complete") statusLabel = "Готово ✓";
      if (dl.status === "error") statusLabel = "Ошибка ✕";

      item.innerHTML = `
        <div class="dl-item-header">
          <span class="dl-item-title" title="${dl.title || dl.url}">${dl.title || dl.url}</span>
          <span>${statusLabel}</span>
        </div>
        <div class="dl-progress-bar-bg">
          <div class="dl-progress-bar-fill" style="width: ${percent}%;"></div>
        </div>
        <div class="dl-item-footer">
          <span>${dl.speed || "..."}</span>
          <span>ETA: ${dl.eta || "..."}</span>
        </div>
      `;
    });
  }

  // Handle broadcasts from background without infinite loop
  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === "DOWNLOAD_UPDATE" || msg.type === "DOWNLOAD_REMOVED") {
      refreshDownloads();
    }
    if (msg.type === "COMPANION_STATUS_CHANGED") {
      // Directly render the status - DO NOT call checkCompanion to avoid loop!
      renderCompanionStatus(msg.status);
    }
  });

  refreshDownloads();

  // Footer Actions
  openFolderBtn.addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "OPEN_FOLDER" });
  });

  optionsBtn.addEventListener("click", () => {
    browser.runtime.openOptionsPage();
  });
});
