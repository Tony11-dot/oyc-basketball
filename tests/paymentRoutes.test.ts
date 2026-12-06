import { beforeEach, describe, expect, it, vi } from "vitest";
import Stripe from "stripe";

// Stripe is faked for creating payments; the real library only signs the test webhooks.
const created: Array<Record<string, unknown>> = [];
let liveCharge: Record<string, unknown> | null = null; // what "Stripe" says a charge looks like now
let sessionForIntent: string | null = null;
vi.mock("stripe", async (orig) => {
  const real = (await orig<typeof import("stripe")>()).default;
  class Fake extends real {
    checkout = { sessions: { create: async (args: Record<string, unknown>) => (created.push(args), { id: "cs_test_1", url: "https://pay.test/x" }), list: async () => ({ data: sessionForIntent ? [{ id: sessionForIntent }] : [] }) } } as never;
    charges = { retrieve: async () => liveCharge } as never;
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
  liveCharge = null;
  sessionForIntent = null;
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
    expect(created[0].metadata).toMatchObject({ registrationId: "r1", oyc_player: "Kid", oyc_email: "kid@example.com" });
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

  it("holds the payer's basics in the payment's metadata (for the webhook to recover from)", async () => {
    const { intent } = await routes();
    await intent(json("2.0.0.3", { email: "a@b.co", playerName: "Kid", guardianName: "Dad", phone: "050-1", idNumber: "123456789", signature: "x" }));
    expect(created[0].metadata).toEqual({ oyc_payer: "1", oyc_player: "Kid", oyc_guardian: "Dad", oyc_phone: "050-1", oyc_email: "a@b.co" });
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

  describe("a paid registration is never lost (tab closed between the charge and the save)", () => {
    const intent = (over: object = {}) => ({
      id: "pi_1", status: "succeeded", amount: 353000, amount_received: 353000, currency: "ils",
      metadata: { oyc_payer: "1", oyc_player: "Kid", oyc_guardian: "Dad", oyc_phone: "050-1", oyc_email: "kid@example.com" }, ...over,
    });
    const regPayload = {
      playerName: "Kid", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567", fatherName: "F", motherName: "M",
      phoneFather: "052-1111111", phoneMother: "054-2222222", email: "kid@example.com", address: "Nazareth", school: "S", classGrade: "7",
      jerseySize: "M", paymentMethod: "بطاقة اعتماد", guardianName: "Dad", dateSigned: "02/01/2026", paymentIntentId: "pi_1",
    };

    it("creates the registration from the payment's metadata when the form never saved one", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => []);
      expect((await webhook(signedEvent("payment_intent.succeeded", intent()))).status).toBe(200);
      const [r] = await db.getRegistrations();
      expect(r).toMatchObject({ playerName: "Kid", guardianName: "Dad", email: "kid@example.com", phoneFather: "050-1", paymentStatus: "paid", paymentRef: "pi_1", recoveredFromPayment: true, status: "new" });
    });

    it("is idempotent: Stripe sending the event twice makes one registration", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => []);
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      expect(await db.getRegistrations()).toHaveLength(1);
    });

    it("leaves a registration the form already saved alone", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => [reg({ paymentStatus: "paid", paymentRef: "pi_1" })]);
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      const list = await db.getRegistrations();
      expect(list).toHaveLength(1);
      expect(list[0].recoveredFromPayment).toBeUndefined();
    });

    it("marks the saved registration paid when the form saved it but could not check the payment", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => [reg({ paymentRef: "pi_1" })]); // saved with the id, not yet marked
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      const list = await db.getRegistrations();
      expect(list).toHaveLength(1);
      expect(list[0].paymentStatus).toBe("paid");
    });

    it("ignores payments the form did not start, part payments, other currencies and unfinished ones", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => []);
      for (const over of [{ metadata: {} }, { amount: 100, amount_received: 100 }, { currency: "usd" }, { status: "requires_action" }]) {
        await webhook(signedEvent("payment_intent.succeeded", intent(over)));
      }
      expect(await db.getRegistrations()).toHaveLength(0);
    });

    it("a late form save replaces the placeholder instead of duplicating, keeps its id, and now has the PDF data", async () => {
      const { webhook, db } = await routes();
      const { POST } = await import("@/app/api/registrations/route");
      await db.updateRegistrations(() => []);
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      const [stub] = await db.getRegistrations();
      const res = await POST(json("3.0.0.1", regPayload));
      expect(res.status).toBe(201);
      const list = await db.getRegistrations();
      expect(list).toHaveLength(1);
      expect(list[0].id).toBe(stub.id);
      expect(list[0].recoveredFromPayment).toBeUndefined();
      expect(list[0]).toMatchObject({ idNumber: "123456789", paymentRef: "pi_1" });
    });

    it("a form save that races the webhook (placeholder appears while the PDF is drawn) still ends with one registration", async () => {
      const { webhook, db } = await routes();
      const { POST } = await import("@/app/api/registrations/route");
      await db.updateRegistrations(() => []);
      const saving = POST(json("3.0.0.2", regPayload));
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      await saving;
      const list = await db.getRegistrations();
      expect(list).toHaveLength(1);
      expect(list[0].recoveredFromPayment).toBeUndefined();
    });

    it("a hosted checkout whose registration has since vanished is brought back from the session metadata", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => []);
      await webhook(signedEvent("checkout.session.completed", session({ metadata: { registrationId: "r9", oyc_payer: "1", oyc_player: "Kid", oyc_email: "kid@example.com" } })));
      const [r] = await db.getRegistrations();
      expect(r).toMatchObject({ id: "r9", playerName: "Kid", paymentStatus: "paid", recoveredFromPayment: true });
    });

    it("writes a line in the audit trail", async () => {
      const { webhook, db } = await routes();
      await db.updateRegistrations(() => []);
      await db.updateAudit(() => []);
      await webhook(signedEvent("payment_intent.succeeded", intent()));
      const [entry] = await db.getAudit();
      expect(entry).toMatchObject({ byName: "Stripe webhook", action: "payment.paid" });
    });
  });

  it("rejects a request that Stripe did not sign", async () => {
    const { webhook } = await routes();
    const forged = new Request("http://localhost/api/payments/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=bad" }, body: "{}" });
    expect((await webhook(forged)).status).toBe(400);
    expect((await webhook(new Request("http://localhost/api/payments/webhook", { method: "POST", body: "{}" }))).status).toBe(400);
  });
});

