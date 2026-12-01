import { del } from "@vercel/blob";
import { resolveBlobToken } from "@/lib/blob";
import { requireAdmin } from "@/lib/guard";
import { SNIFF_BYTES, sniffUploadType } from "@/lib/uploadTypes";

// Public blobs live at https://<store>.public.blob.vercel-storage.com/...
// Only these are fetched, so this route can't be pointed at anything else.
const isPublicBlobUrl = (value: string) => {
  try {
    const u = new URL(value);
    return u.protocol === "https:" && u.hostname.endsWith(".public.blob.vercel-storage.com");
  } catch {
    return false;
  }
};

// POST — { url }. The browser uploads straight to Blob, so the server never sees the
// bytes and the type it declared is only its word. Before the page uses the file, this
// reads its first bytes and checks they really are an allowed image or video. A file
// that is not is deleted and refused (422). Admin only.
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: { url?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const url = typeof body.url === "string" ? body.url : "";
  if (!isPublicBlobUrl(url)) return Response.json({ error: "Not an uploaded file" }, { status: 400 });

  let head: Uint8Array;
  try {
    head = await firstBytes(url);
  } catch {
    return Response.json({ error: "Could not read the file" }, { status: 502 });
  }
  const type = sniffUploadType(head);
  if (!type) {
    // Best effort: a leftover file nobody links to is harmless, the refusal is what matters.
    await del(url, { token: resolveBlobToken() }).catch((e) => console.error("[upload] could not delete a refused file:", e));
    return Response.json({ error: "unsupported_content" }, { status: 422 });
  }
  return Response.json({ ok: true, type });
}

/** The first bytes of a file, without downloading the rest (a video can be 200 MB). */
async function firstBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { headers: { Range: `bytes=0-${SNIFF_BYTES - 1}` } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (size < SNIFF_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.length;
  }
  await reader.cancel().catch(() => {});
  return Buffer.concat(chunks).subarray(0, SNIFF_BYTES);
}
