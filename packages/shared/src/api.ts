import { z } from "zod";

/** POST /waitlist */
export const waitlistRequest = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  role: z.string().trim().max(120).optional(),
  source: z.string().trim().max(60).optional(),
});
export type WaitlistRequest = z.infer<typeof waitlistRequest>;

export const waitlistResponse = z.object({
  ok: z.literal(true),
  /** false when the email was already on the list (the call still succeeds). */
  created: z.boolean(),
});
export type WaitlistResponse = z.infer<typeof waitlistResponse>;

/** GET /health */
export const healthResponse = z.object({
  ok: z.literal(true),
  service: z.literal("circle-api"),
  version: z.string(),
});
export type HealthResponse = z.infer<typeof healthResponse>;

/** Error body used by every endpoint. */
export const errorResponse = z.object({
  ok: z.literal(false),
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

export const API_VERSION = "0.9.0";

// ---------- accounts (phase 3) ----------

export const authProviders = ["google", "microsoft"] as const;
export type AuthProvider = (typeof authProviders)[number];

/** POST /auth/google and /auth/microsoft: the ID token from the provider's sign-in page. */
export const signInRequest = z.object({
  idToken: z.string().min(20).max(8000),
  nonce: z.string().min(16).max(200),
});
export type SignInRequest = z.infer<typeof signInRequest>;

/** POST /auth/refresh */
export const refreshRequest = z.object({ refreshToken: z.string().min(20).max(200) });

export const sessionTokens = z.object({
  accessToken: z.string(),
  /** Seconds until the access token expires. */
  expiresIn: z.number(),
  refreshToken: z.string(),
});
export type SessionTokens = z.infer<typeof sessionTokens>;

export const meResponse = z.object({
  user: z.object({ id: z.string(), email: z.string(), name: z.string().nullable() }),
  plan: z.enum(["free", "pro"]),
  usage: z.object({ today: z.number(), limit: z.number() }),
  limits: z.object({ folders: z.number().nullable(), historyDays: z.number().nullable() }),
  /** onSale: checkout is open. notify: this user asked to hear when Pro launches. Missing from older servers. */
  pro: z.object({ onSale: z.boolean(), notify: z.boolean() }).optional(),
});
export type MeResponse = z.infer<typeof meResponse>;

// ---------- sync (phase 3) ----------

const fieldValue: z.ZodType = z.lazy(() =>
  z.union([z.string().max(20000), z.number(), z.boolean(), z.null(), z.array(fieldValue).max(100), z.record(fieldValue)]),
);

export const syncRecord = z.object({
  id: z.string().uuid(),
  kind: z.enum(["folder", "item", "history", "fact", "blocked"]),
  fields: z.record(z.string().max(60), fieldValue).refine((f) => Object.keys(f).length <= 40, "too many fields"),
  times: z.record(z.string().max(60), z.number().int().nonnegative()),
});

/** POST /sync/push */
export const syncPushRequest = z.object({ records: z.array(syncRecord).max(200) });
export const syncPushResponse = z.object({ ok: z.literal(true), accepted: z.number() });

/** GET /sync/pull?since=<cursor> */
export const syncPullResponse = z.object({
  records: z.array(syncRecord),
  cursor: z.string(),
  more: z.boolean(),
});
export type SyncPullResponse = z.infer<typeof syncPullResponse>;

// ---------- integrations (phase 4) ----------

export const calendarProviders = ["google", "microsoft"] as const;
export type CalendarProvider = (typeof calendarProviders)[number];

/** POST /integrations/:provider/connect: the authorization code from the provider's consent page (with PKCE). */
export const connectRequest = z.object({
  code: z.string().min(4).max(4000),
  codeVerifier: z.string().min(43).max(128),
  redirectUri: z.string().url().max(300),
});

export const integrationsResponse = z.object({
  connections: z.array(z.object({ provider: z.enum(calendarProviders), email: z.string().nullable(), connectedAt: z.string() })),
});
export type IntegrationsResponse = z.infer<typeof integrationsResponse>;

/** POST /integrations/calendar/freebusy: an absolute window (ISO with offset or Z). */
export const freeBusyRequest = z.object({ start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }) });
export const freeBusyResponse = z.object({
  provider: z.enum(calendarProviders),
  email: z.string().nullable(),
  busy: z.array(z.object({ start: z.string(), end: z.string() })),
});
export type FreeBusyResponse = z.infer<typeof freeBusyResponse>;

/** POST /feedback/example: one example the user chose to share after a thumbs-down. */
export const sharedExample = z.object({
  action: z.string().max(40),
  type: z.string().max(20),
  domain: z.string().max(253),
  selection: z.string().max(8000),
  answer: z.string().max(8000),
  note: z.string().max(1000).default(""),
});
export type SharedExample = z.infer<typeof sharedExample>;
