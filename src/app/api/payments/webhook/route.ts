import { recordAudit, STRIPE_ACTOR } from "@/lib/audit";
import { getContent } from "@/lib/db";
import { recordPaidPayment, recordRefund } from "@/lib/paymentRecovery";
import { registrationFeeAgorot } from "@/lib/fees";
import { CURRENCY } from "@/lib/registrationFields";
import { PAYMENT_PROVIDER, payerFromMetadata } from "@/lib/payments";

// Stripe webhook — marks a registration paid once its payment has arrived, and
// creates the registration when a paid card payment never got saved by the form.
// Configure the endpoint URL ( /api/payments/webhook ) in the Stripe dashboard
// with the events checkout.session.completed, checkout.session.async_payment_succeeded
// payment_intent.succeeded, charge.refunded, charge.refund.updated, charge.dispute.created
// and charge.dispute.closed, and put its signing secret in STRIPE_WEBHOOK_SECRET.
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
      const pi = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
      const done = await recordPaidPayment({ ref: session.id, registrationId: regId, paymentIntent: pi, payer: payerFromMetadata(session.metadata) });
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

  // A refund (full or partial) must not leave the registration saying "paid". The
  // registration stays, marked refunded, and the audit trail says so. Replays do nothing.
  if (event.type === "charge.refunded" || event.type === "charge.refund.updated") {
    try {
      let charge: import("stripe").Stripe.Charge;
      if (event.type === "charge.refunded") {
        charge = event.data.object as import("stripe").Stripe.Charge;
      } else {
        // A refund changed (it may have failed or been cancelled): ask Stripe for the charge as it is now.
        const refund = event.data.object as import("stripe").Stripe.Refund;
        const chargeId = typeof refund.charge === "string" ? refund.charge : refund.charge?.id;
        if (!chargeId) return Response.json({ received: true });
        charge = await stripe.charges.retrieve(chargeId, undefined, { timeout: 8000, maxNetworkRetries: 1 });
      }
      const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
      const refs = [pi ?? "", charge.id];
      const authoritative = event.type === "charge.refund.updated";
      let done = await recordRefund({ refs, refunded: charge.amount_refunded, total: charge.amount, authoritative });
      if (done === "unmatched" && pi) {
        // Hosted checkout registrations carry the Checkout Session id (older ones lack the payment id).
        const sessions = await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 }, { timeout: 8000, maxNetworkRetries: 1 });
        const sid = sessions.data[0]?.id;
        if (sid) done = await recordRefund({ refs: [sid], refunded: charge.amount_refunded, total: charge.amount, authoritative });
      }
      if (done === "marked" || done === "restored") {
        const what = done === "restored" ? "refund undone" : charge.amount_refunded >= charge.amount ? "refunded in full" : "partly refunded";
        await recordAudit("payment.refunded", `${pi ?? charge.id} ${what} (${charge.amount_refunded}/${charge.amount} agorot)`, STRIPE_ACTOR);
      } else if (done === "unmatched") {
        await recordAudit("payment.refunded", `${pi ?? charge.id}: no registration found for this refund`, STRIPE_ACTOR);
      }
    } catch (e) {
      // Let Stripe retry later rather than lose the refund.
      console.error("[payments] refund handling failed:", e);
      return Response.json({ error: "refund_failed" }, { status: 500 });
    }
  }

  // A dispute (chargeback): the bank takes the money back unless the club wins. While it is open or
  // once lost, the registration is marked like a full refund (the money is gone), and a won dispute
  // puts it back (to whatever real refunds the charge carries). Never deletes anything.
  if (event.type === "charge.dispute.created" || event.type === "charge.dispute.closed") {
    try {
      const dispute = event.data.object as import("stripe").Stripe.Dispute;
      const closed = event.type === "charge.dispute.closed";
      // A closed dispute only changes anything when it was won (money back) or lost (money gone).
      if (closed && dispute.status !== "won" && dispute.status !== "lost") return Response.json({ received: true });
      const won = closed && dispute.status === "won";
      const chargeId = typeof dispute.charge === "string" ? dispute.charge : dispute.charge?.id;
      if (!chargeId) return Response.json({ received: true });
      const charge = await stripe.charges.retrieve(chargeId, undefined, { timeout: 8000, maxNetworkRetries: 1 });
      const pi = typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
      const refs = [pi ?? "", charge.id];
      // Lost or open: the whole charge is out of the club's hands (or at risk). Won: only real refunds remain.
      const lostAmount = Math.max(charge.amount_refunded, Math.min(dispute.amount, charge.amount));
      const refunded = won ? charge.amount_refunded : lostAmount;
      const find = async () => {
        let r = await recordRefund({ refs, refunded, total: charge.amount, authoritative: won });
        if (r === "unmatched" && pi) {
          const sessions = await stripe.checkout.sessions.list({ payment_intent: pi, limit: 1 }, { timeout: 8000, maxNetworkRetries: 1 });
          const sid = sessions.data[0]?.id;
          if (sid) r = await recordRefund({ refs: [sid], refunded, total: charge.amount, authoritative: won });
        }
        return r;
      };
      const done = await find();
      const what = won ? "dispute won" : closed ? "dispute lost" : "dispute opened";
      if (done === "marked" || done === "restored") {
        await recordAudit("payment.disputed", `${pi ?? charge.id} ${what} (${refunded}/${charge.amount} agorot)`, STRIPE_ACTOR);
      } else if (done === "unmatched") {
        await recordAudit("payment.disputed", `${pi ?? charge.id} ${what}: no registration found`, STRIPE_ACTOR);
      }
    } catch (e) {
      console.error("[payments] dispute handling failed:", e);
      return Response.json({ error: "dispute_failed" }, { status: 500 });
    }
  }

  return Response.json({ received: true });
}
