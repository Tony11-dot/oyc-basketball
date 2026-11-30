// The admin audit trail: one line per change to registrations, payments, players
// or admin accounts, saying who did it. Kept for a year, newest first.
//
// Writing a line must never stop the change it describes (the change already
// happened), so a failure is logged and swallowed.
import "server-only";
import { randomUUID } from "crypto";
import { currentAdmin, type Actor } from "./auth";
import { updateAudit } from "./db";

const KEEP_MS = 365 * 24 * 60 * 60 * 1000;
// A bulk delete writes one line per item; this stops a runaway from growing the one stored list for ever.
const MAX_ENTRIES = 20_000;

/** The actor for changes made by the system itself (the Stripe webhook). */
export const STRIPE_ACTOR: Pick<Actor, "id" | "name"> = { id: "stripe", name: "Stripe webhook" };

/** Record "<who> did <action> to <target>". `by` defaults to the signed-in admin. */
export async function recordAudit(
  action: string,
  target: string,
  by?: Pick<Actor, "id" | "name"> | null,
  now = Date.now(),
): Promise<void> {
  try {
    const who = by ?? (await currentAdmin()) ?? { id: "unknown", name: "Unknown" };
    const entry = { id: randomUUID(), at: new Date(now).toISOString(), byId: who.id, byName: who.name, action, target: target.slice(0, 200) };
    const cutoff = now - KEEP_MS;
    await updateAudit((list) => [entry, ...list.filter((e) => +new Date(e.at) >= cutoff)].slice(0, MAX_ENTRIES));
  } catch (e) {
    console.error("[audit] could not record", action, e);
  }
}
