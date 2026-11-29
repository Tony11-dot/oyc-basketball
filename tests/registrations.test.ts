import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/registrations/route";
import { DELETE, PATCH } from "@/app/api/registrations/[id]/route";
import { updateRegistrations } from "@/lib/db";
import { jsonRequest, params, signInAsAdmin, signOut } from "./support/helpers";

const good = {
  playerName: "Mohammad", idNumber: "123456789", birthDate: "2012-03-04", phonePlayer: "050-1234567",
  fatherName: "F", motherName: "M", phoneFather: "052-1111111", phoneMother: "054-2222222",
  email: "a@b.co", address: "Nazareth", school: "S", classGrade: "7", jerseySize: "M",
  paymentMethod: "نقدا", guardianName: "G", dateSigned: "02/01/2026",
};

beforeEach(async () => {
  signOut();
  await updateRegistrations(() => []);
});

describe("registrations", () => {
  it("anyone can submit a valid form, and it is stored as new", async () => {
    const res = await POST(jsonRequest(good));
    expect(res.status).toBe(201);
    const { registration } = await res.json();
    expect(registration.status).toBe("new");
    expect(registration.paymentStatus).toBeUndefined();
    await signInAsAdmin();
    const { registrations } = await (await GET()).json();
    expect(registrations).toHaveLength(1);
  });

  it("a card payment id is not trusted unless the payment is really verified", async () => {
    const { registration } = await (await POST(jsonRequest({ ...good, paymentIntentId: "pi_fake" }))).json();
    expect(registration.paymentStatus).toBeUndefined();
  });

  it("rejects bad input with a 422 and bad JSON with a 400", async () => {
    expect((await POST(jsonRequest({ ...good, email: "nope" }))).status).toBe(422);
    expect((await POST(jsonRequest({ ...good, playerName: "   " }))).status).toBe(422);
    const bad = new Request("http://x", { method: "POST", body: "[" });
    expect((await POST(bad)).status).toBe(400);
  });

  it("only the admin can list, change or delete", async () => {
    expect((await GET()).status).toBe(401);
    expect((await PATCH(jsonRequest({ status: "signed" }), params({ id: "x" }))).status).toBe(401);
    expect((await DELETE(new Request("http://x"), params({ id: "x" }))).status).toBe(401);
  });

  it("marks a registration signed once, and ignores an unknown status", async () => {
    const { registration } = await (await POST(jsonRequest(good))).json();
    await signInAsAdmin();
    const a = await (await PATCH(jsonRequest({ status: "signed" }), params({ id: registration.id }))).json();
    expect(a.registration.status).toBe("signed");
    const signedAt = a.registration.signedAt;
    const b = await (await PATCH(jsonRequest({ status: "weird" }), params({ id: registration.id }))).json();
    expect(b.registration.status).toBe("signed");
    expect(b.registration.signedAt).toBe(signedAt);
    expect((await DELETE(new Request("http://x"), params({ id: registration.id }))).status).toBe(200);
    expect((await DELETE(new Request("http://x"), params({ id: registration.id }))).status).toBe(404);
  });
});
