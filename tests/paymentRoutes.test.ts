import { beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

// Stripe is faked for creating payments; the real library only signs the test webhooks.
const created: Array<Record<string, unknown>> = [];
vi.mock("stripe", async (orig) => {
  const real = (await orig<typeof import("stripe")>()).default;
  class Fake extends real {
    checkout = { sessions: { create: async (args: Record<string, unknown>) => (created.push(args), { id: "cs_test_1", url: "https://pay.test/x" }) } } as never;
    paymentIntents = { create: async (args: Record<string, unknown>) => (created.push(args), { id: "pi_1", client_secret: "pi_1_secret" }), retrieve: async () => ({}) } as never;
  }
  return { default: Fake };
});

const SECRET = "whsec_test_secret";
async function routes() {
  vi.resetModules();
  Object.assign(process.env, { PAYMENT_PROVIDER: "stripe", STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_WEBHOOK_SECRET: SECRET });
  return {
    checkout: (await import("@/app/api/payments/checkout/route")).POST,
    intent: (await import("@/app/api/payments/intent/route")).POST,
    webhook: (await import("@/app/api/payments/webhook/route")).POST,
    db: await import("@/lib/db"),
  };
}
const json = (ip: string, body: unknown) =>
  new Request("http://localhost/api/payments/x", { method: "POST", headers: { "x-forwarded-for": ip, "Content-Type": "application/json" }, body: JSON.stringify(body) });

function signedEvent(type: string, object: Record<string, unknown>) {
  const payload = JSON.stringify({ id: "evt_1", object: "event", type, data: { object } });
  const header = new Stripe("sk_test_fake").webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return new Request("http://localhost/api/payments/webhook", { method: "POST", headers: { "stripe-signature": header }, body: payload });
}
const reg = (over: object = {}) => ({ id: "r1", createdAt: "", status: "new", playerName: "Kid", email: "kid@example.com", ...over }) as never;

beforeEach(() => {
  created.length = 0;
  delete process.env.PAYMENT_PROVIDER;
});

describe("hosted checkout", () => {
  it("charges the club's fee whatever amount the caller asks for, and uses the registration's own details", async () => {
    const { checkout, db } = await routes();
    await db.updateRegistrations(() => [reg()]);
    const res = await checkout(json("1.0.0.1", { registrationId: "r1", amount: 1, customerEmail: "attacker@example.com" }));
    expect(res.status).toBe(200);
    const line = (created[0].line_items as Array<{ price_data: { unit_amount: number } }>)[0];
    expect(line.price_data.unit_amount).toBe(353000);
    expect(created[0].customer_email).toBe("kid@example.com");
    expect(created[0].metadata).toEqual({ registrationId: "r1" });
  });

  it("only for a registration that exists and is not already paid", async () => {
    const { checkout, db } = await routes();
    await db.updateRegistrations(() => [reg({ id: "paid", paymentStatus: "paid" })]);
    expect((await checkout(json("1.0.0.2", { registrationId: "nope" }))).status).toBe(404);
    expect((await checkout(json("1.0.0.2", { registrationId: "paid" }))).status).toBe(409);
    expect((await checkout(json("1.0.0.2", {}))).status).toBe(400);
    expect(created).toHaveLength(0);
  });

  it("is limited per visitor", async () => {
    const { checkout, db } = await routes();
    await db.updateRegistrations(() => [reg()]);
    for (let i = 0; i < 10; i++) await checkout(json("1.0.0.3", { registrationId: "r1" }));
    expect((await checkout(json("1.0.0.3", { registrationId: "r1" }))).status).toBe(429);
  });
});

describe("card payment intent", () => {
  it("is limited per visitor (card testing)", async () => {
    const { intent } = await routes();
    for (let i = 0; i < 10; i++) expect((await intent(json("2.0.0.1", {}))).status).toBe(200);
    expect((await intent(json("2.0.0.1", {}))).status).toBe(429);
  });

  it("prices the payment itself, ignoring any amount in the request", async () => {
    const { intent } = await routes();
    await intent(json("2.0.0.2", { amount: 1, email: "a@b.co" }));
    expect(created[0].amount).toBe(353000);
    expect(created[0].receipt_email).toBe("a@b.co");
  });
});

describe("Stripe webhook", () => {
  const session = (over: object = {}) => ({ id: "cs_1", metadata: { registrationId: "r1" }, payment_status: "paid", amount_total: 353000, currency: "ils", ...over });

  it("marks the registration paid when the full fee has arrived", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [reg()]);
    expect((await webhook(signedEvent("checkout.session.completed", session()))).status).toBe(200);
    const [r] = await db.getRegistrations();
    expect(r.paymentStatus).toBe("paid");
    expect(r.paymentRef).toBe("cs_1");
  });

  it("does not mark it paid for a part payment, the wrong currency, or money not yet received", async () => {
    const { webhook, db } = await routes();
    for (const over of [{ amount_total: 1 }, { currency: "usd" }, { payment_status: "unpaid" }]) {
      await db.updateRegistrations(() => [reg()]);
      await webhook(signedEvent("checkout.session.completed", session(over)));
      expect((await db.getRegistrations())[0].paymentStatus, JSON.stringify(over)).toBeUndefined();
    }
  });

  it("marks it paid when a delayed payment method finally succeeds", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [reg()]);
    await webhook(signedEvent("checkout.session.async_payment_succeeded", session()));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("paid");
  });

  it("rejects a request that Stripe did not sign", async () => {
    const { webhook } = await routes();
    const forged = new Request("http://localhost/api/payments/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=bad" }, body: "{}" });
    expect((await webhook(forged)).status).toBe(400);
    expect((await webhook(new Request("http://localhost/api/payments/webhook", { method: "POST", body: "{}" }))).status).toBe(400);
  });
});