describe("refunds", () => {
  const charge = (over: object = {}) => ({ id: "ch_1", payment_intent: "pi_9", amount: 353000, amount_refunded: 353000, currency: "ils", ...over });
  const paid = (over: object = {}) => reg({ paymentStatus: "paid", paymentRef: "pi_9", ...over });
  beforeEach(async () => { await (await import("@/lib/db")).updateAudit(() => []); });
  const audits = async (db: { getAudit?: () => Promise<Array<{ action: string; target: string }>> }) => (db.getAudit ? db.getAudit() : []);

  it("a full refund marks the registration refunded, keeps it, and writes an audit line", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    expect((await webhook(signedEvent("charge.refunded", charge()))).status).toBe(200);
    const list = await db.getRegistrations();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "r1", paymentStatus: "refunded", refundedAmount: 353000 });
    expect((await audits(db as never)).filter((a) => a.action === "payment.refunded")).toHaveLength(1);
  });

  it("a partial refund is marked partially refunded, not paid", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.refunded", charge({ amount_refunded: 100000 })));
    expect((await db.getRegistrations())[0]).toMatchObject({ paymentStatus: "partially_refunded", refundedAmount: 100000 });
  });

  it("a later refund of the rest turns partial into full", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.refunded", charge({ amount_refunded: 100000 })));
    await webhook(signedEvent("charge.refunded", charge()));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("refunded");
  });

  it("a replayed event changes nothing and adds no second audit line; an older event can't lower it", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.refunded", charge()));
    await webhook(signedEvent("charge.refunded", charge()));
    await webhook(signedEvent("charge.refunded", charge({ amount_refunded: 100000 })));
    const list = await db.getRegistrations();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ paymentStatus: "refunded", refundedAmount: 353000 });
    expect((await audits(db as never)).filter((a) => a.action === "payment.refunded")).toHaveLength(1);
  });

  it("a replayed payment event does not turn a refunded registration back into paid", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.refunded", charge()));
    const intent = { id: "pi_9", status: "succeeded", amount: 353000, amount_received: 353000, currency: "ils", metadata: { oyc_payer: "1", oyc_player: "Kid", oyc_email: "kid@example.com" } };
    await webhook(signedEvent("payment_intent.succeeded", intent));
    const list = await db.getRegistrations();
    expect(list).toHaveLength(1);
    expect(list[0].paymentStatus).toBe("refunded");
  });

  it("finds a hosted-checkout registration through the payment id kept at payment time", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [reg()]);
    await webhook(signedEvent("checkout.session.completed", { id: "cs_1", payment_intent: "pi_9", metadata: { registrationId: "r1" }, payment_status: "paid", amount_total: 353000, currency: "ils" }));
    await webhook(signedEvent("charge.refunded", charge()));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("refunded");
  });

  it("falls back to asking Stripe for the checkout session of older registrations", async () => {
    const { webhook, db } = await routes();
    sessionForIntent = "cs_old";
    await db.updateRegistrations(() => [paid({ paymentRef: "cs_old" })]);
    await webhook(signedEvent("charge.refunded", charge()));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("refunded");
  });

  it("a refund with no matching registration deletes nothing", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid({ paymentRef: "pi_other" })]);
    expect((await webhook(signedEvent("charge.refunded", charge()))).status).toBe(200);
    expect((await db.getRegistrations())[0].paymentStatus).toBe("paid");
  });

  it("charge.refund.updated reads the charge afresh, so a failed refund puts it back to paid", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.refunded", charge()));
    liveCharge = charge({ amount_refunded: 0 });
    await webhook(signedEvent("charge.refund.updated", { id: "re_1", charge: "ch_1", status: "failed" }));
    expect((await db.getRegistrations())[0]).toMatchObject({ paymentStatus: "paid" });
  });

  it("is signature-checked like the other events", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    const bad = new Request("http://localhost/api/payments/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=bad" }, body: "{}" });
    expect((await webhook(bad)).status).toBe(400);
    expect((await db.getRegistrations())[0].paymentStatus).toBe("paid");
  });
});

