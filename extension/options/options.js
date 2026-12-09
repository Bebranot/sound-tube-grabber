// SoundTube Grabber - Options Controller

document.addEventListener("DOMContentLoaded", async () => {
  const form = document.getElementById("settings-form");
  const saveStatus = document.getElementById("save-status");

  // Form inputs
  const modeSelect = document.getElementById("setting-mode");
  const audioFormatSelect = document.getElementById("setting-audio-format");
  const audioQualitySelect = document.getElementById("setting-audio-quality");
  const videoQualitySelect = document.getElementById("setting-video-quality");
  const videoFormatSelect = document.getElementById("setting-video-format");
  const audioDownloadDirInput = document.getElementById("setting-audio-download-dir");
  const videoDownloadDirInput = document.getElementById("setting-video-download-dir");
  const gifDownloadDirInput = document.getElementById("setting-gif-download-dir");
  const filenameTemplateSelect = document.getElementById("setting-filename-template");

  // Enhancements
  const embedThumbnailCheckbox = document.getElementById("setting-embed-thumbnail");
  const embedMetadataCheckbox = document.getElementById("setting-embed-metadata");
  const sponsorBlockCheckbox = document.getElementById("setting-sponsorblock");

  // Toggles
  const injectYtCheckbox = document.getElementById("setting-inject-yt");
  const injectScCheckbox = document.getElementById("setting-inject-sc");
  const notificationsCheckbox = document.getElementById("setting-notifications");

  // Companion UI elements
  const indicator = document.getElementById("companion-indicator");
  const detailYtdlp = document.getElementById("detail-ytdlp");
  const detailFfmpeg = document.getElementById("detail-ffmpeg");
  const detailFolder = document.getElementById("detail-folder");
  const detailFolderVideo = document.getElementById("detail-folder-video");
  const detailFolderGif = document.getElementById("detail-folder-gif");
  const btnPing = document.getElementById("btn-ping");
  const btnUpdate = document.getElementById("btn-update-ytdlp");
  const btnOpenDir = document.getElementById("btn-open-dir");
  const btnOpenVideoDir = document.getElementById("btn-open-video-dir");
  const btnOpenGifDir = document.getElementById("btn-open-gif-dir");
  const btnOpenLog = document.getElementById("btn-open-log");

  // 1. Load Current Settings
  async function loadSettings() {
    try {
      const s = await browser.runtime.sendMessage({ action: "GET_SETTINGS" });
      if (s) {
        modeSelect.value = s.mode || "audio";
        audioFormatSelect.value = s.audioFormat || "mp3";
        audioQualitySelect.value = s.audioQuality || "320";
        videoQualitySelect.value = s.videoQuality || "best";
        videoFormatSelect.value = s.videoFormat || "mp4";
        audioDownloadDirInput.value = s.audioDownloadDir || s.downloadDir || "";
        videoDownloadDirInput.value = s.videoDownloadDir || "";
        if (gifDownloadDirInput) {
          gifDownloadDirInput.value = s.gifDownloadDir || "";
        }
        filenameTemplateSelect.value = s.filenameTemplate || "%(title)s.%(ext)s";

        embedThumbnailCheckbox.checked = s.embedThumbnail !== false;
        embedMetadataCheckbox.checked = s.embedMetadata !== false;
        sponsorBlockCheckbox.checked = Boolean(s.sponsorBlock);

        injectYtCheckbox.checked = s.injectYouTube !== false;
        injectScCheckbox.checked = s.injectSoundCloud !== false;
        notificationsCheckbox.checked = s.notifications !== false;
      }
    } catch (e) {
      console.error("Failed to load settings:", e);
    }
  }

  // 2. Check Companion Status
  async function checkCompanion() {
    indicator.className = "badge badge-warning";
    indicator.textContent = "Проверка...";

    try {
      const res = await browser.runtime.sendMessage({ action: "PING" });
      if (res && res.connected) {
        indicator.className = "badge badge-success";
        indicator.textContent = "Подключен";
        detailYtdlp.textContent = `yt-dlp v${res.ytdlp_version || "OK"}`;
        detailFfmpeg.textContent = res.ffmpeg_available ? "Найден в PATH (OK)" : "Не найден в PATH (нужен для склейки)";
        detailFolder.textContent = res.default_audio_dir || res.default_download_dir || "~/Downloads/SoundTube";
        if (detailFolderVideo) {
          detailFolderVideo.textContent = res.default_video_dir || "~/Downloads/SoundTube Videos";
        }
        if (detailFolderGif) {
          detailFolderGif.textContent = res.default_gif_dir || "~/Downloads/SoundTube GIFs";
        }
      } else {
        indicator.className = "badge badge-danger";
        indicator.textContent = "Не найден";
        detailYtdlp.textContent = "Недоступен";
        detailFfmpeg.textContent = "Недоступен";
      }
    } catch (err) {
      indicator.className = "badge badge-danger";
      indicator.textContent = "Ошибка связи";
    }
  }

  // 3. Save Settings
  form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const newSettings = {
      mode: modeSelect.value,
      audioFormat: audioFormatSelect.value,
      audioQuality: audioQualitySelect.value,
      videoQuality: videoQualitySelect.value,
      videoFormat: videoFormatSelect.value,
      audioDownloadDir: audioDownloadDirInput.value.trim(),
      videoDownloadDir: videoDownloadDirInput.value.trim(),
      gifDownloadDir: gifDownloadDirInput ? gifDownloadDirInput.value.trim() : "",
      downloadDir: audioDownloadDirInput.value.trim(), // backward compat
      filenameTemplate: filenameTemplateSelect.value,
      embedThumbnail: embedThumbnailCheckbox.checked,
      embedMetadata: embedMetadataCheckbox.checked,
      sponsorBlock: sponsorBlockCheckbox.checked,
      injectYouTube: injectYtCheckbox.checked,
      injectSoundCloud: injectScCheckbox.checked,
      notifications: notificationsCheckbox.checked
    };

    try {
      await browser.runtime.sendMessage({ action: "SAVE_SETTINGS", settings: newSettings });
      saveStatus.classList.remove("hidden");
      setTimeout(() => {
        saveStatus.classList.add("hidden");
      }, 2500);
    } catch (err) {
      alert("Ошибка сохранения: " + err.message);
    }
  });

  // Companion Actions
  btnPing.addEventListener("click", checkCompanion);

  btnUpdate.addEventListener("click", async () => {
    btnUpdate.disabled = true;
    btnUpdate.textContent = "Обновление...";
    try {
      await browser.runtime.sendMessage({ action: "UPDATE_YTDLP" });
      alert("Запущен процесс обновления yt-dlp через pip в фоновом режиме.");
    } catch (e) {
      alert("Ошибка: " + e.message);
    } finally {
      setTimeout(() => {
        btnUpdate.disabled = false;
        btnUpdate.textContent = "⚡ Обновить yt-dlp";
        checkCompanion();
      }, 5000);
    }
  });

  btnOpenDir.addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "OPEN_FOLDER", path: audioDownloadDirInput.value.trim(), mode: "audio" });
  });

  if (btnOpenVideoDir) {
    btnOpenVideoDir.addEventListener("click", () => {
      browser.runtime.sendMessage({ action: "OPEN_FOLDER", path: videoDownloadDirInput.value.trim(), mode: "video" });
    });
  }

  if (btnOpenGifDir) {
    btnOpenGifDir.addEventListener("click", () => {
      browser.runtime.sendMessage({ action: "OPEN_FOLDER", path: gifDownloadDirInput ? gifDownloadDirInput.value.trim() : "", mode: "gif" });
    });
  }

  btnOpenLog.addEventListener("click", () => {
    browser.runtime.sendMessage({ action: "OPEN_LOG" });
  });

  await loadSettings();
  await checkCompanion();
});
