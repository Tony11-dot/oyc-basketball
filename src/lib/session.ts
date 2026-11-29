// Signed, expiring session values for the two sign-ins (admin and coach).
//
// A session cookie used to be the thing itself (a fixed token for the admin, the
// coach's own id for a coach). Both were either never-changing or publicly
// listed, so anyone could copy or invent one. Now the cookie is
// "<payload>.<signature>": the payload says who and until when, the signature is
// an HMAC with a key derived from ADMIN_TOKEN, which only the server knows.
// Changing ADMIN_TOKEN signs everybody out.
import "server-only";
import { createHmac, timingSafeEqual } from "crypto";

export type SessionKind = "admin" | "coach";

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

/** The signing key for one kind of session, or null when ADMIN_TOKEN is unset
 * (then no session can be created or accepted: the way in stays closed). */
function key(kind: SessionKind): Buffer | null {
  const secret = process.env.ADMIN_TOKEN;
  if (!secret) return null;
  return createHmac("sha256", secret).update(`oyc-session:${kind}`).digest();
}

const sign = (k: Buffer, payload: string) => createHmac("sha256", k).update(payload).digest();

/** A signed session value for `subject`, valid for `ttlSeconds`. Null if signing is not possible. */
export function createSession(kind: SessionKind, subject: string, ttlSeconds: number, now = Date.now()): string | null {
  const k = key(kind);
  if (!k) return null;
  const payload = b64(JSON.stringify({ s: subject, e: Math.floor(now / 1000) + ttlSeconds }));
  return `${payload}.${b64(sign(k, payload))}`;
}

/** The subject of a valid, unexpired session value, or null for anything else. */
export function readSession(kind: SessionKind, value: string | undefined, now = Date.now()): string | null {
  const k = key(kind);
  if (!k || !value) return null;
  const [payload, sig, extra] = value.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  const given = Buffer.from(sig, "base64url");
  const want = sign(k, payload);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const { s, e } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { s?: unknown; e?: unknown };
    if (typeof s !== "string" || typeof e !== "number" || e * 1000 <= now) return null;
    return s;
  } catch {
    return null;
  }
}

/** Cookie settings shared by both sign-ins. `secure` keeps the cookie off plain http in production. */
export const sessionCookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: maxAgeSeconds,
});
