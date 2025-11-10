const DEFAULT_WPM = 220;

function queryActiveTab(callback) {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError || !tabs.length) {
      callback(null);
      return;
    }
    callback(tabs[0]);
  });
}

function sendToActiveTab(message) {
  return new Promise((resolve, reject) => {
    queryActiveTab((tab) => {
      if (!tab) {
        reject(new Error("No active tab"));
        return;
      }
      chrome.tabs.sendMessage(tab.id, message, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response);
      });
    });
  });
}

function updateStatus({ playing, wpm, totalWords, index }) {
  const toggleBtn = document.getElementById("toggle");
  const statusLabel = document.getElementById("status");
  const wpmInput = document.getElementById("wpm");

  if (typeof playing === "boolean") {
    const existingTotal = Number(statusLabel.dataset.totalWords || "0");
    const existingIndex = Number(statusLabel.dataset.activeIndex || "-1");
    const total = Number.isFinite(totalWords) ? totalWords : existingTotal;
    const currentIndex = Number.isFinite(index) ? index : existingIndex;
    statusLabel.dataset.totalWords = String(total);
    statusLabel.dataset.activeIndex = String(currentIndex);
    toggleBtn.textContent = playing ? "Pause" : "Play";
    if (playing) {
      statusLabel.textContent =
        total > 0 ? `Playing (${currentIndex + 1}/${total})` : "Playing";
    } else if (total > 0) {
      statusLabel.textContent = "Paused";
    } else {
      statusLabel.textContent = "Idle";
    }
  }
  if (Number.isFinite(wpm) && wpm > 0) {
    wpmInput.value = String(Math.round(wpm));
  }
}

function onPopupReady() {
  const toggleBtn = document.getElementById("toggle");
  const wpmInput = document.getElementById("wpm");
  const statusLabel = document.getElementById("status");

  wpmInput.value = String(DEFAULT_WPM);
  statusLabel.textContent = "Connecting...";
  statusLabel.dataset.totalWords = "0";

  sendToActiveTab({ type: "reader-sync" })
    .then((response) => {
      if (!response) {
        statusLabel.textContent = "Ready";
        return;
      }
      updateStatus({
        playing: response.playing,
        wpm: response.wpm,
        totalWords: response.totalWords,
        index: response.index,
        mode: response.mode,
      });
    })
    .catch(() => {
      statusLabel.textContent = "Reader unavailable";
      toggleBtn.disabled = true;
      wpmInput.disabled = true;
    });

  toggleBtn.addEventListener("click", () => {
    toggleBtn.disabled = true;
    sendToActiveTab({ type: "reader-toggle" })
      .then((response) => {
        if (response && typeof response.playing === "boolean") {
          updateStatus(response);
        }
      })
      .catch(() => {})
      .finally(() => {
        toggleBtn.disabled = false;
      });
  });

  wpmInput.addEventListener("change", () => {
    const value = Number(wpmInput.value);
    if (!Number.isFinite(value) || value <= 0) {
      wpmInput.value = String(DEFAULT_WPM);
    }
    const normalized = Math.max(60, Math.min(value, 1200));
    wpmInput.value = String(normalized);
    sendToActiveTab({ type: "reader-set-wpm", payload: { wpm: normalized } })
      .then((response) => {
        if (response && Number.isFinite(response.wpm)) {
          updateStatus(response);
        }
      })
      .catch(() => {});
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (!message || message.type !== "reader-status") {
      return;
    }
    updateStatus(message.payload || {});
  });
}

document.addEventListener("DOMContentLoaded", onPopupReady);
