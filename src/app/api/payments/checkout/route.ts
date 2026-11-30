import { createCheckout, PaymentNotConfiguredError, PAYMENTS_ENABLED } from "@/lib/payments";
import { getContent, getRegistrations } from "@/lib/db";
import { registrationFeeAgorot } from "@/lib/fees";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";

// POST — start a hosted card checkout for a registration. Returns { url } to
// redirect the customer to the gateway. While no provider is configured this
// responds 501 so the front-end can fall back to "pay offline within 7 days".
//
// Nothing about the payment is taken from the caller except which registration:
// the amount is the club's fee, the name and email are the registration's own,
// and a registration that is already paid cannot be paid again.
export async function POST(request: Request) {
  if (!PAYMENTS_ENABLED) {
    return Response.json({ error: "payments_not_configured" }, { status: 501 });
  }
  const limited = await limitOrReject(LIMITS.payment, request);
  if (limited) return limited;

  let body: { registrationId?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (!body.registrationId) {
    return Response.json({ error: "registrationId is required" }, { status: 400 });
  }
  const registration = (await getRegistrations()).find((r) => r.id === body.registrationId);
  if (!registration) return Response.json({ error: "Not found" }, { status: 404 });
  if (registration.paymentStatus === "paid") return Response.json({ error: "already_paid" }, { status: 409 });

  const origin = new URL(request.url).origin;
  try {
    const result = await createCheckout({
      registrationId: registration.id,
      amount: registrationFeeAgorot((await getContent()).register?.feeAmount),
      customerName: registration.playerName,
      customerEmail: registration.email,
      payer: {
        playerName: registration.playerName,
        guardianName: registration.guardianName,
        phone: registration.phoneFather || registration.phoneMother || registration.phonePlayer,
        email: registration.email,
      },
      returnUrl: `${origin}/?section=register`,
    });
    return Response.json(result);
  } catch (e) {
    if (e instanceof PaymentNotConfiguredError) {
      return Response.json({ error: "payments_not_configured" }, { status: 501 });
    }
    console.error("[payments] checkout failed:", e);
    return Response.json({ error: "checkout_failed" }, { status: 502 });
  }
}
