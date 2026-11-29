// The registration fee, in one place. The admin can change the amount in
// Content → Register; until they do (or if they enter something unusable) the
// club's standard fee applies. Used by the admin payment UI, the team report
// PDF and the card payment (server and browser) so they always agree.

/** Default registration fee in whole shekels (₪). */
export const DEFAULT_FEE = 3530;

/** The same fee in agorot, the unit Stripe charges in. */
export const FEE_AGOROT = DEFAULT_FEE * 100;

/** The fee in ₪ for an admin-set `register.feeAmount` (unset, zero or negative → the default). */
export function registrationFee(feeAmount: number | null | undefined): number {
  return feeAmount && feeAmount > 0 ? feeAmount : DEFAULT_FEE;
}

/** The fee in agorot for an admin-set `register.feeAmount`. */
export function registrationFeeAgorot(feeAmount: number | null | undefined): number {
  return Math.round(registrationFee(feeAmount) * 100);
}
