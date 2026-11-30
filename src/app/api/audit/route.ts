import { getAudit } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";

// GET — the audit trail, newest first (any admin).
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  return Response.json({ entries: await getAudit() });
}
