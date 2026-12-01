import { updateCoaches, updateTeams } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { localizedWith } from "@/lib/api";
import type { Coach } from "@/lib/types";
import { bumped, isStale, staleResponse } from "@/lib/version";

// PATCH — update a coach (admin only).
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

  let updated: Coach | undefined;
  let stale = false;
  await updateCoaches((list) =>
    list.map((c) => {
      if (c.id !== id) return c;
      if (isStale(c, body.version)) return ((stale = true), c);
      updated = {
        ...c,
        name: localizedWith(body.name, c.name),
        idNumber: typeof body.idNumber === "string" ? body.idNumber.trim() : c.idNumber,
        phone: typeof body.phone === "string" ? body.phone.trim() : c.phone,
        image: typeof body.image === "string" ? body.image : c.image,
        imagePosition: typeof body.imagePosition === "string" ? body.imagePosition : c.imagePosition,
        aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : c.aspectRatio,
      };
      return (updated = JSON.stringify(c) !== JSON.stringify(updated) ? bumped(updated) : c);
    }),
  );

  if (stale) return staleResponse();
  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ coach: updated });
}

// DELETE — remove a coach from the pool, and detach them from every team.
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  let found = false;
  await updateCoaches((list) => {
    const next = list.filter((c) => c.id !== id);
    found = next.length !== list.length;
    return next;
  });
  await updateTeams((list) => list.map((t) => ({ ...t, coachIds: (t.coachIds ?? []).filter((cid) => cid !== id) })));
  if (!found) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ ok: true });
}
