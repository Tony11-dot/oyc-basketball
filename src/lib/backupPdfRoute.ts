// GET /api/backup/pdf?id=<registrationId>: streams one registration's signed PDF
// to the nightly backup job on the owner's Mac. A private blob cannot be fetched
// by its URL, so the job asks here instead. Same token, rate limit and audit
// trail as /api/backup/export.
import "server-only";
import { backupTokenConfigured, isBackupRequest } from "./backupExport";
import { getRegistrations } from "./db";
import { recordAudit } from "./audit";
import { limitOrReject, type Limit } from "./rateLimit";
import { loadFilledPdf } from "./registrationPdf";

const LIMIT: Limit = { name: "backup-pdf", limit: 3000, windowSeconds: 3600 }; // one call per PDF; wrong guesses count too
const BACKUP_ACTOR = { id: "backup", name: "Nightly backup (owner's Mac)" };
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export async function handleBackupPdf(request: Request) {
  if (!backupTokenConfigured()) return Response.json({ error: "Not found" }, { status: 404 });
  const limited = await limitOrReject(LIMIT, request);
  if (limited) return limited;
  if (!isBackupRequest(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const id = new URL(request.url).searchParams.get("id") ?? "";
  if (!ID.test(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  const reg = (await getRegistrations()).find((r) => r.id === id);
  if (!reg) return Response.json({ error: "Not found" }, { status: 404 });
  const bytes = await loadFilledPdf(reg);
  if (!bytes) return Response.json({ error: "No PDF stored" }, { status: 404 });
  // The trail says that a PDF was read, never what was in it.
  await recordAudit("backup.pdf", `registration ${id}`, BACKUP_ACTOR);
  return new Response(Buffer.from(bytes), { headers: { "Content-Type": "application/pdf", "Cache-Control": "no-store" } });
}
