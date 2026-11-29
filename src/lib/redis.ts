// The one Upstash Redis (Vercel KV) client, shared by storage and rate limiting.
// Without KV_REST_API_URL / KV_REST_API_TOKEN (local dev) everything falls back
// to local files and in-memory counters.
import "server-only";

export const useRedis = !!process.env.KV_REST_API_URL && !!process.env.KV_REST_API_TOKEN;

export type RedisClient = import("@upstash/redis").Redis;
let _redis: RedisClient | null = null;

export async function redis(): Promise<RedisClient> {
  if (_redis) return _redis;
  const { Redis } = await import("@upstash/redis");
  _redis = new Redis({
    url: process.env.KV_REST_API_URL!,
    token: process.env.KV_REST_API_TOKEN!,
  });
  return _redis;
}
