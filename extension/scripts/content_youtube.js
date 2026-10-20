// SoundTube Grabber - YouTube Content Script
// Injects customizable download buttons into standard watch pages and Shorts

(function () {
  "use strict";

  const SVG_DOWNLOAD = `
    <svg class="soundtube-yt-icon" viewBox="0 0 24 24">
      <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>
    </svg>
  `;

  const SVG_CHEVRON = `
    <svg viewBox="0 0 24 24">
      <path d="M7 10l5 5 5-5z"/>
    </svg>
  `;

  let currentDownloadId = null;
  let btnContainer = null;
  let userSettings = null;

  async function init() {
    try {
      userSettings = await browser.runtime.sendMessage({ action: "GET_SETTINGS" });
      if (userSettings && userSettings.injectYouTube === false) {
        return; // Disabled by user in settings
      }
    } catch (e) {
      console.warn("SoundTube: Could not fetch settings, using defaults", e);
    }

    observeYouTube();
    setupMessageListener();
  }

  function setupMessageListener() {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg.type === "DOWNLOAD_UPDATE") {
        const dl = msg.download;
        if (currentDownloadId && dl.id === currentDownloadId) {
          updateButtonProgress(dl);
        } else if (isCurrentPageUrl(dl.url)) {
          currentDownloadId = dl.id;
          updateButtonProgress(dl);
        }
      }
    });
  }

  function isCurrentPageUrl(url) {
    if (!url) return false;
    const current = window.location.href;
    const currentId = extractVideoId(current);
    const targetId = extractVideoId(url);
    return Boolean(currentId && targetId && currentId === targetId);
  }

  function extractVideoId(url) {
    try {
      const u = new URL(url);
      if (u.hostname.includes("youtube.com")) {
        if (u.pathname === "/watch") return u.searchParams.get("v");
        if (u.pathname.startsWith("/shorts/")) return u.pathname.split("/")[2];
      }
      return null;
    } catch {
      return null;
    }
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

  function createButton() {
    if (document.getElementById("soundtube-yt-btn")) {
      return document.getElementById("soundtube-yt-btn");
    }

    const container = document.createElement("div");
    container.id = "soundtube-yt-btn";
    container.className = "soundtube-yt-btn-container";

    const defaultMode = userSettings?.mode || "audio";
    const defaultFormat = defaultMode === "video" 
      ? (userSettings?.videoQuality || "1080p") 
      : (userSettings?.audioFormat || "MP3").toUpperCase();

    container.innerHTML = `
      <div class="soundtube-yt-btn-group" id="soundtube-group">
        <button class="soundtube-yt-main-btn" id="soundtube-main-action" title="Скачать в формате по умолчанию (${defaultFormat})">
          ${SVG_DOWNLOAD}
          <span id="soundtube-label">Скачать ${defaultFormat}</span>
        </button>
        <button class="soundtube-yt-arrow-btn" id="soundtube-dropdown-trigger" title="Выбрать формат">
          ${SVG_CHEVRON}
        </button>
      </div>

      <div class="soundtube-yt-dropdown" id="soundtube-menu">
        <div class="soundtube-dropdown-header">Только Аудио (Музыка)</div>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="mp3" data-quality="320">
          <span>MP3 High Quality</span>
          <span class="soundtube-badge-audio">320k</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="flac">
          <span>FLAC Lossless</span>
          <span class="soundtube-badge-audio">Hi-Res</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="m4a">
          <span>M4A (AAC)</span>
          <span class="soundtube-badge-audio">AAC</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="opus">
          <span>Opus Original</span>
          <span class="soundtube-badge-audio">Opus</span>
        </button>

        <div class="soundtube-dropdown-header" style="margin-top: 4px;">Видео + Звук</div>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="4k" data-format="mp4">
          <span>4K Ultra HD</span>
          <span class="soundtube-badge-video">2160p</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="1080p" data-format="mp4">
          <span>Full HD Video</span>
          <span class="soundtube-badge-video">1080p</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="720p" data-format="mp4">
          <span>HD Video</span>
          <span class="soundtube-badge-video">720p</span>
        </button>
      </div>
    `;

    const mainBtn = container.querySelector("#soundtube-main-action");
    const arrowBtn = container.querySelector("#soundtube-dropdown-trigger");
    const menu = container.querySelector("#soundtube-menu");

    mainBtn.addEventListener("click", () => {
      // Trigger default download based on user preferences
      startDownload({
        url: cleanUrl(window.location.href),
        mode: userSettings?.mode || "audio",
        format: userSettings?.mode === "video" ? (userSettings?.videoFormat || "mp4") : (userSettings?.audioFormat || "mp3"),
        audio_quality: userSettings?.audioQuality || "320",
        video_quality: userSettings?.videoQuality || "best"
      });
    });

    arrowBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const isOpen = menu.classList.toggle("show");
      arrowBtn.classList.toggle("active", isOpen);
    });

    document.addEventListener("click", () => {
      menu.classList.remove("show");
      arrowBtn.classList.remove("active");
    });

    container.querySelectorAll(".soundtube-dropdown-item").forEach((item) => {
      item.addEventListener("click", (e) => {
        e.stopPropagation();
        menu.classList.remove("show");
        arrowBtn.classList.remove("active");

        const mode = item.dataset.mode;
        const format = item.dataset.format;
        const quality = item.dataset.quality;
        const videoQuality = item.dataset.videoQuality;

        startDownload({
          url: cleanUrl(window.location.href),
          mode: mode,
          format: format,
          audio_quality: quality,
          video_quality: videoQuality
        });
      });
    });

    btnContainer = container;
    return container;
  }

  function startDownload(params) {
    const label = document.getElementById("soundtube-label");
    const group = document.getElementById("soundtube-group");

    if (group) group.className = "soundtube-yt-btn-group loading";
    if (label) label.textContent = "Запуск...";

    browser.runtime.sendMessage({
      action: "START_DOWNLOAD",
      params: params
    }).then((res) => {
      if (res && res.download_id) {
        currentDownloadId = res.download_id;
      }
    }).catch((err) => {
      if (group) group.className = "soundtube-yt-btn-group error";
      if (label) label.textContent = "Ошибка!";
      console.error("SoundTube Download error:", err);
      setTimeout(resetButton, 3500);
    });
  }

  function updateButtonProgress(dl) {
    const label = document.getElementById("soundtube-label");
    const group = document.getElementById("soundtube-group");
    if (!label || !group) return;

    if (dl.status === "downloading") {
      group.className = "soundtube-yt-btn-group loading";
      label.textContent = `${dl.percent || 0}% (${dl.speed || "..."})`;
    } else if (dl.status === "processing") {
      group.className = "soundtube-yt-btn-group loading";
      label.textContent = "Склейка...";
    } else if (dl.status === "complete") {
      group.className = "soundtube-yt-btn-group success";
      label.textContent = "✓ Скачано!";
      setTimeout(resetButton, 4000);
    } else if (dl.status === "error") {
      group.className = "soundtube-yt-btn-group error";
      label.textContent = "✕ Ошибка!";
      setTimeout(resetButton, 4000);
    }
  }

  function resetButton() {
    const label = document.getElementById("soundtube-label");
    const group = document.getElementById("soundtube-group");
    if (!label || !group) return;

    group.className = "soundtube-yt-btn-group";
    const defaultMode = userSettings?.mode || "audio";
    const defaultFormat = defaultMode === "video" 
      ? (userSettings?.videoQuality || "1080p") 
      : (userSettings?.audioFormat || "MP3").toUpperCase();
    label.textContent = `Скачать ${defaultFormat}`;
    currentDownloadId = null;
  }

  function tryInject() {
    // Check if we are on a watch page or shorts
    const isWatch = window.location.pathname === "/watch";
    const isShorts = window.location.pathname.startsWith("/shorts");

    if (!isWatch && !isShorts) {
      if (btnContainer && btnContainer.parentNode) {
        btnContainer.parentNode.removeChild(btnContainer);
      }
      return;
    }

    if (isWatch) {
      // Preferred injection targets: top actions bar
      const targets = [
        "#top-level-buttons-computed",
        "#flexible-item-buttons",
        "#actions #menu",
        "#owner",
        "#meta-contents"
      ];

      for (const selector of targets) {
        const el = document.querySelector(selector);
        if (el && !el.querySelector("#soundtube-yt-btn")) {
          const btn = createButton();
          el.appendChild(btn);
          return;
        }
      }
    } else if (isShorts) {
      // Shorts injection target
      const shortsTarget = document.querySelector("ytd-reel-video-renderer[is-active] #actions");
      if (shortsTarget && !shortsTarget.querySelector("#soundtube-yt-btn")) {
        const btn = createButton();
        shortsTarget.prepend(btn);
        return;
      }
    }
  }

  let injectDebounceTimer = null;
  function debouncedTryInject() {
    if (injectDebounceTimer) clearTimeout(injectDebounceTimer);
    injectDebounceTimer = setTimeout(() => {
      tryInject();
    }, 150);
  }

  function observeYouTube() {
    tryInject();

    window.addEventListener("yt-navigate-finish", () => {
      setTimeout(tryInject, 300);
    });

    window.addEventListener("yt-page-data-updated", () => {
      setTimeout(tryInject, 300);
    });

    // Debounced mutation observer to save CPU cycles during video playback / scrolling
    const observer = new MutationObserver(() => {
      if (!document.getElementById("soundtube-yt-btn")) {
        debouncedTryInject();
      }
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  init();
})();
