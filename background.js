const MENU_ID = "main-content-reader-start";

function createContextMenu() {
  chrome.contextMenus.removeAll(() => {
    if (chrome.runtime.lastError) {
      return;
    }
    chrome.contextMenus.create(
      {
        id: MENU_ID,
        title: "Start reading here",
        contexts: ["selection", "page"],
      },
      () => {
        // Ignore duplicate creation errors to keep startup quiet.
        const error = chrome.runtime.lastError;
        if (error && !/Cannot create menu item/.test(error.message)) {
          console.warn("context menu creation failed", error.message);
        }
      }
    );
  });
}

function sendStartRequest(info, tab) {
  if (!tab || typeof tab.id !== "number") {
    return;
  }
  const payload = {
    type: "reader-start-from-context",
    payload: {
      selectionText: info.selectionText || "",
    },
  };
  const options =
    typeof info.frameId === "number" ? { frameId: info.frameId } : undefined;
  const callback = () => {
    // Swallow missing receiver errors (e.g., Chrome internal pages).
    if (chrome.runtime.lastError) {
      return;
    }
  };
  if (options) {
    chrome.tabs.sendMessage(tab.id, payload, options, callback);
  } else {
    chrome.tabs.sendMessage(tab.id, payload, callback);
  }
}

chrome.runtime.onInstalled.addListener(() => {
  createContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  createContextMenu();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId !== MENU_ID) {
    return;
  }
  sendStartRequest(info, tab);
});
