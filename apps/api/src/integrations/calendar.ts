import type { CalendarEvent } from "@circle/shared/ai";
import type { CalendarProvider } from "@circle/shared/api";

/**
 * Calendar access for Add to calendar: see when the user is busy, and create an event
 * after they confirm. Google Calendar and Microsoft Outlook (Graph), with the narrowest
 * scopes that do the job. Only refresh tokens are kept, encrypted (see crypto.ts).
 */

export interface ClientConfig {
  clientId: string;
  clientSecret: string;
}

export const SCOPES: Record<CalendarProvider, string> = {
  google: "openid email https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.events",
  microsoft: "openid email offline_access https://graph.microsoft.com/Calendars.ReadWrite",
};

const TOKEN_URL: Record<CalendarProvider, string> = {
  google: "https://oauth2.googleapis.com/token",
  microsoft: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
};

export class CalendarError extends Error {
  constructor(
    readonly code: "not_connected" | "reconnect" | "provider" | "bad_request",
    message: string,
  ) {
    super(message);
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  scopes: string;
  email: string | null;
}

/** The email in an ID token that came straight from the provider's token endpoint (over TLS). */
function emailFromIdToken(idToken: unknown): string | null {
  if (typeof idToken !== "string") return null;
  try {
    const payload = JSON.parse(atob(idToken.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))) as Record<string, unknown>;
    const e = payload.email ?? payload.preferred_username;
    return typeof e === "string" ? e.toLowerCase() : null;
  } catch {
    return null;
  }
}

async function tokenCall(provider: CalendarProvider, body: Record<string, string>, fetchFn: typeof fetch): Promise<Tokens> {
  const res = await fetchFn(TOKEN_URL[provider], {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body).toString(),
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof json.access_token !== "string") {
    if (json.error === "invalid_grant") throw new CalendarError("reconnect", "Calendar access was removed. Connect it again.");
    throw new CalendarError("provider", "The calendar service didn't answer. Try again in a moment.");
  }
  return {
    accessToken: json.access_token,
    refreshToken: typeof json.refresh_token === "string" ? json.refresh_token : null,
    scopes: typeof json.scope === "string" ? json.scope : SCOPES[provider],
    email: emailFromIdToken(json.id_token),
  };
}

export function exchangeCode(
  provider: CalendarProvider,
  cfg: ClientConfig,
  code: string,
  codeVerifier: string,
  redirectUri: string,
  fetchFn: typeof fetch = fetch,
) {
  return tokenCall(
    provider,
    {
      grant_type: "authorization_code",
      code,
      code_verifier: codeVerifier,
      redirect_uri: redirectUri,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      ...(provider === "microsoft" ? { scope: SCOPES.microsoft } : {}),
    },
    fetchFn,
  );
}

export function refresh(provider: CalendarProvider, cfg: ClientConfig, refreshToken: string, fetchFn: typeof fetch = fetch) {
  return tokenCall(
    provider,
    {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: cfg.clientId,
      client_secret: cfg.clientSecret,
      ...(provider === "microsoft" ? { scope: SCOPES.microsoft } : {}),
    },
    fetchFn,
  );
}

