import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import type { ErrorResponse, MeResponse, SessionTokens } from "@circle/shared/api";
import { editRecord, newRecord } from "@circle/shared/sync";
import { createApp, localDay } from "../src/app";
import { MockProvider } from "../src/ai/mock";
import { MemoryStore } from "../src/accounts/store";
import { checkoutRef } from "../src/accounts/tokens";
import { parseWebhook, signDodo } from "../src/billing";
import { MemoryWaitlistStore } from "../src/stores";

const GOOGLE_CLIENT = "client-123.apps.googleusercontent.com";
const MS_CLIENT = "6b3f0c1e-ms-client";
const NONCE = "n-0123456789abcdef";
const BILLING_SECRET = `whsec_${btoa("circle-test-webhook-secret-0123")}`;

let privateKey: CryptoKey;
let keys: ReturnType<typeof createLocalJWKSet>;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey as CryptoKey;
  keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" }] });
});

/** A provider ID token signed with the test key. */
const idToken = (claims: Record<string, unknown>, aud = GOOGLE_CLIENT) =>
  new SignJWT({ nonce: NONCE, ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setAudience(aud).setIssuedAt().setExpirationTime("5m").sign(privateKey);

const googleClaims = { iss: "https://accounts.google.com", sub: "g-1", email: "Maya@University.edu", email_verified: true, name: "Maya Rao" };

/** A stand-in for Dodo's checkout API: records each request and answers with a checkout URL. */
function fakeDodo() {
  const requests: { url: string; auth: string | null; body: Record<string, any> }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  let fail = false;
  const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requests.push({ url: String(input), auth: new Headers(init?.headers).get("authorization"), body: JSON.parse(String(init?.body)) });
    if (fail) return new Response("{}", { status: 500 });
    return Response.json({ session_id: "cks_1", checkout_url: "https://test.checkout.dodopayments.com/session/cks_1" });
  }) as typeof globalThis.fetch;
  return { fetch, requests, failNext: () => (fail = true) };
}

