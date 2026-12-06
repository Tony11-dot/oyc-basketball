import { OWNER, checkPassword, checkUserLogin, startAdminSession, startUserSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { LIMITS, checkAccountLimit, clientIp, hashedKey, isLockedOut, limitOrReject, recordFailure, tooManyRequests } from "@/lib/rateLimit";
import { checkSecondStep, consumeOwnerResetCode, isTwoFactorOn, removeTwoFactor } from "@/lib/twoFactor";

// POST — exchange a password for an admin session cookie. Limited per visitor
// so the password cannot be guessed at speed; failures are logged (no password).
//   { password }          the owner (the ADMIN_PASSWORD login, unchanged)
//   { email, password }   an admin user added by the owner
// An account that turned on the second step also sends { code } (an app code or a
// backup code). Without it, a right password is answered 202 { codeRequired } and
// the page asks for the code; no session exists until the code is right.
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.adminLogin, request);
  if (limited) return limited;

  let body: { email?: string; password?: string; code?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const password = String(body.password ?? "");
  const email = typeof body.email === "string" ? body.email.trim() : "";

  const isOwner = !email;
  // Wrong passwords are also counted per account (the owner, or this email), from any address,
  // so spreading a guessing run over many addresses does not get around the per-address limit.
  // Keyed by a hash: no email address sits in the store.
  const accountKey = hashedKey(isOwner ? "owner" : email);
  const locked = await isLockedOut(LIMITS.adminAccount, accountKey);
  if (!locked.ok) return tooManyRequests(locked.retryAfter);
  let who: { id: string; name: string };
  let user: Awaited<ReturnType<typeof checkUserLogin>> = null;
  if (isOwner) {
    if (!(await checkPassword(password))) return refused(request, accountKey);
    who = { id: OWNER, name: "Owner" };
  } else {
    user = await checkUserLogin(email, password);
    if (!user) return refused(request, accountKey);
    who = { id: user.id, name: user.name };
  }

  if (await isTwoFactorOn(who.id)) {
    const code = typeof body.code === "string" ? body.code : "";
    if (!code) return Response.json({ codeRequired: true }, { status: 202 });
    const limited = await checkAccountLimit(LIMITS.secondStep, who.id);
    if (!limited.ok) return tooManyRequests(limited.retryAfter);
    // The owner's reset code stands in for the second step once per value, and turns it off.
    if (isOwner && (await consumeOwnerResetCode(code))) {
      await removeTwoFactor(who.id);
      await recordAudit("2fa.reset", "owner (ADMIN_2FA_RESET_CODE)", who);
    } else if (!(await checkSecondStep(who.id, code))) {
      console.warn(`[auth] failed second step for ${who.id} from ${clientIp(request)}`);
      return Response.json({ error: "Incorrect code" }, { status: 401 });
    }
  }

  const started = user ? await startUserSession(user) : await startAdminSession();
  if (!started) {
    console.error("[auth] ADMIN_TOKEN is not set — admin sign-in is closed");
    return Response.json({ error: "Sign-in is not configured" }, { status: 503 });
  }
  await recordAudit("login", "sign-in", who);
  return Response.json({ ok: true });
}

async function refused(request: Request, accountKey: string) {
  await recordFailure(LIMITS.adminAccount, accountKey);
  console.warn(`[auth] failed admin login from ${clientIp(request)}`);
  return Response.json({ error: "Incorrect password" }, { status: 401 });
}
