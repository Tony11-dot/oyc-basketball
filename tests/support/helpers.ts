import { SESSION_COOKIE } from "@/lib/auth";

/** The fake cookie jar set up in setup.ts. */
export const jar = (globalThis as unknown as { __jar: Map<string, string> }).__jar;

export const signInAsAdmin = () => void jar.set(SESSION_COOKIE, process.env.ADMIN_TOKEN!);
export const signOut = () => jar.clear();

/** A JSON request for calling a route handler directly. */
export const jsonRequest = (body: unknown, url = "http://localhost/api/x", method = "POST") =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

export const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });
