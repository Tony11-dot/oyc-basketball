// A paid registration must never be lost. The card form charges first and saves the
// registration second, so a closed tab (or a failed save) can leave money taken and
// no registration. Stripe's webhook is the second witness: it arrives whether or not
// the browser did, and carries the payer's basics in the payment's metadata.
//
// This turns a confirmed payment into a registration record, or marks the one that
// exists as paid. It runs inside the registrations lock, so it can't race the form's
// own save: whichever comes second finds the first one's record.
import "server-only";
import { randomUUID } from "crypto";
import { updateRegistrations } from "./db";
import type { PayerDetails } from "./payments";
import type { Registration } from "./types";

const CARD = "بطاقة اعتماد"; // same label the form stores for "credit card"

export type RecordResult = "marked" | "created" | "already";

/** Record a payment that has really arrived in full.
 *  - `ref`: the provider's id for it (a PaymentIntent or Checkout Session id).
 *  - `registrationId`: the registration it was started for, when known (hosted checkout).
 *  - `payer`: the payer's basics, used only if there is no registration to mark. */
export async function recordPaidPayment(args: {
  ref: string;
  registrationId?: string;
  /** The PaymentIntent behind a Checkout Session, kept so a later refund can find the registration. */
  paymentIntent?: string;
  payer: PayerDetails | null;
}): Promise<RecordResult> {
  const { ref, registrationId, payer, paymentIntent } = args;
  let result: RecordResult = "already";

  await updateRegistrations((list) => {
    // Already saved by the form (it carries the payment id), or already marked.
    // A replayed payment event must never turn a refunded registration back into "paid".
    const saved = list.find((r) => r.paymentRef === ref && (r.paymentStatus === "paid" || r.paymentStatus === "refunded" || r.paymentStatus === "partially_refunded"));
    if (saved) {
      if (paymentIntent && !saved.paymentIntentRef) return list.map((r) => (r === saved ? { ...r, paymentIntentRef: paymentIntent } : r));
      return list;
    }

    const target = list.find((r) => (registrationId ? r.id === registrationId : r.paymentRef === ref));
    if (target) {
      result = "marked";
      return list.map((r) => (r === target ? { ...r, paymentStatus: "paid", paymentRef: ref, paymentIntentRef: paymentIntent ?? r.paymentIntentRef, refundedAmount: undefined } : r));
    }

    // Nothing to mark and nothing known about the family: leave it to the club's
    // reconciliation (the payment is still in the Stripe dashboard).
    if (!payer) return list;

    result = "created";
    const recovered: Registration = {
      id: registrationId ?? randomUUID(),
      createdAt: new Date().toISOString(),
      status: "new",
      playerName: payer.playerName || "(name not saved)",
      idNumber: "",
      birthDate: "",
      email: payer.email ?? "",
      guardianName: payer.guardianName ?? "",
      phoneFather: payer.phone || undefined,
      paymentMethod: CARD,
      paymentStatus: "paid",
      paymentRef: ref,
      paymentIntentRef: paymentIntent,
      recoveredFromPayment: true,
    };
    return [recovered, ...list];
  });
  return result;
}

export type RefundResult = "marked" | "restored" | "already" | "unmatched";

/** Reflect a refund of a card payment on its registration. Never deletes anything.
 *  - `refs`: the provider ids the registration may carry (PaymentIntent, Checkout Session).
 *  - `refunded` / `total`: amounts in agorot, refunded so far and originally charged.
 *  - `authoritative`: the figures were just read from the provider, so they may also go *down*
 *    (a refund that failed or was cancelled). Plain event payloads only ever raise them, so a
 *    late or replayed older event can't undo a newer state.
 *  Replays are no-ops: the same figures leave the record as it is. */
export async function recordRefund(args: { refs: string[]; refunded: number; total: number; authoritative?: boolean }): Promise<RefundResult> {
  const { refs, refunded, total, authoritative } = args;
  let result: RefundResult = "unmatched";
  await updateRegistrations((list) => {
    const target = list.find((r) => refs.some((x) => x && (r.paymentRef === x || r.paymentIntentRef === x)));
    if (!target) return list;
    const current = target.refundedAmount ?? 0;
    const was = target.paymentStatus;
    if (refunded === current && (refunded > 0 || was === "paid")) { result = "already"; return list; }
    if (refunded < current && !authoritative) { result = "already"; return list; }
    if (refunded <= 0) {
      if (was !== "refunded" && was !== "partially_refunded") { result = "already"; return list; }
      result = "restored";
      return list.map((r) => (r === target ? { ...r, paymentStatus: "paid", refundedAmount: undefined } : r));
    }
    result = "marked";
    const status = refunded >= total ? "refunded" : "partially_refunded";
    return list.map((r) => (r === target ? { ...r, paymentStatus: status, refundedAmount: refunded } : r));
  });
  return result;
}