function setup({ billing = true }: { billing?: boolean } = {}) {
  const store = new MemoryStore();
  const dodoApi = fakeDodo();
  const app = createApp({
    waitlist: new MemoryWaitlistStore(),
    allowedOrigins: [],
    ai: new MockProvider(0),
    store,
    auth: { secret: "test-secret-0123456789", google: { clientId: GOOGLE_CLIENT, keys }, microsoft: { clientId: MS_CLIENT, keys }, dev: true },
    billing: billing
      ? {
          provider: "dodo",
          secret: BILLING_SECRET,
          apiKey: "test-api-key",
          productId: "pdt_circle_pro",
          environment: "test_mode",
          returnUrl: "https://circleme.ai/pro?paid=1",
          fetch: dodoApi.fetch,
        }
      : undefined,
  });
  const json = (path: string, body: unknown, token?: string, method = "POST") =>
    app.request(path, {
      method,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path: string, token?: string) => app.request(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const signIn = async () => (await (await json("/auth/google", { idToken: await idToken(googleClaims), nonce: NONCE })).json()) as SessionTokens;
  return { app, store, json, get, signIn, dodoApi };
}

describe("sign-in", () => {
  it("Google: checks the token and returns a session", async () => {
    const { json, get } = setup();
    const res = await json("/auth/google", { idToken: await idToken(googleClaims), nonce: NONCE });
    expect(res.status).toBe(200);
    const tokens = (await res.json()) as SessionTokens;
    expect(tokens.expiresIn).toBe(3600);
    const me = (await (await get("/me", tokens.accessToken)).json()) as MeResponse;
    expect(me).toMatchObject({ user: { email: "maya@university.edu", name: "Maya Rao" }, plan: "free", usage: { today: 0, limit: 25 }, limits: { folders: 3, historyDays: 30 } });
  });

  it("refuses a wrong nonce, another app's token, an unverified email or a forged signature", async () => {
    const { json } = setup();
    const tries = [
      { idToken: await idToken(googleClaims), nonce: "n-wrong-wrong-wrong" },
      { idToken: await idToken(googleClaims, "someone-else"), nonce: NONCE },
      { idToken: await idToken({ ...googleClaims, email_verified: false }), nonce: NONCE },
      { idToken: (await idToken(googleClaims)).replace(/\.[^.]+$/, ".AAAA"), nonce: NONCE },
      { idToken: await idToken({ ...googleClaims, iss: "https://evil.example" }), nonce: NONCE },
    ];
    for (const body of tries) expect((await json("/auth/google", body)).status).toBe(401);
  });

  it("Microsoft: issuer must match the account's tenant", async () => {
    const { json } = setup();
    const tid = "9188040d-6c67-4c5b-b112-36a304b66dad";
    const claims = { tid, oid: "o-1", preferred_username: "maya@outlook.com", name: "Maya" };
    const ok = await json("/auth/microsoft", { idToken: await idToken({ ...claims, iss: `https://login.microsoftonline.com/${tid}/v2.0` }, MS_CLIENT), nonce: NONCE });
    expect(ok.status).toBe(200);
    const bad = await json("/auth/microsoft", { idToken: await idToken({ ...claims, iss: "https://login.microsoftonline.com/other/v2.0" }, MS_CLIENT), nonce: NONCE });
    expect(bad.status).toBe(401);
  });

  it("refresh tokens rotate, can't be reused, and die on sign-out", async () => {
    const { json, signIn } = setup();
    const first = await signIn();
    const res = await json("/auth/refresh", { refreshToken: first.refreshToken });
    expect(res.status).toBe(200);
    const second = (await res.json()) as SessionTokens;
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect((await json("/auth/refresh", { refreshToken: first.refreshToken })).status).toBe(401);
    await json("/auth/signout", { refreshToken: second.refreshToken });
    expect((await json("/auth/refresh", { refreshToken: second.refreshToken })).status).toBe(401);
  });

  it("needs a valid access token for account endpoints", async () => {
    const { get } = setup();
    expect((await get("/me")).status).toBe(401);
    expect((await get("/me", "not-a-token")).status).toBe(401);
    expect((await get("/sync/pull")).status).toBe(401);
  });

  it("is switched off without a signing secret", async () => {
    const app = createApp({ waitlist: new MemoryWaitlistStore(), allowedOrigins: [], ai: new MockProvider(0), auth: { secret: null, google: { clientId: GOOGLE_CLIENT, keys } } });
    const res = await app.request("/auth/google", { method: "POST", body: JSON.stringify({ idToken: await idToken(googleClaims), nonce: NONCE }) });
    expect(res.status).toBe(503);
    expect((await app.request("/auth/dev", { method: "POST", body: "{}" })).status).toBe(404);
  });
});

describe("daily allowance for signed-in users", () => {
  const body = {
    action: "explain",
    selection: { type: "text", label: "x", text: "Sleep helps memory." },
    page: { title: "t", url: "https://a.example/", domain: "a.example", headings: [] },
    now: { iso: "2026-12-07T10:00", timeZone: "Asia/Kolkata" },
  };
  it("counts each answer and stops at 25 on Free; a refused call isn't counted", async () => {
    const { json, get, signIn } = setup();
    const t = await signIn();
    for (let i = 0; i < 25; i++) {
      const r = await json("/ai/run", body, t.accessToken);
      expect(r.status).toBe(200);
      await r.text();
    }
    const refused = await json("/ai/run", body, t.accessToken);
    expect(refused.status).toBe(429);
    expect(((await refused.json()) as { error: { message: string } }).error.message).toMatch(/25 answers on Free/);
    const me = (await (await get("/me?tz=Asia/Kolkata", t.accessToken)).json()) as MeResponse;
    expect(me.usage.today).toBe(25);
  });
  it("uses the user's own date", () => {
    const at = new Date("2026-12-06T20:00:00Z");
    expect(localDay("Asia/Kolkata", at)).toBe("2026-12-07");
    expect(localDay("America/Los_Angeles", at)).toBe("2026-12-06");
    expect(localDay("Not/AZone", at)).toBe("2026-12-06");
  });
});

describe("sync over HTTP", () => {
  it("push, pull and merge between two devices", async () => {
    const { json, get, signIn } = setup();
    const laptop = await signIn();
    const phone = await signIn(); // same account, second device
    const item = newRecord(crypto.randomUUID(), "item", { content: "Sleep helps memory.", note: "" }, 1000);

    expect(await (await json("/sync/push", { records: [item] }, laptop.accessToken)).json()).toEqual({ ok: true, accepted: 1 });
    const pulled = (await (await get("/sync/pull?since=0", phone.accessToken)).json()) as { records: unknown[]; cursor: string; more: boolean };
    expect(pulled.records).toHaveLength(1);
    expect(pulled.more).toBe(false);

    await json("/sync/push", { records: [editRecord(item, { note: "chapter 2" }, 5000)] }, phone.accessToken);
    const again = (await (await get(`/sync/pull?since=${pulled.cursor}`, laptop.accessToken)).json()) as { records: { fields: { note: string } }[] };
    expect(again.records[0]!.fields.note).toBe("chapter 2");
  });
  it("rejects bad records", async () => {
    const { json, signIn } = setup();
    const t = await signIn();
    expect((await json("/sync/push", { records: [{ id: "not-a-uuid", kind: "item", fields: {}, times: {} }] }, t.accessToken)).status).toBe(400);
    expect((await json("/sync/push", { records: [{ id: crypto.randomUUID(), kind: "secret", fields: {}, times: {} }] }, t.accessToken)).status).toBe(400);
  });
});

describe("billing", () => {
  async function dodoCall(app: ReturnType<typeof setup>["app"], payload: unknown, secret = BILLING_SECRET, ts = Math.floor(Date.now() / 1000)) {
    const body = JSON.stringify(payload);
    const id = `msg_${crypto.randomUUID()}`;
    const sig = await signDodo(secret, id, ts, body);
    return app.request("/billing/webhook", {
      method: "POST",
      headers: { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,bm90LXRoaXMtb25l ${sig}` },
      body,
    });
  }
  const sub = (type: string, data: Record<string, unknown>) => ({ business_id: "bus_1", type, timestamp: new Date().toISOString(), data: { payload_type: "Subscription", ...data } });

  it("Go Pro opens a Dodo checkout for this account, with a signed reference as metadata", async () => {
    const { json, get, signIn, dodoApi } = setup();
    const t = await signIn();
    const res = await json("/billing/checkout", {}, t.accessToken);
    expect(res.status).toBe(200);
    expect(((await res.json()) as { url: string }).url).toBe("https://test.checkout.dodopayments.com/session/cks_1");
    const userId = ((await (await get("/me", t.accessToken)).json()) as MeResponse).user.id;
    const [req] = dodoApi.requests;
    expect(req!.url).toBe("https://test.dodopayments.com/checkouts");
    expect(req!.auth).toBe("Bearer test-api-key");
    expect(req!.body).toMatchObject({
      product_cart: [{ product_id: "pdt_circle_pro", quantity: 1 }],
      customer: { email: "maya@university.edu", name: "Maya Rao" },
      metadata: { circle_ref: await checkoutRef(userId, BILLING_SECRET) },
      return_url: "https://circleme.ai/pro?paid=1",
    });
    dodoApi.failNext();
    const failed = await json("/billing/checkout", {}, t.accessToken);
    expect(failed.status).toBe(502);
    expect(((await failed.json()) as ErrorResponse).error.message).toBe("Checkout didn't open. Try again in a moment.");
  });

  it("a signed subscription event makes the user Pro; later events find them by subscription id", async () => {
    const { app, get, signIn } = setup();
    const t = await signIn();
    const me = async () => (await (await get("/me", t.accessToken)).json()) as MeResponse;
    const ref = await checkoutRef((await me()).user.id, BILLING_SECRET);

    expect((await dodoCall(app, sub("subscription.active", { subscription_id: "sub_01", status: "active", next_billing_date: "2027-01-07T00:00:00Z", metadata: { circle_ref: ref } }))).status).toBe(200);
    expect((await me()).plan).toBe("pro");
    expect((await me()).usage.limit).toBe(500);

    // A failed renewal: still Pro during the grace period, Free once it's on hold, Pro again when paid.
    await dodoCall(app, sub("subscription.past_due", { subscription_id: "sub_01", status: "past_due", metadata: {} }));
    expect((await me()).plan).toBe("pro");
    await dodoCall(app, sub("subscription.on_hold", { subscription_id: "sub_01", status: "on_hold", metadata: {} }));
    expect((await me()).plan).toBe("free");
    await dodoCall(app, sub("subscription.active", { subscription_id: "sub_01", status: "active", next_billing_date: "2027-02-07T00:00:00Z", metadata: {} }));
    expect((await me()).plan).toBe("pro");

    // Cancelled: Pro until the paid period ends, then Free.
    await dodoCall(app, sub("subscription.cancelled", { subscription_id: "sub_01", status: "cancelled", next_billing_date: "2999-01-01T00:00:00Z", metadata: {} }));
    expect((await me()).plan).toBe("pro");
    await dodoCall(app, sub("subscription.expired", { subscription_id: "sub_01", status: "expired", metadata: {} }));
    expect((await me()).plan).toBe("free");
  });

  it("if the subscription doesn't carry the reference, its first payment links it", async () => {
    const { app, get, signIn } = setup();
    const t = await signIn();
    const me = async () => (await (await get("/me", t.accessToken)).json()) as MeResponse;
    const ref = await checkoutRef((await me()).user.id, BILLING_SECRET);

    // The subscription event arrives first, without metadata: nothing to tie it to yet.
    await dodoCall(app, sub("subscription.active", { subscription_id: "sub_02", status: "active", metadata: {} }));
    expect((await me()).plan).toBe("free");
    const payment = { business_id: "bus_1", type: "payment.succeeded", timestamp: new Date().toISOString(), data: { payload_type: "Payment", payment_id: "pay_1", subscription_id: "sub_02", metadata: { circle_ref: ref } } };
    expect((await dodoCall(app, payment)).status).toBe(200);
    expect((await me()).plan).toBe("pro");

    // Once known, a late payment event never overrides the subscription's own state.
    await dodoCall(app, sub("subscription.expired", { subscription_id: "sub_02", status: "expired", metadata: {} }));
    await dodoCall(app, payment);
    expect((await me()).plan).toBe("free");
  });

  it("refuses bad signatures, old timestamps and forged checkout references", async () => {
    const { app, get, signIn, store } = setup();
    const t = await signIn();
    const userId = ((await (await get("/me", t.accessToken)).json()) as MeResponse).user.id;
    const event = sub("subscription.active", { subscription_id: "sub_x", status: "active", metadata: { circle_ref: await checkoutRef(userId, BILLING_SECRET) } });
    expect((await dodoCall(app, event, `whsec_${btoa("some-other-secret")}`)).status).toBe(401);
    expect((await dodoCall(app, event, BILLING_SECRET, Math.floor(Date.now() / 1000) - 3600)).status).toBe(401);
    expect((await app.request("/billing/webhook", { method: "POST", body: JSON.stringify(event) })).status).toBe(401);
    const forged = sub("subscription.active", { subscription_id: "sub_x", status: "active", metadata: { circle_ref: `${userId}.0000000000000000000000000000000` } });
    expect((await dodoCall(app, forged)).status).toBe(200); // accepted but ignored
    expect((await store.getUser(userId))!.plan).toBe("free");
  });

  it("ignores events that don't change a plan", () => {
    expect(parseWebhook("dodo", { type: "refund.succeeded", data: {} })).toBeNull();
    expect(parseWebhook("dodo", { type: "payment.succeeded", data: { payment_id: "pay_1", subscription_id: null } })).toBeNull();
    expect(parseWebhook("dodo", { type: "subscription.updated", data: { subscription_id: "sub_1", status: "pending" } })).toBeNull();
  });

  it("before Pro is on sale: checkout says so, and people can ask to be told when it is", async () => {
    const { app, get, json, signIn } = setup({ billing: false });
    const t = await signIn();
    const me = async () => (await (await get("/me", t.accessToken)).json()) as MeResponse;
    expect((await me()).pro).toEqual({ onSale: false, notify: false });
    const checkout = await json("/billing/checkout", {}, t.accessToken);
    expect(checkout.status).toBe(503);
    expect(((await checkout.json()) as ErrorResponse).error.message).toBe("Pro isn't on sale yet.");

    expect((await json("/pro/notify", {}, t.accessToken)).status).toBe(200);
    expect((await me()).pro).toEqual({ onSale: false, notify: true });
    const exported = (await (await get("/account/export", t.accessToken)).json()) as { account: { toldWhenProLaunches: boolean } };
    expect(exported.account.toldWhenProLaunches).toBe(true);
    expect((await json("/pro/notify", {}, t.accessToken, "DELETE")).status).toBe(200);
    expect((await me()).pro?.notify).toBe(false);
    expect((await app.request("/pro/notify", { method: "POST" })).status).toBe(401);
  });

  it("with Dodo set up, /me says Pro is on sale", async () => {
    const { get, signIn } = setup();
    const t = await signIn();
    expect(((await (await get("/me", t.accessToken)).json()) as MeResponse).pro?.onSale).toBe(true);
  });
});

describe("your data", () => {
  it("exports everything and deletes the account", async () => {
    const { json, get, app, signIn } = setup();
    const t = await signIn();
    const folder = newRecord(crypto.randomUUID(), "folder", { name: "Thesis" });
    const item = newRecord(crypto.randomUUID(), "item", { content: "Sleep helps memory.", folderId: folder.id });
    await json("/sync/push", { records: [folder, item] }, t.accessToken);

    const exp = (await (await get("/account/export", t.accessToken)).json()) as { folders: { name: string }[]; items: unknown[]; account: { email: string } };
    expect(exp.folders[0]!.name).toBe("Thesis");
    expect(exp.items).toHaveLength(1);
    expect(exp.account.email).toBe("maya@university.edu");

    const del = await app.request("/account", { method: "DELETE", headers: { Authorization: `Bearer ${t.accessToken}` } });
    expect(del.status).toBe(200);
    expect((await get("/me", t.accessToken)).status).toBe(401);
    expect((await json("/auth/refresh", { refreshToken: t.refreshToken })).status).toBe(401);
  });
});
