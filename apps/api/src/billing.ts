import { safeEqual } from "./accounts/tokens";
import type { SubscriptionStatus } from "./accounts/store";

/**
 * Billing through Dodo Payments, the merchant of record: Dodo is the legal seller, so it
 * charges the card, handles sales tax and VAT, and pays out the rest. With no provider
 * configured, Pro isn't on sale and Circle runs Free only.
 *
 * Another provider is added by extending this list, verifyWebhook, parseWebhook and
 * createCheckout.
 */
export const billingProviders = ["dodo"] as const;
export type BillingProvider = (typeof billingProviders)[number];

export interface BillingConfig {
  provider: BillingProvider;
  /** Webhook signing secret ("whsec_…"). Also signs the checkout reference. */
  secret: string;
  apiKey: string;
  /** The Circle Pro subscription product. */
  productId: string;
  /** "test_mode" or "live_mode". */
  environment: "test_mode" | "live_mode";
  /** Where Dodo sends people after paying. */
  returnUrl: string;
}

export const dodoApiBase = (env: BillingConfig["environment"]) =>
  env === "test_mode" ? "https://test.dodopayments.com" : "https://live.dodopayments.com";

export interface BillingEvent {
  externalId: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  /** The checkout reference passed as metadata when the user started checkout. */
  ref: unknown;
  /**
   * A payment event: it only links a new subscription to its account. Subscription events
   * carry the state, so a payment never overrides one already recorded.
   */
  linkOnly?: boolean;
}

// ---------- webhook signatures (Standard Webhooks) ----------

const TOLERANCE_S = 300;

function base64ToBytes(b64: string): Uint8Array | null {
  try {
    const bin = atob(b64);
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacBase64(key: Uint8Array, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message)));
  return btoa(String.fromCharCode(...sig));
}

function secretKey(secret: string): Uint8Array | null {
  return secret.startsWith("whsec_") ? base64ToBytes(secret.slice(6)) : new TextEncoder().encode(secret);
}

/** Signs a payload the way Dodo does. Exported for tests. */
export async function signDodo(secret: string, id: string, timestamp: number, body: string): Promise<string> {
  const key = secretKey(secret);
  if (!key) throw new Error("Bad webhook secret");
  return `v1,${await hmacBase64(key, `${id}.${timestamp}.${body}`)}`;
}

/**
 * Dodo signs "<webhook-id>.<webhook-timestamp>.<body>" with HMAC-SHA256 under the
 * base64-decoded "whsec_" secret. "webhook-signature" holds one or more "v1,<base64>"
 * entries; any match passes. Anything older or newer than 5 minutes is rejected.
 */
async function verifyDodo(secret: string, body: string, headers: (name: string) => string | undefined, now: number) {
  const id = headers("webhook-id");
  const ts = Number(headers("webhook-timestamp"));
  const sigHeader = headers("webhook-signature");
  if (!id || !ts || !sigHeader || Math.abs(now / 1000 - ts) > TOLERANCE_S) return false;
  const key = secretKey(secret);
  if (!key) return false;
  const want = await hmacBase64(key, `${id}.${ts}.${body}`);
  return sigHeader
    .split(" ")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("v1,"))
    .some((s) => safeEqual(s.slice(3), want));
}

export async function verifyWebhook(
  provider: BillingProvider,
  secret: string,
  body: string,
  headers: (name: string) => string | undefined,
  now = Date.now(),
): Promise<boolean> {
  switch (provider) {
    case "dodo":
      return verifyDodo(secret, body, headers, now);
  }
}

// ---------- webhook events ----------

/**
 * Dodo's subscription states, mapped onto Circle's:
 * past_due is the grace period after a failed renewal, so Pro stays on; on_hold means
 * the grace period ended unpaid, so it goes back to Free until a new payment
 * reactivates it.
 */
function normalise(status: unknown): SubscriptionStatus | null {
  switch (status) {
    case "active":
      return "active";
    case "past_due":
      return "past_due";
    case "cancelled":
      return "canceled";
    case "on_hold":
    case "paused":
    case "failed":
    case "expired":
      return "expired";
    default:
      return null; // "pending" and anything new: nothing to change yet
  }
}

const date = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? new Date(v) : null);

/** Turns a provider's webhook into one shape; events that don't affect the plan return null. */
export function parseWebhook(provider: BillingProvider, json: unknown): BillingEvent | null {
  const j = json as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  switch (provider) {
    case "dodo": {
      const type = j?.type;
      const d = j?.data ?? {};
      if (type === "payment.succeeded") {
        // The first payment of a subscription carries the checkout metadata and the
        // subscription id: enough to tie the subscription to its account.
        if (typeof d.subscription_id !== "string" || !d.subscription_id) return null;
        return { externalId: d.subscription_id, status: "active", currentPeriodEnd: null, ref: d.metadata?.circle_ref, linkOnly: true };
      }
      if (typeof type !== "string" || !type.startsWith("subscription.")) return null;
      const status = normalise(d.status);
      if (!status || typeof d.subscription_id !== "string") return null;
      // A cancelled subscription stays Pro until the period that was paid for ends.
      const end = status === "canceled" ? (date(d.expires_at) ?? date(d.next_billing_date)) : date(d.next_billing_date);
      return { externalId: d.subscription_id, status, currentPeriodEnd: end, ref: d.metadata?.circle_ref };
    }
  }
}

// ---------- checkout ----------

export class CheckoutError extends Error {}

/** Opens a Dodo checkout for Circle Pro and returns its URL. The account rides along as signed metadata. */
export async function createCheckout(
  cfg: BillingConfig,
  user: { email: string; name: string | null },
  ref: string,
  fetchFn: typeof fetch = fetch,
): Promise<string> {
  const res = await fetchFn(`${dodoApiBase(cfg.environment)}/checkouts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      product_cart: [{ product_id: cfg.productId, quantity: 1 }],
      customer: { email: user.email, ...(user.name ? { name: user.name } : {}) },
      metadata: { circle_ref: ref },
      return_url: cfg.returnUrl,
    }),
  }).catch(() => null);
  if (!res?.ok) throw new CheckoutError(`Checkout didn't open (${res?.status ?? "network"}).`);
  const body = (await res.json().catch(() => null)) as { checkout_url?: unknown } | null;
  const url = body?.checkout_url;
  if (typeof url !== "string" || !/^https:\/\/([\w-]+\.)*dodopayments\.com\//.test(url)) throw new CheckoutError("Checkout didn't open.");
  return url;
}
