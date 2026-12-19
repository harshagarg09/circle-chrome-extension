import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTVerifyGetKey } from "jose";
import type { AuthProvider } from "@circle/shared/api";
import type { Identity } from "./store";

const enc = new TextEncoder();

/** Access tokens: short-lived, signed, checked without a database read. */
export const ACCESS_TTL_S = 60 * 60;
/** Refresh tokens: opaque, stored hashed, rotated on every use. */
export const REFRESH_TTL_MS = 90 * 86400_000;

export async function signAccessToken(userId: string, secret: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("circle")
    .setAudience("circle-api")
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_S}s`)
    .sign(enc.encode(secret));
}

export async function verifyAccessToken(token: string, secret: string): Promise<string | null> {
  try {
    const { payload } = await jwtVerify(token, enc.encode(secret), { issuer: "circle", audience: "circle-api", algorithms: ["HS256"] });
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

const b64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function randomToken(): string {
  return b64url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(text));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time comparison for signatures. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export { hmacHex };

/**
 * Links a payment to a user without putting personal details in the checkout.
 * "<userId>.<signature>": it never expires, because renewals months later carry it too.
 */
export async function checkoutRef(userId: string, secret: string): Promise<string> {
  return `${userId}.${(await hmacHex(secret, `checkout:${userId}`)).slice(0, 32)}`;
}

export async function userFromCheckoutRef(ref: unknown, secret: string): Promise<string | null> {
  if (typeof ref !== "string") return null;
  const [userId, sig] = ref.split(".");
  if (!userId || !sig || !/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const want = (await hmacHex(secret, `checkout:${userId}`)).slice(0, 32);
  return safeEqual(sig, want) ? userId : null;
}

// ---------- provider ID tokens ----------

export interface ProviderConfig {
  clientId: string;
  /** Override for tests; production fetches the provider's published keys. */
  keys?: JWTVerifyGetKey;
}

const GOOGLE_KEYS = "https://www.googleapis.com/oauth2/v3/certs";
const MICROSOFT_KEYS = "https://login.microsoftonline.com/common/discovery/v2.0/keys";
const remote = new Map<string, JWTVerifyGetKey>();
const keysFor = (url: string) => {
  let k = remote.get(url);
  if (!k) remote.set(url, (k = createRemoteJWKSet(new URL(url))));
  return k;
};

export class SignInError extends Error {}

/** Checks the ID token the provider gave the extension, and returns who signed in. */
export async function verifyIdToken(
  provider: AuthProvider,
  idToken: string,
  nonce: string,
  config: ProviderConfig,
): Promise<Identity> {
  const keys = config.keys ?? keysFor(provider === "google" ? GOOGLE_KEYS : MICROSOFT_KEYS);
  let payload;
  try {
    ({ payload } = await jwtVerify(idToken, keys, { audience: config.clientId, algorithms: ["RS256"], clockTolerance: 60 }));
  } catch {
    throw new SignInError("That sign-in didn't check out. Please try again.");
  }
  if (payload.nonce !== nonce) throw new SignInError("That sign-in didn't check out. Please try again.");

  if (provider === "google") {
    if (payload.iss !== "https://accounts.google.com" && payload.iss !== "accounts.google.com") throw new SignInError("Wrong issuer.");
    if (payload.email_verified !== true || typeof payload.email !== "string") throw new SignInError("Your Google email isn't verified yet.");
    return { provider, subject: String(payload.sub), email: payload.email.toLowerCase(), name: typeof payload.name === "string" ? payload.name : null };
  }

  // Microsoft (work, school and personal accounts through the "common" endpoint).
  const tid = typeof payload.tid === "string" ? payload.tid : "";
  if (payload.iss !== `https://login.microsoftonline.com/${tid}/v2.0`) throw new SignInError("Wrong issuer.");
  const email = typeof payload.email === "string" ? payload.email : typeof payload.preferred_username === "string" ? payload.preferred_username : "";
  if (!email.includes("@")) throw new SignInError("Your Microsoft account has no email address.");
  return { provider, subject: `${tid}:${String(payload.oid ?? payload.sub)}`, email: email.toLowerCase(), name: typeof payload.name === "string" ? payload.name : null };
}
