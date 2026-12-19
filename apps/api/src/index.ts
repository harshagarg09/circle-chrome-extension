import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import { freePlan } from "@circle/shared/actions";
import { writeSeedSkills } from "./skills";
import { createApp, memoryDailyLimit } from "./app";
import { MockProvider } from "./ai/mock";
import { AnthropicProvider, type Provider } from "./ai/providers";
import { MemoryStore, type Store } from "./accounts/store";
import { PostgresStore } from "./accounts/postgres";
import type { BillingConfig } from "./billing";
import { MemoryWaitlistStore, PostgresWaitlistStore, type WaitlistStore } from "./stores";

export interface Env {
  ALLOWED_ORIGINS: string;
  DATABASE_URL?: string;
  ANTHROPIC_API_KEY?: string;
  /** "mock" forces the stand-in model even when a key is set. */
  AI_PROVIDER?: string;
  /** Local testing only (needs AUTH_DEV=1): another Anthropic-compatible endpoint and its model ids. */
  AI_BASE_URL?: string;
  AI_MODEL_FAST?: string;
  AI_MODEL_STRONG?: string;
  /** Signs access tokens. Required for sign-in (wrangler secret put SESSION_SECRET). */
  SESSION_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  MICROSOFT_CLIENT_ID?: string;
  /** "1" enables POST /auth/dev and a fixed signing secret. Never set in production. */
  AUTH_DEV?: string;
  /** "dodo". Leave unset and Pro isn't on sale (Free only). */
  BILLING_PROVIDER?: string;
  /** Dodo webhook signing secret ("whsec_…"). */
  BILLING_WEBHOOK_SECRET?: string;
  /** Dodo API key (wrangler secret put DODO_API_KEY). */
  DODO_API_KEY?: string;
  /** The Circle Pro subscription product id ("pdt_…"). */
  DODO_PRODUCT_ID?: string;
  /** "test_mode" or "live_mode" (the default). */
  DODO_ENVIRONMENT?: string;
  /** Where people land after paying. */
  CHECKOUT_RETURN_URL?: string;
  /** Bearer token for reviewing community skills (wrangler secret put ADMIN_TOKEN). */
  ADMIN_TOKEN?: string;
  /** Calendar access (authorization-code flow needs the client secrets). */
  GOOGLE_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  /** 32 random bytes, base64: encrypts calendar tokens and shared examples at rest. */
  INTEGRATIONS_KEY?: string;
}

// Without a key (local dev, tests) the stand-in model answers.
function aiProvider(env: Env): Provider {
  if (env.AI_PROVIDER === "mock" || !env.ANTHROPIC_API_KEY) return new MockProvider();
  // A testing gateway is honoured only in local development, never in production.
  const local = env.AUTH_DEV === "1";
  return new AnthropicProvider(env.ANTHROPIC_API_KEY, fetch.bind(globalThis), {
    baseUrl: local ? env.AI_BASE_URL : undefined,
    models: local && env.AI_MODEL_FAST && env.AI_MODEL_STRONG ? { fast: env.AI_MODEL_FAST, strong: env.AI_MODEL_STRONG } : undefined,
  });
}

const anonLimit = memoryDailyLimit(freePlan.circlesPerDay);

// Without DATABASE_URL (local dev) everything lives in memory until the Worker restarts.
let memoryWaitlist: MemoryWaitlistStore | undefined;
let memoryStore: MemoryStore | undefined;

function waitlistStore(env: Env): WaitlistStore {
  if (env.DATABASE_URL) return new PostgresWaitlistStore(env.DATABASE_URL);
  return (memoryWaitlist ??= new MemoryWaitlistStore());
}

let memorySeeded: Promise<number> | undefined;

function store(env: Env): Store {
  if (env.DATABASE_URL) return new PostgresStore(drizzle(neon(env.DATABASE_URL)));
  memoryStore ??= new MemoryStore();
  // Local development keeps everything in memory, so the starter skills are written on first use.
  memorySeeded ??= writeSeedSkills(memoryStore);
  return memoryStore;
}

/** Pro is on sale only when every Dodo setting is present; otherwise Circle runs Free only. */
export function billing(env: Env): BillingConfig | undefined {
  if (env.BILLING_PROVIDER !== "dodo" || !env.BILLING_WEBHOOK_SECRET || !env.DODO_API_KEY || !env.DODO_PRODUCT_ID) return undefined;
  return {
    provider: "dodo",
    secret: env.BILLING_WEBHOOK_SECRET,
    apiKey: env.DODO_API_KEY,
    productId: env.DODO_PRODUCT_ID,
    environment: env.DODO_ENVIRONMENT === "test_mode" ? "test_mode" : "live_mode",
    returnUrl: env.CHECKOUT_RETURN_URL ?? "https://circleme.ai/pro?paid=1",
  };
}

const DEV_SECRET = "circle-local-development-only-secret";
/** Local development only: a fixed key so shared examples work without setup. Never used in production. */
const DEV_KEY = "Y2lyY2xlLWxvY2FsLWRldmVsb3BtZW50LW9ubHkta2U=";

function integrations(env: Env, dev: boolean) {
  const key = env.INTEGRATIONS_KEY ?? (dev ? DEV_KEY : undefined);
  if (!key) return undefined;
  const client = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : undefined);
  return {
    key,
    google: client(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET),
    microsoft: client(env.MICROSOFT_CLIENT_ID, env.MICROSOFT_CLIENT_SECRET),
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const dev = env.AUTH_DEV === "1";
    const app = createApp({
      waitlist: waitlistStore(env),
      store: store(env),
      ai: aiProvider(env),
      allowAiCall: anonLimit,
      allowedOrigins: env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean),
      auth: {
        secret: env.SESSION_SECRET ?? (dev ? DEV_SECRET : null),
        google: env.GOOGLE_CLIENT_ID ? { clientId: env.GOOGLE_CLIENT_ID } : undefined,
        microsoft: env.MICROSOFT_CLIENT_ID ? { clientId: env.MICROSOFT_CLIENT_ID } : undefined,
        dev,
      },
      billing: billing(env),
      adminToken: env.ADMIN_TOKEN && env.ADMIN_TOKEN.length >= 24 ? env.ADMIN_TOKEN : undefined,
      integrations: integrations(env, dev),
    });
    await memorySeeded;
    return app.fetch(request, env, ctx);
  },

  /** Daily (see wrangler.toml): Free-plan history older than 30 days and shared examples older than 90 days are deleted. */
  async scheduled(_event: ScheduledController, env: Env) {
    const cutoff = new Date(Date.now() - freePlan.historyDays * 86400_000);
    const removed = await store(env).pruneHistory(cutoff);
    // Shared examples: deleted after 90 days (the plan's promise).
    const examples = await store(env).pruneExamples(new Date(Date.now() - 90 * 86400_000));
    console.log(`pruned ${removed} history records and ${examples} shared examples`);
  },
} satisfies ExportedHandler<Env>;
