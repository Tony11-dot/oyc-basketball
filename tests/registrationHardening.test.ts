import { beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/registrations/route";
import { getRegistrations, updateRegistrations } from "@/lib/db";
import { MAX_LEN, validateRegistration } from "@/lib/validation";
import { fromIp, signOut } from "./support/helpers";

const good = {
  playerName: "Mohammad", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567",
  fatherName: "F", motherName: "M", phoneFather: "052-1111111", phoneMother: "054-2222222",
  email: "a@b.co", address: "Nazareth", school: "S", classGrade: "7", jerseySize: "M",
  paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
};
let n = 0;
const submit = (body: unknown) => POST(fromIp(`20.0.${Math.floor(n / 200)}.${n++ % 200}`, body));

beforeEach(async () => {
  signOut();
  await updateRegistrations(() => []);
});

describe("registration size limits", () => {
  it("refuses a field longer than its limit, with a 422", async () => {
    for (const [field, max] of Object.entries(MAX_LEN)) {
      if (["jerseySize", "paymentMethod", "email", "phonePlayer", "phoneFather", "phoneMother"].includes(field)) continue;
      const res = await submit({ ...good, [field]: "x".repeat(max + 1) });
      expect(res.status, field).toBe(422);
    }
    expect(validateRegistration({ ...good, email: "a".repeat(250) + "@b.co" }).ok).toBe(false);
  });

  it("accepts a field exactly at its limit", async () => {
    expect((await submit({ ...good, address: "x".repeat(MAX_LEN.address) })).status).toBe(201);
  });

  it("refuses a huge request without trying to read it as a form (413)", async () => {
    const res = await submit({ ...good, playerName: "A".repeat(500_000) });
    expect(res.status).toBe(413);
    expect(await getRegistrations()).toHaveLength(0);
  });

  it("refuses an oversized signature, and ignores one that is not a PNG", async () => {
    expect((await submit({ ...good, signature: "data:image/png;base64," + "A".repeat(310_000) })).status).toBe(422);
    const res = await submit({ ...good, signature: "data:text/html;base64,PHNjcmlwdD4=" });
    expect(res.status).toBe(201);
    expect((await getRegistrations())[0].hasSignature).toBe(false);
  });
});

describe("what the family gets back", () => {
  it("is only the id and status, not the stored PDF link or any payment reference", async () => {
    const { registration } = await (await submit(good)).json();
    expect(registration.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(registration.status).toBe("new");
    expect(registration).not.toHaveProperty("pdfUrl");
    expect(registration).not.toHaveProperty("paymentRef");
    expect(registration).not.toHaveProperty("email");
    expect(registration).not.toHaveProperty("idNumber");
  });
});

describe("one card payment, one registration", () => {
  it("a payment id that is already saved returns the same registration instead of a second one", async () => {
    await updateRegistrations(() => [{ id: "r1", createdAt: "", status: "new", paymentRef: "pi_paid", paymentStatus: "paid", ...good } as never]);
    const res = await submit({ ...good, paymentIntentId: "pi_paid" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.duplicate).toBe(true);
    expect(body.registration.id).toBe("r1");
    expect(await getRegistrations()).toHaveLength(1);
  });
});

describe("registration rate limit", () => {
  it("lets a visitor register 20 times an hour and then says wait", async () => {
    const same = (body: unknown) => POST(fromIp("30.0.0.1", body));
    for (let i = 0; i < 20; i++) expect((await same(good)).status).toBe(201);
    const res = await same(good);
    expect(res.status).toBe(429);
    expect(await getRegistrations()).toHaveLength(20);
  });
});

vi.mock("@/lib/mail", () => ({ sendRegistrationEmails: async () => {} }));
