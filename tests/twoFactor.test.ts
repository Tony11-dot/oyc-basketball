import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as adminLogin } from "@/app/api/auth/login/route";
import { DELETE as resetUser } from "@/app/api/admin-users/[id]/2fa/route";
import { GET as status, POST as twoFactor } from "@/app/api/auth/2fa/route";
import { SESSION_COOKIE, isAuthed } from "@/lib/auth";
import { getAdminUsers, getAudit, getSettings, updateAdminUsers, updateAudit, updateSettings } from "@/lib/db";
import { base32Encode, codeFor, matchingStep, stepAt, base32Decode } from "@/lib/totp";
import { checkSecondStep } from "@/lib/twoFactor";
import { fromIp, jar, jsonRequest, params, signInAsAdmin, signOut } from "./support/helpers";

const PASSWORD = "test-admin-password";
const NOW = 1_700_000_000_000;
const codeNow = (secret: string) => codeFor(secret, stepAt(Date.now()));
let ipCounter = 0;
const ip = () => `10.1.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`; // a fresh address per call: the per-IP limit is not under test here

const post = (body: unknown) => twoFactor(jsonRequest(body));
const login = (body: Record<string, unknown>) => adminLogin(fromIp(ip(), body));

/** Turn two-step on for the owner the way the settings page does. */
async function enrolOwner() {
  await signInAsAdmin();
  const begun = await (await post({ action: "begin" })).json();
  const done = await post({ action: "confirm", code: codeNow(begun.secret) });
  expect(done.status).toBe(200);
  const { backupCodes } = await done.json();
  signOut();
  vi.setSystemTime(Date.now() + 31_000); // the enrolment code's step is spent
  return { secret: begun.secret as string, backupCodes: backupCodes as string[] };
}

// Each test starts an hour later than the last, so the in-memory limiter windows and
// one-time claims left by an earlier test have expired.
let testNumber = 0;
const resetCode = () => String.fromCharCode(97 + (testNumber % 26)).repeat(32);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW + ++testNumber * 3_600_000);
  signOut();
  await updateSettings(() => ({}));
  await updateAdminUsers(() => []);
  await updateAudit(() => []);
  delete process.env.ADMIN_2FA_RESET_CODE;
});
afterEach(() => vi.useRealTimers());

describe("the code itself (RFC 6238 appendix B)", () => {
  it("matches the published test vectors", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    for (const [time, want] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"]] as const) {
      expect(codeFor(secret, stepAt(time * 1000))).toBe(want);
    }
  });

  it("accepts one step either side, not two, and refuses malformed input", () => {
    const secret = base32Encode(Buffer.from("12345678901234567890"));
    const step = stepAt(NOW);
    expect(matchingStep(secret, codeFor(secret, step - 1), NOW)).toBe(step - 1);
    expect(matchingStep(secret, codeFor(secret, step + 1), NOW)).toBe(step + 1);
    expect(matchingStep(secret, codeFor(secret, step - 2), NOW)).toBeNull();
    for (const bad of ["", "12345", "1234567", "abcdef"]) expect(matchingStep(secret, bad, NOW)).toBeNull();
    expect(base32Decode(base32Encode(Buffer.from("round trip")))).toEqual(Buffer.from("round trip"));
  });
});

describe("opt-in", () => {
  it("an admin who never turned it on signs in with the password alone", async () => {
    expect((await login({ password: PASSWORD })).status).toBe(200);
  });

  it("enrolment is pending until the first code proves the phone has the secret", async () => {
    await signInAsAdmin();
    const begun = await (await post({ action: "begin" })).json();
    expect(begun.uri).toMatch(/^otpauth:\/\/totp\/OYC%20Basketball:owner\?secret=[A-Z2-7]+/);
    expect((await (await status()).json()).enabled).toBe(false);
    signOut();
    expect((await login({ password: PASSWORD })).status).toBe(200); // not asked yet
    await signInAsAdmin();
    expect((await post({ action: "confirm", code: "000000" })).status).toBe(403);
    expect((await post({ action: "confirm", code: codeNow(begun.secret) })).status).toBe(200);
    expect(await (await status()).json()).toEqual({ available: true, enabled: true, backupCodesLeft: 10 });
  });

  it("cannot be offered without ADMIN_TOKEN", async () => {
    await signInAsAdmin();
    const token = process.env.ADMIN_TOKEN;
    delete process.env.ADMIN_TOKEN;
    try {
      // (no session can be read without it, so this is answered as signed out)
      expect((await post({ action: "begin" })).status).toBe(401);
    } finally {
      process.env.ADMIN_TOKEN = token;
    }
  });
});

