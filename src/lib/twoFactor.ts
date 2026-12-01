// The optional second sign-in step for admin accounts (the owner and admin users).
// Opt-in: an account is asked for a code only after its holder turned this on.
//
//  - The secret is kept encrypted (AES-256-GCM). The key is derived with HKDF
//    from ADMIN_TOKEN, a Vercel-only secret the app already needs, under its own
//    label (so it is a different key from the one that signs sessions). Reading
//    the database, or a backup of it, does not reveal the codes. Changing
//    ADMIN_TOKEN makes stored secrets unreadable: each admin turns it on again
//    (the owner resets a user; the owner's own way back is ADMIN_2FA_RESET_CODE).
//  - A code works once: the step it came from is claimed, so a code seen over a
//    shoulder or in a proxy log cannot be replayed.
//  - Backup codes (for a lost phone) are stored only as keyed hashes and each
//    works once.
import "server-only";
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "crypto";
import { OWNER } from "./auth";
import { getAdminUsers, getSettings, updateAdminUsers, updateSettings } from "./db";
import { claimOnce } from "./once";
import { matchingStep, newSecret, otpauthUri } from "./totp";
import type { TwoFactorRecord } from "./types";

const USED_STEP_SECONDS = 120; // longer than a code's whole accepted window (90 s)
const BACKUP_CODE_COUNT = 10;
const ISSUER = "OYC Basketball";

/** The master secret, or null when it is unset or too short to derive from. */
const master = (): string | null => {
  const s = process.env.ADMIN_TOKEN;
  return s && s.length >= 16 ? s : null;
};

/** True when two-step can be offered (there is a secret to derive keys from). */
export const twoFactorAvailable = (): boolean => master() !== null;

const keyFor = (label: string): Buffer => {
  const m = master();
  if (!m) throw new Error("ADMIN_TOKEN is not set");
  return Buffer.from(hkdfSync("sha256", m, "", `oyc:admin-2fa:${label}`, 32));
};

/** Encrypt `text`, bound to the account so one account's record can't be pasted into another's. */
function seal(text: string, accountId: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", keyFor("secret"), iv);
  c.setAAD(Buffer.from(accountId));
  const ct = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString("base64url")).join(".");
}

function open(sealed: string, accountId: string): string | null {
  try {
    const [iv, tag, ct] = sealed.split(".").map((p) => Buffer.from(p, "base64url"));
    const d = createDecipheriv("aes-256-gcm", keyFor("secret"), iv);
    d.setAAD(Buffer.from(accountId));
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch {
    return null; // wrong key (ADMIN_TOKEN changed) or a damaged record
  }
}

const normalizeBackup = (code: string): string => code.replace(/[\s-]/g, "").toLowerCase();
const hashBackup = (code: string): string => createHmac("sha256", keyFor("backup")).update(normalizeBackup(code)).digest("hex");

/** Ten codes like "a3f9-0c2e-7d", shown once. */
function newBackupCodes(): string[] {
  return Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const raw = randomBytes(8).toString("hex").slice(0, 10);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
  });
}

// ---- Where the record lives: on the owner's settings, or on the admin user ----

async function load(accountId: string): Promise<TwoFactorRecord | undefined> {
  if (accountId === OWNER) return (await getSettings()).twoFactor;
  return (await getAdminUsers()).find((u) => u.id === accountId)?.twoFactor;
}

async function save(accountId: string, record: TwoFactorRecord | undefined): Promise<void> {
  if (accountId === OWNER) await updateSettings((cur) => ({ ...cur, twoFactor: record }));
  else await updateAdminUsers((list) => list.map((u) => (u.id === accountId ? { ...u, twoFactor: record } : u)));
}

export interface TwoFactorStatus {
  available: boolean;
  enabled: boolean;
  backupCodesLeft: number;
}

