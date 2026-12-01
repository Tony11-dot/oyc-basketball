import { beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "@/app/api/auth/login/route";
import { POST as logout } from "@/app/api/auth/logout/route";
import { POST as changePassword } from "@/app/api/auth/password/route";
import { GET as whoAmI } from "@/app/api/auth/session/route";
import { GET as listUsers, POST as addUser } from "@/app/api/admin-users/route";
import { DELETE as removeUser } from "@/app/api/admin-users/[id]/route";
import { GET as auditTrail } from "@/app/api/audit/route";
import { POST as savePlayer } from "@/app/api/players/route";
import { DELETE as deleteReceipt } from "@/app/api/receipts/[id]/route";
import { POST as issueReceipt } from "@/app/api/receipts/route";
import { DELETE as deleteRegistration, PATCH as patchRegistration } from "@/app/api/registrations/[id]/route";
import { SESSION_COOKIE, isAuthed } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { getAdminUsers, updateAdminUsers, updateAudit, updateRegistrations, updateSettings } from "@/lib/db";
import { fromIp, jar, jsonRequest, params, signInAsAdmin, signOut } from "./support/helpers";

let n = 0;
const ip = () => `20.0.0.${++n}`;
const signIn = (body: object) => login(fromIp(ip(), body));
const newUser = { name: "Dina", email: "Dina@Example.com", password: "dina-long-password" };

beforeEach(async () => {
  signOut();
  await updateSettings(() => ({}));
  await updateAdminUsers(() => []);
  await updateAudit(() => []);
});

describe("owner and admin users", () => {
  it("the current ADMIN_PASSWORD login (password only) still works and is the owner", async () => {
    expect((await signIn({ password: "test-admin-password" })).status).toBe(200);
    expect(await (await whoAmI()).json()).toEqual({ authed: true, name: "Owner", isOwner: true });
  });

  it("only the owner can list, add or remove admins", async () => {
    expect((await listUsers()).status).toBe(401);
    expect((await addUser(jsonRequest(newUser))).status).toBe(401);
    await signInAsAdmin();
    expect((await addUser(jsonRequest(newUser))).status).toBe(201);
    signOut();
    await signIn({ email: "dina@example.com", password: newUser.password });
    expect((await listUsers()).status).toBe(403);
    expect((await addUser(jsonRequest({ ...newUser, email: "x@example.com" }))).status).toBe(403);
    expect((await removeUser(jsonRequest({}), params({ id: "whatever" }))).status).toBe(403);
  });

  it("adds an admin (name, email, password of 10+ characters, hashed) and never returns the hash", async () => {
    await signInAsAdmin();
    const res = await addUser(jsonRequest(newUser));
    const { user } = await res.json();
    expect(user).toMatchObject({ name: "Dina", email: "dina@example.com", createdBy: "Owner" });
    expect(JSON.stringify(await (await listUsers()).json())).not.toMatch(/passwordHash|passwordSalt/);
    const [stored] = await getAdminUsers();
    expect(stored.passwordHash).toHaveLength(128);
    expect(JSON.stringify(stored)).not.toContain(newUser.password);
  });

  it("refuses bad input and a repeated email", async () => {
    await signInAsAdmin();
    expect((await addUser(jsonRequest({ ...newUser, password: "123456789" }))).status).toBe(422);
    expect((await addUser(jsonRequest({ ...newUser, email: "not-an-email" }))).status).toBe(422);
    expect((await addUser(jsonRequest({ ...newUser, name: "  " }))).status).toBe(422);
    expect((await addUser(jsonRequest(newUser))).status).toBe(201);
    expect((await addUser(jsonRequest({ ...newUser, email: "DINA@example.com" }))).status).toBe(409);
  });

  it("the new admin signs in with email + password; a wrong password or unknown email is refused alike", async () => {
    await signInAsAdmin();
    await addUser(jsonRequest(newUser));
    signOut();
    expect((await signIn({ email: "dina@example.com", password: "wrong-wrong-wrong" })).status).toBe(401);
    expect((await signIn({ email: "nobody@example.com", password: newUser.password })).status).toBe(401);
    expect((await signIn({ email: "dina@example.com", password: "test-admin-password" })).status).toBe(401);
    expect(await isAuthed()).toBe(false);
    expect((await signIn({ email: "dina@example.com", password: newUser.password })).status).toBe(200);
    expect(await (await whoAmI()).json()).toMatchObject({ authed: true, name: "Dina", isOwner: false });
  });

  it("removing an admin ends their sessions at once", async () => {
    await signInAsAdmin();
    const { user } = await (await addUser(jsonRequest(newUser))).json();
    signOut();
    await signIn({ email: "dina@example.com", password: newUser.password });
    const dinasCookie = jar.get(SESSION_COOKIE)!;
    expect(await isAuthed()).toBe(true);
    await signInAsAdmin();
    expect((await removeUser(jsonRequest({}), params({ id: user.id }))).status).toBe(200);
    jar.set(SESSION_COOKIE, dinasCookie);
    expect(await isAuthed()).toBe(false);
    expect((await signIn({ email: "dina@example.com", password: newUser.password })).status).toBe(401);
  });
});

describe("logout and password changes end sessions for real", () => {
  it("a copied admin cookie stops working after logout", async () => {
    await signIn({ password: "test-admin-password" });
    const copy = jar.get(SESSION_COOKIE)!;
    await logout();
    expect(jar.has(SESSION_COOKIE)).toBe(false);
    jar.set(SESSION_COOKIE, copy);
    expect(await isAuthed()).toBe(false);
  });

  it("an admin user's password change ends their other sessions but keeps the current one", async () => {
    await signInAsAdmin();
    await addUser(jsonRequest(newUser));
    signOut();
    await signIn({ email: "dina@example.com", password: newUser.password });
    const other = jar.get(SESSION_COOKIE)!;
    await signIn({ email: "dina@example.com", password: newUser.password });
    const res = await changePassword(fromIp(ip(), { current: newUser.password, next: "dina-new-long-password" }));
    expect(res.status).toBe(200);
    expect(await isAuthed()).toBe(true);
    const mine = jar.get(SESSION_COOKIE)!;
    jar.set(SESSION_COOKIE, other);
    expect(await isAuthed()).toBe(false);
    jar.set(SESSION_COOKIE, mine);
    expect((await changePassword(fromIp(ip(), { current: "nope-nope-nope", next: "another-long-one" }))).status).toBe(403);
    signOut();
    expect((await signIn({ email: "dina@example.com", password: "dina-new-long-password" })).status).toBe(200);
  });
});

describe("audit trail", () => {
  const reg = { id: "r1", createdAt: "", status: "new", playerName: "Kid", email: "k@example.com", pdfUrl: undefined } as never;
  const trail = async () => (await (await auditTrail()).json()).entries as Array<{ byName: string; action: string; target: string }>;

  it("is for admins only", async () => {
    expect((await auditTrail()).status).toBe(401);
  });

  it("says who changed registrations, players and payments, newest first", async () => {
    await signInAsAdmin();
    await addUser(jsonRequest(newUser));
    signOut();
    await signIn({ email: "dina@example.com", password: newUser.password });
    await updateRegistrations(() => [reg]);
    await patchRegistration(jsonRequest({ status: "signed" }), params({ id: "r1" }));
    await savePlayer(jsonRequest({ id: "p1", name: { en: "Sam" }, feeAmount: 3530, paidAmount: 0 }));
    const { receipt } = await (await issueReceipt(jsonRequest({ name: "Sam", playerId: "p1", amount: 500, method: "نقدا" }))).json();
    await deleteReceipt(jsonRequest({}), params({ id: receipt.id }));
    await deleteRegistration(jsonRequest({}), params({ id: "r1" }));
    const entries = await trail();
    expect(entries.map((e) => e.action)).toEqual([
      "registration.delete", "receipt.delete", "receipt.create", "player.create", "registration.update", "login", "admin.add",
    ]);
    const dina = entries.slice(0, 6);
    expect(dina.every((e) => e.byName === "Dina")).toBe(true);
    expect(entries[6].byName).toBe("Owner");
    expect(entries.find((e) => e.action === "receipt.create")!.target).toContain("500");
  });

  it("a save that changes nothing (autosave) adds no line; an edit does", async () => {
    await signInAsAdmin();
    const body = { id: "p2", name: { en: "Lee" }, feeAmount: 3530 };
    await savePlayer(jsonRequest(body)); // created: version 1
    await savePlayer(jsonRequest({ ...body, version: 1 })); // unchanged: still version 1
    await savePlayer(jsonRequest({ ...body, paidAmount: 100, version: 1 }));
    expect((await trail()).filter((e) => e.action.startsWith("player."))).toHaveLength(2);
  });

  it("keeps a year and drops older lines", async () => {
    const day = 24 * 60 * 60 * 1000;
    const now = Date.now();
    await recordAudit("old.thing", "x", { id: "owner", name: "Owner" }, now - 400 * day);
    await recordAudit("recent.thing", "y", { id: "owner", name: "Owner" }, now - 300 * day);
    await recordAudit("new.thing", "z", { id: "owner", name: "Owner" }, now);
    await signInAsAdmin();
    expect((await trail()).filter((e) => e.action.endsWith(".thing")).map((e) => e.action)).toEqual(["new.thing", "recent.thing"]);
  });
});
