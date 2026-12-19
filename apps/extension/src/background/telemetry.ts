import { domainOf, telemetryEvents, type TelemetryEventName } from "@circle/shared/events";
import { POSTHOG_HOST, POSTHOG_KEY } from "../config";
import { getSettings } from "../settings";
import { installId } from "./ai";

/**
 * Tier 1 of "Learning from users": anonymous behaviour events, never page content.
 * Only properties listed in packages/shared/src/events.ts get through; anything else is dropped.
 * Off when the user turns off "Help improve Circle", before consent, or when no key is built in.
 */
type Value = string | number | boolean | string[];
export type Props = Record<string, unknown>;

const RECENT = "circle.telemetry.recent";
const MAX_STRING = 60;

/** Keeps only the event's allowed properties, with plain short values. Domains are reduced to a hostname. */
export function sanitize(name: TelemetryEventName, props: Props): Record<string, Value> {
  const allowed = telemetryEvents[name] as readonly string[];
  const out: Record<string, Value> = {};
  for (const key of allowed) {
    const v = props[key];
    if (v === undefined || v === null) continue;
    if (key === "domain") {
      const d = typeof v === "string" ? domainOf(v.includes("://") ? v : `https://${v}`) : null;
      if (d) out.domain = d;
      continue;
    }
    if (typeof v === "number" && Number.isFinite(v)) out[key] = Math.round(v);
    else if (typeof v === "boolean") out[key] = v;
    else if (typeof v === "string") out[key] = v.slice(0, MAX_STRING);
    else if (Array.isArray(v)) out[key] = v.filter((x): x is string => typeof x === "string").slice(0, 10).map((x) => x.slice(0, MAX_STRING));
  }
  return out;
}

interface Queued {
  event: string;
  properties: Record<string, Value>;
  timestamp: string;
}

let queue: Queued[] = [];
let plan = "free";
export const setTelemetryPlan = (p: string) => {
  plan = p;
};

export async function track(name: TelemetryEventName, props: Props = {}): Promise<void> {
  if (!(name in telemetryEvents)) return;
  const s = await getSettings();
  if (!s.consent || !s.telemetry) return;
  const ev: Queued = {
    event: name,
    properties: {
      ...sanitize(name, props),
      plan,
      version: chrome.runtime.getManifest().version,
      browser: navigator.userAgent.includes("Edg/") ? "edge" : "chrome",
    },
    timestamp: new Date().toISOString(),
  };
  queue.push(ev);
  // The last few events, so What I know can show exactly what is sent. One write at a time,
  // so events that arrive together don't overwrite each other.
  recentWrites = recentWrites.then(async () => {
    const recent = ((await chrome.storage.local.get(RECENT))[RECENT] as Queued[] | undefined) ?? [];
    await chrome.storage.local.set({ [RECENT]: [ev, ...recent].slice(0, 20) });
  });
  await recentWrites;
  if (queue.length >= 20) void flush();
}

let recentWrites: Promise<void> = Promise.resolve();

export async function flush(): Promise<void> {
  if (!queue.length || !POSTHOG_KEY) {
    if (!POSTHOG_KEY) queue = [];
    return;
  }
  const batch = queue;
  queue = [];
  const distinct = await installId();
  try {
    const res = await fetch(`${POSTHOG_HOST}/batch/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: POSTHOG_KEY,
        batch: batch.map((e) => ({ ...e, properties: { ...e.properties, distinct_id: distinct, $process_person_profile: false } })),
      }),
    });
    if (!res.ok && res.status >= 500) queue.unshift(...batch.slice(-100));
  } catch {
    queue.unshift(...batch.slice(-100)); // offline: try again next time
  }
}

/** Turning stats off also throws away anything not yet sent. */
export async function clearTelemetry(): Promise<void> {
  queue = [];
  recentWrites = recentWrites.then(() => chrome.storage.local.remove(RECENT));
  await recentWrites;
}
