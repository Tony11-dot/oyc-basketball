import { beforeEach, describe, expect, it } from "vitest";
import { POST as adminLogin } from "@/app/api/auth/login/route";
import { POST as coachLogin } from "@/app/api/coach/login/route";
import { POST as changePassword } from "@/app/api/auth/password/route";
import { GET as coachSession } from "@/app/api/coach/session/route";
import { GET as listCoaches } from "@/app/api/coaches/route";
import { COACH_COOKIE } from "@/lib/coachAuth";
import { SESSION_COOKIE, isAuthed } from "@/lib/auth";
import { updateCoaches, updatePlayers, updateSettings, updateTeams } from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/rateLimit";
import { fromIp, jar, signInAsAdmin, signInAsCoach, signOut } from "./support/helpers";

const L = { ar: "", he: "", en: "x" };

beforeEach(async () => {
  signOut();
  resetRateLimitsForTests(); // the per-account counters (owner) outlive a single test
  await updateSettings(() => ({}));
});

describe("admin sign-in", () => {
  it("signs in with the right password and sets a signed cookie, not the bare token", async () => {
    const res = await adminLogin(fromIp("10.0.0.1", { password: "test-admin-password" }));
    expect(res.status).toBe(200);
    const cookie = jar.get(SESSION_COOKIE)!;
    expect(cookie).not.toBe(process.env.ADMIN_TOKEN);
    expect(cookie).toContain(".");
    expect(await isAuthed()).toBe(true);
  });

  it("refuses a wrong password and sets nothing", async () => {
    expect((await adminLogin(fromIp("10.0.0.2", { password: "nope" }))).status).toBe(401);
    expect((await adminLogin(fromIp("10.0.0.2", {}))).status).toBe(401);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
  });

  it("slows guessing: the ninth try from one address in ten minutes gets a 429, even with the right password", async () => {
    for (let i = 0; i < 8; i++) await adminLogin(fromIp("10.0.0.3", { password: "guess" + i }));
    const res = await adminLogin(fromIp("10.0.0.3", { password: "test-admin-password" }));
    expect(res.status).toBe(429);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    // somebody else is not affected
    expect((await adminLogin(fromIp("10.0.0.4", { password: "test-admin-password" }))).status).toBe(200);
  });

  it("is closed (503) rather than open when ADMIN_TOKEN is not set", async () => {
    const token = process.env.ADMIN_TOKEN;
    delete process.env.ADMIN_TOKEN;
    try {
      expect((await adminLogin(fromIp("10.0.0.5", { password: "test-admin-password" }))).status).toBe(503);
      expect(jar.has(SESSION_COOKIE)).toBe(false);
    } finally {
      process.env.ADMIN_TOKEN = token;
    }
  });
});

describe("changing the password", () => {
  const change = (current: string, next: string, ip = "10.1.0.1") => changePassword(fromIp(ip, { current, next }));

  it("needs a session, the current password and at least 10 characters", async () => {
    expect((await change("test-admin-password", "long-enough-pw")).status).toBe(401);
    await signInAsAdmin();
    expect((await change("test-admin-password", "short")).status).toBe(422);
    expect((await change("nope", "long-enough-pw")).status).toBe(403);
    expect((await change("test-admin-password", "123456789")).status).toBe(422);
    expect((await change("test-admin-password", "1234567890")).status).toBe(422); // too common (see passwordStrength tests)
    expect((await change("test-admin-password", "long-enough-pw")).status).toBe(200);
  });

  it("signs out older sessions but keeps this one", async () => {
    await signInAsAdmin();
    const old = jar.get(SESSION_COOKIE)!;
    expect((await change("test-admin-password", "a-much-longer-password")).status).toBe(200);
    expect(jar.get(SESSION_COOKIE)).not.toBe(old);
    expect(await isAuthed()).toBe(true);
    jar.set(SESSION_COOKIE, old);
    expect(await isAuthed()).toBe(false);
  });
});

describe("coach sign-in", () => {
  beforeEach(async () => {
    await updatePlayers(() => [{ id: "p1", name: L, phone: "050-111", birthDate: "2012-01-01", feeAmount: 3530 }]);
    await updateCoaches(() => [{ id: "coach-1", name: L, idNumber: "111222333" }]);
    await updateTeams(() => [
      { id: "t1", name: L, description: L, image: "", playerIds: ["p1"], coachIds: ["coach-1"], matches: [], enabled: true, order: 0, createdAt: "" },
    ]);
  });

  it("signs a coach in by ID number with a signed cookie", async () => {
    const res = await coachLogin(fromIp("10.2.0.1", { idNumber: " 111222333 " }));
    expect(res.status).toBe(200);
    expect(jar.get(COACH_COOKIE)).not.toBe("coach-1");
    const { coach, players } = await (await coachSession()).json();
    expect(coach.id).toBe("coach-1");
    expect(players).toHaveLength(1);
  });

  it("refuses an unknown ID number", async () => {
    expect((await coachLogin(fromIp("10.2.0.2", { idNumber: "000" }))).status).toBe(401);
    expect((await coachLogin(fromIp("10.2.0.2", { idNumber: "" }))).status).toBe(401);
  });

  it("a coach id taken from the public team list is NOT a way in", async () => {
    jar.set(COACH_COOKIE, "coach-1");
    expect((await (await coachSession()).json()).coach).toBeNull();
    jar.set(COACH_COOKIE, "coach-1.AAAA");
    expect((await (await coachSession()).json()).coach).toBeNull();
  });

  it("a signed session for a coach who has since been deleted stops working", async () => {
    await signInAsCoach("coach-1");
    expect((await (await coachSession()).json()).coach).not.toBeNull();
    await updateCoaches(() => []);
    expect((await (await coachSession()).json()).coach).toBeNull();
  });

  it("a coach cannot use admin routes", async () => {
    await signInAsCoach("coach-1");
    expect((await listCoaches()).status).toBe(401);
  });

  it("limits guessing ID numbers", async () => {
    for (let i = 0; i < 10; i++) await coachLogin(fromIp("10.2.0.3", { idNumber: String(i) }));
    expect((await coachLogin(fromIp("10.2.0.3", { idNumber: "111222333" }))).status).toBe(429);
  });
});
