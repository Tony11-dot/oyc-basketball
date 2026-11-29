import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { requireAdmin } from "@/lib/guard";
import { UPLOAD_EXTENSIONS } from "@/lib/uploadTypes";

const UPLOAD_DIR = path.join(process.cwd(), "public", "uploads");
// POST — local-dev image upload to /public/uploads (used when Vercel Blob isn't
// configured). Production uploads go straight to Blob from the browser.
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return Response.json({ error: "No file provided" }, { status: 400 });
  if (!(file.type in UPLOAD_EXTENSIONS)) return Response.json({ error: "Unsupported file type" }, { status: 415 });
  const isVideo = file.type.startsWith("video/");
  const maxBytes = isVideo ? 100 * 1024 * 1024 : 10 * 1024 * 1024;
  if (file.size > maxBytes)
    return Response.json({ error: `File too large (max ${isVideo ? 100 : 10}MB)` }, { status: 413 });

  await fs.mkdir(UPLOAD_DIR, { recursive: true });
  const name = `${randomUUID()}.${UPLOAD_EXTENSIONS[file.type]}`;
  await fs.writeFile(path.join(UPLOAD_DIR, name), Buffer.from(await file.arrayBuffer()));
  return Response.json({ url: `/uploads/${name}` }, { status: 201 });
}
