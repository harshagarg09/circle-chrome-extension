/**
 * AES-GCM for secrets at rest (calendar refresh tokens, shared examples).
 * The key is 32 random bytes, base64, held only in the Worker's secrets (INTEGRATIONS_KEY).
 */
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

const keys = new Map<string, Promise<CryptoKey>>();
function keyFor(secret: string) {
  let k = keys.get(secret);
  if (!k) {
    const raw = unb64(secret);
    if (raw.length !== 32) throw new Error("INTEGRATIONS_KEY must be 32 bytes, base64");
    k = crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
    keys.set(secret, k);
  }
  return k;
}

/** "v1.<iv>.<ciphertext>", base64 parts; the version lets the key rotate later. */
export async function encrypt(plain: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(secret), new TextEncoder().encode(plain));
  return `v1.${b64(iv)}.${b64(new Uint8Array(ct))}`;
}

export async function decrypt(box: string, secret: string): Promise<string> {
  const [v, iv, ct] = box.split(".");
  if (v !== "v1" || !iv || !ct) throw new Error("Unknown secret format");
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(iv) }, await keyFor(secret), unb64(ct));
  return new TextDecoder().decode(plain);
}

export const newKey = () => b64(crypto.getRandomValues(new Uint8Array(32)));
