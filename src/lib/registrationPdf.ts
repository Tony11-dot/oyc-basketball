// Server-only: fills the official OBA registration PDF from a Registration and a
// drawn signature, then stores/loads the filled file.
//
// We DRAW each value onto the page (rather than setting interactive field values)
// so the result is fully flat and renders identically in every viewer — no
// reliance on NeedAppearances. Arabic is reshaped to presentation forms and
// reordered for RTL; Latin/number text is drawn as-is. The /Sig field becomes a
// drawn image. All AcroForm fields are then removed.
import "server-only";
import { promises as fs } from "fs";
import path from "path";
import { PDFDocument, PDFRef, rgb, type PDFForm, type PDFField, type PDFFont, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Registration } from "./types";
import { isPrivateBlobUrl, pdfBlobAuth, resolveBlobToken } from "./blob";
import { DATA_DIR } from "./dataDir";
import { fetchBin, pdfAssets } from "./pdfAssets";
import { drawGlyphs, hasArabic, hasHebrew, toVisual } from "./pdfArabic";
import { JERSEY_SIZES, PAYMENT_VALUES, PDF_FIELD_MAP, SIGNATURE_FIELD, type RegistrationInput } from "./registrationFields";

// Choice fields are rendered as a row of option boxes (like the paper form) with
// an X in the selected one — instead of writing the chosen value as plain text.
const CHOICE_OPTIONS: Record<string, readonly string[]> = {
  jersey_size: JERSEY_SIZES,
  payment_method: PAYMENT_VALUES,
};

const formsDir = () => path.join(DATA_DIR, "forms");
const localPath = (id: string) => path.join(formsDir(), `${id}.pdf`);

// ---- assets (fetched once from /public, cached in module scope) -------------
let _template: Uint8Array | null = null;
export async function getAssets(baseUrl: string): Promise<{ template: Uint8Array; font: Uint8Array; hebFont: Uint8Array }> {
  if (!_template) _template = await fetchBin(baseUrl, "/forms/registration-template.pdf");
  const { font, hebFont } = await pdfAssets(baseUrl);
  return { template: _template, font, hebFont };
}

interface Rect { x: number; y: number; width: number; height: number }

/** Drop characters a font has no glyph for (emoji, symbols), which would
 * otherwise print as empty boxes on the official form. */
function onlyDrawable(font: PDFFont, text: string): string {
  const known = new Set(font.getCharacterSet());
  return [...text].filter((ch) => /\s/.test(ch) || known.has(ch.codePointAt(0)!)).join("");
}

function drawValue(page: PDFPage, fonts: { arabic: PDFFont; hebrew: PDFFont }, rect: Rect, value: string) {
  // Amiri has no Hebrew letters, so a Hebrew value (and no Arabic) uses Noto Sans Hebrew.
  const font = hasHebrew(value) && !hasArabic(value) ? fonts.hebrew : fonts.arabic;
  const rtl = hasArabic(value) || hasHebrew(value);
  const text = onlyDrawable(font, rtl ? toVisual(value) : value).trim();
  if (!text) return;
  let size = 10;
  const maxW = rect.width - 6;
  while (size > 6 && font.widthOfTextAtSize(text, size) > maxW) size -= 0.5;
  const w = Math.min(font.widthOfTextAtSize(text, size), maxW);
  const x = rtl ? rect.x + rect.width - 3 - w : rect.x + 3;
  const y = rect.y + (rect.height - size) / 2 + size * 0.2;
  const color = rgb(0.05, 0.07, 0.12);
  if (rtl) drawGlyphs(page, font, text, x, y, size, color);
  else page.drawText(text, { x, y, size, font, color });
}

/**
 * Render a set of option boxes within (and flowing from) the field rectangle,
 * marking the selected option with an X — mirroring the printed paper form. The
 * grid wraps onto extra rows when the options don't fit on one line, and lays
 * out right-to-left for Arabic option labels.
 */
