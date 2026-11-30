import { createPaymentIntent, PaymentNotConfiguredError, PAYMENTS_ENABLED } from "@/lib/payments";
import { registrationFeeAgorot } from "@/lib/fees";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";
import { getContent } from "@/lib/db";

// POST — create a Stripe PaymentIntent for the embedded Payment Element.
// Returns { clientSecret } the front-end uses to confirm the card on our site.
// The amount is taken from the admin-set fee server-side (never trusting the
// client) so it always matches the Payment Element shown on the page.
export async function POST(request: Request) {
  if (!PAYMENTS_ENABLED) {
    return Response.json({ error: "payments_not_configured" }, { status: 501 });
  }
  // Every call creates a PaymentIntent at Stripe, which is exactly what someone
  // testing stolen card numbers needs, so a visitor only gets a few.
  const limited = await limitOrReject(LIMITS.payment, request);
  if (limited) return limited;
  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    /* email is optional */
  }
  try {
    const content = await getContent();
    const amount = registrationFeeAgorot(content.register?.feeAmount);
    const text = (v: unknown) => (typeof v === "string" ? v : undefined);
    const email = text(body.email);
    const { clientSecret } = await createPaymentIntent(amount, email, {
      playerName: text(body.playerName),
      guardianName: text(body.guardianName),
      phone: text(body.phone),
      email,
    });
    return Response.json({ clientSecret });
  } catch (e) {
    if (e instanceof PaymentNotConfiguredError) {
      return Response.json({ error: "payments_not_configured" }, { status: 501 });
    }
    console.error("[payments] intent failed:", e);
    return Response.json({ error: "intent_failed" }, { status: 502 });
  }
}
