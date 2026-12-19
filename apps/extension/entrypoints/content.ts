import { hostMatches, isBlockedHost } from "../src/config";
import { extensionAlive } from "../src/alive";
import { retireOverlay } from "../src/overlay/types";
import { BLOCKED_KEY, getSettings, isPaused, onSettings, type Settings } from "../src/settings";

/**
 * The loader: tiny, runs on every page and frame, does nothing until Alt is held.
 * On the first Alt press it asks the background to inject the overlay, so the
 * overlay is ready by the time the 150 ms hold completes.
 */
export default defineContentScript({
  matches: ["<all_urls>"],
  allFrames: true,
  runAt: "document_idle",
  main() {
    if (isBlockedHost(location.hostname)) return; // Circle closes its eyes here.

    // After an update the background injects a fresh loader into open tabs. The newest
    // loader's stamp is on the page; an older, disconnected one steps aside when it sees it.
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const root = document.documentElement;
    root.dataset.circleLoader = stamp;

    // The user's own choices: consent, a pause, and sites they added on What I know.
    let settings: Settings | null = null;
    let blocked: string[] = [];
    const ready = Promise.all([
      getSettings().then((s) => (settings = s)),
      chrome.storage.local.get(BLOCKED_KEY).then((r) => (blocked = (r[BLOCKED_KEY] as string[] | undefined) ?? [])),
    ]).catch(() => undefined);
    onSettings((s) => {
      settings = s;
      if (isPaused(s) || !s.consent) stop();
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[BLOCKED_KEY]) {
        blocked = (changes[BLOCKED_KEY].newValue as string[] | undefined) ?? [];
        if (asleep()) stop();
      }
    });
    const asleep = () =>
      !settings || !settings.consent || isPaused(settings) || blocked.some((p) => hostMatches(location.hostname, p.startsWith("*.") ? p : `*.${p}`));

    const HOLD_MS = 150;
    let timer: number | undefined;
    let active = false;
    let overlay: Promise<boolean> | null = null;

    const ensureOverlay = (): Promise<boolean> => {
      const current = globalThis.__circle;
      // An overlay from an older build (no alive check) can only be left over from before an update.
      if (current?.alive?.()) return Promise.resolve(true);
      if (current) {
        retireOverlay(); // left over from before an update
        overlay = null;
      }
      overlay ??= chrome.runtime
        .sendMessage({ type: "circle/inject" })
        .then((r: { ok?: boolean } | undefined) => Boolean(r?.ok) && Boolean(globalThis.__circle))
        .catch(() => false)
        .then((ok) => {
          if (!ok) overlay = null; // allow a retry on the next Alt press
          return ok;
        });
      return overlay;
    };

    // The last pointer position, so a still mouse over something gets it hugged when Alt is held.
    let point: { x: number; y: number } | undefined;
    window.addEventListener("pointermove", (e) => (point = { x: e.clientX, y: e.clientY }), { passive: true, capture: true });

    const start = (source: "alt" | "menu") => {
      active = true;
      document.documentElement.dataset.circleActive = "true";
      void ensureOverlay().then((ok) => {
        if (ok && (active || source === "menu")) globalThis.__circle?.activate({ source, point });
      });
    };

    const stop = () => {
      window.clearTimeout(timer);
      timer = undefined;
      if (active) {
        delete document.documentElement.dataset.circleActive;
        globalThis.__circle?.deactivate();
      }
      active = false;
    };

    /**
     * This copy lost its connection to the extension (Circle was reloaded or updated).
     * Stand down, and if no fresh copy took over this tab, say how to get Circle back.
     */
    let retired = false;
    const retire = () => {
      if (retired) return;
      retired = true;
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", stop);
      if (root.dataset.circleLoader !== stamp) return; // a fresh copy is running here
      retireOverlay();
      delete root.dataset.circleActive;
      if (window !== window.top) return;
      const note = document.createElement("div");
      note.setAttribute("role", "status");
      note.textContent = "Circle was updated. Reload this page to use it here.";
      note.style.cssText =
        "all:initial;position:fixed;z-index:2147483647;left:50%;bottom:24px;transform:translateX(-50%);background:#1d2340;color:#fff;font:500 13px/1.4 system-ui,sans-serif;padding:10px 16px;border-radius:12px;box-shadow:0 6px 24px rgba(0,0,0,.25)";
      document.body?.append(note);
      window.setTimeout(() => note.remove(), 6000);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Alt" && !extensionAlive()) return retire();
      handleKeyDown(e);
    };

    window.addEventListener("keydown", onKeyDown, true);
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key !== "Alt") {
        // Alt combined with another key is a browser or site shortcut: let it through.
        if (e.altKey && !active) stop();
        return;
      }
      if (e.repeat || timer !== undefined || active) return;
      // Settings load in a few milliseconds; a hold that starts sooner waits for them.
      const begin = () => {
        if (asleep()) {
          // Nothing is read before "Sounds good" on the welcome page; offer it (rarely) instead.
          if (settings && !settings.consent && window === window.top) void chrome.runtime.sendMessage({ type: "circle/needs-consent" }).catch(() => undefined);
          stop();
          return false;
        }
        void ensureOverlay(); // warm up while the hold completes
        return true;
      };
      timer = window.setTimeout(() => {
        if (!asleep()) start("alt");
      }, HOLD_MS);
      if (settings) begin();
      else void ready.then(() => timer !== undefined && begin());
    }
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key !== "Alt") return;
      // Stop Windows from focusing the browser menu after a Circle gesture.
      if (active) e.preventDefault();
      stop();
    };
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", stop);

    chrome.runtime.onMessage.addListener((msg) => {
      if (msg?.type === "circle/start" && window === window.top && !asleep() && !retired) start("menu");
    });
  },
});
