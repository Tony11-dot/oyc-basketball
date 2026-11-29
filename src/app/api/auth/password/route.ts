import { checkPassword, setPassword, startAdminSession } from "@/lib/auth";
import { requireAdmin } from "@/lib/guard";
import { MIN_ADMIN_PASSWORD } from "@/lib/validation";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";

// POST — change the admin password. Requires an active admin session and the
// current password. Body: { current: string, next: string }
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

  if (next.length < MIN_ADMIN_PASSWORD) {
    return Response.json({ error: "too_short" }, { status: 422 });
  }
  if (!(await checkPassword(current))) {
    return Response.json({ error: "wrong_current" }, { status: 403 });
  }

  await setPassword(next);
  // The change signs every older session out, this one included: start a new one.
  await startAdminSession();
  return Response.json({ ok: true });
}
