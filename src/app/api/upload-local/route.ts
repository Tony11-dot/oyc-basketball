import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { requireAdmin } from "@/lib/guard";
import { SNIFF_BYTES, UPLOAD_EXTENSIONS, sniffUploadType } from "@/lib/uploadTypes";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");
// POST — local-dev image upload to /public/uploads (used when Vercel Blob isn't
// configured). Production uploads go straight to Blob from the browser.
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file provided" }, { status: 400 });
  // The type comes from the bytes, never from the name or the declared type. Check the size
  // first, from what the browser says, then again on the bytes actually received.
  if (file.size > 100 * 1024 * 1024) return Response.json({ error: "File too large (max 100MB)" }, { status: 413 });
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = sniffUploadType(bytes.subarray(0, SNIFF_BYTES));
  if (!type) return Response.json({ error: "Unsupported file type" }, { status: 415 });
  const isVideo = type.startsWith("video/");
  const maxBytes = isVideo ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (bytes.length > maxBytes)
    return Response.json({ error: `File too large (max ${isVideo ? 100 : 10}MB)` }, { status: 413 });

  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${randomUUID()}.${UPLOAD_EXTENSIONS[type]}`;
  await fs.writeFile(path.join(UPLOAD_DIR, name), bytes);
  return Response.json({ url: `/uploads/${name}` }, { status: 201 });
}
