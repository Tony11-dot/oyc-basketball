import { describe, expect, it } from "vitest";
import { isValidEmail, isValidPhone, validateRegistration } from "@/lib/validation";

const good = {
  playerName: "Mohammad", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567",
  fatherName: "F", motherName: "M", phoneFather: "052-1111111", phoneMother: "054-2222222",
  email: "a@b.co", address: "Nazareth", school: "S", classGrade: "7", jerseySize: "M",
  paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
};

describe("registration validation", () => {
  it("accepts a complete form and trims every value", () => {
    const r = validateRegistration({ ...good, playerName: "  Mohammad  " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.value.playerName).toBe("Mohammad");
  });

  it("rejects every blank or whitespace-only required field", () => {
    for (const key of Object.keys(good).filter((k) => k !== "email")) {
      for (const blank of ["", "   ", null, undefined]) {
        const r = validateRegistration({ ...good, [key]: blank });
        expect(r.ok, `${key}=${String(blank)}`).toBe(false);
      }
    }
  });

  it("rejects non-objects", () => {
    for (const body of [null, "x", 5, undefined]) expect(validateRegistration(body).ok).toBe(false);
  });

  it("rejects a bad email, phone, jersey size or payment method", () => {
    expect(validateRegistration({ ...good, email: "nope" }).ok).toBe(false);
    expect(validateRegistration({ ...good, phoneFather: "abc" }).ok).toBe(false);
    expect(validateRegistration({ ...good, jerseySize: "XXXL" }).ok).toBe(false);
    expect(validateRegistration({ ...good, paymentMethod: "gold" }).ok).toBe(false);
  });

  it("checks phones and emails", () => {
    expect(isValidPhone("+972 50-123-4567")).toBe(true);
    expect(isValidPhone("12345")).toBe(false);
    expect(isValidEmail("a@b.co")).toBe(true);
    expect(isValidEmail("a b@c.d")).toBe(false);
    expect(isValidEmail("אבו@דוגמה.קום")).toBe(true);
  });

  it("accepts only one plain address, nothing a mail library would read as a second recipient or a name", () => {
    for (const bad of ["a@b.co,c@d.co", "a@b.co;c@d.co", "<a@b.co>", '"x@y.z"@b.co', "Name <a@b.co>", "a@b.co (x)", "a@b.co\r\nBcc: v@x.com"]) {
      expect(isValidEmail(bad), bad).toBe(false);
    }
  });
});

describe("password strength (set or change only)", () => {
  it("refuses short passwords with the existing reason", async () => {
    const { passwordProblem } = await import("@/lib/validation");
    expect(passwordProblem("short")).toBe("too_short");
    expect(passwordProblem("123456789")).toBe("too_short");
  });

  it("refuses the passwords everybody tries, with a distinct reason", async () => {
    const { passwordProblem } = await import("@/lib/validation");
    const refused = [
      "1234567890", "0987654321", "9876543210", "5555555555", "aaaaaaaaaa", "abababababab", "abcabcabcabc",
      "qwertyuiop", "QWERTYUIOP", "asdfghjkl;", "zyxwvutsrq", "abcdefghijkl", "qwertyuiop123", "poiuytrewq",
      "password12", "Password123", "P@ssw0rd123", "password!!!!!", "Admin12345!", "administrator", "adminadmin",
      "OBANazareth2026", "oba-nazareth-2026", "OYC Nazareth 1", "OYCnazareth!!!", "Basketball2026", "oyc1234567",
      "iloveyou123", "letmein1234",
    ];
    for (const p of refused) expect(passwordProblem(p), p).toBe("too_common");
  });

  it("allows long unpredictable passwords and passphrases", async () => {
    const { passwordProblem } = await import("@/lib/validation");
    for (const p of ["k7Qm-x2Vd-9Lp4-zT", "R4nd0mly-G3n3rat3d", "correct horse battery staple", "tr0ub4dor&3-nazareth-hoops", "Vq8!zLm2#Xr5pW9a"]) {
      expect(passwordProblem(p), p).toBeNull();
    }
  });
});
