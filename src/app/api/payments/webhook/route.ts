import { recordAudit, STRIPE_ACTOR } from "@/lib/audit";
import { getContent } from "@/lib/db";
import { recordPaidPayment } from "@/lib/paymentRecovery";
import { registrationFeeAgorot } from "@/lib/fees";
import { CURRENCY } from "@/lib/registrationFields";
import { PAYMENT_PROVIDER, payerFromMetadata } from "@/lib/payments";

// Stripe webhook — marks a registration paid once its payment has arrived, and
// creates the registration when a paid card payment never got saved by the form.
// Configure the endpoint URL ( /api/payments/webhook ) in the Stripe dashboard
// with the events checkout.session.completed, checkout.session.async_payment_succeeded
// and payment_intent.succeeded, and put its signing secret in STRIPE_WEBHOOK_SECRET.
export async function POST(request: Request) {
  if (PAYMENT_PROVIDER !== "stripe") {
    return Response.json({ error: "not_stripe" }, { status: 501 });
  }
  const key = process.env.STRIPE_SECRET_KEY;
  const whSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!key || !whSecret) {
    return Response.json({ error: "not_configured" }, { status: 501 });
  }

  const sig = request.headers.get("stripe-signature");
  if (!sig) return Response.json({ error: "missing signature" }, { status: 400 });

  const raw = await request.text();
  const Stripe = (await import("stripe")).default;
  const stripe = new Stripe(key);

  let event: import("stripe").Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(raw, sig, whSecret);
  } catch (e) {
    console.error("[payments] webhook signature verification failed:", e);
    return Response.json({ error: "bad signature" }, { status: 400 });
  }

  const expected = registrationFeeAgorot((await getContent()).register?.feeAmount);
  const currency = CURRENCY.toLowerCase();

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    const session = event.data.object as import("stripe").Stripe.Checkout.Session;
    // Only money that has really arrived, in full, marks a registration paid: a
    // session that was completed but not yet paid, or paid for a smaller amount,
    // leaves it unpaid for the club to look at.
    const paidInFull = session.payment_status === "paid" && (session.amount_total ?? 0) >= expected && session.currency === currency;
    const regId = session.metadata?.registrationId;
    if (regId && paidInFull) {
      // The registration normally exists (hosted checkout starts from a saved one); if
      // it has since gone, the payer details in the metadata bring it back.
      const done = await recordPaidPayment({ ref: session.id, registrationId: regId, payer: payerFromMetadata(session.metadata) });
      if (done !== "already") await recordAudit("payment.paid", `checkout ${session.id} (${done})`, STRIPE_ACTOR);
    }
  }

  // The embedded card form: the charge succeeded, but the browser may never have
  // saved the registration (tab closed in between). Make sure one exists and is paid.
  if (event.type === "payment_intent.succeeded") {
    const intent = event.data.object as import("stripe").Stripe.PaymentIntent;
    const payer = payerFromMetadata(intent.metadata); // null for payments the form did not start
    const paidInFull = intent.status === "succeeded" && (intent.amount_received ?? intent.amount) >= expected && intent.currency === currency;
    if (payer && paidInFull) {
      const done = await recordPaidPayment({ ref: intent.id, payer });
      if (done !== "already") await recordAudit("payment.paid", `card ${intent.id} ${payer.playerName ?? ""} (${done})`, STRIPE_ACTOR);
    }
  }

  return Response.json({ received: true });
}
