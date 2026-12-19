import type { CalendarEvent } from "@circle/shared/ai";
import type { CalendarProvider, SharedExample } from "@circle/shared/api";
import type { TelemetryEventName } from "@circle/shared/events";
import { API_URL } from "../config";
import { authedFetch } from "../library/auth";
import { addEvent, calendarStatus, connectCalendar, disconnectCalendar, freeBusy } from "../library/calendar";
import { learnFact, listBlocked, listFacts } from "../library/repo";
import { BLOCKED_KEY, getSettings, onSettings } from "../settings";
import { installId } from "./ai";
import { clearTelemetry, flush, track, type Props } from "./telemetry";

/**
 * Phase 4 in the background: what the page loader needs to know (blocked sites, memory),
 * usage stats, calendar calls, shared examples and the voice relay.
 */
export type TrustMessage =
  | { type: "circle/track"; name: TelemetryEventName; props?: Props }
  | { type: "circle/learn"; kind: "signoff" | "name"; value: string }
  | { type: "circle/changed" }
  | { type: "circle/needs-consent" }
  | { type: "circle/calendar/status" }
  | { type: "circle/calendar/connect"; provider: CalendarProvider }
  | { type: "circle/calendar/disconnect"; provider: CalendarProvider }
  | { type: "circle/calendar/freebusy"; start: string; end: string }
  | { type: "circle/calendar/add"; event: CalendarEvent; timeZone: string }
  | { type: "circle/feedback/share"; example: SharedExample }
  | { type: "circle/voice/start"; lang?: string }
  | { type: "circle/voice/stop" }
  | { type: "circle/voice/cancel" };

const MEMORY_KEY = "circle.memory";
const CONSENT_NUDGE = "circle.consentNudgeAt";

/** The page loader can't read the Library database, so the bits it needs are copied to storage. */
export async function refreshMirrors(): Promise<void> {
  const [blocked, facts, s] = await Promise.all([listBlocked(), listFacts(), getSettings()]);
  const memory: Record<string, string> = {};
  if (s.learning) {
    for (const f of facts) {
      if (f.kind === "signoff") memory.signoff = f.value;
      if (f.kind === "name") memory.firstName = f.value;
    }
  }
  await chrome.storage.local.set({ [BLOCKED_KEY]: blocked.map((b) => b.pattern), [MEMORY_KEY]: memory });
}

// ---------- voice relay: tab ⇄ background ⇄ offscreen document ----------

let voiceTarget: { tabId: number; frameId: number } | null = null;

async function ensureOffscreen() {
  const url = chrome.runtime.getURL("/offscreen.html");
  const existing = await chrome.runtime.getContexts?.({ contextTypes: ["OFFSCREEN_DOCUMENT" as chrome.runtime.ContextType], documentUrls: [url] });
  if (existing?.length) return;
  await chrome.offscreen.createDocument({
    url: "/offscreen.html",
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: "Speech recognition while the user holds Alt and speaks a question.",
  });
}

const toOffscreen = (type: string, extra: Record<string, unknown> = {}) =>
  chrome.runtime.sendMessage({ type, to: "offscreen", ...extra }).catch(() => undefined);

function toVoiceTab(msg: Record<string, unknown>) {
  if (!voiceTarget) return;
  void chrome.tabs.sendMessage(voiceTarget.tabId, msg, { frameId: voiceTarget.frameId }).catch(() => undefined);
}

// ---------------------------------------------------------------------------

async function handle(msg: TrustMessage, sender: chrome.runtime.MessageSender, onChanged: () => void): Promise<unknown> {
  switch (msg.type) {
    case "circle/track": {
      const domain = sender.tab?.url ?? sender.url;
      await track(msg.name, { ...msg.props, ...(msg.props && "domain" in msg.props ? { domain } : {}) });
      return { ok: true };
    }
    case "circle/learn": {
      if (!(await getSettings()).learning) return { ok: false };
      await learnFact(msg.kind, msg.value);
      await refreshMirrors();
      return { ok: true };
    }
    case "circle/changed":
      onChanged();
      await refreshMirrors();
      return { ok: true };
    case "circle/needs-consent": {
      // Holding Alt before consenting opens the welcome page, at most twice a day.
      const last = ((await chrome.storage.local.get(CONSENT_NUDGE))[CONSENT_NUDGE] as number | undefined) ?? 0;
      if (Date.now() - last > 12 * 3600_000) {
        await chrome.storage.local.set({ [CONSENT_NUDGE]: Date.now() });
        await chrome.tabs.create({ url: chrome.runtime.getURL("/welcome.html") });
      }
      return { ok: true };
    }
    case "circle/calendar/status":
      return calendarStatus();
    case "circle/calendar/connect":
      return connectCalendar(msg.provider);
    case "circle/calendar/disconnect":
      return disconnectCalendar(msg.provider);
    case "circle/calendar/freebusy":
      return freeBusy(msg.start, msg.end);
    case "circle/calendar/add": {
      const r = await addEvent(msg.event, msg.timeZone);
      if (r.ok) void track("event_added", { provider: r.provider });
      return r;
    }
    case "circle/feedback/share": {
      const init: RequestInit = {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Circle-Install": await installId() },
        body: JSON.stringify(msg.example),
      };
      const res = (await authedFetch("/feedback/example", init).catch(() => null)) ?? (await fetch(`${API_URL}/feedback/example`, init).catch(() => null));
      return { ok: !!res?.ok };
    }
    case "circle/voice/start": {
      if (sender.tab?.id === undefined) return { ok: false };
      if (!(await getSettings()).voice) return { ok: false, code: "off" };
      voiceTarget = { tabId: sender.tab.id, frameId: sender.frameId ?? 0 };
      try {
        await ensureOffscreen();
      } catch {
        return { ok: false, code: "unsupported" };
      }
      await toOffscreen("voice/start", { lang: msg.lang });
      return { ok: true };
    }
    case "circle/voice/stop":
      await toOffscreen("voice/stop");
      return { ok: true };
    case "circle/voice/cancel":
      await toOffscreen("voice/cancel");
      voiceTarget = null;
      return { ok: true };
  }
}

const TYPES = new Set([
  "circle/track", "circle/learn", "circle/changed", "circle/needs-consent", "circle/calendar/status", "circle/calendar/connect",
  "circle/calendar/disconnect", "circle/calendar/freebusy", "circle/calendar/add", "circle/feedback/share",
  "circle/voice/start", "circle/voice/stop", "circle/voice/cancel",
]);

export function listenForTrust(onChanged: () => void) {
  chrome.runtime.onMessage.addListener((msg: TrustMessage & { to?: string; text?: string; final?: boolean; code?: string }, sender, sendResponse) => {
    // From the offscreen document: forward speech to the tab that asked.
    if (msg?.to === "background") {
      if (msg.type === ("voice/text" as string)) toVoiceTab({ type: "circle/voice/text", text: msg.text, final: msg.final });
      if (msg.type === ("voice/error" as string)) toVoiceTab({ type: "circle/voice/error", code: msg.code });
      return;
    }
    if (!TYPES.has(msg?.type)) return;
    handle(msg, sender, onChanged).then(sendResponse, (e: unknown) => sendResponse({ ok: false, error: String(e) }));
    return true;
  });

  onSettings((s) => {
    if (!s.telemetry || !s.consent) void clearTelemetry();
    void refreshMirrors();
  });

  chrome.alarms.create("circle-telemetry", { periodInMinutes: 1 });
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === "circle-telemetry") void flush();
  });
  void refreshMirrors();
}
