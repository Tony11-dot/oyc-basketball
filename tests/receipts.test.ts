import { beforeEach, describe, expect, it } from "vitest";
import { GET as listReceipts, POST as issueReceipt } from "@/app/api/receipts/route";
import { DELETE as deleteReceipt } from "@/app/api/receipts/[id]/route";
import { POST as backfill } from "@/app/api/receipts/backfill/route";
import { getPlayers, updatePlayers, updateReceipts } from "@/lib/db";
import { jsonRequest, params, signInAsAdmin, signOut } from "./support/helpers";

const L = { ar: "", he: "", en: "P" };
const issue = (body: unknown) => issueReceipt(jsonRequest(body));
const paid = async () => (await getPlayers()).find((p) => p.id === "p1")?.paidAmount;

beforeEach(async () => {
  await signInAsAdmin();
  await updateReceipts(() => []);
  await updatePlayers(() => [{ id: "p1", name: L, paidAmount: 100 }]);
});

describe("receipts", () => {
  it("are admin only", async () => {
    signOut();
    expect((await issue({ name: "x", amount: 5, method: "نقدا" })).status).toBe(401);
    expect((await listReceipts(new Request("http://x/api/receipts"))).status).toBe(401);
    expect((await backfill()).status).toBe(401);
  });

  it("are numbered one after another", async () => {
    const a = await (await issue({ name: "A", amount: 10, method: "نقدا" })).json();
    const b = await (await issue({ name: "B", amount: 10, method: "شيكات" })).json();
    expect([a.receipt.number, b.receipt.number]).toEqual([1, 2]);
  });

  it("must have a name, a positive amount and a known payment method", async () => {
    expect((await issue({ name: " ", amount: 5, method: "نقدا" })).status).toBe(422);
    expect((await issue({ name: "A", amount: 0, method: "نقدا" })).status).toBe(422);
    expect((await issue({ name: "A", amount: -1, method: "نقدا" })).status).toBe(422);
    expect((await issue({ name: "A", amount: "abc", method: "نقدا" })).status).toBe(422);
    expect((await issue({ name: "A", amount: 5, method: "bitcoin" })).status).toBe(422);
  });

  it("credit the player's balance when issued and take it back when deleted", async () => {
    const res = await issue({ name: "P", playerId: "p1", amount: 500, method: "نقدا" });
    const { receipt } = await res.json();
    expect(await paid()).toBe(600);
    expect((await deleteReceipt(new Request("http://x"), params({ id: receipt.id }))).status).toBe(200);
    expect(await paid()).toBe(100);
  });

  it("never take a balance below zero, and a missing receipt is a 404", async () => {
    const { receipt } = await (await issue({ name: "P", playerId: "p1", amount: 500, method: "نقدا" })).json();
    await updatePlayers(() => [{ id: "p1", name: L, paidAmount: 50 }]);
    await deleteReceipt(new Request("http://x"), params({ id: receipt.id }));
    expect(await paid()).toBe(0);
    expect((await deleteReceipt(new Request("http://x"), params({ id: "nope" }))).status).toBe(404);
  });

  it("backfill raises a balance to the receipt total but never lowers it", async () => {
    await updateReceipts(() => [
      { id: "r1", number: 1, playerId: "p1", name: "P", amount: 700, method: "نقدا", createdAt: "" },
    ]);
    const body = await (await backfill()).json();
    expect(body.updatedCount).toBe(1);
    expect(await paid()).toBe(700);
    await updatePlayers(() => [{ id: "p1", name: L, paidAmount: 900 }]);
    await backfill();
    expect(await paid()).toBe(900);
  });
});
