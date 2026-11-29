import { afterEach, describe, expect, it } from "vitest";
import { createSession, readSession } from "@/lib/session";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
afterEach(() => void (process.env.ADMIN_TOKEN = "test-admin-token"));

describe("signed sessions", () => {
  it("give back who the session is for", () => {
    const v = createSession("coach", "coach-1", 60, NOW)!;
    expect(readSession("coach", v, NOW + 1000)).toBe("coach-1");
  });

  it("expire", () => {
    const v = createSession("coach", "coach-1", 60, NOW)!;
    expect(readSession("coach", v, NOW + 59_000)).toBe("coach-1");
    expect(readSession("coach", v, NOW + 61_000)).toBeNull();
  });

  it("cannot be invented: a bare id, a changed subject or a changed signature is refused", () => {
    expect(readSession("coach", "coach-1", NOW)).toBeNull();
    const v = createSession("coach", "coach-1", 60, NOW)!;
    const [payload, sig] = v.split(".");
    const forged = Buffer.from(JSON.stringify({ s: "coach-2", e: Math.floor(NOW / 1000) + 99999 })).toString("base64url");
    expect(readSession("coach", `${forged}.${sig}`, NOW)).toBeNull();
    expect(readSession("coach", `${payload}.${sig.slice(0, -2)}AA`, NOW)).toBeNull();
    expect(readSession("coach", `${payload}.${sig}.x`, NOW)).toBeNull();
    expect(readSession("coach", "", NOW)).toBeNull();
    expect(readSession("coach", undefined, NOW)).toBeNull();
  });

  it("are not interchangeable between coach and admin", () => {
    const v = createSession("coach", "admin:0", 60, NOW)!;
    expect(readSession("admin", v, NOW)).toBeNull();
  });

  it("change meaning when ADMIN_TOKEN changes, and do not exist without it", () => {
    const v = createSession("admin", "admin:0", 60, NOW)!;
    process.env.ADMIN_TOKEN = "another-token";
    expect(readSession("admin", v, NOW)).toBeNull();
    delete process.env.ADMIN_TOKEN;
    expect(createSession("admin", "admin:0", 60, NOW)).toBeNull();
    expect(readSession("admin", v, NOW)).toBeNull();
  });
});
