import { captureSelection, listenForAi, runNetworkTool } from "../src/background/ai";
import { listenForLibrary } from "../src/background/library";
import { listenForSkills } from "../src/background/skills";
import { track } from "../src/background/telemetry";
import { installCrashReporter } from "../src/crash";

export default defineBackground(() => {
  installCrashReporter("background", (code) => void track("error", { code }));
  listenForAi();
  listenForLibrary();
  listenForSkills();

  // First install: open the welcome page (onboarding and consent).
  chrome.runtime.onInstalled.addListener((details) => {
    if (details.reason === "install") {
      void chrome.tabs.create({ url: chrome.runtime.getURL("/welcome.html") });
    }
    // Tabs opened before this install or update still run the old, disconnected scripts.
    // Give them fresh ones, so Circle keeps working without reloading every page.
    void refreshOpenTabs();
    chrome.contextMenus.create({
      id: "circle-this",
      title: "Circle this",
      contexts: ["selection", "image", "link", "page"],
    });
  });

  /** Inject this version's content scripts into tabs that were already open. */
  async function refreshOpenTabs() {
    for (const cs of chrome.runtime.getManifest().content_scripts ?? []) {
      if (!cs.js?.length || !cs.matches?.length) continue;
      const tabs = await chrome.tabs.query({ url: cs.matches }).catch(() => [] as chrome.tabs.Tab[]);
      for (const tab of tabs) {
        if (tab.id === undefined || tab.discarded) continue;
        void chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: Boolean(cs.all_frames) }, files: cs.js }).catch(() => {
          // Pages Chrome keeps extensions out of (the Web Store, chrome:// pages).
        });
      }
    }
  }

  // The toolbar button opens the Library side panel.
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });

  chrome.commands.onCommand.addListener((command, tab) => {
    if (command === "open-library" && tab?.windowId !== undefined) {
      void chrome.sidePanel.open({ windowId: tab.windowId });
    }
  });

  // Right-click "Circle this": start a selection that stays on until something is picked.
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    if (info.menuItemId === "circle-this" && tab?.id !== undefined) {
      void chrome.tabs.sendMessage(tab.id, { type: "circle/start", from: "context-menu" }, { frameId: 0 }).catch(() => {
        // No content script on this page (chrome:// pages or sites where Circle closes its eyes).
      });
    }
  });

  // The loader asks for the overlay on the first Alt press in a frame.
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type === "circle/capture" && sender.tab?.windowId !== undefined) {
      captureSelection(sender.tab.windowId, msg.rect, msg.dpr).then(
        (image: string | undefined) => sendResponse({ image }),
        () => sendResponse({}),
      );
      return true;
    }
    if (msg?.type === "circle/agent/tool") {
      void runNetworkTool(String(msg.name), msg.input ?? {}, msg.now).then(sendResponse);
      return true;
    }
    if (msg?.type !== "circle/inject" || sender.tab?.id === undefined) return;
    chrome.scripting
      .executeScript({
        target: { tabId: sender.tab.id, frameIds: [sender.frameId ?? 0] },
        files: ["/overlay.js"],
      })
      .then(
        () => sendResponse({ ok: true }),
        (err: unknown) => sendResponse({ ok: false, error: String(err) }),
      );
    return true; // async response
  });
});