describe("disputes (chargebacks)", () => {
  const charge = (over: object = {}) => ({ id: "ch_1", payment_intent: "pi_9", amount: 353000, amount_refunded: 0, currency: "ils", ...over });
  const dispute = (over: object = {}) => ({ id: "dp_1", charge: "ch_1", amount: 353000, status: "needs_response", ...over });
  const paid = (over: object = {}) => reg({ paymentStatus: "paid", paymentRef: "pi_9", ...over });
  const audits = async (db: { getAudit: () => Promise<Array<{ action: string; target: string }>> }) => (await db.getAudit()).filter((a) => a.action === "payment.disputed");
  beforeEach(async () => { await (await import("@/lib/db")).updateAudit(() => []); liveCharge = charge(); });

  it("an opened dispute marks the registration like a refund, keeps it, and writes an audit line", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    expect((await webhook(signedEvent("charge.dispute.created", dispute()))).status).toBe(200);
    expect((await db.getRegistrations())[0]).toMatchObject({ id: "r1", paymentStatus: "refunded", refundedAmount: 353000 });
    expect(await audits(db as never)).toHaveLength(1);
  });

  it("a replayed dispute event changes nothing and adds no second audit line", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.dispute.created", dispute()));
    await webhook(signedEvent("charge.dispute.created", dispute()));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("refunded");
    expect(await audits(db as never)).toHaveLength(1);
  });

  it("a lost dispute keeps it marked; a won dispute puts it back to paid", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.dispute.created", dispute()));
    await webhook(signedEvent("charge.dispute.closed", dispute({ status: "lost" })));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("refunded");
    await webhook(signedEvent("charge.dispute.closed", dispute({ status: "won" })));
    expect((await db.getRegistrations())[0]).toMatchObject({ paymentStatus: "paid" });
    expect((await audits(db as never)).length).toBeGreaterThanOrEqual(2);
  });

  it("a dispute closed in some other way (warning closed) changes nothing", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    await webhook(signedEvent("charge.dispute.closed", dispute({ status: "warning_closed" })));
    expect((await db.getRegistrations())[0].paymentStatus).toBe("paid");
    expect(await audits(db as never)).toHaveLength(0);
  });

  it("a dispute with no matching registration deletes nothing and is noted", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [reg({ paymentRef: "other" })]);
    expect((await webhook(signedEvent("charge.dispute.created", dispute()))).status).toBe(200);
    expect(await db.getRegistrations()).toHaveLength(1);
    expect(await audits(db as never)).toHaveLength(1);
  });

  it("is signature-checked: an unsigned dispute changes nothing", async () => {
    const { webhook, db } = await routes();
    await db.updateRegistrations(() => [paid()]);
    const bad = new Request("http://localhost/api/payments/webhook", { method: "POST", headers: { "stripe-signature": "t=1,v1=bad" }, body: "{}" });
    expect((await webhook(bad)).status).toBe(400);
    expect((await db.getRegistrations())[0].paymentStatus).toBe("paid");
  });
});

