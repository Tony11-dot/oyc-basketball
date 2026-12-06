import { findCoachByIdNumber, setCoachSession } from "@/lib/coachAuth";
import { LIMITS, clientIp, hashedKey, isLockedOut, limitOrReject, recordFailure, tooManyRequests } from "@/lib/rateLimit";

// POST — sign a coach in with their ID number. An ID number is short and guessable
// and opens children's phone numbers, so guessing is limited three ways:
//   - every try per address (LIMITS.coachLogin),
//   - wrong tries per address, tighter (LIMITS.coachLoginFailedIp),
//   - wrong tries per typed ID number from ANY address (LIMITS.coachAccount), keyed by a hash.
// The ID counter counts every wrong ID, existing or not, and the lock is checked before
// the lookup, so the "too many tries" answer never says whether an ID exists.
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.coachLogin, request);
  if (limited) return limited;

  let body: { idNumber?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const idNumber = String(body.idNumber ?? "").trim();
  const ipKey = clientIp(request);
  const idKey = hashedKey(idNumber);
  for (const [limit, key] of [[LIMITS.coachLoginFailedIp, ipKey], [LIMITS.coachAccount, idKey]] as const) {
    const state = await isLockedOut(limit, key);
    if (!state.ok) return tooManyRequests(state.retryAfter);
  }

  const coach = await findCoachByIdNumber(idNumber);
  if (!coach) {
    await recordFailure(LIMITS.coachLoginFailedIp, ipKey);
    await recordFailure(LIMITS.coachAccount, idKey);
    console.warn(`[auth] failed coach login from ${clientIp(request)}`);
    return Response.json({ error: "Unknown coach" }, { status: 401 });
  }

  if (!(await setCoachSession(coach.id))) {
    console.error("[auth] ADMIN_TOKEN is not set — coach sign-in is closed");
    return Response.json({ error: "Sign-in is not configured" }, { status: 503 });
  }
  return Response.json({ ok: true, coach: { id: coach.id, name: coach.name } });
}
