import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRedis } from "./support/fakeRedis";

vi.mock("@upstash/redis", async () => ({ Redis: (await import("./support/fakeRedis")).FakeRedis }));

// Two copies of the storage module = two serverless instances sharing one Redis.
async function instance() {
  vi.resetModules();
  process.env.KV_REST_API_URL = "https://fake.invalid";
  process.env.KV_REST_API_TOKEN = "fake";
  return import("@/lib/db");
}

beforeEach(() => FakeRedis.reset());

describe("storage on Redis", () => {
  it("two instances adding at the same moment lose nothing", async () => {
    const a = await instance();
    const b = await instance();
    FakeRedis.latencyMs = 3; // makes the read-modify-write windows overlap
    const add = (db: typeof a, n: number) =>
      Promise.all(Array.from({ length: 10 }, (_, i) => db.updateRegistrations((l) => [...l, { id: `${n}-${i}` } as never])));
    await Promise.all([add(a, 1), add(b, 2)]);
    FakeRedis.latencyMs = 0;
    expect(await a.getRegistrations()).toHaveLength(20);
  });

  it("releases the lock after each write", async () => {
    const db = await instance();
    await db.updateRegistrations((l) => [...l, { id: "x" } as never]);
    expect([...FakeRedis.store.keys()].filter((k) => k.startsWith("lock:"))).toEqual([]);
    expect(FakeRedis.ops.evals).toBeGreaterThan(0);
  });

  it("releases the lock when the update itself fails", async () => {
    const db = await instance();
    await expect(db.updateRegistrations(() => { throw new Error("boom"); })).rejects.toThrow("boom");
    expect([...FakeRedis.store.keys()].filter((k) => k.startsWith("lock:"))).toEqual([]);
    await db.updateRegistrations((l) => [...l, { id: "after" } as never]);
    expect((await db.getRegistrations()).map((r) => r.id)).toEqual(["after"]);
  });

  it("an abandoned lock expires by itself instead of blocking saves forever", async () => {
    const db = await instance();
    FakeRedis.store.set("lock:registrations", { value: "someone-else", expiresAt: Date.now() + 300 });
    await db.updateRegistrations((l) => [...l, { id: "late" } as never]);
    expect((await db.getRegistrations()).map((r) => r.id)).toEqual(["late"]);
  });
});

describe("rate limit on Redis", () => {
  it("is shared between instances", async () => {
    vi.resetModules();
    process.env.KV_REST_API_URL = "https://fake.invalid";
    process.env.KV_REST_API_TOKEN = "fake";
    const one = await import("@/lib/rateLimit");
    vi.resetModules();
    const two = await import("@/lib/rateLimit");
    const req = new Request("http://x", { headers: { "x-forwarded-for": "5.5.5.5" } });
    const limit = { name: "shared", limit: 2, windowSeconds: 60 };
    expect((await one.checkLimit(limit, req)).ok).toBe(true);
    expect((await two.checkLimit(limit, req)).ok).toBe(true);
    expect((await one.checkLimit(limit, req)).ok).toBe(false);
  });
});