describe("cash and cheque sign-ups are saved once, even when the form retries", () => {
  const cash = {
    playerName: "Kid", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567", fatherName: "F", motherName: "M",
    phoneFather: "052-1111111", phoneMother: "054-2222222", email: "kid@example.com", address: "Nazareth", school: "S", classGrade: "7",
    jerseySize: "M", paymentMethod: "نقدا", guardianName: "Dad", dateSigned: "02/01/2026",
  };

  it("a retry with the same form id returns the saved registration instead of a second one", async () => {
    const { db } = await routes();
    const { POST } = await import("@/app/api/registrations/route");
    await db.updateRegistrations(() => []);
    const first = await POST(json("4.0.0.1", { ...cash, submissionId: "form-aaaa-1111" }));
    expect(first.status).toBe(201);
    const again = await POST(json("4.0.0.1", { ...cash, submissionId: "form-aaaa-1111" }));
    const body = await again.json();
    expect(body.duplicate).toBe(true);
    expect(body.registration.id).toBe((await first.clone().json()).registration.id);
    expect(await db.getRegistrations()).toHaveLength(1);
  });

  it("two retries arriving together still end with one registration", async () => {
    const { db } = await routes();
    const { POST } = await import("@/app/api/registrations/route");
    await db.updateRegistrations(() => []);
    await Promise.all([
      POST(json("4.0.0.2", { ...cash, submissionId: "form-bbbb-2222" })),
      POST(json("4.0.0.2", { ...cash, submissionId: "form-bbbb-2222" })),
    ]);
    expect(await db.getRegistrations()).toHaveLength(1);
  });

  it("a new form (new id) is a new registration, and an id that isn't a plain token is ignored", async () => {
    const { db } = await routes();
    const { POST } = await import("@/app/api/registrations/route");
    await db.updateRegistrations(() => []);
    await POST(json("4.0.0.3", { ...cash, submissionId: "form-cccc-3333" }));
    await POST(json("4.0.0.3", { ...cash, submissionId: "form-dddd-4444" }));
    await POST(json("4.0.0.3", { ...cash, submissionId: "<script>" }));
    const list = await db.getRegistrations();
    expect(list).toHaveLength(3);
    expect(list.filter((r) => r.submissionId === undefined)).toHaveLength(1);
  });
});
