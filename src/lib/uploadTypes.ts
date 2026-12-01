// The one list of file types the admin may upload (images and videos), shared by
// the Blob token route and the local-dev upload route. SVG is not allowed: an
// SVG can carry script, and a photo site has no need for one.

/** Allowed MIME type → file extension. */
export const UPLOAD_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
};

export const UPLOAD_TYPES = Object.keys(UPLOAD_EXTENSIONS);

/** What a file really is, from its first bytes (its name and declared type are the
 * sender's word and prove nothing). Returns one of the allowed MIME types above, or
 * null for anything else: HTML, scripts, SVG, documents and plain renamed files. */
export function sniffUploadType(head: Uint8Array): string | null {
  const at = (offset: number, text: string) => text.length + offset <= head.length && [...text].every((ch, i) => head[offset + i] === ch.charCodeAt(0));
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head[0] === 0x89 && at(1, "PNG\r\n") && head[6] === 0x1a && head[7] === 0x0a) return "image/png";
  if (at(0, "GIF87a") || at(0, "GIF89a")) return "image/gif";
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp";
  // WebM is Matroska (EBML header) whose document type is "webm".
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    return Buffer.from(head).includes("webm") ? "video/webm" : null;
  }
  // MP4 and QuickTime are "ftyp" boxes; the brand after it tells them apart.
  if (at(4, "ftyp")) return at(8, "qt  ") ? "video/quicktime" : "video/mp4";
  return null;
}

/** How many leading bytes sniffUploadType needs. */
export const SNIFF_BYTES = 64;
