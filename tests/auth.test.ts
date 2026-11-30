import { beforeEach, describe, expect, it } from "vitest";
import { SESSION_COOKIE, checkPassword, isAuthed, setPassword, startAdminSession } from "@/lib/auth";
import { updateSettings } from "@/lib/db";
import { jar, signOut } from "./support/helpers";

beforeEach(async () => {
  signOut();
  await updateSettings(() => ({}));
});

describe("admin password", () => {
  it("accepts the ADMIN_PASSWORD from the environment", async () => {
    expect(await checkPassword("test-admin-password")).toBe(true);
  });

  it("rejects anything else, including an empty password", async () => {
    expect(await checkPassword("nope")).toBe(false);
    expect(await checkPassword("")).toBe(false);
  });

  it("after the password is changed in the app, accepts the new one and still the env one (break-glass)", async () => {
    await setPassword("a-new-password");
    expect(await checkPassword("a-new-password")).toBe(true);
    expect(await checkPassword("test-admin-password")).toBe(true);
    expect(await checkPassword("a-different-one")).toBe(false);
  });

  it("never stores the new password in plain text", async () => {
    await setPassword("a-new-password");
    const { getSettings } = await import("@/lib/db");
    const s = await getSettings();
    expect(JSON.stringify(s)).not.toContain("a-new-password");
    expect(s.passwordSalt).toBeTruthy();
    expect(s.passwordHash).toHaveLength(128);
  });
});

describe("admin session", () => {
  it("is signed in only with a session the server itself signed", async () => {
    expect(await isAuthed()).toBe(false);
    jar.set(SESSION_COOKIE, "guess");
    expect(await isAuthed()).toBe(false);
    jar.set(SESSION_COOKIE, process.env.ADMIN_TOKEN!); // the old cookie: the bare token
    expect(await isAuthed()).toBe(false);
    expect(await startAdminSession()).toBe(true);
    expect(await isAuthed()).toBe(true);
  });

  it("stops working when the password is changed", async () => {
    expect(await startAdminSession()).toBe(true);
    expect(await isAuthed()).toBe(true);
    await setPassword("a-brand-new-password");
    expect(await isAuthed()).toBe(false);
    expect(await startAdminSession()).toBe(true);
    expect(await isAuthed()).toBe(true);
  });

  it("cannot be created at all when ADMIN_TOKEN is not set", async () => {
    const token = process.env.ADMIN_TOKEN;
    delete process.env.ADMIN_TOKEN;
    try {
      expect(await startAdminSession()).toBe(false);
      expect(jar.has(SESSION_COOKIE)).toBe(false);
    } finally {
      process.env.ADMIN_TOKEN = token;
    }
  });
});
