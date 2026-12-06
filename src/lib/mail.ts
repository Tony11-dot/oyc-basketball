import nodemailer, { type Transporter } from "nodemailer";
import type { Registration } from "./types";

// Email sending via SMTP (Outlook/Hotmail by default). Configured entirely by
// env vars so no secrets live in the repo:
//
//   SMTP_HOST   default smtp-mail.outlook.com  (Hotmail/Outlook consumer)
//   SMTP_PORT   default 587 (STARTTLS)
//   SMTP_USER   the mailbox we authenticate + send as (falls back to the club mailbox, see below)
//   SMTP_PASS   an *app password* for that mailbox (required to actually send)
//   MAIL_FROM   display From, default `OBA Nazareth <SMTP_USER>`
//   MAIL_TO     where club notifications go, default SMTP_USER
//
// If SMTP_PASS is missing we no-op (log a warning) so local dev and the
// registration flow keep working without credentials.

const HOST = process.env.SMTP_HOST || "smtp-mail.outlook.com";
const PORT = Number(process.env.SMTP_PORT || 587);
// The sending mailbox comes only from SMTP_USER (set in Vercel); with it or SMTP_PASS missing, mail is off.
const USER = process.env.SMTP_USER ?? "";
const PASS = process.env.SMTP_PASS;
const FROM = process.env.MAIL_FROM || `OBA Nazareth <${USER}>`;
const ADMIN_TO = process.env.MAIL_TO || USER;

export const mailEnabled = () => Boolean(PASS && USER);

let cached: Transporter | null = null;

/** Replace the SMTP connection (tests pass a stream/JSON transport so the exact
 * emails can be inspected without any network). Pass null to go back to SMTP. */
export function useTransporter(t: Transporter | null) {
  cached = t;
}

function transporter() {
  if (!cached) {
    cached = nodemailer.createTransport({
      host: HOST,
      port: PORT,
      secure: PORT === 465, // 465 = implicit TLS; 587 = STARTTLS
      requireTLS: PORT === 587,
      auth: { user: USER, pass: PASS },
      // A stuck mail server must not hold a sign-up open (nodemailer's defaults are minutes).
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }
  return cached;
}

const esc = (s: string) =>
  s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c] as string));

const shell = (title: string, inner: string) => `
  <div style="margin:0;background:#f5f8fd;padding:24px;font-family:Segoe UI,Arial,sans-serif">
    <table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e4ebf3">
      <tr><td style="background:linear-gradient(135deg,#0c2150,#12306e);padding:22px 28px">
        <span style="color:#fff;font-size:18px;font-weight:800">OBA Nazareth</span>
        <span style="color:#ec6b73;font-size:13px;font-weight:700;display:block;margin-top:2px">Orthodox Basketball Club</span>
      </td></tr>
      <tr><td style="padding:28px">
        <h2 style="margin:0 0 14px;color:#101828;font-size:20px">${title}</h2>
        ${inner}
      </td></tr>
      <tr><td style="padding:16px 28px;border-top:1px solid #e4ebf3;color:#5a6b82;font-size:12px">
        © ${new Date().getFullYear()} OBA Nazareth. All rights reserved.
      </td></tr>
    </table>
  </div>`;

const row = (label: string, value: string) =>
  `<tr><td style="padding:6px 0;color:#5a6b82;font-size:13px;width:120px">${label}</td>
       <td style="padding:6px 0;color:#101828;font-size:14px;font-weight:600">${esc(value)}</td></tr>`;

/**
 * Fire both emails for a new registration: a confirmation to the registrant and
 * a notification to the club inbox, each with the filled PDF attached. Never
 * throws — failures are logged so a mail problem can't break the registration.
 */
export async function sendRegistrationEmails(reg: Registration, pdf?: Uint8Array, opts: { confirmation?: boolean } = {}): Promise<void> {
  if (!mailEnabled()) {
    console.warn("[mail] SMTP_USER/SMTP_PASS not set — skipping registration emails");
    return;
  }
  const player = reg.playerName || `${reg.firstName ?? ""} ${reg.lastName ?? ""}`.trim();
  const greet = reg.guardianName || player;
  const phone = reg.phoneFather || reg.phoneMother || reg.phonePlayer || reg.phone || "";
  const t = transporter();

  const details = `<table role="presentation" style="width:100%;border-collapse:collapse">
      ${row("Player", player)}
      ${reg.idNumber ? row("ID number", reg.idNumber) : ""}
      ${reg.birthDate ? row("Date of birth", reg.birthDate) : ""}
      ${reg.guardianName ? row("Guardian", reg.guardianName) : ""}
      ${phone ? row("Phone", phone) : ""}
      ${row("Email", reg.email)}
      ${reg.jerseySize ? row("Jersey size", reg.jerseySize) : ""}
      ${reg.paymentMethod ? row("Payment", reg.paymentMethod) : ""}
      ${reg.school ? row("School", reg.school) : ""}
      ${reg.classGrade ? row("Grade", reg.classGrade) : ""}
      ${reg.address ? row("Address", reg.address) : ""}
    </table>`;

  const attachments = pdf
    ? [{ filename: `registration-${player || reg.id}.pdf`, content: Buffer.from(pdf), contentType: "application/pdf" }]
    : undefined;

  // `confirmation: false` (the address is over its daily budget) skips only the mail to the family.
  const confirmation = opts.confirmation === false ? Promise.resolve(null) : t.sendMail({
    from: FROM,
    to: reg.email,
    subject: "We received your registration — OBA Nazareth",
    text: `Hi ${greet},\n\nThank you for registering ${player} with OBA Nazareth Orthodox Basketball Club. Your completed form is attached, and a club member will be in touch soon.\n\n— OBA Nazareth`,
    html: shell(
      `Thank you, ${esc(greet)}! 🏀`,
      `<p style="color:#5a6b82;font-size:14px;line-height:1.6">
         Thank you for registering <b>${esc(player)}</b> with <b>OBA Nazareth Orthodox Basketball Club</b>.
         Your completed registration form is attached, and a club member will be in touch soon.
       </p>${details}`,
    ),
    attachments,
  });

  const notify = t.sendMail({
    from: FROM,
    to: ADMIN_TO,
    replyTo: reg.email,
    subject: `New registration: ${player}`,
    text: `New registration\n\nPlayer: ${player}\nGuardian: ${reg.guardianName ?? ""}\nPhone: ${phone}\nEmail: ${reg.email}`,
    html: shell("New registration received", details),
    attachments,
  });

  const results = await Promise.allSettled([confirmation, notify]);
  results.forEach((r, i) => {
    if (r.status === "rejected") {
      console.error(`[mail] ${i === 0 ? "confirmation" : "notification"} failed:`, r.reason);
    }
  });
}
