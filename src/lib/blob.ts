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
  for (const value of Object.values(process.env)) {
    if (typeof value === "string" && value.startsWith("vercel_blob_rw_")) {
      process.env.BLOB_READ_WRITE_TOKEN = value;
      return value;
    }
  }
  return undefined;
}
