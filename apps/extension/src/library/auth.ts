import type { AuthProvider, MeResponse, SessionTokens } from "@circle/shared/api";
import { API_URL, AUTH_DEV, GOOGLE_CLIENT_ID, MICROSOFT_CLIENT_ID } from "../config";

/**
 * Sign-in and the signed-in session. Runs in the background only.
 * Tokens stay in chrome.storage.local, which pages can't read.
 */
const AUTH = "circle.auth";
const ME = "circle.me";

interface Stored {
  accessToken: string;
  accessExpiresAt: number;
  refreshToken: string;
}

export type AccountState =
  | { signedIn: false; available: { google: boolean; microsoft: boolean; dev: boolean } }
  | { signedIn: true; me: MeResponse | null };

export class AuthError extends Error {}

const get = async () => (await chrome.storage.local.get(AUTH))[AUTH] as Stored | undefined;
const save = (t: SessionTokens) =>
  chrome.storage.local.set({ [AUTH]: { accessToken: t.accessToken, refreshToken: t.refreshToken, accessExpiresAt: Date.now() + (t.expiresIn - 60) * 1000 } satisfies Stored });

export async function isSignedIn(): Promise<boolean> {
  return !!(await get());
}

async function exchange(path: string, body: unknown): Promise<SessionTokens> {
  const res = await fetch(`${API_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => null)) as (SessionTokens & { error?: { message: string } }) | null;
  if (!res.ok || !json?.accessToken) throw new AuthError(json?.error?.message ?? "Sign-in didn't work. Please try again.");
  return json;
}

const randomString = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Opens the provider's sign-in window and returns its ID token (OpenID Connect, implicit flow, with a nonce). */
async function providerIdToken(provider: AuthProvider, nonce: string): Promise<string> {
  const redirect = chrome.identity.getRedirectURL();
  const state = randomString();
  const url =
    provider === "google"
      ? new URL("https://accounts.google.com/o/oauth2/v2/auth")
      : new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  url.search = new URLSearchParams({
    client_id: provider === "google" ? GOOGLE_CLIENT_ID : MICROSOFT_CLIENT_ID,
    response_type: "id_token",
    redirect_uri: redirect,
    scope: "openid email profile",
    nonce,
    state,
    prompt: "select_account",
    ...(provider === "microsoft" ? { response_mode: "fragment" } : {}),
  }).toString();
  const back = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive: true });
  const params = new URLSearchParams(new URL(back ?? "about:blank").hash.slice(1));
  if (params.get("state") !== state) throw new AuthError("Sign-in was interrupted. Please try again.");
  const idToken = params.get("id_token");
  if (!idToken) throw new AuthError(params.get("error_description") ?? "Sign-in was cancelled.");
  return idToken;
}

export async function signIn(provider: AuthProvider | "dev", email?: string): Promise<void> {
  let tokens: SessionTokens;
  if (provider === "dev") {
    if (!AUTH_DEV) throw new AuthError("Developer sign-in is off in this build.");
    tokens = await exchange("/auth/dev", { email, name: email?.split("@")[0] });
  } else {
    const clientId = provider === "google" ? GOOGLE_CLIENT_ID : MICROSOFT_CLIENT_ID;
    if (!clientId) throw new AuthError("Sign-in isn't set up in this build yet.");
    const nonce = randomString() + randomString();
    tokens = await exchange(`/auth/${provider}`, { idToken: await providerIdToken(provider, nonce), nonce });
  }
  await save(tokens);
}

export async function signOut(): Promise<void> {
  const t = await get();
  await chrome.storage.local.remove([AUTH, ME]);
  if (t) await fetch(`${API_URL}/auth/signout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: t.refreshToken }) }).catch(() => undefined);
}

let refreshing: Promise<string | null> | null = null;

/** A fresh access token, refreshing (once, even if many calls ask at the same time) when needed. */
async function accessToken(force = false): Promise<string | null> {
  const t = await get();
  if (!t) return null;
  if (!force && t.accessExpiresAt > Date.now()) return t.accessToken;
  refreshing ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/auth/refresh`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ refreshToken: t.refreshToken }) });
      if (res.status === 401) {
        await chrome.storage.local.remove([AUTH, ME]); // the session ended elsewhere: signed out, Library stays on the device
        return null;
      }
      if (!res.ok) return null;
      const fresh = (await res.json()) as SessionTokens;
      await save(fresh);
      return fresh.accessToken;
    } catch {
      return null;
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

/** fetch() to the API with the session attached; retries once after refreshing an expired token. */
export async function authedFetch(path: string, init: RequestInit = {}): Promise<Response | null> {
  let token = await accessToken();
  if (!token) return null;
  const call = (tk: string) => fetch(`${API_URL}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${tk}` } });
  let res = await call(token);
  if (res.status === 401) {
    token = await accessToken(true);
    if (!token) return null;
    res = await call(token);
  }
  return res;
}

/** Plan and usage, refreshed from the API when online; the last copy otherwise. */
export async function account(refresh = true): Promise<AccountState> {
  if (!(await isSignedIn())) {
    return { signedIn: false, available: { google: !!GOOGLE_CLIENT_ID, microsoft: !!MICROSOFT_CLIENT_ID, dev: AUTH_DEV } };
  }
  let me = ((await chrome.storage.local.get(ME))[ME] as MeResponse | undefined) ?? null;
  if (refresh) {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const res = await authedFetch(`/me?tz=${encodeURIComponent(tz)}`).catch(() => null);
    if (res?.ok) {
      me = (await res.json()) as MeResponse;
      await chrome.storage.local.set({ [ME]: me });
    } else if (!(await isSignedIn())) {
      return account(false);
    }
  }
  return { signedIn: true, me };
}

/** Folder and history limits for the current plan (Free when signed out). */
export async function limits(): Promise<{ folders: number | null; historyDays: number | null }> {
  const me = ((await chrome.storage.local.get(ME))[ME] as MeResponse | undefined) ?? null;
  return me?.limits ?? { folders: 3, historyDays: 30 };
}
