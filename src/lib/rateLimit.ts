// A small request limiter for the public and login routes: "at most N tries per
// window per visitor". Counts live in Redis when it is configured, so every
// serverless instance shares them; otherwise (local dev, or if Redis is down) in
// this instance's memory, which still slows a single attacker down. It never
// blocks a request because of its own failure.
import "server-only";
import { createHash } from "node:crypto";
import { redis, useRedis } from "./redis";

export interface Limit {
  /** Name of the thing being limited, e.g. "admin-login". */
  name: string;
  /** Tries allowed per window. */
  limit: number;
  windowSeconds: number;
}

export interface LimitResult {
  ok: boolean;
  /** Seconds until the visitor may try again (0 when ok). */
  retryAfter: number;
}

// Fixed-window counters kept in memory: key → { count, resetAt }.
const memory = new Map<string, { count: number; resetAt: number }>();

function countInMemory(key: string, windowSeconds: number, now: number): { count: number; resetAt: number } {
  const hit = memory.get(key);
  if (!hit || hit.resetAt <= now) {
    const fresh = { count: 1, resetAt: now + windowSeconds * 1000 };
    memory.set(key, fresh);
    // Keep the map small: drop windows that have ended.
    if (memory.size > 5000) for (const [k, v] of memory) if (v.resetAt <= now) memory.delete(k);
    return fresh;
  }
  hit.count += 1;
  return hit;
}

/** For tests only: forget every in-memory counter. */
export const resetRateLimitsForTests = () => memory.clear();

/** The visitor's address as seen by Vercel (which sets x-forwarded-for itself). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || request.headers.get("x-real-ip")?.trim() || "unknown";
}

/** Count one try for this visitor (by address) and say whether it is allowed. */
export const checkLimit = (limit: Limit, request: Request): Promise<LimitResult> => countTry(limit, clientIp(request));

/** Count one try against one account (not an address), so guessing at it from many addresses is limited too. */
export const checkAccountLimit = (limit: Limit, accountId: string): Promise<LimitResult> => countTry(limit, `account:${accountId}`);

/** Count one event against a single shared counter (no visitor, no account): a site-wide ceiling. */
export const checkGlobalLimit = (limit: Limit): Promise<LimitResult> => countTry(limit, "all");

/** A short one-way key for an identifier (an email, an ID number), so no address or ID sits in the store.
 *  Lower-cased and trimmed first, so "A@b.co " and "a@b.co" share one counter. */
export const hashedKey = (identifier: string): string =>
  createHash("sha256").update(identifier.trim().toLowerCase()).digest("hex").slice(0, 32);

/** How many tries are counted so far for this account, WITHOUT counting one. With `recordFailure`
 *  this limits only the failed attempts: ask first, count after a wrong answer. */
export async function isLockedOut({ name, limit }: Limit, accountId: string): Promise<LimitResult> {
  const key = `rl:${name}:account:${accountId}`;
  const now = Date.now();
  if (useRedis) {
    try {
      const r = await redis();
      const count = Number((await r.get(key)) ?? 0);
      if (count < limit) return { ok: true, retryAfter: 0 };
      const ttl = await r.ttl(key);
      return { ok: false, retryAfter: ttl > 0 ? ttl : 1 };
    } catch (e) {
      console.error("[rateLimit] Redis failed, reading memory:", e);
    }
  }
  const hit = memory.get(key);
  if (!hit || hit.resetAt <= now || hit.count < limit) return { ok: true, retryAfter: 0 };
  return { ok: false, retryAfter: Math.max(1, Math.ceil((hit.resetAt - now) / 1000)) };
}

/** Count one failed try against an account (see `isLockedOut`). */
export const recordFailure = (limit: Limit, accountId: string): Promise<LimitResult> => checkAccountLimit(limit, accountId);

async function countTry({ name, limit, windowSeconds }: Limit, who: string): Promise<LimitResult> {
  const key = `rl:${name}:${who}`;
  const now = Date.now();
  if (useRedis) {
    try {
      const r = await redis();
      const count = await r.incr(key);
      if (count === 1) await r.expire(key, windowSeconds);
      if (count <= limit) return { ok: true, retryAfter: 0 };
      const ttl = await r.ttl(key);
      return { ok: false, retryAfter: ttl > 0 ? ttl : windowSeconds };
    } catch (e) {
      console.error("[rateLimit] Redis failed, counting in memory:", e);
    }
  }
  const { count, resetAt } = countInMemory(key, windowSeconds, now);
  return count <= limit ? { ok: true, retryAfter: 0 } : { ok: false, retryAfter: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
}

/** The 429 response for a visitor who is over the limit. */
export function tooManyRequests(retryAfter: number): Response {
  return Response.json({ error: "too_many_requests" }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
}

/** `null` when the visitor may go on, otherwise the 429 to return:
 *    const limited = await limitOrReject(LIMITS.adminLogin, request);
 *    if (limited) return limited; */
export async function limitOrReject(limit: Limit, request: Request): Promise<Response | null> {
  const r = await checkLimit(limit, request);
  return r.ok ? null : tooManyRequests(r.retryAfter);
}

/** Every limit in one place, so they can be tuned without hunting through routes. */
export const LIMITS = {
  // Brute-force guards for the two sign-ins.
  adminLogin: { name: "admin-login", limit: 8, windowSeconds: 10 * 60 },
  coachLogin: { name: "coach-login", limit: 10, windowSeconds: 10 * 60 },
  // Failed tries only. Per address: a family of coaches on one gym router still fits, a script does not.
  coachLoginFailedIp: { name: "coach-login-failed-ip", limit: 6, windowSeconds: 15 * 60 },
  // Failed tries at one ID number, from any address (an ID number is guessable, and it opens children's phones).
  coachAccount: { name: "coach-account", limit: 5, windowSeconds: 15 * 60 },
  // Failed tries at one admin account (the owner, or one admin user's email), from any address.
  adminAccount: { name: "admin-account", limit: 10, windowSeconds: 15 * 60 },
  passwordChange: { name: "password-change", limit: 6, windowSeconds: 10 * 60 },
  // Every try at a second-step code (right or wrong), counted per account.
  secondStep: { name: "second-step", limit: 10, windowSeconds: 15 * 60 },
  // A family registers a few children at most; a gym tablet shared by many
  // families still fits. Each registration costs a PDF, storage and two emails.
  registration: { name: "registration", limit: 20, windowSeconds: 60 * 60 },
  // Confirmation emails to a typed address: the form must not be a way to mail a stranger.
  registrantEmail: { name: "registrant-email", limit: 3, windowSeconds: 24 * 3600 },
  // Card steps: every call creates something at Stripe (card-testing target).
  payment: { name: "payment", limit: 10, windowSeconds: 10 * 60 },
} satisfies Record<string, Limit>;
