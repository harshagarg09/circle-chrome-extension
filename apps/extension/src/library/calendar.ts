import type { CalendarEvent } from "@circle/shared/ai";
import type { CalendarProvider, FreeBusyResponse, IntegrationsResponse } from "@circle/shared/api";
import { GOOGLE_CLIENT_ID, MICROSOFT_CLIENT_ID } from "../config";
import { authedFetch, isSignedIn } from "./auth";

/** Calendar access from the background: connect (with PKCE), check free time, add the confirmed event. */

const SCOPES: Record<CalendarProvider, string> = {
  google: "openid email https://www.googleapis.com/auth/calendar.freebusy https://www.googleapis.com/auth/calendar.events",
  microsoft: "openid email offline_access https://graph.microsoft.com/Calendars.ReadWrite",
};

export interface CalendarStatus {
  signedIn: boolean;
  available: Record<CalendarProvider, boolean>;
  connections: IntegrationsResponse["connections"];
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function calendarStatus(): Promise<CalendarStatus> {
  const available = { google: !!GOOGLE_CLIENT_ID, microsoft: !!MICROSOFT_CLIENT_ID };
  if (!(await isSignedIn())) return { signedIn: false, available, connections: [] };
  const res = await authedFetch("/integrations").catch(() => null);
  const body = res?.ok ? ((await res.json()) as IntegrationsResponse) : { connections: [] };
  return { signedIn: await isSignedIn(), available, connections: body.connections };
}

export async function connectCalendar(provider: CalendarProvider): Promise<{ ok: boolean; error?: string; email?: string | null }> {
  const clientId = provider === "google" ? GOOGLE_CLIENT_ID : MICROSOFT_CLIENT_ID;
  if (!clientId) return { ok: false, error: "Calendar isn't set up in this build yet." };
  if (!(await isSignedIn())) return { ok: false, error: "Sign in from the Library first." };
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  const state = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const redirectUri = chrome.identity.getRedirectURL();
  const url =
    provider === "google"
      ? new URL("https://accounts.google.com/o/oauth2/v2/auth")
      : new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: SCOPES[provider],
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
    ...(provider === "google" ? { access_type: "offline", prompt: "consent", include_granted_scopes: "true" } : { prompt: "select_account" }),
  }).toString();
  let back: string | undefined;
  try {
    back = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive: true });
  } catch {
    return { ok: false, error: "Connecting was cancelled." };
  }
  const params = new URL(back ?? "about:blank").searchParams;
  if (params.get("state") !== state || !params.get("code")) return { ok: false, error: params.get("error_description") ?? "Connecting was cancelled." };
  const res = await authedFetch(`/integrations/${provider}/connect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: params.get("code"), codeVerifier: verifier, redirectUri }),
  });
  const body = (await res?.json().catch(() => null)) as { ok?: boolean; email?: string | null; error?: { message: string } } | null;
  return res?.ok ? { ok: true, email: body?.email ?? null } : { ok: false, error: body?.error?.message ?? "Couldn't connect the calendar." };
}

export async function disconnectCalendar(provider: CalendarProvider): Promise<{ ok: boolean }> {
  const res = await authedFetch(`/integrations/${provider}`, { method: "DELETE" });
  return { ok: !!res?.ok };
}

type Result<T> = ({ ok: true } & T) | { ok: false; code: string; error: string };

async function post<T>(path: string, body: unknown): Promise<Result<T>> {
  const res = await authedFetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (!res) return { ok: false, code: "signed_out", error: "Sign in from the Library to use your calendar." };
  const json = (await res.json().catch(() => null)) as (T & { error?: { code: string; message: string } }) | null;
  if (!res.ok || !json) return { ok: false, code: json?.error?.code ?? "network", error: json?.error?.message ?? "Can't reach your calendar right now." };
  return { ok: true, ...json };
}

export const freeBusy = (start: string, end: string) => post<FreeBusyResponse>("/integrations/calendar/freebusy", { start, end });
export const addEvent = (event: CalendarEvent, timeZone: string) =>
  post<{ provider: CalendarProvider; link: string | null }>("/integrations/calendar/events", { event, timeZone });
