import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { hasArabic, toVisual } from "@/lib/pdfArabic";
import { formatPdfDate } from "@/lib/pdfAssets";

const PUB = path.resolve(__dirname, "../public");

describe("Arabic in PDFs", () => {
  it("spots Arabic text", () => {
    expect(hasArabic("محمد")).toBe(true);
    expect(hasArabic("Mohammad")).toBe(false);
  });

  it("keeps Latin and numbers left-to-right inside a right-to-left line", () => {
    const v = toVisual("شارع 12 Main");
    expect(v.startsWith("Main")).toBe(true);
    expect(v).toContain("12");
  });

  it("keeps a number with a comma or % together", () => {
    expect(toVisual("المبلغ 1,200")).toContain("1,200");
    expect(toVisual("50%")).toContain("50%");
  });

  it("formats dates as DD/MM/YYYY", () => {
    expect(formatPdfDate(new Date(2026, 0, 2))).toBe("02/01/2026");
  });
});

describe("PDF generation", () => {
  it("fills the registration form, with Arabic, Hebrew and Latin names", async () => {
    const { fillRegistrationPdf } = await import("@/lib/registrationPdf");
    const tpl = new Uint8Array(readFileSync(path.join(PUB, "forms/registration-template.pdf")));
    const font = new Uint8Array(readFileSync(path.join(PUB, "forms/Amiri-Regular.ttf")));
    const bytes = await fillRegistrationPdf(tpl, font, {
      playerName: "محمد أبو سعيد", idNumber: "1", birthDate: "2012-03-04", phonePlayer: "050", fatherName: "Said",
      motherName: "מרים", phoneFather: "1", phoneMother: "2", email: "a@b.co", address: "الناصرة 12", school: "S",
      classGrade: "7", jerseySize: "M", paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
    });
    expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  });

  it("builds a receipt and a team finance report", async () => {
    const { buildReceiptPdf } = await import("@/lib/receiptPdf");
    const r = await buildReceiptPdf("http://x.test", { id: "r", number: 1, name: "דוד", amount: 5, method: "نقدا", createdAt: "2026-01-02T03:04:05Z" });
    expect(Buffer.from(r.slice(0, 5)).toString()).toBe("%PDF-");
    const { buildTeamReportPdf } = await import("@/lib/teamReportPdf");
    const L = { ar: "ف", he: "ק", en: "T" };
    const team = { id: "t", name: L, description: L, image: "", playerIds: ["p"], coachIds: [], matches: [], enabled: true, order: 0, createdAt: "" };
    const t = await buildTeamReportPdf("http://x.test", team, [{ id: "p", name: L }], 3530);
    expect(Buffer.from(t.slice(0, 5)).toString()).toBe("%PDF-");
  });
});
