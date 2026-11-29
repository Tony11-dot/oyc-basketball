import { checkPassword, startAdminSession } from "@/lib/auth";
import { LIMITS, clientIp, limitOrReject } from "@/lib/rateLimit";

// POST — exchange a password for an admin session cookie. Limited per visitor
// so the password cannot be guessed at speed; failures are logged (no password).
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.adminLogin, request);
  if (limited) return limited;

  let body: { password?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!(await checkPassword(String(body.password ?? "")))) {
    console.warn(`[auth] failed admin login from ${clientIp(request)}`);
    return Response.json({ error: "Incorrect password" }, { status: 401 });
  }

  if (!(await startAdminSession())) {
    console.error("[auth] ADMIN_TOKEN is not set — admin sign-in is closed");
    return Response.json({ error: "Sign-in is not configured" }, { status: 503 });
  }
  return Response.json({ ok: true });
}
