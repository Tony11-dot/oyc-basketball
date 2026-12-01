import { randomUUID } from "crypto";
import { getCoaches, updateCoaches } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { localized } from "@/lib/api";
import type { Coach } from "@/lib/types";
import { bumped, isStale, staleResponse } from "@/lib/version";

// GET — list all coaches in the shared pool (admin only: ID numbers double as
// login credentials, so this must not be public).
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  const coaches = await getCoaches();
  return Response.json({ coaches });
}

// POST — create or update ("upsert") a coach (admin only). Accepts an optional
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
  const coach: Coach = {
    id,
    name: localized(body.name),
    idNumber: typeof body.idNumber === "string" ? body.idNumber.trim() : undefined,
    phone: typeof body.phone === "string" ? body.phone.trim() : undefined,
    image: typeof body.image === "string" ? body.image : "",
    imagePosition: typeof body.imagePosition === "string" ? body.imagePosition : undefined,
    aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : undefined,
  };

  let existed = false;
  let stale = false;
  let saved = coach;
  await updateCoaches((list) => {
    const i = list.findIndex((c) => c.id === id);
    if (i >= 0) {
      existed = true;
      if (isStale(list[i], body.version)) return ((stale = true), list);
      // An unchanged autosave is not a change: same version back.
      if (JSON.stringify({ ...list[i], version: undefined }) === JSON.stringify(coach)) return ((saved = list[i]), list);
      const next = [...list];
      next[i] = saved = bumped({ ...coach, version: list[i].version });
      return next;
    }
    saved = bumped(coach);
    return [...list, saved];
  });
  if (stale) return staleResponse();
  return Response.json({ coach: saved }, { status: existed ? 200 : 201 });
}
