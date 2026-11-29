import { describe, expect, it } from "vitest";
import { DEFAULT_FEE, FEE_AGOROT, registrationFee, registrationFeeAgorot } from "@/lib/fees";

describe("registration fee", () => {
  it("is 3,530 shekels, charged as 353,000 agorot", () => {
    expect(DEFAULT_FEE).toBe(3530);
    expect(FEE_AGOROT).toBe(353000);
  });

  it("uses the admin's amount when it is a positive number", () => {
    expect(registrationFee(3000)).toBe(3000);
    expect(registrationFeeAgorot(3000)).toBe(300000);
    expect(registrationFeeAgorot(2499.5)).toBe(249950);
  });

  it("falls back to the default when the amount is unset, zero, negative or not a number", () => {
    for (const bad of [undefined, null, 0, -5, Number.NaN]) {
      expect(registrationFee(bad)).toBe(DEFAULT_FEE);
      expect(registrationFeeAgorot(bad)).toBe(FEE_AGOROT);
    }
  });
});
