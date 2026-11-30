// The one place sessions are made, checked and ended (admin and coach alike).
//
// A cookie is "<payload>.<signature>". The signature (HMAC, key derived from
// ADMIN_TOKEN) stops anyone inventing or editing one. But a signed cookie alone
// cannot be taken back: a copy keeps working until it expires. So every login
// also gets a server-side record in Redis (same expiry), and every request checks
// that the record still exists. Logout deletes it; "sign everybody out" bumps a
// per-subject generation number that older records no longer match.
//
//   cookie payload  { s: subject, e: expiry (s), i: session id }
//   sess:<kind>:<i>        { s, g }  expires with the session
//   sessgen:<kind>:<s>     the generation a record must carry to be valid
//
// Changing ADMIN_TOKEN signs everybody out. Without Redis (local dev) the records
// live in this process's memory, which is enough for one dev server.
import "server-only";
import { createHmac, randomBytes, timingSafeEqual } from "crypto";
import { redis, useRedis } from "./redis";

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

// ---- Server-side records ------------------------------------------------------

type SessionRecord = { s: string; g: number };
const memory = new Map<string, { value: unknown; expiresAt?: number }>();

const store = {
  async get<T>(k: string): Promise<T | null> {
    if (useRedis) return (await (await redis()).get<T>(k)) ?? null;
    const hit = memory.get(k);
    if (!hit || (hit.expiresAt && hit.expiresAt <= Date.now())) return null;
    return hit.value as T;
  },
  async set(k: string, value: unknown, ttlSeconds: number) {
    if (useRedis) await (await redis()).set(k, value, { ex: ttlSeconds });
    else memory.set(k, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  },
  async del(k: string) {
    if (useRedis) await (await redis()).del(k);
    else memory.delete(k);
  },
  async bump(k: string, ttlSeconds: number) {
    if (useRedis) {
      const r = await redis();
      await r.incr(k);
      await r.expire(k, ttlSeconds);
    } else memory.set(k, { value: Number(memory.get(k)?.value ?? 0) + 1 });
  },
};

const recordKey = (kind: SessionKind, id: string) => `sess:${kind}:${id}`;
const generationKey = (kind: SessionKind, subject: string) => `sessgen:${kind}:${subject}`;
// Long enough to outlive any session (they last hours); renewed on every bump.
const GENERATION_TTL_SECONDS = 60 * 60 * 24 * 30;

const generationOf = async (kind: SessionKind, subject: string) =>
  Number((await store.get<number>(generationKey(kind, subject))) ?? 0);

/** Split and verify a cookie value. Null for anything forged, edited or expired. */
function openCookie(kind: SessionKind, value: string | undefined, now: number): { s: string; i: string } | null {
  const k = key(kind);
  if (!k || !value) return null;
  const [payload, sig, extra] = value.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  const given = Buffer.from(sig, "base64url");
  const want = sign(k, payload);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  try {
    const { s, e, i } = JSON.parse(Buffer.from(payload, "base64url").toString()) as { s?: unknown; e?: unknown; i?: unknown };
    if (typeof s !== "string" || typeof i !== "string" || typeof e !== "number" || e * 1000 <= now) return null;
    return { s, i };
  } catch {
    return null;
  }
}

// ---- Public API ---------------------------------------------------------------

/** A signed session value for `subject`, valid for `ttlSeconds`, with its record
 * stored. Null if signing is not possible (ADMIN_TOKEN unset) or the record cannot be stored. */
export async function createSession(kind: SessionKind, subject: string, ttlSeconds: number, now = Date.now()): Promise<string | null> {
  const k = key(kind);
  if (!k) return null;
  const id = randomBytes(18).toString("base64url");
  try {
    await store.set(recordKey(kind, id), { s: subject, g: await generationOf(kind, subject) } satisfies SessionRecord, ttlSeconds);
  } catch (e) {
    console.error("[session] could not store the session record:", e);
    return null;
  }
  const payload = b64(JSON.stringify({ s: subject, e: Math.floor(now / 1000) + ttlSeconds, i: id }));
  return `${payload}.${b64(sign(k, payload))}`;
}

/** The subject of a valid, unexpired, not-ended session, or null for anything
 * else. If the record store cannot be reached the answer is null (closed, not open). */
export async function readSession(kind: SessionKind, value: string | undefined, now = Date.now()): Promise<string | null> {
  const open = openCookie(kind, value, now);
  if (!open) return null;
  try {
    const record = await store.get<SessionRecord>(recordKey(kind, open.i));
    if (!record || record.s !== open.s) return null;
    return record.g === (await generationOf(kind, open.s)) ? open.s : null;
  } catch (e) {
    console.error("[session] could not check the session record:", e);
    return null;
  }
}

/** End this one session (logout): its record goes, so a copy of the cookie is dead too. */
export async function endSession(kind: SessionKind, value: string | undefined): Promise<void> {
  const open = openCookie(kind, value, 0); // an expired cookie still names a record to remove
  if (!open) return;
  try {
    await store.del(recordKey(kind, open.i));
  } catch (e) {
    console.error("[session] could not end the session:", e);
  }
}

/** End every session of one subject (password changed, user removed). */
export async function endAllSessions(kind: SessionKind, subject: string): Promise<void> {
  await store.bump(generationKey(kind, subject), GENERATION_TTL_SECONDS);
}

/** Cookie settings shared by both sign-ins. `secure` keeps the cookie off plain http in production. */
export const sessionCookieOptions = (maxAgeSeconds: number) => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: maxAgeSeconds,
});
