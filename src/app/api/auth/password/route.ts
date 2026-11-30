import { checkPassword, checkUserLogin, currentAdmin, endUserSessions, newPasswordHash, setPassword, startAdminSession, startUserSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { getAdminUsers, updateAdminUsers } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { MIN_ADMIN_PASSWORD } from "@/lib/validation";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";

// POST — change the signed-in admin's OWN password. Requires an active admin
// session and the current password. Body: { current: string, next: string }
// The owner changes the owner password; an admin user changes theirs. Either way
// every older session of that person ends and this browser is signed in again.
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const limited = await limitOrReject(LIMITS.passwordChange, request);
  if (limited) return limited;

  let body: { current?: string; next?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const current = String(body.current ?? "");
  const next = String(body.next ?? "");
  const me = (await currentAdmin())!;

  if (next.length < MIN_ADMIN_PASSWORD) {
    return Response.json({ error: "too_short" }, { status: 422 });
  }

  if (me.isOwner) {
    if (!(await checkPassword(current))) return Response.json({ error: "wrong_current" }, { status: 403 });
    await setPassword(next);
    await startAdminSession();
  } else {
    const user = (await getAdminUsers()).find((u) => u.id === me.id);
    if (!user || !(await checkUserLogin(user.email, current))) return Response.json({ error: "wrong_current" }, { status: 403 });
    const fresh = newPasswordHash(next);
    await updateAdminUsers((list) => list.map((u) => (u.id === me.id ? { ...u, ...fresh } : u)));
    await endUserSessions(me.id);
    await startUserSession(user);
  }
  await recordAudit("password.change", me.name, me);
  return Response.json({ ok: true });
}
