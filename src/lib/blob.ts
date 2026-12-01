// Vercel Blob access, in one place (browser uploads and the stored registration
// PDFs both need the token).
import "server-only";

/** Find the Vercel Blob read-write token. The SDK reads BLOB_READ_WRITE_TOKEN,
 * but when a Blob store is connected under a custom name Vercel exposes the
 * token under a different variable. Blob tokens always start with
 * "vercel_blob_rw_", so fall back to scanning the environment for one and pin
 * it to BLOB_READ_WRITE_TOKEN so the SDK picks it up. Undefined = no Blob store
 * (local dev), and callers fall back to the local disk. */
export function resolveBlobToken(): string | undefined {
  if (process.env.BLOB_READ_WRITE_TOKEN) return process.env.BLOB_READ_WRITE_TOKEN;
  for (const [name, value] of Object.entries(process.env)) {
    // The private PDF store's token (PDF_BLOB_*) must never be taken for the public one.
    if (name.startsWith("PDF_BLOB")) continue;
    if (typeof value === "string" && value.startsWith("vercel_blob_rw_")) {
      process.env.BLOB_READ_WRITE_TOKEN = value;
      return value;
    }
  }
  return undefined;
}

/** The token of the PRIVATE store that holds the signed registration PDFs
 * (connected to the project with the env prefix PDF_BLOB). Read by exact name
 * only, never scanned for: undefined = no private store yet, and PDFs keep
 * going to the public store as before. */
export function pdfBlobToken(): string | undefined {
  return process.env.PDF_BLOB_READ_WRITE_TOKEN || undefined;
}

/** A private blob's URL host is `<store>.private.blob.vercel-storage.com`. */
export function isPrivateBlobUrl(url: string): boolean {
  try {
    return new URL(url).hostname.includes(".private.blob.");
  } catch {
    return false;
  }
}
