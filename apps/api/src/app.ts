import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { API_VERSION, waitlistRequest, type ErrorResponse, type HealthResponse } from "@circle/shared";
import { plans } from "@circle/shared/actions";
import { aiRunRequest, type AiRunRequest, type AiStreamEvent } from "@circle/shared/ai";
import { ToolError, type AgentTurn } from "@circle/shared/agent";
import { z } from "zod";
import { agentRequest, runAgentStep, searchWeb } from "./ai/agent";
import {
  calendarProviders,
  connectRequest,
  freeBusyRequest,
  refreshRequest,
  sharedExample,
  signInRequest,
  syncPushRequest,
  type AuthProvider,
  type CalendarProvider,
  type FreeBusyResponse,
  type IntegrationsResponse,
  type MeResponse,
  type SessionTokens,
} from "@circle/shared/api";
import { calendarEvent } from "@circle/shared/ai";
import { domainOf } from "@circle/shared/events";
import { SYNC_PULL_PAGE, type SyncRecord } from "@circle/shared/sync";
import { runAction, type GatewayRequest } from "./ai/gateway";
import type { Provider } from "./ai/providers";
import { MemoryStore, type Store, type User } from "./accounts/store";
import {
  ACCESS_TTL_S,
  checkoutRef,
  randomToken,
  REFRESH_TTL_MS,
  sha256Hex,
  SignInError,
  signAccessToken,
  userFromCheckoutRef,
  verifyAccessToken,
  verifyIdToken,
  type ProviderConfig,
} from "./accounts/tokens";
import { CheckoutError, createCheckout, parseWebhook, verifyWebhook, type BillingConfig } from "./billing";
import { CalendarError, createEvent, exchangeCode, freeBusy, refresh, revoke, type ClientConfig } from "./integrations/calendar";
import { decrypt, encrypt } from "./integrations/crypto";
import type { WaitlistStore } from "./stores";
import { mountSkills, skillForRun } from "./skills";
import { skillPipeline } from "@circle/shared/skills";

export interface Deps {
  waitlist: WaitlistStore;
  allowedOrigins: string[];
  ai: Provider;
  /** Accounts, usage and synced Library. Defaults to memory (local development). */
  store?: Store;
  auth?: {
    /** Signs access tokens. Without it, sign-in is switched off. */
    secret: string | null;
    google?: ProviderConfig;
    microsoft?: ProviderConfig;
    /** POST /auth/dev signs in with just an email. Local development and tests only. */
    dev?: boolean;
  };
  /** Selling Pro. Without it, Pro isn't on sale and Circle runs Free only. */
  billing?: BillingConfig & { fetch?: typeof fetch };
  /** Daily allowance for people who haven't signed in, counted per install. */
  allowAiCall?: (installId: string) => boolean;
  /** Calendar access and shared examples. `key` encrypts tokens and examples at rest. */
  /** Bearer token for reviewing community skills (/admin/skills). Without it, review is off. */
  adminToken?: string;
  integrations?: {
    key: string;
    google?: ClientConfig;
    microsoft?: ClientConfig;
    fetch?: typeof fetch;
  };
}

/** A small per-Worker cap on shared examples, so one install can't flood the store. */
function examplesPerDay(limit: number) {
  const seen = new Map<string, { day: string; n: number }>();
  return (who: string) => {
    const day = new Date().toISOString().slice(0, 10);
    const c = seen.get(who);
    if (!c || c.day !== day) {
      seen.set(who, { day, n: 1 });
      return true;
    }
    return ++c.n <= limit;
  };
}

