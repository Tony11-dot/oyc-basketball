// How many emails the registration form may send to the people who typed their address.
// The form emails whatever address is typed, so without a budget it is a way to mail a
// stranger, or to burn the club mailbox's daily sending limit. Mail to the club's own
// inbox is not counted. Counters live in the same store as the rate limits.
import "server-only";
import { LIMITS, checkAccountLimit, checkGlobalLimit, hashedKey } from "./rateLimit";

export const DEFAULT_EMAIL_DAILY_LIMIT = 150;

/** The site-wide ceiling on emails to registrants per day: env EMAIL_DAILY_LIMIT, default 150. */
export function emailDailyLimit(): number {
  const n = Number(process.env.EMAIL_DAILY_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_EMAIL_DAILY_LIMIT;
}

export type ConfirmationVerdict = { send: true } | { send: false; reason: "per_address" | "daily_ceiling" };

/** May a confirmation email go to this address now? Counts it when the answer is yes. */
export async function allowRegistrantEmail(address: string): Promise<ConfirmationVerdict> {
  const perAddress = await checkAccountLimit(LIMITS.registrantEmail, hashedKey(address));
  if (!perAddress.ok) return { send: false, reason: "per_address" };
  const ceiling = await checkGlobalLimit({ name: "registrant-email-daily", limit: emailDailyLimit(), windowSeconds: 24 * 3600 });
  if (!ceiling.ok) return { send: false, reason: "daily_ceiling" };
  return { send: true };
}
