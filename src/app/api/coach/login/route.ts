import { findCoachByIdNumber, setCoachSession } from "@/lib/coachAuth";
import { LIMITS, clientIp, limitOrReject } from "@/lib/rateLimit";

// POST — sign a coach in with their ID number. Limited per visitor: an ID number
// is short and guessable, so unlimited tries would let anyone walk in.
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.coachLogin, request);
  if (limited) return limited;

  let body: { idNumber?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const coach = await findCoachByIdNumber(String(body.idNumber ?? ""));
  if (!coach) {
    console.warn(`[auth] failed coach login from ${clientIp(request)}`);
    return Response.json({ error: "Unknown coach" }, { status: 401 });
  }

  if (!(await setCoachSession(coach.id))) {
    console.error("[auth] ADMIN_TOKEN is not set — coach sign-in is closed");
    return Response.json({ error: "Sign-in is not configured" }, { status: 503 });
  }
  return Response.json({ ok: true, coach: { id: coach.id, name: coach.name } });
}
