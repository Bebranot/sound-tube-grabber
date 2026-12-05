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
    browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (msg.type === "DOWNLOAD_UPDATE") {
        const dl = msg.download;
        if (currentDownloadId && dl.id === currentDownloadId) {
          updateButtonProgress(dl);
        } else if (isCurrentPageUrl(dl.url)) {
          currentDownloadId = dl.id;
          updateButtonProgress(dl);
        }
      } else if (msg.action === "GET_PLAYLIST_TITLE" || msg.action === "GET_PAGE_INFO") {
        if (sendResponse) {
          sendResponse({
            playlistTitle: getPlaylistTitle(),
            isJam: isJamPlaylist(window.location.href)
          });
        }
      }
    });
  }

  function isCurrentPageUrl(url) {
    if (!url) return false;
    const current = window.location.href;
    const currentId = extractVideoId(current);
    const targetId = extractVideoId(url);
    if (currentId && targetId && currentId === targetId) return true;
    const currentList = extractPlaylistId(current);
    const targetList = extractPlaylistId(url);
    return Boolean(currentList && targetList && currentList === targetList);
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

  function extractPlaylistId(url) {
    try {
      const u = new URL(url || window.location.href);
      if (u.hostname.includes("youtube.com")) {
        return u.searchParams.get("list");
      }
      return null;
    } catch {
      return null;
    }
  }

  function isJamPlaylist(url) {
    try {
      const u = new URL(url || window.location.href);
      const listId = u.searchParams.get("list");
      if (listId && (listId.startsWith("RD") || listId.startsWith("UL"))) {
        return true;
      }
      const title = getPlaylistTitle() || "";
      if (/джем|jam|микс|mix/i.test(title)) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function getJamTrackCount() {
    try {
      const items = document.querySelectorAll(
        "ytd-playlist-panel-video-renderer, #playlist-items ytd-playlist-panel-video-renderer, ytmusic-player-queue-item, ytmusic-playlist-panel-video-renderer"
      );
      if (items && items.length > 0) {
        return items.length;
      }
      const idxEl = document.querySelector("ytd-playlist-panel-renderer #publisher-container, ytd-playlist-panel-renderer .index-message");
      if (idxEl && idxEl.textContent) {
        const m = idxEl.textContent.match(/[\/из]\s*(\d+)/i);
        if (m) return parseInt(m[1], 10);
      }
      return 25;
    } catch {
      return 25;
    }
  }

  function getPlaylistTitle() {
    try {
      const candidates = [
        // YouTube playlist page header
        "ytd-playlist-header-renderer yt-formatted-string[id='text']",
        "ytd-playlist-header-renderer h1",
        "ytd-playlist-header-renderer #title",
        // YouTube watch page playlist / mix / jam panel header
        "ytd-playlist-panel-renderer #header-description #title",
        "ytd-playlist-panel-renderer #header-description h3",
        "ytd-playlist-panel-renderer #header-top-row .title",
        "ytd-playlist-panel-renderer #header-top-row yt-formatted-string",
        "ytd-playlist-panel-renderer .header .title",
        "ytd-playlist-panel-renderer h3.title",
        "ytd-playlist-panel-renderer h3",
        "#playlist #header-description h3",
        "#playlist .header .title",
        // YouTube Music queue & playlist header
        "ytmusic-queue-header-renderer .title",
        "ytmusic-queue-header-renderer yt-formatted-string",
        "ytmusic-player-queue .title",
        "ytmusic-header-details-renderer .title"
      ];

      for (const sel of candidates) {
        const el = document.querySelector(sel);
        if (el && el.textContent && el.textContent.trim()) {
          const t = el.textContent.trim();
          if (t && t !== "..." && !t.includes("Плейлист, созданный")) {
            return t;
          }
        }
      }

      // Explicit heuristic for YouTube "Джем" panel as seen in user's UI:
      // In the panel, subtitle is "Плейлист, созданный специально для вас", and the heading is the Jam title!
      const panel = document.querySelector("ytd-playlist-panel-renderer, #playlist, ytmusic-player-queue");
      if (panel) {
        const sub = Array.from(panel.querySelectorAll("yt-formatted-string, span, div, p"))
          .find((e) => e.textContent && e.textContent.includes("Плейлист, созданный специально для вас"));
        if (sub) {
          const heading = sub.closest("#header-description, .header, #header-contents, #header-top-row")?.querySelector("h3, h2, h1, #title, .title, yt-formatted-string");
          if (heading && heading !== sub && heading.textContent.trim()) {
            return heading.textContent.trim();
          }
        }
      }

      const docTitle = document.title.replace(" - YouTube", "").replace(" - YouTube Music", "").trim();
      return docTitle || null;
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

    const isPlaylistPage = window.location.pathname === "/playlist";
    const hasPlaylistInWatch = window.location.pathname === "/watch" && Boolean(extractPlaylistId(window.location.href));
    const isJam = isJamPlaylist(window.location.href);

    const container = document.createElement("div");
    container.id = "soundtube-yt-btn";
    container.className = "soundtube-yt-btn-container";

    const defaultMode = userSettings?.mode || "audio";
    const defaultFormat = defaultMode === "video" 
      ? (userSettings?.videoQuality || "1080p") 
      : (userSettings?.audioFormat || "MP3").toUpperCase();

    const mainBtnText = isPlaylistPage
      ? `Скачать плейлист (${defaultFormat})`
      : `Скачать ${defaultFormat}`;

    let playlistDropdownSection = "";
    if (hasPlaylistInWatch) {
      const sectionHeader = isJam ? "🔥 Джем целиком (все треки)" : "Весь плейлист целиком";
      const prefix = isJam ? "🔥 Весь джем в" : "📑 Плейлист в";
      playlistDropdownSection = `
        <div class="soundtube-dropdown-header" style="margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(255, 255, 255, 0.12); color: #ff8c42;">
          ${sectionHeader}
        </div>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="mp3" data-quality="320" data-is-playlist="true">
          <span>${prefix} MP3</span>
          <span class="soundtube-badge-audio">320k</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="flac" data-is-playlist="true">
          <span>${prefix} FLAC</span>
          <span class="soundtube-badge-audio">Hi-Res</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="opus" data-is-playlist="true">
          <span>${prefix} Opus</span>
          <span class="soundtube-badge-audio">Opus</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="1080p" data-format="mp4" data-is-playlist="true">
          <span>🎬 ${prefix} 1080p</span>
          <span class="soundtube-badge-video">1080p</span>
        </button>
      `;
    }

    container.innerHTML = `
      <div class="soundtube-yt-btn-group" id="soundtube-group">
        <button class="soundtube-yt-main-btn" id="soundtube-main-action" title="Скачать в формате по умолчанию (${defaultFormat})">
          ${SVG_DOWNLOAD}
          <span id="soundtube-label">${mainBtnText}</span>
        </button>
        <button class="soundtube-yt-arrow-btn" id="soundtube-dropdown-trigger" title="Выбрать формат">
          ${SVG_CHEVRON}
        </button>
      </div>

      <div class="soundtube-yt-dropdown" id="soundtube-menu">
        <div class="soundtube-dropdown-header">Только Аудио (Музыка)</div>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="mp3" data-quality="320" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>MP3 High Quality</span>
          <span class="soundtube-badge-audio">320k</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="flac" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>FLAC Lossless</span>
          <span class="soundtube-badge-audio">Hi-Res</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="m4a" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>M4A (AAC)</span>
          <span class="soundtube-badge-audio">AAC</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="audio" data-format="opus" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>Opus Original</span>
          <span class="soundtube-badge-audio">Opus</span>
        </button>

        <div class="soundtube-dropdown-header" style="margin-top: 4px;">Видео + Звук</div>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="4k" data-format="mp4" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>4K Ultra HD</span>
          <span class="soundtube-badge-video">2160p</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="1080p" data-format="mp4" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>Full HD Video</span>
          <span class="soundtube-badge-video">1080p</span>
        </button>
        <button class="soundtube-dropdown-item" data-mode="video" data-video-quality="720p" data-format="mp4" ${isPlaylistPage ? 'data-is-playlist="true"' : ''}>
          <span>HD Video</span>
          <span class="soundtube-badge-video">720p</span>
        </button>
        ${playlistDropdownSection}
      </div>
    `;

    const mainBtn = container.querySelector("#soundtube-main-action");
    const arrowBtn = container.querySelector("#soundtube-dropdown-trigger");
    const menu = container.querySelector("#soundtube-menu");

    mainBtn.addEventListener("click", () => {
      if (isPlaylistPage) {
        const isJ = isJamPlaylist(window.location.href);
        startDownload({
          url: window.location.href,
          is_playlist: true,
          playlist_title: getPlaylistTitle(),
          playlist_items_count: isJ ? getJamTrackCount() : undefined,
          mode: userSettings?.mode || "audio",
          format: userSettings?.mode === "video" ? (userSettings?.videoFormat || "mp4") : (userSettings?.audioFormat || "mp3"),
          audio_quality: userSettings?.audioQuality || "320",
          video_quality: userSettings?.videoQuality || "best"
        });
      } else {
        startDownload({
          url: cleanUrl(window.location.href),
          is_playlist: false,
          mode: userSettings?.mode || "audio",
          format: userSettings?.mode === "video" ? (userSettings?.videoFormat || "mp4") : (userSettings?.audioFormat || "mp3"),
          audio_quality: userSettings?.audioQuality || "320",
          video_quality: userSettings?.videoQuality || "best"
        });
      }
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
        const isPl = isPlaylistPage || item.dataset.isPlaylist === "true";

        const downloadParams = {
          url: isPl ? window.location.href : cleanUrl(window.location.href),
          is_playlist: isPl,
          mode: mode,
          format: format,
          audio_quality: quality,
          video_quality: videoQuality
        };

        if (isPl) {
          downloadParams.playlist_title = getPlaylistTitle();
          if (isJamPlaylist(window.location.href)) {
            downloadParams.playlist_items_count = getJamTrackCount();
          }
        }

        startDownload(downloadParams);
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
    const sidebarLabel = document.getElementById("soundtube-sidebar-label");
    const isJ = isJamPlaylist(dl.url);

    if (dl.status === "downloading") {
      if (group) group.className = "soundtube-yt-btn-group loading";
      let text = "";
      if (dl.is_playlist) {
        if (dl.playlist_index && dl.playlist_count) {
          text = `[${dl.playlist_index}/${dl.playlist_count}] ${dl.percent || 0}%`;
        } else if (dl.playlist_index) {
          text = `[${dl.playlist_index}] ${dl.percent || 0}%`;
        } else {
          text = `${dl.percent || 0}%`;
        }
      } else {
        text = `${dl.percent || 0}% (${dl.speed || "..."})`;
      }
      if (label) label.textContent = text;
      if (sidebarLabel) sidebarLabel.textContent = text;
    } else if (dl.status === "processing") {
      if (group) group.className = "soundtube-yt-btn-group loading";
      if (label) label.textContent = "Склейка / Теги...";
      if (sidebarLabel) sidebarLabel.textContent = "Теги...";
    } else if (dl.status === "complete") {
      if (group) group.className = "soundtube-yt-btn-group success";
      const completeText = dl.is_playlist ? (isJ ? "✓ Джем скачан!" : "✓ Плейлист скачан!") : "✓ Скачано!";
      if (label) label.textContent = completeText;
      if (sidebarLabel) sidebarLabel.textContent = "✓ Скачано!";
      setTimeout(resetButton, 4000);
    } else if (dl.status === "cancelled") {
      if (group) group.className = "soundtube-yt-btn-group error";
      if (label) label.textContent = "✕ Отменено";
      if (sidebarLabel) sidebarLabel.textContent = "✕ Отменено";
      setTimeout(resetButton, 3000);
    } else if (dl.status === "error") {
      if (group) group.className = "soundtube-yt-btn-group error";
      if (label) label.textContent = "✕ Ошибка!";
      if (sidebarLabel) sidebarLabel.textContent = "✕ Ошибка!";
      setTimeout(resetButton, 4000);
    }
  }

  function resetButton() {
    const label = document.getElementById("soundtube-label");
    const group = document.getElementById("soundtube-group");
    const sidebarLabel = document.getElementById("soundtube-sidebar-label");
    const isPlaylistPage = window.location.pathname === "/playlist";
    const isJ = isJamPlaylist(window.location.href);

    if (group) {
      group.className = "soundtube-yt-btn-group";
      const defaultMode = userSettings?.mode || "audio";
      const defaultFormat = defaultMode === "video" 
        ? (userSettings?.videoQuality || "1080p") 
        : (userSettings?.audioFormat || "MP3").toUpperCase();
      if (label) {
        label.textContent = isPlaylistPage 
          ? `Скачать плейлист (${defaultFormat})` 
          : `Скачать ${defaultFormat}`;
      }
    }
    if (sidebarLabel) {
      sidebarLabel.textContent = isJ ? "🔥 Скачать джем" : "📑 Плейлист";
    }
    currentDownloadId = null;
  }

  function tryInject() {
    // Check if we are on a watch page, shorts, or a playlist overview page
    const isWatch = window.location.pathname === "/watch";
    const isShorts = window.location.pathname.startsWith("/shorts");
    const isPlaylistPage = window.location.pathname === "/playlist" && Boolean(extractPlaylistId(window.location.href));

    if (!isWatch && !isShorts && !isPlaylistPage) {
      if (btnContainer && btnContainer.parentNode) {
        btnContainer.parentNode.removeChild(btnContainer);
        btnContainer = null;
      }
      return;
    }

    if (isPlaylistPage) {
      const playlistTargets = [
        "ytd-playlist-header-renderer .metadata-action-bar",
        "ytd-playlist-header-renderer #actions",
        "ytd-playlist-header-renderer #top-level-buttons-computed",
        "#page-manager ytd-browse[page-subtype='playlist'] #header-container",
        "ytd-playlist-header-renderer"
      ];

      for (const selector of playlistTargets) {
        const el = document.querySelector(selector);
        if (el && !el.querySelector("#soundtube-yt-btn")) {
          const btn = createButton();
          el.appendChild(btn);
          return;
        }
      }
    } else if (isWatch) {
      const hasPlaylist = Boolean(extractPlaylistId(window.location.href));
      if (hasPlaylist) {
        const isJam = isJamPlaylist(window.location.href);
        const panelHeaders = [
          "ytd-playlist-panel-renderer #header-top-row",
          "ytd-playlist-panel-renderer #header-contents",
          "ytd-playlist-panel-renderer #header-description",
          "ytd-playlist-panel-renderer #actions",
          "#playlist .header",
          "ytmusic-queue-header-renderer"
        ];
        let panelHeader = null;
        for (const sel of panelHeaders) {
          const el = document.querySelector(sel);
          if (el) {
            panelHeader = el;
            break;
          }
        }
        if (panelHeader && !panelHeader.querySelector("#soundtube-yt-sidebar-btn")) {
          const sidebarBtn = document.createElement("button");
          sidebarBtn.id = "soundtube-yt-sidebar-btn";
          sidebarBtn.className = "soundtube-yt-panel-btn" + (isJam ? " jam-btn" : "");
          sidebarBtn.title = isJam
            ? "Скачать весь джем (все треки подборки) через SoundTube"
            : "Скачать весь плейлист целиком через SoundTube";
          sidebarBtn.innerHTML = `${SVG_DOWNLOAD} <span id="soundtube-sidebar-label">${isJam ? "🔥 Скачать джем" : "Плейлист"}</span>`;
          sidebarBtn.addEventListener("click", (e) => {
            e.stopPropagation();
            startDownload({
              url: window.location.href,
              is_playlist: true,
              playlist_title: getPlaylistTitle(),
              playlist_items_count: isJam ? getJamTrackCount() : undefined,
              mode: userSettings?.mode || "audio",
              format: userSettings?.mode === "video" ? (userSettings?.videoFormat || "mp4") : (userSettings?.audioFormat || "mp3"),
              audio_quality: userSettings?.audioQuality || "320",
              video_quality: userSettings?.videoQuality || "best"
            });
          });
          panelHeader.appendChild(sidebarBtn);
        }
      }

      // Preferred injection targets: top actions bar
      const targets = [
        "#top-level-buttons-computed",
        "#flexible-item-buttons",
        "#actions #menu",
        "#owner",
        "#meta-contents",
        "ytmusic-player-bar .middle-controls",
        "ytmusic-player-bar #right-controls-buttons",
        "ytmusic-player-bar"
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
