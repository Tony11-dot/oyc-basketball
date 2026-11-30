import { recordAudit } from "@/lib/audit";
import { updateRegistrations } from "@/lib/db";
import { deleteStoredPdf } from "@/lib/registrationPdf";
import { requireAdmin } from "@/lib/guard";
import type { Registration, RegistrationStatus } from "@/lib/types";

const STATUSES: RegistrationStatus[] = ["new", "signed", "archived"];

// PATCH — update a registration's status (admin only).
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

  const status = STATUSES.includes(body.status as RegistrationStatus)
    ? (body.status as RegistrationStatus)
    : undefined;

  let updated: Registration | undefined;
  await updateRegistrations((list) =>
    list.map((r) => {
      if (r.id !== id) return r;
      updated = {
        ...r,
        status: status ?? r.status,
        signedAt: status === "signed" ? (r.signedAt ?? new Date().toISOString()) : r.signedAt,
      };
      return updated;
    }),
  );

  if (!updated) return Response.json({ error: "Not found" }, { status: 404 });
  const done = updated as Registration;
  await recordAudit("registration.update", `${done.playerName} → ${done.status}`);
  return Response.json({ registration: updated });
}

// DELETE — remove a registration (admin only).
export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  let removed: Registration | undefined;
  await updateRegistrations((list) => {
    removed = list.find((r) => r.id === id);
    return list.filter((r) => r.id !== id);
  });
  if (!removed) return Response.json({ error: "Not found" }, { status: 404 });
  // The filled PDF holds the child's ID number, address and signature: it goes
  // with the registration instead of being left behind in storage.
  await deleteStoredPdf(removed);
  await recordAudit("registration.delete", removed.playerName);
  return Response.json({ ok: true });
}
