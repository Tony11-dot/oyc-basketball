// The request handling of GET /api/backup/export, kept out of the route file so
// tests can hand it a stand-in Redis.
import "server-only";
import { backupTokenConfigured, exportPage, isBackupRequest, validCursor, type ExportClient } from "./backupExport";
import { recordAudit } from "./audit";
import { limitOrReject, type Limit } from "./rateLimit";

const LIMIT: Limit = { name: "backup-export", limit: 300, windowSeconds: 3600 }; // a full copy is a few pages; wrong guesses count too
const BACKUP_ACTOR = { id: "backup", name: "Nightly backup (owner's Mac)" };

export async function handleBackupExport(request: Request, getClient: () => Promise<ExportClient> | null) {
  if (!backupTokenConfigured()) return Response.json({ error: "Not found" }, { status: 404 });
  const limited = await limitOrReject(LIMIT, request);
  if (limited) return limited;
  if (!isBackupRequest(request)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const cursor = new URL(request.url).searchParams.get("cursor");
  if (!validCursor(cursor)) return Response.json({ error: "Bad cursor" }, { status: 400 });
  const pending = getClient();
  if (!pending) return Response.json({ error: "No database" }, { status: 503 });
  const body = exportPage(await pending, cursor ?? "0");
  // The trail says that a page was read, never what was in it.
  await recordAudit("backup.export", `cursor ${cursor ?? "0"}`, BACKUP_ACTOR);
  return new Response(body, { headers: { "Content-Type": "application/x-ndjson", "Cache-Control": "no-store" } });
}
