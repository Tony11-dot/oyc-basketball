// Server-only payment abstraction. Provider-agnostic on purpose: the club hasn't
// picked a gateway yet, so this exposes one `createCheckout()` call that the rest
// of the app uses, and the provider is selected at runtime via env vars.
//
// To go live: choose a provider, add its keys to the environment, and fill in the
// matching branch below. Nothing else in the app needs to change.
//
//   PAYMENT_PROVIDER = "stripe" | "tranzila" | "cardcom" | "payplus" | ""(off)
//
// We never collect or store raw card numbers ourselves (PCI scope) — each branch
// returns a hosted/redirect URL where the customer enters their card securely.
import "server-only";
import { CURRENCY } from "./registrationFields";
import { FEE_AGOROT, registrationFeeAgorot } from "./fees";
import { getContent } from "./db";

export const PAYMENT_PROVIDER = process.env.PAYMENT_PROVIDER ?? "";
export const PAYMENTS_ENABLED = PAYMENT_PROVIDER !== "";
export { CURRENCY };

export interface CheckoutRequest {
  registrationId: string;
  /** Amount in agorot. Defaults to the full annual fee. */
  amount?: number;
  customerName?: string;
  customerEmail?: string;
  /** Kept in the session metadata so the webhook can recreate a registration that is gone. */
  payer?: PayerDetails;
  /** Where the gateway should send the customer back to. */
  returnUrl: string;
}

export interface CheckoutResult {
  /** Hosted payment page to redirect the customer to. */
  url: string;
  /** Provider's reference for this payment attempt. */
  ref: string;
}

/** What the club needs to find a family again if a paid registration never got saved.
 * Held at Stripe (in the payment's metadata) from the moment the card is charged. */
export interface PayerDetails {
  playerName?: string;
  guardianName?: string;
  phone?: string;
  email?: string;
}

const META_MAX = 200; // Stripe allows 500 per value; the form's own limits are smaller anyway
const clean = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, META_MAX) : "");

/** Metadata keys are ours alone: `oyc_payer` marks a payment started from the registration form. */
export function payerToMetadata(p: PayerDetails): Record<string, string> {
  const out: Record<string, string> = { oyc_payer: "1" };
  for (const [k, v] of Object.entries({ oyc_player: p.playerName, oyc_guardian: p.guardianName, oyc_phone: p.phone, oyc_email: p.email })) {
    if (clean(v)) out[k] = clean(v);
  }
  return out;
}

/** The payer details in a payment's metadata, or null for a payment the form did not start. */
export function payerFromMetadata(m: Record<string, string> | null | undefined): PayerDetails | null {
  if (!m || m.oyc_payer !== "1") return null;
  return { playerName: m.oyc_player, guardianName: m.oyc_guardian, phone: m.oyc_phone, email: m.oyc_email };
}

class PaymentNotConfiguredError extends Error {
  constructor() {
    super("Payment provider is not configured (set PAYMENT_PROVIDER and its keys).");
    this.name = "PaymentNotConfiguredError";
  }
}
export { PaymentNotConfiguredError };

/**
 * Create a Stripe PaymentIntent for the embedded Payment Element flow and return
 * its client secret. The Element collects the card directly on our site (in a
 * Stripe-hosted iframe), so the member enters their card only once.
 */
export async function createPaymentIntent(
  amount: number = FEE_AGOROT,
  customerEmail?: string,
  payer: PayerDetails = {},
): Promise<{ clientSecret: string; id: string }> {
  if (PAYMENT_PROVIDER !== "stripe") throw new PaymentNotConfiguredError();
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new PaymentNotConfiguredError();
  const Stripe = (await import("stripe")).default;
  const stripe = new Stripe(key, { timeout: 12_000, maxNetworkRetries: 1 });
  const intent = await stripe.paymentIntents.create({
    amount,
    currency: CURRENCY.toLowerCase(),
    automatic_payment_methods: { enabled: true },
    description: "OBA Nazareth registration fee",
    receipt_email: customerEmail,
    // So that a payment whose registration never got saved (tab closed after the
    // charge) can still be turned into a registration by the webhook.
    metadata: payerToMetadata({ ...payer, email: payer.email ?? customerEmail }),
  });
  if (!intent.client_secret) throw new Error("Stripe returned no client secret");
  return { clientSecret: intent.client_secret, id: intent.id };
}

/** Verify a PaymentIntent actually succeeded for the expected fee — used when a
 * card registration is saved, so we only mark it paid on a real payment. */
export async function verifyPaymentIntent(id: string): Promise<{ paid: boolean }> {
  if (PAYMENT_PROVIDER !== "stripe") return { paid: false };
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return { paid: false };
  try {
    const Stripe = (await import("stripe")).default;
    const stripe = new Stripe(key, { timeout: 12_000, maxNetworkRetries: 1 });
    const intent = await stripe.paymentIntents.retrieve(id);
    // Expected fee comes from the admin-set amount (falls back to the default).
    const expected = registrationFeeAgorot((await getContent()).register?.feeAmount);
    const paid =
      intent.status === "succeeded" &&
      intent.amount >= expected &&
      intent.currency === CURRENCY.toLowerCase();
    return { paid };
  } catch (e) {
    console.error("[payments] verifyPaymentIntent failed:", e);
    return { paid: false };
  }
}

/**
 * Create a hosted-checkout session and return its URL. Throws
 * PaymentNotConfiguredError until a provider + keys are wired up.
 */
export async function createCheckout(req: CheckoutRequest): Promise<CheckoutResult> {
  // Amount the chosen provider should charge (full annual fee unless overridden).
  const amount = req.amount ?? FEE_AGOROT;
  void amount; // used by each provider branch once wired up

  switch (PAYMENT_PROVIDER) {
    case "stripe": {
      const key = process.env.STRIPE_SECRET_KEY;
      if (!key) throw new PaymentNotConfiguredError();
      const Stripe = (await import("stripe")).default;
      const stripe = new Stripe(key, { timeout: 12_000, maxNetworkRetries: 1 });
      const sep = req.returnUrl.includes("?") ? "&" : "?";
      const session = await stripe.checkout.sessions.create({
        mode: "payment",
        line_items: [
          {
            price_data: {
              currency: CURRENCY.toLowerCase(),
              product_data: { name: "OBA Nazareth registration fee" },
              unit_amount: amount,
            },
            quantity: 1,
          },
        ],
        customer_email: req.customerEmail,
        success_url: `${req.returnUrl}${sep}paid=1&reg=${req.registrationId}`,
        cancel_url: `${req.returnUrl}${sep}paid=0`,
        metadata: { registrationId: req.registrationId, ...payerToMetadata(req.payer ?? {}) },
      });
      if (!session.url) throw new Error("Stripe returned no checkout URL");
      return { url: session.url, ref: session.id };
    }
    // Israeli gateways (Tranzila / Cardcom / PayPlus) follow the same shape:
    // build a hosted-page request with the amount + return URL, then return the
    // redirect URL + a transaction reference. Fill in when chosen.
    case "tranzila":
    case "cardcom":
    case "payplus":
      throw new PaymentNotConfiguredError();
    default:
      throw new PaymentNotConfiguredError();
  }
}
