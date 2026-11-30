// Coach auth for the attendance portal. Lightweight, separate from the admin
// session: a coach signs in with their ID number and gets a signed, expiring
// cookie naming their coach id. The id alone is NOT a secret (the public teams
// list includes it), so the cookie must be signed — see ./session. Every request
// re-checks that the coach still exists, so deleting a coach immediately revokes
// their access.
import "server-only";
import { cookies } from "next/headers";
import { getCoaches } from "./db";
import { createSession, endSession, readSession, sessionCookieOptions } from "./session";
import type { Coach } from "./types";

export const COACH_COOKIE = "oyc_coach";
export const COACH_SESSION_SECONDS = 60 * 60 * 12; // 12 hours

/** Find a coach by the ID number they typed at login (trimmed, case-insensitive). */
export async function findCoachByIdNumber(idNumber: string): Promise<Coach | undefined> {
  const needle = idNumber.trim().toLowerCase();
  if (!needle) return undefined;
  const coaches = await getCoaches();
  return coaches.find((c) => (c.idNumber ?? "").trim().toLowerCase() === needle);
}

/** Sign the coach in: set the signed session cookie. Returns false when sessions are not configured. */
export async function setCoachSession(coachId: string): Promise<boolean> {
  const value = await createSession("coach", coachId, COACH_SESSION_SECONDS);
  if (!value) return false;
  (await cookies()).set(COACH_COOKIE, value, sessionCookieOptions(COACH_SESSION_SECONDS));
  return true;
}

export async function clearCoachSession(): Promise<void> {
  const store = await cookies();
  // The server-side record goes too, so a copied cookie stops working.
  await endSession("coach", store.get(COACH_COOKIE)?.value);
  store.delete(COACH_COOKIE);
}

/** The signed-in coach, or null. Verifies the cookie id still maps to a coach. */
export async function getCurrentCoach(): Promise<Coach | null> {
  const store = await cookies();
  const id = await readSession("coach", store.get(COACH_COOKIE)?.value);
  if (!id) return null;
  const coaches = await getCoaches();
  return coaches.find((c) => c.id === id) ?? null;
}
