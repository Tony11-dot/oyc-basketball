import { beforeEach, describe, expect, it, vi } from "vitest";
import nodemailer from "nodemailer";
import type { Registration } from "@/lib/types";

// The real registration emails, built by the real code and "sent" through nodemailer's
// JSON transport: the finished message comes back as data, nothing touches SMTP.
const reg: Registration = {
  id: "r1", createdAt: "", status: "new", playerName: "Mohammad <b>", idNumber: "123456789", birthDate: "2012-03-04",
  guardianName: "Guardian & Co", email: "family@example.com", phoneFather: "052-1111111", jerseySize: "M",
};

async function mailWith(env: Record<string, string>) {
  vi.resetModules();
  for (const k of ["SMTP_USER", "SMTP_PASS", "MAIL_FROM", "MAIL_TO"]) delete process.env[k];
  Object.assign(process.env, env);
  const mail = await import("@/lib/mail");
  const sent: Array<Record<string, unknown>> = [];
  const transport = nodemailer.createTransport({ jsonTransport: true });
  const original = transport.sendMail.bind(transport);
  // keep the message the code asked for, and still run it through nodemailer's own builder
  transport.sendMail = ((m: Record<string, unknown>) => (sent.push(m), original(m))) as never;
  mail.useTransporter(transport);
  return { mail, sent, transport };
}

beforeEach(() => vi.restoreAllMocks());

describe("registration emails (nodemailer 10, JSON transport)", () => {
  it("sends a confirmation to the family and a notification to the club, each with the PDF", async () => {
    const { mail, sent } = await mailWith({ SMTP_USER: "club@example.com", SMTP_PASS: "x" });
    await mail.sendRegistrationEmails(reg, new Uint8Array([37, 80, 68, 70]));
    expect(sent).toHaveLength(2);
    const [family, club] = sent;
    expect(family.to).toBe("family@example.com");
    expect(club.to).toBe("club@example.com");
    expect(club.replyTo).toBe("family@example.com");
    expect(family.from).toBe("OBA Nazareth <club@example.com>");
    for (const m of sent) {
      const [a] = m.attachments as Array<{ filename: string; contentType: string }>;
      expect(a.contentType).toBe("application/pdf");
      expect(a.filename).toBe("registration-Mohammad <b>.pdf");
    }
    // values are HTML-escaped in the body
    expect(String(family.html)).toContain("Mohammad &lt;b&gt;");
    expect(String(family.html)).not.toContain("<b>Mohammad <b>");
  });

  it("builds a message nodemailer accepts: the JSON transport renders both with their attachment", async () => {
    const { mail, transport } = await mailWith({ SMTP_USER: "club@example.com", SMTP_PASS: "x" });
    const info: unknown[] = [];
    const spy = vi.spyOn(transport, "sendMail").mockImplementation((async (m: never) => {
      const done = await nodemailer.createTransport({ jsonTransport: true }).sendMail(m);
      info.push(JSON.parse(done.message as string));
      return done;
    }) as never);
    await mail.sendRegistrationEmails(reg, new Uint8Array([1, 2, 3]));
    expect(spy).toHaveBeenCalledTimes(2);
    const first = info[0] as { to: Array<{ address: string }>; subject: string; attachments: unknown[] };
    expect(first.to[0].address).toBe("family@example.com");
    expect(first.subject).toContain("We received your registration");
    expect(first.attachments).toHaveLength(1);
  });

  it("keeps the club-mailbox fallback for SMTP_USER (kept on purpose until the owner confirms it in Vercel)", async () => {
    const { mail, sent } = await mailWith({ SMTP_PASS: "x" });
    expect(mail.mailEnabled()).toBe(true);
    await mail.sendRegistrationEmails(reg);
    expect(sent[1].to).toBe("said_abu_a@hotmail.com");
  });

  it("does nothing without SMTP_PASS", async () => {
    const { mail, sent } = await mailWith({ SMTP_USER: "club@example.com" });
    expect(mail.mailEnabled()).toBe(false);
    await mail.sendRegistrationEmails(reg);
    expect(sent).toHaveLength(0);
  });

  it("a failing send never throws (the registration must still be saved)", async () => {
    const { mail, transport } = await mailWith({ SMTP_USER: "club@example.com", SMTP_PASS: "x" });
    vi.spyOn(transport, "sendMail").mockRejectedValue(new Error("smtp down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(mail.sendRegistrationEmails(reg)).resolves.toBeUndefined();
  });
});
