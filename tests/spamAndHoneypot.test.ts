import { beforeEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import { fromIp, signOut } from "./support/helpers";

const good = {
  playerName: "Mohammad", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567",
  fatherName: "F", motherName: "M", phoneFather: "052-1111111", phoneMother: "054-2222222",
  email: "family@example.com", address: "Nazareth", school: "S", classGrade: "7", jerseySize: "M",
  paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
};

let n = 0;
const ip = () => `50.${Math.floor(n / 250)}.${n++ % 250}.1`;

// The real route and the real mail code, with mail "sent" through nodemailer's JSON transport.
async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  for (const k of ["SMTP_USER", "SMTP_PASS", "MAIL_FROM", "MAIL_TO", "EMAIL_DAILY_LIMIT"]) delete process.env[k];
  Object.assign(process.env, { SMTP_USER: "club@example.com", SMTP_PASS: "x" }, env);
  const mail = await import("@/lib/mail");
  const sent: Array<{ to: string }> = [];
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const original = transport.sendMail.bind(transport);
  transport.sendMail = ((m: { to: string }) => (sent.push(m), original(m as never))) as never;
  mail.useTransporter(transport);
  return {
    post: (await import("@/app/api/registrations/route")).POST,
    db: await import("@/lib/db"),
    honeypot: await import("@/lib/honeypot"),
    sent,
    toFamily: () => sent.filter((m) => m.to !== "club@example.com"),
    toClub: () => sent.filter((m) => m.to === "club@example.com"),
  };
}

beforeEach(() => signOut());

describe("registration honeypot", () => {
  it("a filled hidden field gets a normal success answer, and nothing is stored or emailed", async () => {
    const { post, db, honeypot, sent } = await load();
    await db.updateRegistrations(() => []);
    const res = await post(fromIp(ip(), { ...good, [honeypot.HONEYPOT_FIELD]: "http://spam.example" }));
    expect(res.status).toBe(201);
    const { registration } = await res.json();
    expect(registration.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(registration.status).toBe("new");
    expect(await db.getRegistrations()).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("an empty field (every real family) registers as before", async () => {
    const { post, db, honeypot, sent } = await load();
    await db.updateRegistrations(() => []);
    expect((await post(fromIp(ip(), { ...good, [honeypot.HONEYPOT_FIELD]: "" }))).status).toBe(201);
    expect(await db.getRegistrations()).toHaveLength(1);
    expect(sent).toHaveLength(2);
  });

  it("the field name lives in a shared module, not in a route file", async () => {
    const { honeypot } = await load();
    expect(honeypot.HONEYPOT_FIELD).toBeTruthy();
    expect(honeypot.honeypotFilled({ [honeypot.HONEYPOT_FIELD]: "  x " })).toBe(true);
    expect(honeypot.honeypotFilled({ [honeypot.HONEYPOT_FIELD]: "   " })).toBe(false);
    expect(honeypot.honeypotFilled(null)).toBe(false);
  });
});

describe("registration emails: daily budgets", () => {
  it("sends the family at most 3 confirmations per address per day; the registration and the club mail always go", async () => {
    const { post, db, toFamily, toClub } = await load();
    await db.updateRegistrations(() => []);
    for (let i = 0; i < 5; i++) expect((await post(fromIp(ip(), { ...good, email: i % 2 ? "Family@Example.com" : "family@example.com" }))).status).toBe(201);
    expect(await db.getRegistrations()).toHaveLength(5);
    expect(toFamily()).toHaveLength(3);
    expect(toClub()).toHaveLength(5);
    // another address is not affected
    await post(fromIp(ip(), { ...good, email: "other@example.com" }));
    expect(toFamily()).toHaveLength(4);
  });

  it("stops family mail at the site-wide ceiling (EMAIL_DAILY_LIMIT), but still saves and still tells the club", async () => {
    const { post, db, toFamily, toClub } = await load({ EMAIL_DAILY_LIMIT: "2" });
    await db.updateRegistrations(() => []);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (let i = 0; i < 4; i++) expect((await post(fromIp(ip(), { ...good, email: `kid${i}@example.com` }))).status).toBe(201);
    expect(await db.getRegistrations()).toHaveLength(4);
    expect(toFamily().map((m) => m.to)).toEqual(["kid0@example.com", "kid1@example.com"]);
    expect(toClub()).toHaveLength(4);
    const logged = warn.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("daily_ceiling"));
    expect(logged).toHaveLength(2);
    expect(logged.join(" ")).not.toContain("@example.com");
    warn.mockRestore();
  });

  it("the ceiling defaults to 150 and ignores a bad value", async () => {
    await load();
    const { emailDailyLimit } = await import("@/lib/emailBudget");
    expect(emailDailyLimit()).toBe(150);
    process.env.EMAIL_DAILY_LIMIT = "abc";
    expect(emailDailyLimit()).toBe(150);
    process.env.EMAIL_DAILY_LIMIT = "40";
    expect(emailDailyLimit()).toBe(40);
    delete process.env.EMAIL_DAILY_LIMIT;
  });
});

describe("password routes report the reason", () => {
  it("api/admin-users and api/auth/password answer too_common for a guessable password, too_short for a short one", async () => {
    vi.resetModules();
    const { signInAsAdmin } = await import("./support/helpers");
    const add = (await import("@/app/api/admin-users/route")).POST;
    const change = (await import("@/app/api/auth/password/route")).POST;
    await signInAsAdmin();
    const user = (password: string) => fromIp(ip(), { name: "Dina", email: "dina@example.com", password });
    let res = await add(user("qwertyuiop"));
    expect([res.status, (await res.json()).error]).toEqual([422, "too_common"]);
    res = await add(user("short"));
    expect([res.status, (await res.json()).error]).toEqual([422, "too_short"]);
    res = await change(fromIp(ip(), { current: "test-admin-password", next: "OBANazareth2026" }));
    expect([res.status, (await res.json()).error]).toEqual([422, "too_common"]);
    res = await add(user("Vq8!zLm2#Xr5pW9a"));
    expect(res.status).toBe(201);
  });
});