function drawChoiceBoxes(
  page: PDFPage,
  font: PDFFont,
  rect: Rect,
  options: readonly string[],
  selected: string,
  opts?: { clearLeft?: number; clearRight?: number; fontSize?: number },
) {
  const fontSize = opts?.fontSize ?? 9;
  const clearLeft = opts?.clearLeft ?? 0;
  const clearRight = opts?.clearRight ?? 0;
  const boxSize = fontSize + 2;
  const gap = 4; // box → label
  const itemGap = 16; // between options
  const pad = 4;
  const rtl = options.some(hasArabic);
  const ink = rgb(0.08, 0.09, 0.13);
  const line = rgb(0.55, 0.58, 0.63);
  const brand = rgb(0.07, 0.19, 0.43); // navy — matches the club colour
  const white = rgb(1, 1, 1);

  // The layout/clear area: the field rectangle, optionally extended left/right so
  // we can erase leftover template text (e.g. a stray separator or old label).
  const area = { x: rect.x - clearLeft, y: rect.y, width: rect.width + clearLeft, height: rect.height };

  // White-out first — removes the old dropdown box and any static text under it,
  // so our clean option row is the only thing showing.
  page.drawRectangle({ x: area.x - 4, y: area.y - 9, width: area.width + clearRight + 8, height: area.height + 18, color: white });

  const items = options.map((opt) => {
    const isAr = hasArabic(opt);
    const label = isAr ? toVisual(opt) : opt;
    const labelW = font.widthOfTextAtSize(label, fontSize);
    return { opt, label, isAr, width: boxSize + gap + labelW };
  });

  const rowH = boxSize + 9;
  // Logical left-to-right placement with wrapping; mirrored horizontally for RTL.
  let cx = pad;
  let row = 0;
  const placed = items.map((it) => {
    if (cx > pad && cx + it.width > area.width - pad) {
      row += 1;
      cx = pad;
    }
    const lx = cx;
    cx += it.width + itemGap;
    return { ...it, lx, row };
  });

  const topY = area.y + area.height - pad + 1;
  for (const p of placed) {
    const x = rtl ? area.x + area.width - p.lx - p.width : area.x + p.lx;
    const boxX = rtl ? x + p.width - boxSize : x;
    const labelX = rtl ? x : x + boxSize + gap;
    const yTop = topY - p.row * rowH;
    const boxY = yTop - boxSize;
    const on = p.opt === selected;
    // Selected → filled navy box with a white check; else a light hollow box.
    page.drawRectangle({ x: boxX, y: boxY, width: boxSize, height: boxSize, borderWidth: 1, borderColor: on ? brand : line, color: on ? brand : white });
    if (on) {
      page.drawLine({ start: { x: boxX + boxSize * 0.22, y: boxY + boxSize * 0.52 }, end: { x: boxX + boxSize * 0.42, y: boxY + boxSize * 0.3 }, thickness: 1.3, color: white });
      page.drawLine({ start: { x: boxX + boxSize * 0.42, y: boxY + boxSize * 0.3 }, end: { x: boxX + boxSize * 0.78, y: boxY + boxSize * 0.72 }, thickness: 1.3, color: white });
    }
    const ly = boxY + (boxSize - fontSize) / 2 + 1.5;
    if (p.isAr) drawGlyphs(page, font, p.label, labelX, ly, fontSize, ink);
    else page.drawText(p.label, { x: labelX, y: ly, size: fontSize, font, color: ink });
  }
}

// ---- field removal (low level; pdf-lib can't removeField a /Sig) ------------
const sameRef = (a: unknown, b: PDFRef) =>
  a instanceof PDFRef && a.objectNumber === b.objectNumber && a.generationNumber === b.generationNumber;

function dropField(doc: PDFDocument, form: PDFForm, field: PDFField) {
  const ref = field.ref;
  const fields = form.acroForm.normalizedEntries().Fields;
  for (let i = fields.size() - 1; i >= 0; i--) if (sameRef(fields.get(i), ref)) fields.remove(i);
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    for (let i = annots.size() - 1; i >= 0; i--) if (sameRef(annots.get(i), ref)) annots.remove(i);
  }
}

/** Fill the template with the registration data + the drawn signature (a PNG
 * data URL). Returns flat PDF bytes. Never throws on a single bad field. */
export async function fillRegistrationPdf(
  template: Uint8Array,
  fontBytes: Uint8Array,
  data: RegistrationInput,
  signatureDataUrl?: string,
  hebrewFontBytes?: Uint8Array,
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.load(template);
  pdfDoc.registerFontkit(fontkit);
  // Embed the full font (no subset): pdf-lib's subsetting renders incorrectly in
  // Apple CoreGraphics (Quick Look / Preview / Safari / iOS Mail), which the club
  // will use. Full embed is larger but renders everywhere.
  const font = await pdfDoc.embedFont(fontBytes, { subset: false });
  // No Hebrew font supplied (or an empty one): Hebrew falls back to the Arabic font's boxes.
  const hebFont = hebrewFontBytes && hebrewFontBytes.length > 0 ? await pdfDoc.embedFont(hebrewFontBytes, { subset: false }) : font;
  const form = pdfDoc.getForm();
  const page = pdfDoc.getPages()[0];

  for (const [key, fieldName] of Object.entries(PDF_FIELD_MAP)) {
    let field: PDFField;
    try {
      field = form.getField(fieldName);
    } catch {
      continue;
    }
    try {
      const value = (data as unknown as Record<string, unknown>)[key];
      const rect = field.acroField.getWidgets()[0].getRectangle();
      const options = CHOICE_OPTIONS[fieldName];
      if (options) {
        // Always draw the full set of boxes; X the chosen one (if any). For the
        // payment row we extend the clear area left to erase a stray template
        // label and give the three Arabic options room on one tidy RTL line.
        const choiceOpts =
          fieldName === "payment_method"
            ? { clearLeft: rect.x - 46, clearRight: 30, fontSize: 9 }
            : undefined;
        drawChoiceBoxes(page, font, rect, options, value != null ? String(value) : "", choiceOpts);
      } else if (value != null && value !== "") {
        drawValue(page, { arabic: font, hebrew: hebFont }, rect, String(value));
      }
    } catch {
      /* keep going — one bad field shouldn't fail the whole fill */
    }
    try {
      dropField(pdfDoc, form, field);
    } catch {
      /* ignore */
    }
  }

  // Signature: draw the captured PNG over the /Sig widget, then drop the field.
  try {
    const sig = form.getField(SIGNATURE_FIELD);
    if (signatureDataUrl?.startsWith("data:image/png")) {
      const { x, y, width, height } = sig.acroField.getWidgets()[0].getRectangle();
      const png = await pdfDoc.embedPng(Buffer.from(signatureDataUrl.split(",")[1] ?? "", "base64"));
      // Draw the signature bigger: allow it to fill the full field width and grow
      // well above the line (signatures sit above the baseline), then sit it on
      // the line rather than centering it in the thin field box.
      const boxW = width + 8;
      const boxH = height * 2.6;
      const fit = png.scaleToFit(boxW, boxH);
      page.drawImage(png, {
        x: x + (width - fit.width) / 2,
        y: y + 2, // rest on the signature line and extend upward
        width: fit.width,
        height: fit.height,
      });
    }
    dropField(pdfDoc, form, sig);
  } catch (e) {
    console.error("[registrationPdf] signature handling failed:", e);
  }

  return pdfDoc.save();
}

