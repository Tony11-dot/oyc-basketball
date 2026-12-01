// Browser side of an admin upload (photos and videos), in one place.
// Production: straight from the browser to Vercel Blob (so large files work), then the
// server checks the file's real content before the page may use it (/api/upload/verify).
// Local dev, where Blob isn't configured: a server route that writes to /public/uploads.
import { upload as blobUpload } from "@vercel/blob/client";
import { UPLOAD_EXTENSIONS } from "./uploadTypes";

/** What the admin is told when the file is refused. */
export const WRONG_TYPE = { ar: "الملف ليس صورة أو فيديو مدعوماً.", he: "הקובץ אינו תמונה או סרטון נתמכים.", en: "That file is not a supported image or video." };

/** The server looked inside the file and it is not an allowed image or video. */
export class UploadRefused extends Error {}

/** Upload one file and return its URL. `kind` only picks a neutral file name. */
export async function uploadFile(file: File, kind: "photo" | "clip"): Promise<string> {
  // An ASCII-safe path: the original name may hold Hebrew or Arabic, which Safari rejects when
  // the Blob client puts the path in a request header. Blob adds a unique suffix itself.
  const ext = UPLOAD_EXTENSIONS[file.type] ?? (kind === "clip" ? "mp4" : "jpg");

  let url: string | null = null;
  try {
    url = (await blobUpload(`uploads/${kind}.${ext}`, file, { access: "public", handleUploadUrl: "/api/upload" })).url;
  } catch {
    // Not configured (local dev) or the upload failed: fall through to the local route.
  }
  if (url) {
    const res = await fetch("/api/upload/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
    if (res.status === 422) throw new UploadRefused("unsupported_content");
    if (!res.ok) throw new Error("verify failed");
    return url;
  }

  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/upload-local", { method: "POST", body: form });
  const data = await res.json();
  if (res.status === 415) throw new UploadRefused(data.error);
  if (!res.ok) throw new Error(data.error);
  return data.url;
}
