import { randomUUID } from "crypto";
import { getTeams, updateTeams } from "@/lib/db";
import { isAuthed } from "@/lib/auth";
import { requireAdmin } from "@/lib/guard";
import { localized, parseMatches, strList } from "@/lib/api";
import type { Team } from "@/lib/types";
import { bumped, isStale, staleResponse } from "@/lib/version";

// GET — list teams. Public callers get enabled ones sorted; an admin passes ?all=1
// to include teams hidden from the site (for anyone else the flag is ignored).
export async function GET(request: Request) {
  const all = new URL(request.url).searchParams.get("all") === "1" && (await isAuthed());
  const teams = (await getTeams()).slice().sort((a, b) => a.order - b.order);
  const visible = all ? teams : teams.filter((t) => t.enabled);
  return Response.json({ teams: visible });
}

// POST — create or update ("upsert") a team (admin only). Accepts an optional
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
  const current = await getTeams();
  const maxOrder = current.reduce((m, t) => Math.max(m, t.order), -1);

  let saved: Team | undefined;
  let existed = false;
  let stale = false;
  await updateTeams((list) => {
    const i = list.findIndex((t) => t.id === id);
    if (i >= 0 && isStale(list[i], body.version)) return ((stale = true), list);
    saved = {
      id,
      name: localized(body.name),
      description: localized(body.description),
      image: typeof body.image === "string" ? body.image : "",
      imagePosition: typeof body.imagePosition === "string" ? body.imagePosition : undefined,
      aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : undefined,
      detailBg: typeof body.detailBg === "string" ? body.detailBg : undefined,
      ibbaLink: typeof body.ibbaLink === "string" ? body.ibbaLink : undefined,
      number: typeof body.number === "string" ? body.number.trim() || undefined : undefined,
      playerIds: strList(body.playerIds),
      coachIds: strList(body.coachIds),
      matches: parseMatches(body.matches),
      paymentsEnabled: body.paymentsEnabled === undefined ? true : Boolean(body.paymentsEnabled),
      enabled: body.enabled === undefined ? true : Boolean(body.enabled),
      order: typeof body.order === "number" ? body.order : i >= 0 ? list[i].order : maxOrder + 1,
      createdAt: i >= 0 ? list[i].createdAt : new Date().toISOString(),
      version: i >= 0 ? list[i].version : undefined,
    };
    saved = bumped(saved);
    if (i >= 0) {
      existed = true;
      const next = [...list];
      next[i] = saved;
      return next;
    }
    return [...list, saved];
  });
  if (stale) return staleResponse();
  return Response.json({ team: saved }, { status: existed ? 200 : 201 });
}
