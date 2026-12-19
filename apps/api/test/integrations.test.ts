import { describe, expect, it } from "vitest";
import type { SessionTokens } from "@circle/shared/api";
import { createApp } from "../src/app";
import { MockProvider } from "../src/ai/mock";
import { MemoryStore } from "../src/accounts/store";
import { createEvent } from "../src/integrations/calendar";
import { decrypt, encrypt, newKey } from "../src/integrations/crypto";
import { MemoryWaitlistStore } from "../src/stores";

const KEY = newKey();
const REDIRECT = "https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/";
const VERIFIER = "v".repeat(43);
const idToken = (email: string) => `h.${btoa(JSON.stringify({ email })).replace(/=+$/, "")}.s`;

/** A pretend Google and Microsoft: token endpoints and calendar APIs, recording every call. */
function fakeProviders() {
  const calls: { url: string; body: string; auth: string | null }[] = [];
  let refreshCount = 0;
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = String(init?.body ?? "");
    calls.push({ url, body, auth: new Headers(init?.headers).get("Authorization") });
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
    if (url === "https://oauth2.googleapis.com/token") {
      const p = new URLSearchParams(body);
      if (p.get("grant_type") === "authorization_code") {
        if (p.get("code") !== "good-code" || p.get("code_verifier") !== VERIFIER) return json({ error: "invalid_grant" }, 400);
        return json({ access_token: "g-at-0", refresh_token: "g-rt", scope: "calendar", id_token: idToken("Maya@University.edu") });
      }
      if (p.get("refresh_token") === "revoked") return json({ error: "invalid_grant" }, 400);
      return json({ access_token: `g-at-${++refreshCount}` });
    }
    if (url === "https://login.microsoftonline.com/common/oauth2/v2.0/token") {
      return json({ access_token: "m-at", refresh_token: `m-rt-${++refreshCount}`, scope: "Calendars.ReadWrite", id_token: idToken("maya@outlook.com") });
    }
    if (url === "https://www.googleapis.com/calendar/v3/freeBusy") {
      return json({ calendars: { primary: { busy: [{ start: "2026-12-10T13:00:00-05:00", end: "2026-12-10T14:30:00-05:00" }] } } });
    }
    if (url === "https://www.googleapis.com/calendar/v3/calendars/primary/events") return json({ id: "e1", htmlLink: "https://calendar.google.com/event?eid=e1" });
    if (url.startsWith("https://graph.microsoft.com/v1.0/me/calendarView")) {
      return json({ value: [{ start: { dateTime: "2026-12-10T18:00:00.0000000" }, end: { dateTime: "2026-12-10T19:00:00.0000000" }, showAs: "busy" }, { start: { dateTime: "2026-12-10T20:00:00" }, end: { dateTime: "2026-12-10T21:00:00" }, showAs: "free" }] });
    }
    if (url === "https://graph.microsoft.com/v1.0/me/events") return json({ id: "m1", webLink: "https://outlook.live.com/calendar/item/m1" });
    if (url.startsWith("https://oauth2.googleapis.com/revoke")) return json({});
    return json({ error: "unexpected" }, 404);
  }) as typeof fetch;
  return { calls, fetchFn };
}

function setup() {
  const store = new MemoryStore();
  const fake = fakeProviders();
  const app = createApp({
    waitlist: new MemoryWaitlistStore(),
    allowedOrigins: [],
    ai: new MockProvider(0),
    store,
    auth: { secret: "test-secret-0123456789", dev: true },
    integrations: {
      key: KEY,
      google: { clientId: "g-client", clientSecret: "g-secret" },
      microsoft: { clientId: "m-client", clientSecret: "m-secret" },
      fetch: fake.fetchFn,
    },
  });
  const call = (path: string, token?: string, body?: unknown, method = body === undefined ? "GET" : "POST") =>
    app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  const signIn = async () => ((await (await call("/auth/dev", undefined, { email: "maya@university.edu" })).json()) as SessionTokens).accessToken;
  return { app, store, call, signIn, ...fake };
}

