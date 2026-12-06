// The name of the hidden "honeypot" field on the public registration form. People never
// see it (it is moved off-screen and skipped by keyboard and screen readers); a bot that
// fills in every input fills it too. The form and the registrations route both import this
// name, so the two cannot drift. Kept out of the route file: a Next.js route file may only
// export route handlers and config.
export const HONEYPOT_FIELD = "hp_ref_x7q";

/** True when a submission's honeypot field holds anything. */
export function honeypotFilled(body: unknown): boolean {
  if (typeof body !== "object" || body === null) return false;
  const v = (body as Record<string, unknown>)[HONEYPOT_FIELD];
  return v != null && String(v).trim() !== "";
}
