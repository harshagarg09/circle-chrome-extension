/** Where the extension finds the API. Overridden at build time with WXT_API_URL. */
export const API_URL: string =
  (import.meta.env.WXT_API_URL as string | undefined) ?? "https://api.circleme.ai";

/** The website, for skill links and the gallery. */
export const SITE_URL = "https://circleme.ai";
export const skillLink = (id: string) => `${SITE_URL}/skill?id=${id}`;

/** OAuth client ids for sign-in (set at build time; without them, sign-in says it isn't set up). */
export const GOOGLE_CLIENT_ID = (import.meta.env.WXT_GOOGLE_CLIENT_ID as string | undefined) ?? "";
export const MICROSOFT_CLIENT_ID = (import.meta.env.WXT_MICROSOFT_CLIENT_ID as string | undefined) ?? "";
/** Anonymous usage stats (PostHog). Without a key, stats are never sent anywhere. */
export const POSTHOG_KEY = (import.meta.env.WXT_POSTHOG_KEY as string | undefined) ?? "";
export const POSTHOG_HOST = (import.meta.env.WXT_POSTHOG_HOST as string | undefined) ?? "https://us.i.posthog.com";
/** Development builds only: sign in with just an email against a local API (WXT_AUTH_DEV=1). */
export const AUTH_DEV = import.meta.env.WXT_AUTH_DEV === "1";
// A marker the release check looks for: it exists in the bundle only when developer sign-in is built in.
if (AUTH_DEV) console.warn("CIRCLE-DEV-BUILD: developer sign-in is on; never publish this build");

/**
 * Sites where Circle closes its eyes: it never runs there, even if the user holds Alt.
 * Users can add more on the What I know page (phase 4).
 */
export const DEFAULT_BLOCKED_PATTERNS: readonly string[] = [
  // Password managers
  "*.1password.com",
  "*.lastpass.com",
  "*.bitwarden.com",
  "*.dashlane.com",
  // Account security pages
  "accounts.google.com",
  "login.microsoftonline.com",
  "appleid.apple.com",
  // Payments
  "*.paypal.com",
  "checkout.stripe.com",
  // Health portals
  "mychart.*",
];

/** True when a hostname matches a pattern like "*.example.com", "example.com" or "mychart.*". */
export function hostMatches(hostname: string, pattern: string): boolean {
  const host = hostname.toLowerCase().replace(/^www\./, "");
  const p = pattern.toLowerCase();
  if (p.startsWith("*.")) {
    const base = p.slice(2);
    return host === base || host.endsWith(`.${base}`);
  }
  if (p.endsWith(".*")) {
    const base = p.slice(0, -2);
    return host === base || host.startsWith(`${base}.`);
  }
  return host === p;
}

/** Simple banking heuristic until the user's list syncs: hostnames that read as banks. */
const BANK_WORDS = /(^|[.-])(bank|banking|netbanking|onlinebanking)([.-]|$)/;

export function isBlockedHost(hostname: string, extra: readonly string[] = []): boolean {
  const host = hostname.toLowerCase();
  if (BANK_WORDS.test(host)) return true;
  return [...DEFAULT_BLOCKED_PATTERNS, ...extra].some((p) => hostMatches(host, p));
}
