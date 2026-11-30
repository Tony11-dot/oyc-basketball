import { checkPassword, checkUserLogin, startAdminSession, startUserSession } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { LIMITS, clientIp, limitOrReject } from "@/lib/rateLimit";

// POST — exchange a password for an admin session cookie. Limited per visitor
// so the password cannot be guessed at speed; failures are logged (no password).
//   { password }          the owner (the ADMIN_PASSWORD login, unchanged)
//   { email, password }   an admin user added by the owner
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.adminLogin, request);
  if (limited) return limited;

  let body: { email?: string; password?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const password = String(body.password ?? "");
  const email = typeof body.email === "string" ? body.email.trim() : "";

  let started: boolean;
  let who: { id: string; name: string };
  if (email) {
    const user = await checkUserLogin(email, password);
    if (!user) return refused(request);
    who = { id: user.id, name: user.name };
    started = await startUserSession(user);
  } else {
    if (!(await checkPassword(password))) return refused(request);
    who = { id: "owner", name: "Owner" };
    started = await startAdminSession();
  }

  if (!started) {
    console.error("[auth] ADMIN_TOKEN is not set — admin sign-in is closed");
    return Response.json({ error: "Sign-in is not configured" }, { status: 503 });
  }
  await recordAudit("login", "sign-in", who);
  return Response.json({ ok: true });
}

function refused(request: Request) {
  console.warn(`[auth] failed admin login from ${clientIp(request)}`);
  return Response.json({ error: "Incorrect password" }, { status: 401 });
}
