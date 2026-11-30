import { currentAdmin, endUserSessions } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { updateAdminUsers } from "@/lib/db";
import { requireOwner } from "@/lib/guard";
import type { AdminUser } from "@/lib/types";

// DELETE — remove an admin user (owner only). Their sessions end at once.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireOwner();
  if (denied) return denied;
  const { id } = await params;
  let removed: AdminUser | undefined;
  await updateAdminUsers((list) => {
    removed = list.find((u) => u.id === id);
    return list.filter((u) => u.id !== id);
  });
  if (!removed) return Response.json({ error: "Not found" }, { status: 404 });
  await endUserSessions(id);
  await recordAudit("admin.remove", `${removed.name} <${removed.email}>`, (await currentAdmin())!);
  return Response.json({ ok: true });
}
