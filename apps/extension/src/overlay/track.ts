import type { TelemetryEventName } from "@circle/shared/events";

/**
 * Usage stats from the page. Page text never goes in: the background keeps only the
 * properties allowed for each event, and `domain: true` becomes this tab's domain there.
 */
export function track(name: TelemetryEventName, props: Record<string, string | number | boolean | string[] | true> = {}) {
  // Stats must never stop an action: after an update, sendMessage throws instead of rejecting.
  try {
    void chrome.runtime.sendMessage({ type: "circle/track", name, props }).catch(() => undefined);
  } catch {
    /* disconnected from the extension; the loader will hand over to a fresh copy */
  }
}
