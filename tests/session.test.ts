import { afterEach, describe, expect, it } from "vitest";
import { createSession, endAllSessions, endSession, readSession } from "@/lib/session";

const NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
afterEach(() => void (process.env.ADMIN_TOKEN = "test-admin-token"));

describe("signed sessions", () => {
  it("give back who the session is for", async () => {
    const v = (await createSession("coach", "coach-1", 60, NOW))!;
    expect(await readSession("coach", v, NOW + 1000)).toBe("coach-1");
  });

  it("expire", async () => {
    const v = (await createSession("coach", "coach-1", 60, NOW))!;
    expect(await readSession("coach", v, NOW + 59_000)).toBe("coach-1");
    expect(await readSession("coach", v, NOW + 61_000)).toBeNull();
  });

  it("cannot be invented: a bare id, a changed subject or a changed signature is refused", async () => {
    expect(await readSession("coach", "coach-1", NOW)).toBeNull();
    const v = (await createSession("coach", "coach-1", 60))!;
    const [payload, sig] = v.split(".");
    const real = JSON.parse(Buffer.from(payload, "base64url").toString());
    const forged = Buffer.from(JSON.stringify({ ...real, s: "coach-2" })).toString("base64url");
    expect(await readSession("coach", `${forged}.${sig}`)).toBeNull();
    expect(await readSession("coach", `${payload}.${sig.slice(0, -2)}AA`)).toBeNull();
    expect(await readSession("coach", `${payload}.${sig}.x`)).toBeNull();
    expect(await readSession("coach", "")).toBeNull();
    expect(await readSession("coach", undefined)).toBeNull();
  });

  it("are not interchangeable between coach and admin", async () => {
    const v = (await createSession("coach", "owner", 60))!;
    expect(await readSession("admin", v)).toBeNull();
  });

  it("change meaning when ADMIN_TOKEN changes, and do not exist without it", async () => {
    const v = (await createSession("admin", "owner", 60))!;
    process.env.ADMIN_TOKEN = "another-token";
    expect(await readSession("admin", v)).toBeNull();
    delete process.env.ADMIN_TOKEN;
    expect(await createSession("admin", "owner", 60)).toBeNull();
    expect(await readSession("admin", v)).toBeNull();
  });
});

describe("sessions that really end", () => {
  it("logout ends that session even for a copy of the cookie, and leaves other sessions alone", async () => {
    const mine = (await createSession("admin", "owner", 600))!;
    const other = (await createSession("admin", "owner", 600))!;
    expect(await readSession("admin", mine)).toBe("owner");
    await endSession("admin", mine);
    expect(await readSession("admin", mine)).toBeNull(); // the copy an attacker holds
    expect(await readSession("admin", other)).toBe("owner");
  });

  it("ending all of a subject's sessions leaves other subjects, and later logins, alone", async () => {
    const a1 = (await createSession("admin", "user:a", 600))!;
    const a2 = (await createSession("admin", "user:a", 600))!;
    const b = (await createSession("admin", "user:b", 600))!;
    await endAllSessions("admin", "user:a");
    expect(await readSession("admin", a1)).toBeNull();
    expect(await readSession("admin", a2)).toBeNull();
    expect(await readSession("admin", b)).toBe("user:b");
    const fresh = (await createSession("admin", "user:a", 600))!;
    expect(await readSession("admin", fresh)).toBe("user:a");
  });

  it("coach and admin sessions are ended separately", async () => {
    const coach = (await createSession("coach", "c1", 600))!;
    await endAllSessions("admin", "c1");
    expect(await readSession("coach", coach)).toBe("c1");
    await endSession("coach", coach);
    expect(await readSession("coach", coach)).toBeNull();
  });
});
