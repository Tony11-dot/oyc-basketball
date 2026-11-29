import { SESSION_COOKIE, createAdminSession } from "@/lib/auth";
import { COACH_COOKIE } from "@/lib/coachAuth";
import { createSession } from "@/lib/session";

/** The fake cookie jar set up in setup.ts. */
export const jar = (globalThis as unknown as { __jar: Map<string, string> }).__jar;

/** Sign the fake browser in as the admin, with a real signed session. */
export const signInAsAdmin = async () => void jar.set(SESSION_COOKIE, (await createAdminSession())!);
/** Sign the fake browser in as a coach, with a real signed session. */
export const signInAsCoach = (coachId: string) => void jar.set(COACH_COOKIE, createSession("coach", coachId, 3600)!);

export const signOut = () => jar.clear();

/** A JSON request for calling a route handler directly. */
export const jsonRequest = (body: unknown, url = "http://localhost/api/x", method = "POST") =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

/** A request that looks like it came from `ip` (what Vercel puts in x-forwarded-for). */
export const fromIp = (ip: string, body?: unknown, url = "http://localhost/api/x") =>
  new Request(url, { method: "POST", headers: { "Content-Type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body ?? {}) });
