/**
 * The user's choices, in chrome.storage.local so the page loader, the overlay,
 * the background and the extension pages all read the same values.
 */
export interface Settings {
  /** Pressed "Sounds good" on the Before we start card. Nothing is read before this. */
  consent: boolean;
  consentAt: number | null;
  /** "Help improve Circle": anonymous usage stats (no page content). */
  telemetry: boolean;
  /** "Things I've learned": sign-off, name. Off means nothing new is learned and nothing learned is used. */
  learning: boolean;
  /** Suggestions on their own (phase 5); off by default. */
  suggestions: boolean;
  /** Hold Alt and speak. Off until the user turns it on and allows the microphone. */
  voice: boolean;
  /** Questions you type may search the web when the page doesn't have the answer. Search words never include personal details. */
  webSearch: boolean;
  /** "Pause Circle for 1 hour": Circle stays asleep until this time (ms). */
  pausedUntil: number;
}

export const SETTINGS_KEY = "circle.settings";

export const DEFAULT_SETTINGS: Settings = {
  consent: false,
  consentAt: null,
  telemetry: true,
  learning: true,
  suggestions: false,
  voice: false,
  webSearch: true,
  pausedUntil: 0,
};

export async function getSettings(): Promise<Settings> {
  const got = (await chrome.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY] as Partial<Settings> | undefined;
  return { ...DEFAULT_SETTINGS, ...got };
}

export async function setSettings(changes: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...changes };
  await chrome.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export function onSettings(fn: (s: Settings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && changes[SETTINGS_KEY]) fn({ ...DEFAULT_SETTINGS, ...(changes[SETTINGS_KEY].newValue as Partial<Settings>) });
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export const isPaused = (s: Settings, now = Date.now()) => s.pausedUntil > now;

/** Sites the user added on What I know (mirrored here by the background for the page loader). */
export const BLOCKED_KEY = "circle.blocked";
