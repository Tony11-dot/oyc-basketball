import { describe, expect, it } from "vitest";
import { checkLimit, clientIp, limitOrReject } from "@/lib/rateLimit";
import { fromIp } from "./support/helpers";

const L = { name: "t", limit: 3, windowSeconds: 60 };

describe("rate limit", () => {
  it("allows the limit, then says wait", async () => {
    const r = () => checkLimit({ ...L, name: "a" }, fromIp("1.1.1.1"));
    expect((await r()).ok).toBe(true);
    expect((await r()).ok).toBe(true);
    expect((await r()).ok).toBe(true);
    const blocked = await r();
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfter).toBeGreaterThan(0);
    expect(blocked.retryAfter).toBeLessThanOrEqual(60);
  });

  it("counts each visitor and each limit separately", async () => {
    for (let i = 0; i < 5; i++) await checkLimit({ ...L, name: "b" }, fromIp("2.2.2.2"));
    expect((await checkLimit({ ...L, name: "b" }, fromIp("3.3.3.3"))).ok).toBe(true);
    expect((await checkLimit({ ...L, name: "c" }, fromIp("2.2.2.2"))).ok).toBe(true);
  });

  it("answers 429 with Retry-After", async () => {
    for (let i = 0; i < 3; i++) await limitOrReject({ ...L, name: "d" }, fromIp("4.4.4.4"));
    const res = await limitOrReject({ ...L, name: "d" }, fromIp("4.4.4.4"));
    expect(res?.status).toBe(429);
    expect(Number(res?.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  it("reads the visitor's address from the proxy header", () => {
    expect(clientIp(fromIp("9.9.9.9, 10.0.0.1"))).toBe("9.9.9.9");
    expect(clientIp(new Request("http://x", { headers: { "x-real-ip": "8.8.8.8" } }))).toBe("8.8.8.8");
    expect(clientIp(new Request("http://x"))).toBe("unknown");
  });
});
