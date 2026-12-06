// Lightweight validators shared by the registration form and the API.
import { BANNED_WORDS, COMMON_LONG_PASSWORDS } from "./commonPasswords";
import { JERSEY_SIZES, PAYMENT_VALUES, type RegistrationInput } from "./registrationFields";

// Accepts Israeli & international formats: digits, spaces, dashes, leading +.
const PHONE_RE = /^\+?[\d\s-]{7,18}$/;
// One plain address: no quotes, brackets, commas or other characters that mail
// libraries read as "another recipient" or "a name before the address".
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;

export const isValidPhone = (v: string) => PHONE_RE.test(v.trim());
export const isValidEmail = (v: string) => EMAIL_RE.test(v.trim());

export type { RegistrationInput };

/** Shortest admin password the app accepts when it is changed. */
export const MIN_ADMIN_PASSWORD = 10;

const SEQUENCES = [
  "abcdefghijklmnopqrstuvwxyz", "qwertyuiopasdfghjklzxcvbnm", "qwertyuiop", "asdfghjkl", "zxcvbnm",
  "1234567890123456789", "azertyuiopqsdfghjklmwxcvbn", "1q2w3e4r5t6y7u8i9o0p", "1qaz2wsx3edc4rfv5tgb",
  "פםןוטארק", "שדגכעיחלךף", "זסבהנמצתץ", "ضصثقفغعهخحجد", "شسيبلاتنمكط",
];
const LEET: Record<string, string> = { "@": "a", "$": "s", "0": "o", "3": "e", "4": "a", "5": "s", "7": "t" };
const lettersOnly = (s: string) => s.replace(/[^\p{L}]/gu, "");

/** True for "abcabcabc", "1212121212", "aaaaaaaaaa": one short unit repeated to fill the password. */
function isRepeatedUnit(p: string): boolean {
  for (let n = 1; n <= 4 && n * 2 <= p.length; n++) {
    const unit = p.slice(0, n);
    if (unit.repeat(Math.ceil(p.length / n)).slice(0, p.length) === p) return true;
  }
  return false;
}

/** True when `core` is a banned word, or one repeated ("adminadmin"). */
const isBannedCore = (core: string) => core.length > 0 && BANNED_WORDS.some((w) => core === w || (core.length % w.length === 0 && w.repeat(core.length / w.length) === core));

/**
 * Why an admin password is refused, or null when it is fine. Only used when a password is
 * set or changed; sign-in never re-checks (existing passwords keep working).
 *  - "too_short": under MIN_ADMIN_PASSWORD characters.
 *  - "too_common": one repeated character or short pattern, digits only, a run on the keyboard
 *    or in the alphabet (also backwards), a well-known long password, or a word like
 *    "password", "admin" or the club's name with only digits and symbols added to it.
 */
export function passwordProblem(password: string): "too_short" | "too_common" | null {
  if (password.length < MIN_ADMIN_PASSWORD) return "too_short";
  const lower = password.toLowerCase().normalize("NFKC");
  const compact = lower.replace(/\s+/g, "");
  if (isRepeatedUnit(compact)) return "too_common";
  if (/^\d+$/.test(compact)) return "too_common";
  if (COMMON_LONG_PASSWORDS.has(compact)) return "too_common";
  const reversed = [...compact].reverse().join("");
  if (SEQUENCES.some((seq) => seq.includes(compact) || seq.includes(reversed))) return "too_common";
  // Keyboard/alphabet run with digits or symbols around it ("qwertyuiop123", "abcdefghij!").
  const letters = lettersOnly(compact);
  if (letters.length >= 6 && SEQUENCES.some((seq) => seq.includes(letters) || seq.includes([...letters].reverse().join("")))) return "too_common";
  const leeted = lettersOnly([...compact].map((c) => LEET[c] ?? c).join(""));
  if (isBannedCore(letters) || isBannedCore(leeted)) return "too_common";
  return null;
}

/** Longest accepted text for each registration field (the form and the API agree). */
export const MAX_LEN = {
  playerName: 100, idNumber: 20, birthDate: 20, phonePlayer: 18,
  fatherName: 100, motherName: 100, phoneFather: 18, phoneMother: 18,
  email: 254, address: 200, school: 100, classGrade: 30,
  jerseySize: 10, paymentMethod: 30, guardianName: 100, dateSigned: 20,
} as const satisfies Record<keyof RegistrationInput, number>;

const str = (v: unknown) => (v == null ? "" : String(v).trim());

/**
 * Validate a registration submission against the official form. Every field is
 * required (the club asked for complete records): player name, ID, birth date,
 * all three phones, both parents, a valid email, address, school, grade, jersey
 * size, payment method and the guardian name. The drawn signature is validated
 * separately in the API route.
 */
export function validateRegistration(
  body: unknown,
): { ok: true; value: RegistrationInput } | { ok: false; error: string } {
  if (typeof body !== "object" || body === null) return { ok: false, error: "Invalid body" };
  const b = body as Record<string, unknown>;

  const playerName = str(b.playerName);
  const idNumber = str(b.idNumber);
  const birthDate = str(b.birthDate);
  const phonePlayer = str(b.phonePlayer);
  const fatherName = str(b.fatherName);
  const motherName = str(b.motherName);
  const phoneFather = str(b.phoneFather);
  const phoneMother = str(b.phoneMother);
  const email = str(b.email);
  const address = str(b.address);
  const school = str(b.school);
  const classGrade = str(b.classGrade);
  const jerseySize = str(b.jerseySize);
  const paymentMethod = str(b.paymentMethod);
  const guardianName = str(b.guardianName);
  const dateSigned = str(b.dateSigned);

  // Required text fields (label → value).
  const required: [string, string][] = [
    ["playerName", playerName], ["idNumber", idNumber], ["birthDate", birthDate],
    ["phonePlayer", phonePlayer], ["fatherName", fatherName], ["motherName", motherName],
    ["phoneFather", phoneFather], ["phoneMother", phoneMother], ["address", address],
    ["school", school], ["classGrade", classGrade], ["jerseySize", jerseySize],
    ["paymentMethod", paymentMethod], ["guardianName", guardianName], ["dateSigned", dateSigned],
  ];
  for (const [name, value] of required) if (!value) return { ok: false, error: `${name} is required` };

  // A full-size essay in a name field would be stored, drawn on the PDF and
  // emailed, so every field has a ceiling (the browser form uses the same one).
  const all: [keyof RegistrationInput, string][] = [...required, ["email", email]] as [keyof RegistrationInput, string][];
  for (const [name, value] of all) if (value.length > MAX_LEN[name]) return { ok: false, error: `${name} is too long` };

  if (!isValidEmail(email)) return { ok: false, error: "valid email is required" };

  const phones = [phonePlayer, phoneFather, phoneMother];
  if (phones.some((p) => !isValidPhone(p))) return { ok: false, error: "invalid phone number" };

  if (!(JERSEY_SIZES as readonly string[]).includes(jerseySize))
    return { ok: false, error: "invalid jersey size" };
  if (!(PAYMENT_VALUES as readonly string[]).includes(paymentMethod))
    return { ok: false, error: "invalid payment method" };

  return {
    ok: true,
    value: {
      playerName, idNumber, birthDate, phonePlayer,
      fatherName, motherName, phoneFather, phoneMother,
      email, address, school, classGrade,
      jerseySize, paymentMethod, guardianName, dateSigned,
    },
  };
}