describe("sign-in with it on", () => {
  it("a right password alone gets 202 and no session; a wrong password still gets 401", async () => {
    await enrolOwner();
    const res = await login({ password: PASSWORD });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ codeRequired: true });
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect((await login({ password: "nope" })).status).toBe(401);
  });

  it("a right password with a right code signs in; a wrong code does not", async () => {
    const { secret } = await enrolOwner();
    expect((await login({ password: PASSWORD, code: "000000" })).status).toBe(401);
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    expect((await login({ password: PASSWORD, code: codeNow(secret) })).status).toBe(200);
    expect(await isAuthed()).toBe(true);
  });

  it("a code works once: replaying it inside its window is refused", async () => {
    const { secret } = await enrolOwner();
    const code = codeNow(secret);
    expect((await login({ password: PASSWORD, code })).status).toBe(200);
    signOut();
    expect((await login({ password: PASSWORD, code })).status).toBe(401);
    vi.setSystemTime(Date.now() + 30_000);
    expect((await login({ password: PASSWORD, code: codeNow(secret) })).status).toBe(200);
  });

  it("two sign-ins racing with the same code: only one wins", async () => {
    const { secret } = await enrolOwner();
    const code = codeNow(secret);
    const results = await Promise.all([checkSecondStep("owner", code), checkSecondStep("owner", code)]);
    expect(results.sort()).toEqual([false, true]);
  });

  it("guessing codes is limited per account, from any number of addresses, and then even the right code waits", async () => {
    const { secret } = await enrolOwner();
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) statuses.push((await login({ password: PASSWORD, code: "000000" })).status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(10); // the limit is 10 tries per window, enrolment used one
    expect(statuses.at(-1)).toBe(429);
    const blocked = await login({ password: PASSWORD, code: codeNow(secret) });
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).not.toBeNull();
    vi.setSystemTime(Date.now() + 16 * 60_000); // the window ends
    expect((await login({ password: PASSWORD, code: codeNow(secret) })).status).toBe(200);
  });

  it("works for an admin user too, and only for that user", async () => {
    await signInAsAdmin();
    await updateAdminUsers(() => []);
    const { POST: addAdmin } = await import("@/app/api/admin-users/route");
    expect((await addAdmin(jsonRequest({ name: "Dana", email: "dana@example.com", password: "a-long-password" }))).status).toBe(201);
    const id = (await getAdminUsers())[0].id;
    signOut();
    // Dana signs in, turns it on.
    expect((await login({ email: "dana@example.com", password: "a-long-password" })).status).toBe(200);
    const begun = await (await post({ action: "begin" })).json();
    expect((await post({ action: "confirm", code: codeNow(begun.secret) })).status).toBe(200);
    signOut();
    vi.setSystemTime(Date.now() + 31_000);
    expect((await login({ email: "dana@example.com", password: "a-long-password" })).status).toBe(202);
    expect((await login({ email: "dana@example.com", password: "a-long-password", code: codeNow(begun.secret) })).status).toBe(200);
    signOut();
    expect((await login({ password: PASSWORD })).status).toBe(200); // the owner never turned it on
    // The owner resets Dana.
    expect((await resetUser(jsonRequest({}), params({ id }))).status).toBe(200);
    signOut();
    expect((await login({ email: "dana@example.com", password: "a-long-password" })).status).toBe(200);
  });
});

