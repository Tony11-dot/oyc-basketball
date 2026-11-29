// Files the server-side PDFs draw with (fonts, logo), fetched once from /public
// and kept in module scope, plus the club name printed on every PDF.
import "server-only";

export const CLUB_AR = "النادي الأرثوذكسي لكرة السلة";
export const CITY_AR = "الناصرة";

/** DD/MM/YYYY in the server's local day, as printed on receipts and reports. */
export function formatPdfDate(date: Date | string): string {
  const d = new Date(date);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

export async function fetchBin(baseUrl: string, p: string): Promise<Uint8Array> {
  const res = await fetch(new URL(p, baseUrl));
  if (!res.ok) throw new Error(`fetch ${p} failed: ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

let _font: Uint8Array | null = null;
let _hebFont: Uint8Array | null = null;
let _logo: Uint8Array | null = null;

/** The Arabic font every PDF needs (a failed fetch throws and is retried next time). */
export async function arabicFont(baseUrl: string): Promise<Uint8Array> {
  if (!_font) _font = await fetchBin(baseUrl, "/forms/Amiri-Regular.ttf");
  return _font;
}

/** Font, Hebrew font and logo for the receipt and team report. Amiri has no
 * Hebrew glyphs, so a name typed in Hebrew falls back to Noto Sans Hebrew; a
 * missing Hebrew font or logo (empty bytes) just means boxes / no logo, never a failure. */
export async function pdfAssets(baseUrl: string) {
  const font = await arabicFont(baseUrl);
  if (!_hebFont) {
    try {
      _hebFont = await fetchBin(baseUrl, "/forms/NotoSansHebrew-Regular.ttf");
    } catch {
      _hebFont = new Uint8Array();
    }
  }
  if (!_logo) {
    try {
      _logo = await fetchBin(baseUrl, "/logo.png");
    } catch {
      _logo = new Uint8Array();
    }
  }
  return { font, hebFont: _hebFont, logo: _logo };
}
