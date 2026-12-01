import { randomUUID } from "crypto";
import { getPlayers, updatePlayers } from "@/lib/db";
import { recordAudit } from "@/lib/audit";
import { isAuthed } from "@/lib/auth";
import { requireAdmin } from "@/lib/guard";
import { localized } from "@/lib/api";
import { publicPlayer, type Player } from "@/lib/types";
import { playerLabel } from "@/lib/api";
import { bumped, isStale, staleResponse } from "@/lib/version";

// GET — list all players in the shared roster. Visitors only get the public
// fields (name, number, photo); contact details, birth dates and fees are for
// the admin.
export async function GET() {
  const players = await getPlayers();
  return Response.json({ players: (await isAuthed()) ? players : players.map(publicPlayer) });
}

// POST — create or update ("upsert") a player (admin only). Accepts an optional
// client-generated id so autosave can retry safely without ids ever changing;
// posting the same id twice updates instead of duplicating.
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : randomUUID();
  const player: Player = {
    id,
    name: localized(body.name),
    number: typeof body.number === "string" ? body.number : undefined,
    phone: typeof body.phone === "string" ? body.phone.trim() : undefined,
    fatherPhone: typeof body.fatherPhone === "string" ? body.fatherPhone.trim() : undefined,
    motherPhone: typeof body.motherPhone === "string" ? body.motherPhone.trim() : undefined,
    image: typeof body.image === "string" ? body.image : "",
    imagePosition: typeof body.imagePosition === "string" ? body.imagePosition : undefined,
    aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : undefined,
    birthDate: typeof body.birthDate === "string" ? body.birthDate : undefined,
    feeAmount: typeof body.feeAmount === "number" ? body.feeAmount : undefined,
    paidAmount: typeof body.paidAmount === "number" ? body.paidAmount : undefined,
  };

  let existed = false;
  let changed = true;
  let stale = false;
  let saved = player;
  await updatePlayers((list) => {
    const i = list.findIndex((p) => p.id === id);
    if (i >= 0) {
      existed = true;
      if (isStale(list[i], body.version)) return ((stale = true), list);
      // The admin form autosaves; an unchanged save is not worth a line in the trail
      // (or a new version).
      changed = JSON.stringify({ ...list[i], version: undefined }) !== JSON.stringify(player);
      if (!changed) return ((saved = list[i]), list);
      const next = [...list];
      next[i] = saved = bumped({ ...player, version: list[i].version });
      return next;
    }
    saved = bumped(player);
    return [...list, saved];
  });
  if (stale) return staleResponse();
  if (changed) await recordAudit(existed ? "player.update" : "player.create", playerLabel(saved));
  return Response.json({ player: saved }, { status: existed ? 200 : 201 });
}
