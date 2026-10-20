// SoundTube Grabber - SoundCloud Content Script
// Injects download actions into track pages, feed lists, and persistent bottom player

(function () {
  "use strict";

  const SVG_DOWNLOAD = `
    <svg viewBox="0 0 24 24">
      <path d="M19.35 10.04C18.67 6.59 15.64 4 12 4 9.11 4 6.6 5.64 5.35 8.04 2.34 8.36 0 10.91 0 14c0 3.31 2.69 6 6 6h13c2.76 0 5-2.24 5-5 0-2.64-2.05-4.78-4.65-4.96zM17 13l-5 5-5-5h3V9h4v4h3z"/>
    </svg>
  `;

  let userSettings = null;
  const activeButtons = new Map(); // download_id -> btnElement

  async function init() {
    try {
      userSettings = await browser.runtime.sendMessage({ action: "GET_SETTINGS" });
      if (userSettings && userSettings.injectSoundCloud === false) {
        return;
      }
    } catch (e) {
      console.warn("SoundTube: Could not fetch settings", e);
    }

    setupMessageListener();
    scanAndInject();

    let scDebounceTimer = null;
    const observer = new MutationObserver(() => {
      if (scDebounceTimer) clearTimeout(scDebounceTimer);
      scDebounceTimer = setTimeout(() => {
        scanAndInject();
      }, 200);
    });

    observer.observe(document.body, {
      childList: true,
      subtree: true
    });
  }

  function setupMessageListener() {
    browser.runtime.onMessage.addListener((msg) => {
      if (msg.type === "DOWNLOAD_UPDATE") {
        const dl = msg.download;
        const btn = activeButtons.get(dl.id);
        if (btn) {
          updateButtonState(btn, dl);
        }
      }
    });
  }

  function createButton(trackUrlResolver) {
    const container = document.createElement("div");
    container.className = "soundtube-sc-btn-container";

    const btn = document.createElement("button");
    btn.className = "soundtube-sc-btn";
    btn.innerHTML = `${SVG_DOWNLOAD} <span>Скачать</span>`;
    btn.title = "Скачать трек через SoundTube";

    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      e.preventDefault();

      const url = trackUrlResolver();
      if (!url) {
        alert("Не удалось определить ссылку на трек SoundCloud");
        return;
      }

      btn.className = "soundtube-sc-btn loading";
      btn.querySelector("span").textContent = "...";

      browser.runtime.sendMessage({
        action: "START_DOWNLOAD",
        params: {
          url: url,
          mode: "audio",
          format: userSettings?.audioFormat || "mp3",
          audio_quality: userSettings?.audioQuality || "320"
        }
      }).then((res) => {
        if (res && res.download_id) {
          activeButtons.set(res.download_id, btn);
        }
      }).catch((err) => {
        btn.className = "soundtube-sc-btn error";
        btn.querySelector("span").textContent = "Ошибка";
        setTimeout(() => resetButton(btn), 3000);
      });
    });

    container.appendChild(btn);
    return container;
  }

  function updateButtonState(btn, dl) {
    const span = btn.querySelector("span");
    if (!span) return;

    if (dl.status === "downloading") {
      btn.className = "soundtube-sc-btn loading";
      span.textContent = `${dl.percent || 0}%`;
    } else if (dl.status === "processing") {
      btn.className = "soundtube-sc-btn loading";
      span.textContent = "Конвертация";
    } else if (dl.status === "complete") {
      btn.className = "soundtube-sc-btn success";
      span.textContent = "✓ Готово";
      setTimeout(() => resetButton(btn), 4000);
    } else if (dl.status === "error") {
      btn.className = "soundtube-sc-btn error";
      span.textContent = "✕ Сбой";
      setTimeout(() => resetButton(btn), 4000);
    }
  }

  function resetButton(btn) {
    btn.className = "soundtube-sc-btn";
    const span = btn.querySelector("span");
    if (span) span.textContent = "Скачать";
  }

  function scanAndInject() {
    // 1. Track main view button groups
    const actionGroups = document.querySelectorAll(".soundActions .sc-button-group:not(.soundtube-processed)");
    actionGroups.forEach((group) => {
      group.classList.add("soundtube-processed");

      // Find nearest sound item or use current URL
      const soundItem = group.closest(".soundList__item, .sound__content, .sound");
      const titleLink = soundItem ? soundItem.querySelector("a.soundTitle__title") : null;

      const urlResolver = () => {
        if (titleLink && titleLink.href) {
          return titleLink.href;
        }
        return window.location.href;
      };

      const btn = createButton(urlResolver);
      group.appendChild(btn);
    });

    // 2. Persistent bottom player
    const bottomBadge = document.querySelector(".playbackSoundBadge__actions:not(.soundtube-processed)");
    if (bottomBadge) {
      bottomBadge.classList.add("soundtube-processed");
      const urlResolver = () => {
        const link = document.querySelector(".playbackSoundBadge__titleLink");
        return link ? link.href : window.location.href;
      };

      const btn = createButton(urlResolver);
      bottomBadge.appendChild(btn);
    }
  }

  init();
})();