/** Best-effort per-install daily cap held in the Worker's memory, for people who haven't signed in. */
export function memoryDailyLimit(limit: number) {
  const counts = new Map<string, { day: string; n: number }>();
  return (installId: string) => {
    const day = new Date().toISOString().slice(0, 10);
    const c = counts.get(installId);
    if (!c || c.day !== day) {
      counts.set(installId, { day, n: 1 });
      return true;
    }
    c.n++;
    return c.n <= limit;
  };
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Today's date where the user is, so the allowance refills at their midnight. */
export function localDay(timeZone?: string, now = new Date()): string {
  try {
    if (timeZone) return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    // unknown time zone: fall through to UTC
  }
  return now.toISOString().slice(0, 10);
}

const sse = (e: AiStreamEvent) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`;

const fail = (code: string, message: string): ErrorResponse => ({ ok: false, error: { code, message } });

type Env = { Variables: { user: User } };

async function readJson(c: Context): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    return { ok: true, value: await c.req.json() };
  } catch {
    return { ok: false };
  }
}

export function createApp(deps: Deps) {
  const store = deps.store ?? new MemoryStore();
  const secret = deps.auth?.secret ?? null;
  const app = new Hono<Env>();

  app.use(
    "*",
    cors({
      origin: (origin) => {
        if (!origin) return null;
        if (deps.allowedOrigins.includes(origin)) return origin;
        // The extension's own pages (side panel, welcome) call from chrome-extension://.
        if (origin.startsWith("chrome-extension://")) return origin;
        return null;
      },
      allowMethods: ["GET", "POST", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "X-Circle-Install"],
      maxAge: 86400,
    }),
  );

  /** The signed-in user, or null. Never fails the request by itself. */
  async function currentUser(c: Context): Promise<User | null> {
    const h = c.req.header("Authorization");
    if (!secret || !h?.startsWith("Bearer ")) return null;
    const userId = await verifyAccessToken(h.slice(7), secret);
    return userId ? store.getUser(userId) : null;
  }

  const requireUser = async (c: Context<Env>, next: () => Promise<void>) => {
    const user = await currentUser(c);
    if (!user) return c.json(fail("unauthorized", "Please sign in again."), 401);
    c.set("user", user);
    await next();
  };

  async function issueTokens(userId: string): Promise<SessionTokens> {
    const refreshToken = randomToken();
    await store.createSession(userId, await sha256Hex(refreshToken), new Date(Date.now() + REFRESH_TTL_MS));
    return { accessToken: await signAccessToken(userId, secret!), expiresIn: ACCESS_TTL_S, refreshToken };
  }

  mountSkills(app, { store, currentUser, requireUser, readJson, fail, adminToken: deps.adminToken });

  // ---------- basics ----------

  app.get("/health", (c) => {
    const body: HealthResponse = { ok: true, service: "circle-api", version: API_VERSION };
    return c.json(body);
  });

  app.post("/waitlist", async (c) => {
    const body = await readJson(c);
    if (!body.ok) return c.json(fail("bad_json", "The request body must be JSON."), 400);
    const parsed = waitlistRequest.safeParse(body.value);
    if (!parsed.success) return c.json(fail("invalid", "Please enter a valid email address."), 400);
    const created = await deps.waitlist.add(parsed.data);
    return c.json({ ok: true as const, created }, created ? 201 : 200);
  });

  // ---------- sign-in ----------

  for (const provider of ["google", "microsoft"] as AuthProvider[]) {
    app.post(`/auth/${provider}`, async (c) => {
      const config = deps.auth?.[provider];
      if (!secret || !config?.clientId) return c.json(fail("unavailable", "Sign-in isn't set up on this server."), 503);
      const body = await readJson(c);
      const parsed = body.ok ? signInRequest.safeParse(body.value) : null;
      if (!parsed?.success) return c.json(fail("invalid", "That sign-in request wasn't valid."), 400);
      try {
        const identity = await verifyIdToken(provider, parsed.data.idToken, parsed.data.nonce, config);
        const user = await store.upsertUser(identity);
        return c.json(await issueTokens(user.id));
      } catch (e) {
        if (e instanceof SignInError) return c.json(fail("sign_in_failed", e.message), 401);
        throw e;
      }
    });
  }

  app.post("/auth/dev", async (c) => {
    if (!deps.auth?.dev || !secret) return c.json(fail("not_found", "No such endpoint."), 404);
    const body = (await readJson(c)) as { ok: boolean; value?: { email?: string; name?: string } };
    const email = body.value?.email?.toLowerCase();
    if (!email?.includes("@")) return c.json(fail("invalid", "An email is needed."), 400);
    const user = await store.upsertUser({ provider: "dev", subject: email, email, name: body.value?.name ?? null });
    return c.json(await issueTokens(user.id));
  });

  app.post("/auth/refresh", async (c) => {
    if (!secret) return c.json(fail("unavailable", "Sign-in isn't set up on this server."), 503);
    const body = await readJson(c);
    const parsed = body.ok ? refreshRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "That request wasn't valid."), 400);
    const refreshToken = randomToken();
    const userId = await store.rotateSession(
      await sha256Hex(parsed.data.refreshToken),
      await sha256Hex(refreshToken),
      new Date(Date.now() + REFRESH_TTL_MS),
    );
    if (!userId) return c.json(fail("unauthorized", "Please sign in again."), 401);
    const tokens: SessionTokens = { accessToken: await signAccessToken(userId, secret), expiresIn: ACCESS_TTL_S, refreshToken };
    return c.json(tokens);
  });

  app.post("/auth/signout", async (c) => {
    const body = await readJson(c);
    const parsed = body.ok ? refreshRequest.safeParse(body.value) : null;
    if (parsed?.success) await store.deleteSession(await sha256Hex(parsed.data.refreshToken));
    return c.json({ ok: true as const });
  });

  // ---------- account ----------

  app.get("/me", requireUser, async (c) => {
    const user = c.get("user");
    const plan = plans[user.plan];
    const body: MeResponse = {
      user: { id: user.id, email: user.email, name: user.name },
      plan: user.plan,
      usage: { today: await store.getUsage(user.id, localDay(c.req.query("tz"))), limit: plan.circlesPerDay },
      limits: { folders: plan.folders, historyDays: plan.historyDays },
      pro: { onSale: !!deps.billing, notify: await store.getProNotify(user.id) },
    };
    return c.json(body);
  });

  app.get("/account/export", requireUser, async (c) => {
    const user = c.get("user");
    const records = await store.exportRecords(user.id);
    const group = (kind: SyncRecord["kind"]) => records.filter((r) => r.kind === kind).map((r) => ({ id: r.id, ...r.fields }));
    c.header("Content-Disposition", 'attachment; filename="circle-export.json"');
    return c.json({
      exportedAt: new Date().toISOString(),
      account: { email: user.email, name: user.name, plan: user.plan, toldWhenProLaunches: await store.getProNotify(user.id) },
      folders: group("folder"),
      items: group("item"),
      history: group("history"),
    });
  });

  app.delete("/account", requireUser, async (c) => {
    await store.deleteUser(c.get("user").id);
    return c.json({ ok: true as const });
  });

  // ---------- sync ----------

  app.post("/sync/push", bodyLimit({ maxSize: 2 * 1024 * 1024, onError: (c) => c.json(fail("too_large", "Too much at once."), 413) }), requireUser, async (c) => {
    const body = await readJson(c);
    const parsed = body.ok ? syncPushRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "That sync request wasn't valid."), 400);
    const accepted = await store.push(c.get("user").id, parsed.data.records as SyncRecord[]);
    return c.json({ ok: true as const, accepted });
  });

  app.get("/sync/pull", requireUser, async (c) => {
    const since = Number(c.req.query("since") ?? 0);
    const after = c.req.query("after");
    const r = await store.pull(c.get("user").id, {
      since: Number.isFinite(since) && since > 0 ? since : 0,
      after: after || undefined,
      limit: SYNC_PULL_PAGE,
    });
    return c.json({ records: r.records, cursor: String(r.cursor), more: r.next !== null, next: r.next });
  });

  // ---------- billing ----------

  // Until Pro is on sale, people can ask to be told when it is. On or off; no email is sent from here.
  app.post("/pro/notify", requireUser, async (c) => {
    await store.setProNotify(c.get("user").id, true);
    return c.json({ ok: true as const, notify: true });
  });
  app.delete("/pro/notify", requireUser, async (c) => {
    await store.setProNotify(c.get("user").id, false);
    return c.json({ ok: true as const, notify: false });
  });

  app.post("/billing/checkout", requireUser, async (c) => {
    if (!deps.billing) return c.json(fail("unavailable", "Pro isn't on sale yet."), 503);
    const user = c.get("user");
    try {
      const ref = await checkoutRef(user.id, deps.billing.secret);
      const url = await createCheckout(deps.billing, user, ref, deps.billing.fetch ?? fetch);
      return c.json({ url });
    } catch (e) {
      if (!(e instanceof CheckoutError)) throw e;
      return c.json(fail("provider", "Checkout didn't open. Try again in a moment."), 502);
    }
  });

  app.post("/billing/webhook", async (c) => {
    if (!deps.billing) return c.json(fail("not_found", "No such endpoint."), 404);
    const raw = await c.req.text();
    if (!(await verifyWebhook(deps.billing.provider, deps.billing.secret, raw, (n) => c.req.header(n)))) {
      return c.json(fail("bad_signature", "Signature check failed."), 401);
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return c.json(fail("bad_json", "The request body must be JSON."), 400);
    }
    const event = parseWebhook(deps.billing.provider, json);
    if (!event) return c.json({ ok: true as const, ignored: true }); // not a subscription event
    const known = await store.findSubscription(event.externalId);
    // A payment only introduces a subscription; once known, its own events decide the state.
    if (event.linkOnly && known) return c.json({ ok: true as const, ignored: true });
    const userId = (await userFromCheckoutRef(event.ref, deps.billing.secret)) ?? known?.userId ?? null;
    if (!userId || !(await store.getUser(userId))) return c.json({ ok: true as const, ignored: true });
    await store.setSubscription({
      userId,
      provider: deps.billing.provider,
      externalId: event.externalId,
      status: event.status,
      currentPeriodEnd: event.currentPeriodEnd,
    });
    return c.json({ ok: true as const });
  });

  // ---------- calendar ----------

  const integ = deps.integrations;
  const fetchFn = integ?.fetch ?? fetch;
  const clientFor = (p: CalendarProvider) => integ?.[p];

  /** A fresh access token for the user's calendar, refreshed from the stored (encrypted) refresh token. */
  async function calendarAccess(userId: string, prefer?: CalendarProvider) {
    if (!integ) throw new CalendarError("not_connected", "Calendar isn't set up on this server.");
    const rows = await store.listIntegrations(userId);
    const row = (prefer ? rows.find((r) => r.provider === prefer) : undefined) ?? rows.find((r) => r.provider === "google") ?? rows[0];
    const provider = row?.provider as CalendarProvider | undefined;
    const cfg = provider ? clientFor(provider) : undefined;
    if (!row || !provider || !cfg) throw new CalendarError("not_connected", "Connect a calendar first.");
    try {
      const t = await refresh(provider, cfg, await decrypt(row.encryptedRefreshToken, integ.key), fetchFn);
      if (t.refreshToken) {
        // Microsoft hands out a new refresh token each time; keep the latest.
        await store.saveIntegration({ userId, provider, encryptedRefreshToken: await encrypt(t.refreshToken, integ.key), scopes: row.scopes, accountEmail: row.accountEmail });
      }
      return { provider, accessToken: t.accessToken, email: row.accountEmail };
    } catch (e) {
      if (e instanceof CalendarError && e.code === "reconnect") await store.deleteIntegration(userId, provider);
      throw e;
    }
  }

  const calendarFail = (c: Context, e: unknown) => {
    if (!(e instanceof CalendarError)) throw e;
    const status = e.code === "not_connected" || e.code === "reconnect" ? 409 : e.code === "bad_request" ? 400 : 502;
    return c.json(fail(e.code, e.message), status);
  };

  app.get("/integrations", requireUser, async (c) => {
    const rows = await store.listIntegrations(c.get("user").id);
    const body: IntegrationsResponse = {
      connections: rows
        .filter((r): r is typeof r & { provider: CalendarProvider } => (calendarProviders as readonly string[]).includes(r.provider))
        .map((r) => ({ provider: r.provider, email: r.accountEmail, connectedAt: r.createdAt.toISOString() })),
    };
    return c.json(body);
  });

  for (const provider of calendarProviders) {
    app.post(`/integrations/${provider}/connect`, requireUser, async (c) => {
      const cfg = clientFor(provider);
      if (!integ || !cfg) return c.json(fail("unavailable", "Calendar isn't set up on this server."), 503);
      const body = await readJson(c);
      const parsed = body.ok ? connectRequest.safeParse(body.value) : null;
      if (!parsed?.success) return c.json(fail("invalid", "That request wasn't valid."), 400);
      if (!/^https:\/\/[a-p]{32}\.chromiumapp\.org\/?$/.test(parsed.data.redirectUri)) return c.json(fail("invalid", "Unexpected redirect address."), 400);
      try {
        const t = await exchangeCode(provider, cfg, parsed.data.code, parsed.data.codeVerifier, parsed.data.redirectUri, fetchFn);
        if (!t.refreshToken) return c.json(fail("provider", "The calendar didn't grant lasting access. Try connecting again."), 502);
        await store.saveIntegration({
          userId: c.get("user").id,
          provider,
          encryptedRefreshToken: await encrypt(t.refreshToken, integ.key),
          scopes: t.scopes,
          accountEmail: t.email,
        });
        return c.json({ ok: true as const, provider, email: t.email });
      } catch (e) {
        return calendarFail(c, e);
      }
    });

    app.delete(`/integrations/${provider}`, requireUser, async (c) => {
      const userId = c.get("user").id;
      const row = await store.getIntegration(userId, provider);
      if (row && integ) {
        const token = await decrypt(row.encryptedRefreshToken, integ.key).catch(() => null);
        if (token) await revoke(provider, token, fetchFn);
      }
      await store.deleteIntegration(userId, provider);
      return c.json({ ok: true as const });
    });
  }

  app.post("/integrations/calendar/freebusy", requireUser, async (c) => {
    const body = await readJson(c);
    const parsed = body.ok ? freeBusyRequest.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "That request wasn't valid."), 400);
    const { start, end } = parsed.data;
    if (Date.parse(end) <= Date.parse(start) || Date.parse(end) - Date.parse(start) > 7 * 86400_000) {
      return c.json(fail("invalid", "That time window isn't valid."), 400);
    }
    try {
      const a = await calendarAccess(c.get("user").id);
      const out: FreeBusyResponse = { provider: a.provider, email: a.email, busy: await freeBusy(a.provider, a.accessToken, start, end, fetchFn) };
      return c.json(out);
    } catch (e) {
      return calendarFail(c, e);
    }
  });

  app.post("/integrations/calendar/events", requireUser, async (c) => {
    const body = (await readJson(c)) as { ok: boolean; value?: { event?: unknown; timeZone?: unknown } };
    const ev = calendarEvent.safeParse(body.value?.event);
    const tz = typeof body.value?.timeZone === "string" ? body.value.timeZone : "";
    if (!ev.success || !isTimeZone(tz)) return c.json(fail("invalid", "That event wasn't valid."), 400);
    try {
      const a = await calendarAccess(c.get("user").id);
      const link = await createEvent(a.provider, a.accessToken, ev.data, tz, fetchFn);
      return c.json({ ok: true as const, provider: a.provider, link });
    } catch (e) {
      return calendarFail(c, e);
    }
  });

  // ---------- shared examples (tier 2 of learning from users) ----------

  const exampleCap = examplesPerDay(20);
  app.post("/feedback/example", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.json(fail("too_large", "That example is too large."), 413) }), async (c) => {
    if (!integ) return c.json(fail("unavailable", "Sharing isn't set up on this server."), 503);
    const user = await currentUser(c);
    const installId = c.req.header("X-Circle-Install") ?? "";
    if (!user && !/^[0-9a-f-]{36}$/i.test(installId)) return c.json(fail("unauthorized", "Missing install id."), 401);
    if (!exampleCap(user?.id ?? installId)) return c.json(fail("limit", "Thanks, that's plenty for today."), 429);
    const body = await readJson(c);
    const parsed = body.ok ? sharedExample.safeParse(body.value) : null;
    if (!parsed?.success) return c.json(fail("invalid", "That example wasn't valid."), 400);
    const domain = domainOf(`https://${parsed.data.domain}`) ?? "unknown";
    await store.addExample({
      userId: user?.id ?? null,
      installId: user ? null : installId,
      action: parsed.data.action,
      domain,
      payload: await encrypt(JSON.stringify(parsed.data), integ.key),
    });
    return c.json({ ok: true as const }, 201);
  });

  // ---------- AI ----------

  /** Counts one answer against today's allowance; returns why not, if it's used up. */
  async function useAnswer(user: Awaited<ReturnType<typeof currentUser>>, installId: string, day: string): Promise<string | null> {
    if (user) {
      const limit = plans[user.plan].circlesPerDay;
      const used = await store.addUsage(user.id, day, { circles: 1 });
      if (used > limit) {
        await store.addUsage(user.id, day, { circles: -1 }); // a refused call doesn't count
        return user.plan === "free"
          ? `You've used today's ${limit} answers on Free. They refill tomorrow, or go Pro for more.`
          : "You've reached today's fair-use limit. It refills tomorrow.";
      }
    } else if (deps.allowAiCall && !deps.allowAiCall(installId)) {
      return `You've used today's ${plans.free.circlesPerDay} answers. Sign in, or come back tomorrow.`;
    }
    return null;
  }

  const sseHeaders = { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", "X-Accel-Buffering": "no" };

  /**
   * The agent, one step at a time: the extension sends the question and every step so far
   * (model replies and tool results), and gets the next reply streamed back. A question
   * counts as one answer, on its first step, however many tools it uses.
   */
  app.post("/ai/agent", async (c) => {
    const user = await currentUser(c);
    const installId = c.req.header("X-Circle-Install") ?? "";
    if (!user && !/^[0-9a-f-]{36}$/i.test(installId)) return c.json(fail("unauthorized", "Missing install id."), 401);
    const body = await readJson(c);
    if (!body.ok) return c.json(fail("bad_json", "The request body must be JSON."), 400);
    const parsed = agentRequest.safeParse(body.value);
    if (!parsed.success || !parsed.data.request.question) return c.json(fail("invalid", "That request wasn't valid."), 400);
    const day = localDay(parsed.data.request.now?.timeZone);
    if (parsed.data.turns.length === 0) {
      const refused = await useAnswer(user, installId, day);
      if (refused) return c.json(fail("limit", refused), 429);
    }
    const encoder = new TextEncoder();
    const abort = new AbortController();
    c.req.raw.signal?.addEventListener("abort", () => abort.abort());
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const usage = await runAgentStep(parsed.data as { request: AiRunRequest; turns: AgentTurn[] }, deps.ai, (e) => controller.enqueue(encoder.encode(sse(e as AiStreamEvent))), abort.signal);
        if (usage && user) void store.addUsage(user.id, day, { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }).catch(() => undefined);
        controller.close();
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, { headers: sseHeaders });
  });

  /** The agent's search_web tool. Refuses searches with personal details, and says what to drop. */
  app.post("/ai/search", async (c) => {
    const user = await currentUser(c);
    const installId = c.req.header("X-Circle-Install") ?? "";
    if (!user && !/^[0-9a-f-]{36}$/i.test(installId)) return c.json(fail("unauthorized", "Missing install id."), 401);
    const body = await readJson(c);
    if (!body.ok) return c.json(fail("bad_json", "The request body must be JSON."), 400);
    const parsed = z.object({ query: z.unknown(), now: aiRunRequest.shape.now }).safeParse(body.value);
    if (!parsed.success) return c.json(fail("invalid", "That request wasn't valid."), 400);
    try {
      return c.json({ ok: true, ...(await searchWeb(parsed.data.query, parsed.data.now, deps.ai)) });
    } catch (e) {
      if (e instanceof ToolError) return c.json(fail("tool", e.message), 422);
      throw e;
    }
  });

  app.post("/ai/run", async (c) => {
    const user = await currentUser(c);
    const installId = c.req.header("X-Circle-Install") ?? "";
    if (!user && !/^[0-9a-f-]{36}$/i.test(installId)) {
      return c.json(fail("unauthorized", "Missing install id."), 401);
    }
    const body = await readJson(c);
    if (!body.ok) return c.json(fail("bad_json", "The request body must be JSON."), 400);
    const parsed = aiRunRequest.safeParse(body.value);
    if (!parsed.success) return c.json(fail("invalid", "That request wasn't valid."), 400);
    // A community skill runs through the pipeline for the result it makes, with its recipe loaded here.
    let request: GatewayRequest = parsed.data;
    if (parsed.data.skillId) {
      const found = await skillForRun(store, parsed.data.skillId);
      if (!found.ok) return c.json(fail(found.status === 410 ? "skill_off" : "skill_missing", found.message), found.status);
      request = { ...parsed.data, action: skillPipeline[found.skill.output], skill: found.skill, memory: undefined, tone: undefined };
    }

    const day = localDay(parsed.data.now?.timeZone);
    const refused = await useAnswer(user, installId, day);
    if (refused) return c.json(fail("limit", refused), 429);

    const encoder = new TextEncoder();
    const abort = new AbortController();
    c.req.raw.signal?.addEventListener("abort", () => abort.abort());
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        await runAction(request, deps.ai, (e) => {
          controller.enqueue(encoder.encode(sse(e)));
          if (e.event === "done" && user) {
            void store.addUsage(user.id, day, { inputTokens: e.data.usage.inputTokens, outputTokens: e.data.usage.outputTokens }).catch(() => undefined);
          }
        }, abort.signal);
        controller.close();
      },
      cancel() {
        abort.abort();
      },
    });
    return new Response(stream, { headers: sseHeaders });
  });

  app.notFound((c) => c.json(fail("not_found", "No such endpoint."), 404));
  app.onError((err, c) => {
    console.error(err);
    return c.json(fail("server_error", "Something went wrong on our side."), 500);
  });

  return app;
}
