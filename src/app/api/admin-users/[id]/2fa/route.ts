import { currentAdmin, endUserSessions } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { getAdminUsers } from "@/lib/db";
import { requireOwner } from "@/lib/guard";
import { removeTwoFactor } from "@/lib/twoFactor";

// DELETE — the owner turns off one admin user's second step (lost phone and backup
// codes). Their sessions end too, so whoever holds the account signs in fresh.
export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireOwner();
  if (denied) return denied;
  const { id } = await params;
  const user = (await getAdminUsers()).find((u) => u.id === id);
  if (!user) return Response.json({ error: "Not found" }, { status: 404 });
  await removeTwoFactor(id);
  await endUserSessions(id);
  await recordAudit("2fa.reset", `${user.name} <${user.email}>`, (await currentAdmin())!);
  return Response.json({ ok: true });
}
