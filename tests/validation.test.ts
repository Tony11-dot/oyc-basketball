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
