// "Someone else changed this while you were editing it." Each item that admins edit
// (a player, a coach, a team, a highlight, the site content) carries a `version` that
// the server raises by one on every change. An edit says which version it started
// from; if the stored one has moved on, the edit is refused with a 409 instead of
// silently replacing the other admin's work. The check runs inside the same locked
// write as the change, so two saves arriving together cannot both pass.
import "server-only";

export const STALE_MESSAGE = "Someone else changed this while you were editing it. Reload the page to see their changes, then make your edit again.";

/** True when the edit started from an older (or unknown) version than the stored one. Items
 * saved before versions existed count as version 0, and so does an edit that sent none. */
export const isStale = (stored: { version?: number }, sent: unknown): boolean =>
  (stored.version ?? 0) !== (typeof sent === "number" ? sent : 0);

/** The item as it is after one more change. */
export const bumped = <T extends { version?: number }>(item: T): T => ({ ...item, version: (item.version ?? 0) + 1 });

/** The 409 for a stale edit. `error` is stable for code, `message` is for people. */
export const staleResponse = () => Response.json({ error: "stale", message: STALE_MESSAGE }, { status: 409 });
