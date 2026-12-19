/**
 * Crash reporting without a crash-reporting vendor: Circle's own uncaught errors become an
 * "error" usage stat with a short code ("crash:overlay:TypeError"). No message text, no stack,
 * no page content, so nothing from a page can leak through an error. Respects the stats switch.
 * Errors from the website itself are ignored (content scripts share the page's window events).
 */
const MAX_REPORTS = 5;

export type Where = "background" | "overlay" | "loader" | "sidepanel" | "settings" | "welcome" | "offscreen";

const OURS = () => {
  try {
    return chrome.runtime.getURL("");
  } catch {
    return "chrome-extension://";
  }
};

export function crashCode(where: Where, err: unknown): string {
  const name = err instanceof Error ? err.name : typeof err === "string" ? "Error" : "Unknown";
  return `crash:${where}:${name.replace(/[^A-Za-z]/g, "").slice(0, 24) || "Error"}`;
}

/** True when the error came from Circle's own code. */
export function isOurs(err: unknown, filename?: string): boolean {
  const base = OURS();
  if (filename) return filename.startsWith(base);
  const stack = err instanceof Error ? err.stack ?? "" : "";
  return stack.includes(base);
}

export function installCrashReporter(where: Where, report: (code: string) => void, target: { addEventListener: Window["addEventListener"] } = globalThis as unknown as Window) {
  let sent = 0;
  const send = (err: unknown, filename?: string) => {
    if (sent >= MAX_REPORTS || !isOurs(err, filename)) return;
    sent++;
    try {
      report(crashCode(where, err));
    } catch {
      // never let reporting cause another error
    }
  };
  target.addEventListener("error", (e: Event) => {
    const ev = e as ErrorEvent;
    send(ev.error, ev.filename || undefined);
  });
  target.addEventListener("unhandledrejection", (e: Event) => send((e as PromiseRejectionEvent).reason));
}

/** For pages and the overlay: report through the background, which applies the stats rules. */
export const reportViaBackground = (code: string) =>
  void chrome.runtime.sendMessage({ type: "circle/track", name: "error", props: { code } }).catch(() => undefined);
