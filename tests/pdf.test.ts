import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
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

  it("prints the club's own day (Israel), not the server's UTC day", () => {
    // 22:30 UTC on the 2nd is 00:30 on the 3rd in Nazareth (winter time, UTC+2).
    expect(formatPdfDate("2026-01-02T22:30:00Z")).toBe("03/01/2026");
    // 21:30 UTC on 1 July is 00:30 on the 2nd (summer time, UTC+3).
    expect(formatPdfDate("2026-07-01T21:30:00Z")).toBe("02/07/2026");
  });

  it("formats dates as DD/MM/YYYY", () => {
    expect(formatPdfDate("2026-01-02T12:00:00Z")).toBe("02/01/2026");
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

  // The names of every font embedded in a PDF.
  const fontNames = async (bytes: Uint8Array) => {
    const doc = await PDFDocument.load(bytes);
    const names: string[] = [];
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict && obj.get(PDFName.of("Type")) === PDFName.of("FontDescriptor")) {
        names.push(String(obj.get(PDFName.of("FontName"))));
      }
    }
    return names.join(" ");
  };
  const base = {
    playerName: "Mohammad", idNumber: "1", birthDate: "2012-03-04", phonePlayer: "050", fatherName: "Said",
    motherName: "Mary", phoneFather: "1", phoneMother: "2", email: "a@b.co", address: "Nazareth", school: "S",
    classGrade: "7", jerseySize: "M", paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
  };
  afterEach(() => vi.useRealTimers());

  const assets = async () => {
    const { getAssets, fillRegistrationPdf } = await import("@/lib/registrationPdf");
    return { ...(await getAssets("http://localhost")), fillRegistrationPdf };
  };

  it("registration form: a Hebrew name is drawn with a Hebrew font (Amiri has no Hebrew letters)", async () => {
    const { template, font, hebFont, fillRegistrationPdf } = await assets();
    const withHebrew = await fillRegistrationPdf(template, font, { ...base, fatherName: "דוד לוי" }, undefined, hebFont);
    expect(await fontNames(withHebrew)).toMatch(/NotoSansHebrew/);
    // Without the Hebrew font (the old behaviour) the name is drawn with Amiri: empty boxes.
    const withoutHebrewFont = await fillRegistrationPdf(template, font, { ...base, fatherName: "דוד לוי" });
    expect(await fontNames(withoutHebrewFont)).not.toMatch(/NotoSansHebrew/);
    expect(Buffer.from(withHebrew).equals(Buffer.from(withoutHebrewFont))).toBe(false);
  });

  it("registration form: emoji and other glyphs the fonts lack are left out instead of printing as boxes", async () => {
    const { template, font, hebFont, fillRegistrationPdf } = await assets();
    // pdf-lib stamps the modification date (to the second) into every file it saves, so
    // two saves that straddle a clock second differ even with identical content. Pin the
    // clock so the byte comparison below only sees what was drawn.
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-01-02T03:04:05Z") });
    const plain = await fillRegistrationPdf(template, font, { ...base, playerName: "Sam" }, undefined, hebFont);
    const withEmoji = await fillRegistrationPdf(template, font, { ...base, playerName: "Sam 😀🏀" }, undefined, hebFont);
    // Same drawing instructions once the emoji are dropped: identical files.
    expect(Buffer.from(withEmoji).equals(Buffer.from(plain))).toBe(true);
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
