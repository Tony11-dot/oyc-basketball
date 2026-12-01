import { checkPassword, checkUserLogin, currentAdmin } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { getAdminUsers } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { LIMITS, checkAccountLimit, tooManyRequests } from "@/lib/rateLimit";
import { beginEnrolment, checkSecondStep, confirmEnrolment, removeTwoFactor, twoFactorStatus } from "@/lib/twoFactor";

// The signed-in admin's own second sign-in step.

// GET — is it available, is it on, how many backup codes are left.
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  return Response.json(await twoFactorStatus((await currentAdmin())!.id));
}

// POST — { action: "begin" }                      start: returns the secret to add to the app
//        { action: "confirm", code }              finish with the first code: returns the backup codes (shown once)
//        { action: "disable", password, code }    turn it off (needs the password and a current code)
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const me = (await currentAdmin())!;

  let body: { action?: string; code?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const code = typeof body.code === "string" ? body.code : "";

  if (body.action === "begin") {
    const result = await beginEnrolment(me.id, me.isOwner ? "owner" : me.name);
    if (!result.ok) return Response.json({ error: result.reason }, { status: result.reason === "unavailable" ? 503 : 409 });
    return Response.json({ secret: result.secret, uri: result.uri });
  }

  // Both remaining actions are guessing doors for a code, so they share the sign-in's per-account limit.
  const limited = await checkAccountLimit(LIMITS.secondStep, me.id);
  if (!limited.ok) return tooManyRequests(limited.retryAfter);

  if (body.action === "confirm") {
    const result = await confirmEnrolment(me.id, code);
    if (!result.ok) return Response.json({ error: result.reason }, { status: result.reason === "wrong" ? 403 : 409 });
    await recordAudit("2fa.enable", me.name, me);
    return Response.json({ backupCodes: result.backupCodes });
  }

  if (body.action === "disable") {
    const password = typeof body.password === "string" ? body.password : "";
    const user = me.isOwner ? null : (await getAdminUsers()).find((u) => u.id === me.id);
    const passwordOk = me.isOwner ? await checkPassword(password) : !!user && !!(await checkUserLogin(user.email, password));
    if (!passwordOk || !(await checkSecondStep(me.id, code))) return Response.json({ error: "wrong" }, { status: 403 });
    await removeTwoFactor(me.id);
    await recordAudit("2fa.disable", me.name, me);
    return Response.json({ ok: true });
  }

  return Response.json({ error: "Unknown action" }, { status: 400 });
}
