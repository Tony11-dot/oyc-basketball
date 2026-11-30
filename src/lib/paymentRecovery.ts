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
  payer: PayerDetails | null;
}): Promise<RecordResult> {
  const { ref, registrationId, payer } = args;
  let result: RecordResult = "already";

  await updateRegistrations((list) => {
    // Already saved by the form (it carries the payment id), or already marked.
    const saved = list.find((r) => r.paymentRef === ref && r.paymentStatus === "paid");
    if (saved) return list;

    const target = list.find((r) => (registrationId ? r.id === registrationId : r.paymentRef === ref));
    if (target) {
      result = "marked";
      return list.map((r) => (r === target ? { ...r, paymentStatus: "paid", paymentRef: ref } : r));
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
      recoveredFromPayment: true,
    };
    return [recovered, ...list];
  });
  return result;
}
