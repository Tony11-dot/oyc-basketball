import { recordAudit } from "@/lib/audit";
import { updatePlayers, updateTeams } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { localizedWith, playerLabel } from "@/lib/api";
import type { Player } from "@/lib/types";
import { bumped, isStale, staleResponse } from "@/lib/version";

// PATCH — update a player (admin only).
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  let updated: Player | undefined;
  let changed = false;
  let stale = false;
  await updatePlayers((list) =>
    list.map((p) => {
      if (p.id !== id) return p;
      if (isStale(p, body.version)) return ((stale = true), p);
      updated = {
        ...p,
        name: localizedWith(body.name, p.name),
        number: typeof body.number === "string" ? body.number : p.number,
        phone: typeof body.phone === "string" ? body.phone.trim() : p.phone,
        fatherPhone: typeof body.fatherPhone === "string" ? body.fatherPhone.trim() : p.fatherPhone,
        motherPhone: typeof body.motherPhone === "string" ? body.motherPhone.trim() : p.motherPhone,
        image: typeof body.image === "string" ? body.image : p.image,
        imagePosition: typeof body.imagePosition === "string" ? body.imagePosition : p.imagePosition,
        aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : p.aspectRatio,
        birthDate: typeof body.birthDate === "string" ? body.birthDate : p.birthDate,
        feeAmount: typeof body.feeAmount === "number" ? body.feeAmount : p.feeAmount,
        paidAmount: typeof body.paidAmount === "number" ? body.paidAmount : p.paidAmount,
      };
      changed = JSON.stringify(p) !== JSON.stringify(updated);
      return (updated = changed ? bumped(updated) : p);
    }),
  );

  if (stale) return staleResponse();
  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  if (changed) await recordAudit("player.update", playerLabel(updated as Player));
  return Response.json({ player: updated });
}

// DELETE — remove a player from the roster, and detach them from every team.
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  let removed: Player | undefined;
  await updatePlayers((list) => {
    removed = list.find((p) => p.id === id);
    return list.filter((p) => p.id !== id);
  });
  await updateTeams((list) => list.map((t) => ({ ...t, playerIds: t.playerIds.filter((pid) => pid !== id) })));
  if (!removed) return Response.json({ error: "Not found" }, { status: 404 });
  await recordAudit("player.delete", playerLabel(removed));
  return Response.json({ ok: true });
}