// ---- storage ----------------------------------------------------------------

/** Store the filled PDF: Vercel Blob in production, local disk in dev. Returns a
 * Blob URL when used (saved on the registration so the admin route can fetch). */
export async function storeFilledPdf(id: string, bytes: Uint8Array): Promise<{ pdfUrl?: string }> {
  const { put, del } = await import("@vercel/blob");
  // The private PDF store, when connected. Its answer is checked: without the
  // deployment's OIDC token the SDK would fall back to the PUBLIC store's
  // token, so a URL that isn't private is taken back down and the PDF goes the
  // old way rather than sitting in the public store as if it were private.
  const priv = pdfBlobAuth();
  if (priv) {
    try {
      const { url } = await put(`registrations/${id}.pdf`, Buffer.from(bytes), {
        access: "private",
        contentType: "application/pdf",
        addRandomSuffix: true,
        ...priv,
      });
      if (isPrivateBlobUrl(url)) return { pdfUrl: url };
      console.error(`[registrations] the private PDF store answered with a non-private URL for ${id}; storing it the old way`);
      await del(url, { token: resolveBlobToken() }).catch(() => {});
    } catch (e) {
      console.error(`[registrations] the private PDF store refused ${id}; storing it the old way:`, e);
    }
  }
  // The public store as before (or the local disk in dev): a sign-up never fails over storage.
  const token = resolveBlobToken();
  if (token) {
    const { url } = await put(`registrations/${id}.pdf`, Buffer.from(bytes), {
      access: "public",
      contentType: "application/pdf",
      addRandomSuffix: true,
      token,
    });
    return { pdfUrl: url };
  }
  await fs.mkdir(formsDir(), { recursive: true });
  await fs.writeFile(localPath(id), Buffer.from(bytes));
  return {};
}

/** Load a stored filled PDF (Blob URL or local disk). Null if not found. */
export async function loadFilledPdf(reg: Registration): Promise<Uint8Array | null> {
  if (reg.pdfUrl) {
    try {
      if (isPrivateBlobUrl(reg.pdfUrl)) {
        const priv = pdfBlobAuth();
        if (priv) {
          const { get } = await import("@vercel/blob");
          const res = await get(reg.pdfUrl, { access: "private", useCache: false, ...priv });
          if (res && res.statusCode === 200) return new Uint8Array(await new Response(res.stream).arrayBuffer());
        }
      } else {
        const res = await fetch(reg.pdfUrl);
        if (res.ok) return new Uint8Array(await res.arrayBuffer());
      }
    } catch {
      /* fall through to disk */
    }
  }
  try {
    return new Uint8Array(await fs.readFile(localPath(reg.id)));
  } catch {
    return null;
  }
}

/** Delete a registration's stored PDF (Blob URL and/or local file). Best effort: a
 * storage hiccup is logged and never undoes the delete the admin asked for. */
export async function deleteStoredPdf(reg: Registration): Promise<void> {
  if (reg.pdfUrl) {
    // A private URL goes with the PDF store's credentials only; a public one with the public token only.
    const publicToken = resolveBlobToken();
    const auth = isPrivateBlobUrl(reg.pdfUrl) ? pdfBlobAuth() : publicToken ? { token: publicToken } : undefined;
    if (auth) {
      try {
        const { del } = await import("@vercel/blob");
        await del(reg.pdfUrl, auth);
      } catch (e) {
        console.error(`[registrations] could not delete the stored PDF of ${reg.id}:`, e);
      }
    }
  }
  await fs.rm(localPath(reg.id), { force: true }).catch(() => {});
}