const window = { start: "2026-12-10T17:00:00Z", end: "2026-12-11T00:00:00Z" };
const event = { title: "Office hours", start: "2026-12-10T15:00", end: "2026-12-10T16:00", allDay: false, location: "Room 214" };

describe("encryption at rest", () => {
  it("round-trips, uses a fresh IV each time, and rejects tampering", async () => {
    const a = await encrypt("refresh-token", KEY);
    const b = await encrypt("refresh-token", KEY);
    expect(a).not.toBe(b);
    expect(a).not.toContain("refresh-token");
    expect(await decrypt(a, KEY)).toBe("refresh-token");
    const tampered = a.slice(0, -4) + (a.endsWith("AAAA") ? "BBBB" : "AAAA");
    await expect(decrypt(tampered, KEY)).rejects.toThrow();
    await expect(decrypt(a, newKey())).rejects.toThrow();
  });
});

describe("Google Calendar", () => {
  it("connects with a code and PKCE, keeps only an encrypted refresh token, checks free time and adds the event", async () => {
    const { call, signIn, store, calls } = setup();
    const t = await signIn();
    const res = await call("/integrations/google/connect", t, { code: "good-code", codeVerifier: VERIFIER, redirectUri: REDIRECT });
    expect(await res.json()).toEqual({ ok: true, provider: "google", email: "maya@university.edu" });
    const userId = (await store.listIntegrations((await (await call("/me", t)).json() as { user: { id: string } }).user.id))[0]!;
    expect(userId.encryptedRefreshToken).not.toContain("g-rt");
    expect(await decrypt(userId.encryptedRefreshToken, KEY)).toBe("g-rt");

    const list = (await (await call("/integrations", t)).json()) as { connections: { provider: string; email: string }[] };
    expect(list.connections).toEqual([expect.objectContaining({ provider: "google", email: "maya@university.edu" })]);

    const fb = (await (await call("/integrations/calendar/freebusy", t, window)).json()) as { busy: unknown[] };
    expect(fb.busy).toEqual([{ start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:30:00.000Z" }]);

    const created = await (await call("/integrations/calendar/events", t, { event, timeZone: "America/New_York" })).json();
    expect(created).toEqual({ ok: true, provider: "google", link: "https://calendar.google.com/event?eid=e1" });
    const sent = JSON.parse(calls.find((c) => c.url.endsWith("/primary/events"))!.body);
    expect(sent).toMatchObject({ summary: "Office hours", location: "Room 214", start: { dateTime: "2026-12-10T15:00:00", timeZone: "America/New_York" }, end: { dateTime: "2026-12-10T16:00:00" } });
    expect(sent.reminders.overrides).toEqual([{ method: "popup", minutes: 15 }]);
    expect(calls.filter((c) => c.url.includes("googleapis.com/calendar")).every((c) => c.auth?.startsWith("Bearer g-at-"))).toBe(true);
  });

  it("refuses a bad code, a foreign redirect address and calls before connecting", async () => {
    const { call, signIn } = setup();
    const t = await signIn();
    expect((await call("/integrations/calendar/freebusy", t, window)).status).toBe(409);
    expect((await call("/integrations/google/connect", t, { code: "bad-code", codeVerifier: VERIFIER, redirectUri: REDIRECT })).status).toBe(409);
    expect((await call("/integrations/google/connect", t, { code: "good-code", codeVerifier: VERIFIER, redirectUri: "https://evil.example/" })).status).toBe(400);
    expect((await call("/integrations/calendar/freebusy", undefined, window)).status).toBe(401);
  });

  it("a revoked grant asks to reconnect and forgets the token; disconnect revokes", async () => {
    const { call, signIn, store, calls } = setup();
    const t = await signIn();
    await call("/integrations/google/connect", t, { code: "good-code", codeVerifier: VERIFIER, redirectUri: REDIRECT });
    const userId = ((await (await call("/me", t)).json()) as { user: { id: string } }).user.id;

    await call("/integrations/google", t, undefined, "DELETE");
    expect(calls.some((c) => c.url.startsWith("https://oauth2.googleapis.com/revoke?token=g-rt"))).toBe(true);
    expect(await store.listIntegrations(userId)).toEqual([]);

    await store.saveIntegration({ userId, provider: "google", encryptedRefreshToken: await encrypt("revoked", KEY), scopes: "", accountEmail: null });
    const res = await call("/integrations/calendar/freebusy", t, window);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("reconnect");
    expect(await store.listIntegrations(userId)).toEqual([]);
  });

  it("all-day events use dates with an exclusive end", async () => {
    const { fetchFn, calls } = fakeProviders();
    await createEvent("google", "at", { title: "Changes close", start: "2027-01-20", allDay: true }, "Asia/Kolkata", fetchFn);
    expect(JSON.parse(calls[0]!.body)).toMatchObject({ start: { date: "2027-01-20" }, end: { date: "2027-01-21" } });
    await createEvent("google", "at", { title: "No end", start: "2026-12-10T23:30", allDay: false }, "Asia/Kolkata", fetchFn);
    expect(JSON.parse(calls[1]!.body)).toMatchObject({ end: { dateTime: "2026-12-11T00:30:00" } });
  });
});

describe("Outlook Calendar (Microsoft Graph)", () => {
  it("reads busy times (not free ones), adds events, and keeps the newest refresh token", async () => {
    const { call, signIn, store, calls } = setup();
    const t = await signIn();
    await call("/integrations/microsoft/connect", t, { code: "ms-code", codeVerifier: VERIFIER, redirectUri: REDIRECT });
    const fb = (await (await call("/integrations/calendar/freebusy", t, window)).json()) as { provider: string; busy: unknown[] };
    expect(fb).toMatchObject({ provider: "microsoft", busy: [{ start: "2026-12-10T18:00:00.000Z", end: "2026-12-10T19:00:00.000Z" }] });
    const userId = ((await (await call("/me", t)).json()) as { user: { id: string } }).user.id;
    expect(await decrypt((await store.getIntegration(userId, "microsoft"))!.encryptedRefreshToken, KEY)).toBe("m-rt-2");

    const created = await (await call("/integrations/calendar/events", t, { event, timeZone: "Asia/Kolkata" })).json();
    expect(created).toMatchObject({ ok: true, provider: "microsoft" });
    const sent = JSON.parse(calls.find((c) => c.url === "https://graph.microsoft.com/v1.0/me/events")!.body);
    expect(sent).toMatchObject({ subject: "Office hours", start: { dateTime: "2026-12-10T15:00:00", timeZone: "Asia/Kolkata" }, location: { displayName: "Room 214" }, reminderMinutesBeforeStart: 15 });
  });
});

describe("shared examples", () => {
  const example = { action: "explain", type: "chart", domain: "sciencenotes.org", selection: "Figure 1 ...", answer: "This chart ...", note: "It misread the axis" };
  it("stores what the user chose to share, encrypted; anyone with an install id can share", async () => {
    const { app, store } = setup();
    const res = await app.request("/feedback/example", { method: "POST", headers: { "X-Circle-Install": crypto.randomUUID() }, body: JSON.stringify(example) });
    expect(res.status).toBe(201);
    expect(store.examples).toHaveLength(1);
    expect(store.examples[0]!.payload).not.toContain("misread");
    expect(JSON.parse(await decrypt(store.examples[0]!.payload, KEY))).toMatchObject(example);
    expect(store.examples[0]!.domain).toBe("sciencenotes.org");
  });
  it("needs an install id or a session, caps each day, and expires after 90 days", async () => {
    const { app, store } = setup();
    expect((await app.request("/feedback/example", { method: "POST", body: JSON.stringify(example) })).status).toBe(401);
    const install = crypto.randomUUID();
    const send = () => app.request("/feedback/example", { method: "POST", headers: { "X-Circle-Install": install }, body: JSON.stringify(example) });
    for (let i = 0; i < 20; i++) expect((await send()).status).toBe(201);
    expect((await send()).status).toBe(429);
    expect(await store.pruneExamples(new Date(Date.now() - 90 * 86400_000))).toBe(0);
    expect(await store.pruneExamples(new Date(Date.now() + 1000))).toBe(20);
  });
});
