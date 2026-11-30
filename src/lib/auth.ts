// Admin auth. Two kinds of admin sign in through the same cookie:
//
//  - the OWNER: the one password (ADMIN_PASSWORD from the host env, which always
//    works as a break-glass login, or the one changed in the admin panel and
//    stored salted + hashed). The owner is the only one who can add or remove
//    other admins.
//  - ADMIN USERS: added by the owner, each with their own name, email and password
//    (scrypt-hashed in the database), so the audit trail can say who did what.
//
// What a session proves is decided in ./session (signed cookie + server-side record).
import "server-only";
import { cookies } from "next/headers";
import { scryptSync, randomBytes, timingSafeEqual, createHash } from "crypto";
import { getAdminUsers, getSettings, updateSettings } from "./db";
import { createSession, endAllSessions, endSession, readSession, sessionCookieOptions } from "./session";
import type { AdminUser } from "./types";

export const SESSION_COOKIE = "oyc_admin";
export const SESSION_SECONDS = 60 * 60 * 8; // 8 hours
// No fallbacks: this repo is public, so a default written here is a password
// anyone can read. Unset means that way in stays closed.
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";

/** The session subject of the owner; admin users are "user:<id>". */
export const OWNER = "owner";
const userSubject = (id: string) => `user:${id}`;

/** Who is acting: the owner or an admin user. */
export interface Actor {
  id: string; // "owner" or the admin user's id
  name: string;
  isOwner: boolean;
}

export const hashPassword = (password: string, salt: string): string => scryptSync(password, salt, 64).toString("hex");

/** Hash a new password with a fresh salt. */
export function newPasswordHash(password: string): { passwordSalt: string; passwordHash: string } {
  const passwordSalt = randomBytes(16).toString("hex");
  return { passwordSalt, passwordHash: hashPassword(password, passwordSalt) };
}

function matchesHash(password: string, salt: string, hash: string): boolean {
  const candidate = Buffer.from(hashPassword(password, salt), "hex");
  const stored = Buffer.from(hash, "hex");
  return candidate.length === stored.length && timingSafeEqual(candidate, stored);
}

/** Compare two strings without leaking, through timing, how much of them matched. */
function sameText(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** Verify the OWNER password. The ADMIN_PASSWORD env value is ALWAYS accepted as a
 * break-glass login, so setting it in the host env reliably works even if an
 * in-app password was previously stored. Otherwise the stored (salted+hashed)
 * password is checked. */
export async function checkPassword(password: string): Promise<boolean> {
  if (ADMIN_PASSWORD !== "" && sameText(password, ADMIN_PASSWORD)) return true;
  const s = await getSettings();
  return Boolean(s.passwordSalt && s.passwordHash && matchesHash(password, s.passwordSalt, s.passwordHash));
}

// A real hash to compare against when the email is unknown, so "no such admin"
// and "wrong password" take the same time.
const DUMMY = newPasswordHash(randomBytes(8).toString("hex"));

/** The admin user with this email and password, or null. */
export async function checkUserLogin(email: string, password: string): Promise<AdminUser | null> {
  const wanted = email.trim().toLowerCase();
  const user = (await getAdminUsers()).find((u) => u.email.toLowerCase() === wanted);
  const ok = matchesHash(password, user?.passwordSalt ?? DUMMY.passwordSalt, user?.passwordHash ?? DUMMY.passwordHash);
  return user && ok ? user : null;
}

/** Set a new OWNER password (stored salted + hashed). Every owner session from
 * before this moment stops working (the caller signs the current browser in again). */
export async function setPassword(next: string): Promise<void> {
  const fresh = newPasswordHash(next);
  await updateSettings((cur) => ({ ...cur, ...fresh }));
  await endAllSessions("admin", OWNER);
}

/** Sign the request in as `subject`: set the session cookie. Returns false when
 * sessions are not configured (ADMIN_TOKEN unset). */
export async function startAdminSession(subject: string = OWNER): Promise<boolean> {
  const value = await createSession("admin", subject, SESSION_SECONDS);
  if (!value) return false;
  (await cookies()).set(SESSION_COOKIE, value, sessionCookieOptions(SESSION_SECONDS));
  return true;
}

export const startUserSession = (user: AdminUser) => startAdminSession(userSubject(user.id));

/** Sign out: the server-side record goes too, so a copied cookie is dead as well. */
export async function endAdminSession(): Promise<void> {
  const store = await cookies();
  await endSession("admin", store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
}

/** End every session of one admin user (their password changed, or they were removed). */
export const endUserSessions = (id: string) => endAllSessions("admin", userSubject(id));

/** Who the request is signed in as, or null. An admin user who has been removed is not signed in. */
export async function currentAdmin(): Promise<Actor | null> {
  const subject = await readSession("admin", (await cookies()).get(SESSION_COOKIE)?.value);
  if (!subject) return null;
  if (subject === OWNER) return { id: OWNER, name: "Owner", isOwner: true };
  const user = (await getAdminUsers()).find((u) => userSubject(u.id) === subject);
  return user ? { id: user.id, name: user.name, isOwner: false } : null;
}

/** True when the request carries a valid admin session (async in Next 16). */
export async function isAuthed(): Promise<boolean> {
  return (await currentAdmin()) !== null;
}