/** Best effort: tell Google to forget the grant (Microsoft has no per-token revoke for this flow). */
export async function revoke(provider: CalendarProvider, refreshToken: string, fetchFn: typeof fetch = fetch) {
  if (provider !== "google") return;
  await fetchFn(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(refreshToken)}`, { method: "POST" }).catch(() => undefined);
}

export interface Busy {
  start: string;
  end: string;
}

async function api(fetchFn: typeof fetch, url: string, accessToken: string, init: RequestInit = {}) {
  const res = await fetchFn(url, {
    ...init,
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json", ...(init.headers as Record<string, string>) },
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (res.status === 401 || res.status === 403) throw new CalendarError("reconnect", "Calendar access was removed. Connect it again.");
  if (!res.ok) throw new CalendarError("provider", "The calendar service didn't answer. Try again in a moment.");
  return json;
}

/** Busy times between two absolute instants (ISO). Returned as ISO instants in UTC. */
export async function freeBusy(provider: CalendarProvider, accessToken: string, start: string, end: string, fetchFn: typeof fetch = fetch): Promise<Busy[]> {
  if (provider === "google") {
    const json = await api(fetchFn, "https://www.googleapis.com/calendar/v3/freeBusy", accessToken, {
      method: "POST",
      body: JSON.stringify({ timeMin: start, timeMax: end, items: [{ id: "primary" }] }),
    });
    const busy = (json.calendars?.primary?.busy ?? []) as { start: string; end: string }[];
    return busy.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() }));
  }
  const url = new URL("https://graph.microsoft.com/v1.0/me/calendarView");
  url.searchParams.set("startDateTime", start);
  url.searchParams.set("endDateTime", end);
  url.searchParams.set("$select", "start,end,showAs");
  const json = await api(fetchFn, url.toString(), accessToken, { headers: { Prefer: 'outlook.timezone="UTC"' } });
  const items = (json.value ?? []) as { start: { dateTime: string }; end: { dateTime: string }; showAs?: string }[];
  return items
    .filter((i) => i.showAs !== "free")
    .map((i) => ({ start: new Date(`${i.start.dateTime.replace(/Z$/, "")}Z`).toISOString(), end: new Date(`${i.end.dateTime.replace(/Z$/, "")}Z`).toISOString() }));
}

/** "2026-12-10" plus one day, for all-day events (the end date is exclusive). */
function nextDay(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** "2026-12-10T15:00" plus an hour, keeping it a local time without an offset. */
function plusHour(local: string) {
  const d = new Date(`${local}:00Z`);
  d.setUTCHours(d.getUTCHours() + 1);
  return d.toISOString().slice(0, 16);
}

/** Create the event the user confirmed. Times are local to the user's time zone. Returns a link to it. */
export async function createEvent(
  provider: CalendarProvider,
  accessToken: string,
  ev: CalendarEvent,
  timeZone: string,
  fetchFn: typeof fetch = fetch,
): Promise<string | null> {
  const allDay = ev.allDay || ev.start.length === 10;
  const startDate = ev.start.slice(0, 10);
  const endLocal = ev.end ?? (allDay ? startDate : plusHour(ev.start));
  if (provider === "google") {
    const when = allDay
      ? { start: { date: startDate }, end: { date: nextDay(endLocal.slice(0, 10)) } }
      : { start: { dateTime: `${ev.start}:00`, timeZone }, end: { dateTime: `${endLocal}:00`, timeZone } };
    const json = await api(fetchFn, "https://www.googleapis.com/calendar/v3/calendars/primary/events", accessToken, {
      method: "POST",
      body: JSON.stringify({
        summary: ev.title,
        location: ev.location,
        description: ev.notes,
        ...when,
        reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 15 }] },
      }),
    });
    return typeof json.htmlLink === "string" ? json.htmlLink : null;
  }
  const json = await api(fetchFn, "https://graph.microsoft.com/v1.0/me/events", accessToken, {
    method: "POST",
    body: JSON.stringify({
      subject: ev.title,
      isAllDay: allDay,
      start: { dateTime: allDay ? `${startDate}T00:00:00` : `${ev.start}:00`, timeZone },
      end: { dateTime: allDay ? `${nextDay(endLocal.slice(0, 10))}T00:00:00` : `${endLocal}:00`, timeZone },
      ...(ev.location ? { location: { displayName: ev.location } } : {}),
      ...(ev.notes ? { body: { contentType: "text", content: ev.notes } } : {}),
      isReminderOn: true,
      reminderMinutesBeforeStart: 15,
    }),
  });
  return typeof json.webLink === "string" ? json.webLink : null;
}