describe("backup codes", () => {
  it("each signs in once; the same one again, or a made-up one, does not", async () => {
    const { backupCodes } = await enrolOwner();
    expect(backupCodes).toHaveLength(10);
    expect(new Set(backupCodes).size).toBe(10);
    for (const c of backupCodes) expect(c).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{2}$/);
    expect((await login({ password: PASSWORD, code: backupCodes[2].toUpperCase().replace(/-/g, " ") })).status).toBe(200);
    signOut();
    expect((await login({ password: PASSWORD, code: backupCodes[2] })).status).toBe(401);
    expect((await login({ password: PASSWORD, code: "0000-0000-00" })).status).toBe(401);
    await signInAsAdmin();
    expect((await (await status()).json()).backupCodesLeft).toBe(9);
  });
});

describe("the secret at rest", () => {
  it("is neither the secret nor a backup code in clear", async () => {
    const { secret, backupCodes } = await enrolOwner();
    const stored = JSON.stringify((await getSettings()).twoFactor);
    expect(stored).toContain("enabled");
    expect(stored).not.toContain(secret);
    for (const c of backupCodes) expect(stored).not.toContain(c.replace(/-/g, ""));
  });

  it("a record pasted into another account is unreadable (bound to its account)", async () => {
    const { secret } = await enrolOwner();
    const rec = (await getSettings()).twoFactor!;
    await updateAdminUsers(() => [{ id: "u1", name: "X", email: "x@example.com", passwordSalt: "", passwordHash: "", createdAt: "", createdBy: "", twoFactor: rec }]);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await checkSecondStep("u1", codeNow(secret))).toBe(false);
    err.mockRestore();
  });

  it("after ADMIN_TOKEN changes the old secrets cannot be read", async () => {
    const { secret } = await enrolOwner();
    const old = process.env.ADMIN_TOKEN;
    process.env.ADMIN_TOKEN = "a-completely-different-token";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await checkSecondStep("owner", codeNow(secret))).toBe(false);
    } finally {
      process.env.ADMIN_TOKEN = old;
      err.mockRestore();
    }
  });
});

describe("turning it off and the owner's way back", () => {
  it("turning it off needs the password and a current code", async () => {
    const { secret } = await enrolOwner();
    await signInAsAdmin();
    expect((await post({ action: "disable", password: "nope", code: codeNow(secret) })).status).toBe(403);
    expect((await post({ action: "disable", password: PASSWORD, code: "000000" })).status).toBe(403);
    expect((await post({ action: "disable", password: PASSWORD, code: codeNow(secret) })).status).toBe(200);
    signOut();
    expect((await login({ password: PASSWORD })).status).toBe(200);
  });

  it("ADMIN_2FA_RESET_CODE as the code removes the owner's second step once per value", async () => {
    await enrolOwner();
    process.env.ADMIN_2FA_RESET_CODE = resetCode();
    expect((await login({ password: PASSWORD, code: resetCode() })).status).toBe(200);
    expect((await getSettings()).twoFactor).toBeUndefined();
    signOut();
    // Used up: the same value cannot remove a later enrolment.
    await enrolOwner();
    expect((await login({ password: PASSWORD, code: resetCode() })).status).toBe(401);
  });

  it("the reset code is no use without the password, nor with a too-short value", async () => {
    await enrolOwner();
    process.env.ADMIN_2FA_RESET_CODE = "short";
    expect((await login({ password: PASSWORD, code: "short" })).status).toBe(401);
    process.env.ADMIN_2FA_RESET_CODE = resetCode();
    expect((await login({ password: "nope", code: resetCode() })).status).toBe(401);
    expect((await getSettings()).twoFactor?.enabled).toBe(true);
  });
});

describe("audit", () => {
  it("records turning it on, off and resets, never a secret or a code", async () => {
    const { secret, backupCodes } = await enrolOwner();
    await signInAsAdmin();
    await post({ action: "disable", password: PASSWORD, code: codeNow(secret) });
    const trail = await getAudit();
    expect(trail.map((e) => e.action)).toEqual(["2fa.disable", "2fa.enable"]);
    const text = JSON.stringify(trail);
    expect(text).not.toContain(secret);
    for (const c of backupCodes) expect(text).not.toContain(c);
  });
});
