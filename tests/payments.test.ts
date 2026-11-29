import { beforeEach, describe, expect, it, vi } from "vitest";

// Stripe is faked: the intent it returns is whatever the test sets.
let intent: Record<string, unknown> = {};
vi.mock("stripe", () => ({
  default: class {
    paymentIntents = { retrieve: async () => intent };
  },
}));

async function load(env: Record<string, string> = {}) {
  vi.resetModules();
  Object.assign(process.env, { PAYMENT_PROVIDER: "stripe", STRIPE_SECRET_KEY: "sk_test_fake", ...env });
  return import("@/lib/payments");
}

beforeEach(() => {
  delete process.env.PAYMENT_PROVIDER;
  delete process.env.STRIPE_SECRET_KEY;
  intent = { status: "succeeded", amount: 353000, currency: "ils" };
});

describe("verifyPaymentIntent", () => {
  it("counts a succeeded payment of the full fee as paid", async () => {
    const { verifyPaymentIntent } = await load();
    expect(await verifyPaymentIntent("pi_1")).toEqual({ paid: true });
  });

  it("does not count a payment that has not succeeded", async () => {
    intent = { ...intent, status: "requires_payment_method" };
    const { verifyPaymentIntent } = await load();
    expect(await verifyPaymentIntent("pi_1")).toEqual({ paid: false });
  });

  it("does not count a payment below the fee or in another currency", async () => {
    const { verifyPaymentIntent } = await load();
    intent = { status: "succeeded", amount: 100, currency: "ils" };
    expect((await verifyPaymentIntent("pi_1")).paid).toBe(false);
    intent = { status: "succeeded", amount: 353000, currency: "usd" };
    expect((await verifyPaymentIntent("pi_1")).paid).toBe(false);
  });

  it("is never paid when payments are off or the key is missing", async () => {
    const off = await load({ PAYMENT_PROVIDER: "" });
    expect((await off.verifyPaymentIntent("pi_1")).paid).toBe(false);
    delete process.env.STRIPE_SECRET_KEY;
    const noKey = await load({ STRIPE_SECRET_KEY: "" });
    expect((await noKey.verifyPaymentIntent("pi_1")).paid).toBe(false);
  });

  it("uses the amount the admin set in Content → Register", async () => {
    const { verifyPaymentIntent } = await load();
    const { updateContent } = await import("@/lib/db");
    await updateContent((c) => ({ ...c, register: { ...c.register!, feeAmount: 3000 } }));
    intent = { status: "succeeded", amount: 300000, currency: "ils" };
    expect((await verifyPaymentIntent("pi_1")).paid).toBe(true);
    intent = { status: "succeeded", amount: 299999, currency: "ils" };
    expect((await verifyPaymentIntent("pi_1")).paid).toBe(false);
    await updateContent((c) => ({ ...c, register: { ...c.register!, feeAmount: undefined } }));
  });
});