export async function twoFactorStatus(accountId: string): Promise<TwoFactorStatus> {
  const rec = await load(accountId);
  return { available: twoFactorAvailable(), enabled: !!rec?.enabled, backupCodesLeft: rec?.enabled ? rec.backup.length : 0 };
}

/** True when this account must give a code to sign in. */
export async function isTwoFactorOn(accountId: string): Promise<boolean> {
  return !!(await load(accountId))?.enabled;
}

export type BeginResult = { ok: true; secret: string; uri: string } | { ok: false; reason: "unavailable" | "already_on" };

/** Start enrolment: a fresh secret, kept pending until a first code proves the phone has it. */
export async function beginEnrolment(accountId: string, label: string): Promise<BeginResult> {
  if (!twoFactorAvailable()) return { ok: false, reason: "unavailable" };
  if ((await load(accountId))?.enabled) return { ok: false, reason: "already_on" };
  const secret = newSecret();
  await save(accountId, { secret: seal(secret, accountId), enabled: false, backup: [], createdAt: new Date().toISOString() });
  return { ok: true, secret, uri: otpauthUri(secret, ISSUER, label) };
}

/** Accept `code` once: true only if it is right for this secret and its step was not used before. */
async function claimCode(accountId: string, secret: string, code: string): Promise<boolean> {
  const step = matchingStep(secret, code.replace(/\s/g, ""), Date.now());
  if (step === null) return false;
  return claimOnce(`2fa-step:${accountId}:${step}`, USED_STEP_SECONDS);
}

export type ConfirmResult = { ok: true; backupCodes: string[] } | { ok: false; reason: "wrong" | "not_started" };

/** Finish enrolment with the first code from the app; returns the backup codes (shown once). */
export async function confirmEnrolment(accountId: string, code: string): Promise<ConfirmResult> {
  const rec = await load(accountId);
  if (!rec || rec.enabled) return { ok: false, reason: "not_started" };
  const secret = open(rec.secret, accountId);
  if (!secret || !(await claimCode(accountId, secret, code))) return { ok: false, reason: "wrong" };
  const backupCodes = newBackupCodes();
  await save(accountId, { ...rec, enabled: true, backup: backupCodes.map(hashBackup) });
  return { ok: true, backupCodes };
}

/** Check the second step at sign-in: an app code, or one unused backup code. */
export async function checkSecondStep(accountId: string, code: string): Promise<boolean> {
  const rec = await load(accountId);
  if (!rec?.enabled) return false;
  const secret = open(rec.secret, accountId);
  if (!secret) {
    console.error(`[auth] two-step secret for ${accountId} cannot be read (ADMIN_TOKEN changed?); the owner must reset it`);
    return false;
  }
  if (await claimCode(accountId, secret, code)) return true;
  // Not an app code: try the backup codes. The claim makes each work once even if two
  // sign-ins race with the same code.
  const hash = hashBackup(code);
  const listed = rec.backup.some((h) => h.length === hash.length && timingSafeEqual(Buffer.from(h), Buffer.from(hash)));
  if (!listed || !(await claimOnce(`2fa-backup:${accountId}:${hash}`))) return false;
  await save(accountId, { ...rec, backup: rec.backup.filter((h) => h !== hash) });
  return true;
}

/** Turn two-step off for an account (its holder after proving it, or the owner as a reset). */
export async function removeTwoFactor(accountId: string): Promise<void> {
  if (await load(accountId)) await save(accountId, undefined);
}

/** The owner's way back when the phone and the backup codes are both gone: sign in with the
 * password and ADMIN_2FA_RESET_CODE as the code. Set it in Vercel only when needed, and set a
 * new value each time: each value works once. */
export async function consumeOwnerResetCode(given: string): Promise<boolean> {
  const code = process.env.ADMIN_2FA_RESET_CODE;
  if (!code || code.length < 16 || !given) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(code).digest();
  if (!timingSafeEqual(a, b)) return false;
  return claimOnce(`2fa-reset:${b.toString("hex")}`);
}
