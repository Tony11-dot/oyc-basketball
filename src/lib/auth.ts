// Admin auth. The password can be changed at runtime from the admin panel —
// it's stored (salted + hashed) in the database; until one is set, the
// ADMIN_PASSWORD env var is used.
import "server-only";
import { cookies } from "next/headers";
import { scryptSync, randomBytes, timingSafeEqual, createHash } from "crypto";
import { getSettings, updateSettings } from "./db";
import { createSession, readSession, sessionCookieOptions } from "./session";

export const SESSION_COOKIE = "oyc_admin";
export const SESSION_SECONDS = 60 * 60 * 8; // 8 hours
// No fallbacks: this repo is public, so a default written here is a password
// anyone can read. Unset means that way in stays closed.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

function hash(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

/** Compare two strings without leaking, through timing, how much of them matched. */
function sameText(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Verify a password. The ADMIN_PASSWORD env value is ALWAYS accepted as a
 * break-glass admin login, so setting it in the host env reliably works even if
 * an in-app password was previously stored. Otherwise the stored (salted+hashed)
 * password is checked, falling back to the env value when none is set. */
export async function checkPassword(password: string): Promise<boolean> {
  if (ADMIN_PASSWORD !== "" && sameText(password, ADMIN_PASSWORD)) return true;
  const s = await getSettings();
  if (s.passwordSalt && s.passwordHash) {
    const candidate = Buffer.from(hash(password, s.passwordSalt), "hex");
    const stored = Buffer.from(s.passwordHash, "hex");
    return candidate.length === stored.length && timingSafeEqual(candidate, stored);
  }
  return false;
}

/** Set a new admin password (stored salted + hashed). Every session signed in
 * before this moment stops working (the epoch moves on). */
export async function setPassword(next: string): Promise<void> {
  const salt = randomBytes(16).toString("hex");
  const passwordHash = hash(next, salt);
  await updateSettings((cur) => ({ ...cur, passwordSalt: salt, passwordHash, sessionEpoch: (cur.sessionEpoch ?? 0) + 1 }));
}

/** A new admin session value, or null when ADMIN_TOKEN is not set. */
export async function createAdminSession(): Promise<string | null> {
  const { sessionEpoch = 0 } = await getSettings();
  return createSession("admin", `admin:${sessionEpoch}`, SESSION_SECONDS);
}

/** Sign the request in: set the session cookie. Returns false when sessions are not configured. */
export async function startAdminSession(): Promise<boolean> {
  const value = await createAdminSession();
  if (!value) return false;
  (await cookies()).set(SESSION_COOKIE, value, sessionCookieOptions(SESSION_SECONDS));
  return true;
}

/** True when the request carries a valid, unexpired admin session cookie (async in Next 16). */
export async function isAuthed(): Promise<boolean> {
  const value = (await cookies()).get(SESSION_COOKIE)?.value;
  const subject = readSession("admin", value);
  if (!subject) return false;
  const { sessionEpoch = 0 } = await getSettings();
  return subject === `admin:${sessionEpoch}`;
}
