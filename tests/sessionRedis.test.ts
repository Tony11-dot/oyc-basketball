import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRedis } from "./support/fakeRedis";

vi.mock("@upstash/redis", async () => ({ Redis: (await import("./support/fakeRedis")).FakeRedis }));

// Two module copies = two serverless instances; the session record must be shared through Redis.
async function instance() {
  vi.resetModules();
  process.env.KV_REST_API_URL = "https://fake.invalid";
  process.env.KV_REST_API_TOKEN = "fake";
  return import("@/lib/session");
}

beforeEach(() => FakeRedis.reset());

describe("sessions on Redis", () => {
  it("logout on one instance ends the session on the other", async () => {
    const a = await instance();
    const b = await instance();
    const cookie = (await a.createSession("admin", "owner", 600))!;
    expect(await b.readSession("admin", cookie)).toBe("owner");
    await b.endSession("admin", cookie);
    expect(await a.readSession("admin", cookie)).toBeNull();
  });

  it("the record expires with the session, and nothing about the secret is stored", async () => {
    const s = await instance();
    const cookie = (await s.createSession("admin", "owner", 600))!;
    const keys = [...FakeRedis.store.keys()].filter((k) => k.startsWith("sess:admin:"));
    expect(keys).toHaveLength(1);
    const ttl = await new FakeRedis({}).ttl(keys[0]);
    expect(ttl).toBeGreaterThan(590);
    expect(ttl).toBeLessThanOrEqual(600);
    expect(JSON.stringify([...FakeRedis.store.values()])).not.toContain(cookie.split(".")[1]);
  });

  it("is closed, not open, when the record store fails", async () => {
    const s = await instance();
    const cookie = (await s.createSession("admin", "owner", 600))!;
    vi.spyOn(console, "error").mockImplementation(() => {});
    FakeRedis.down = true;
    expect(await s.readSession("admin", cookie)).toBeNull();
    vi.restoreAllMocks();
  });

  it("ending all sessions on one instance ends them on another", async () => {
    const a = await instance();
    const b = await instance();
    const cookie = (await a.createSession("admin", "user:x", 600))!;
    await b.endAllSessions("admin", "user:x");
    expect(await a.readSession("admin", cookie)).toBeNull();
  });
});
