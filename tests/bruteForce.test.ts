import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromIp, jar, signInAsAdmin, signOut } from "./support/helpers";
import { SESSION_COOKIE } from "@/lib/auth";
import { COACH_COOKIE } from "@/lib/coachAuth";

// Fresh copies of the routes (and so fresh in-memory limit counters) for each test.
async function load() {
  vi.resetModules();
  return {
    adminLogin: (await import("@/app/api/auth/login/route")).POST,
    coachLogin: (await import("@/app/api/coach/login/route")).POST,
    db: await import("@/lib/db"),
    rate: await import("@/lib/rateLimit"),
  };
}
let n = 0;
const ip = () => `30.${Math.floor(n / 250)}.${n++ % 250}.1`; // a new address every call

beforeEach(() => signOut());

describe("admin sign-in: per-account limit", () => {
  it("locks the owner account after 10 wrong passwords from different addresses, even for the right password", async () => {
    const { adminLogin } = await load();
    for (let i = 0; i < 10; i++) expect((await adminLogin(fromIp(ip(), { password: "guess" + i }))).status).toBe(401);
    const res = await adminLogin(fromIp(ip(), { password: "test-admin-password" }));
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("counts per email, case-insensitively, and leaves other accounts alone", async () => {
    const { adminLogin } = await load();
    for (let i = 0; i < 10; i++) await adminLogin(fromIp(ip(), { email: i % 2 ? "Dina@Example.com " : "dina@example.com", password: "nope-nope-nope" }));
    expect((await adminLogin(fromIp(ip(), { email: "DINA@example.com", password: "nope-nope-nope" }))).status).toBe(429);
    expect((await adminLogin(fromIp(ip(), { email: "other@example.com", password: "nope-nope-nope" }))).status).toBe(401);
    // the owner is a different account
    expect((await adminLogin(fromIp(ip(), { password: "test-admin-password" }))).status).toBe(200);
  });

  it("counts only wrong passwords: right ones never lock the account", async () => {
    const { adminLogin } = await load();
    for (let i = 0; i < 12; i++) expect((await adminLogin(fromIp(ip(), { password: "test-admin-password" }))).status).toBe(200);
  });

  it("keeps no address in the store: the key is a hash of the lower-cased identifier", async () => {
    const { rate } = await load();
    const key = rate.hashedKey(" Dina@Example.com ");
    expect(key).toBe(rate.hashedKey("dina@example.com"));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).not.toContain("dina");
  });
});

describe("coach sign-in: per-ID and per-address failed-try limits", () => {
  const L = { ar: "", he: "", en: "x" };
  it("locks a guessed ID number after 5 wrong tries from different addresses", async () => {
    const { coachLogin } = await load();
    for (let i = 0; i < 5; i++) expect((await coachLogin(fromIp(ip(), { idNumber: "555555555" }))).status).toBe(401);
    const res = await coachLogin(fromIp(ip(), { idNumber: "555555555" }));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "too_many_requests" });
    // a different ID number from a new address is not affected
    expect((await coachLogin(fromIp(ip(), { idNumber: "666666666" }))).status).toBe(401);
  });

  it("a real coach is never locked out by someone else's wrong guesses at other IDs, and the lock does not tell whether an ID exists", async () => {
    const { coachLogin, db } = await load();
    await db.updateCoaches(() => [{ id: "coach-1", name: L, idNumber: "111222333" }]);
    const lockedAddress = "40.0.0.1";
    // 6 wrong tries from one address lock that address (tighter per-address limit)...
    for (let i = 0; i < 6; i++) expect((await coachLogin(fromIp(lockedAddress, { idNumber: "70000000" + i }))).status).toBe(401);
    // ...and then even the real ID is answered exactly like a wrong one from there
    const real = await coachLogin(fromIp(lockedAddress, { idNumber: "111222333" }));
    const wrong = await coachLogin(fromIp(lockedAddress, { idNumber: "999999999" }));
    expect(real.status).toBe(429);
    expect(wrong.status).toBe(429);
    expect(await real.json()).toEqual(await wrong.json());
    expect(jar.has(COACH_COOKIE)).toBe(false);
    // from anywhere else the real coach signs in
    expect((await coachLogin(fromIp(ip(), { idNumber: "111222333" }))).status).toBe(200);
  });
});

describe("admin sign-in still works for a signed-in flow", () => {
  it("an admin session helper still signs in (sanity)", async () => {
    await signInAsAdmin();
    expect(jar.has(SESSION_COOKIE)).toBe(true);
  });
});
