// "Take this exactly once": true for the first caller of a key, false for every
// later one while the key lives. Used so a one-time code (or a reset code) can't
// be replayed. With Redis the claim is atomic across serverless instances; without
// it (local dev) it is this process's memory. If Redis fails the answer is false:
// refusing is the safe side of a replay check.
import "server-only";
import { redis, useRedis } from "./redis";

const memory = new Map<string, number>(); // key -> expiry (ms), Infinity for no expiry

/** Claim `key` for `ttlSeconds` (forever when omitted). True only for the first claim. */
export async function claimOnce(key: string, ttlSeconds?: number): Promise<boolean> {
  if (useRedis) {
    try {
      const r = await redis();
      const got = await r.set(`once:${key}`, 1, ttlSeconds ? { nx: true, ex: ttlSeconds } : { nx: true });
      return got !== null;
    } catch (e) {
      console.error("[once] Redis failed, refusing:", e);
      return false;
    }
  }
  const now = Date.now();
  const expiry = memory.get(key);
  if (expiry !== undefined && expiry > now) return false;
  memory.set(key, ttlSeconds ? now + ttlSeconds * 1000 : Infinity);
  return true;
}
