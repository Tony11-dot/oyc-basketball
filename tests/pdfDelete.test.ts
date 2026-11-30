import { beforeEach, describe, expect, it, vi } from "vitest";

const deleted: string[] = [];
let failDelete = false;
vi.mock("@vercel/blob", () => ({
  del: async (url: string) => {
    if (failDelete) throw new Error("blob down");
    deleted.push(url);
  },
}));

import { DELETE } from "@/app/api/registrations/[id]/route";
import { getRegistrations, updateRegistrations } from "@/lib/db";
import { jsonRequest, params, signInAsAdmin } from "./support/helpers";

const reg = (id: string, pdfUrl?: string) => ({ id, createdAt: "", status: "new", playerName: id, email: "a@b.co", pdfUrl }) as never;

beforeEach(async () => {
  deleted.length = 0;
  failDelete = false;
  process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_fake";
  vi.spyOn(console, "error").mockImplementation(() => {});
  await signInAsAdmin();
  await updateRegistrations(() => [reg("a", "https://x.public.blob.vercel-storage.com/registrations/a-abc.pdf"), reg("b")]);
});

describe("deleting a registration", () => {
  it("deletes its PDF from Blob too, and only that one", async () => {
    expect((await DELETE(jsonRequest({}), params({ id: "a" }))).status).toBe(200);
    expect(deleted).toEqual(["https://x.public.blob.vercel-storage.com/registrations/a-abc.pdf"]);
    expect((await getRegistrations()).map((r) => r.id)).toEqual(["b"]);
  });

  it("has nothing to delete in Blob for a registration without a stored PDF", async () => {
    await DELETE(jsonRequest({}), params({ id: "b" }));
    expect(deleted).toEqual([]);
  });

  it("still deletes the registration if the Blob delete fails", async () => {
    failDelete = true;
    expect((await DELETE(jsonRequest({}), params({ id: "a" }))).status).toBe(200);
    expect((await getRegistrations()).map((r) => r.id)).toEqual(["b"]);
  });

  it("an unknown id deletes nothing", async () => {
    expect((await DELETE(jsonRequest({}), params({ id: "zzz" }))).status).toBe(404);
    expect(deleted).toEqual([]);
  });
});
