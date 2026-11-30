import { describe, expect, it, vi } from "vitest";
import { DELETE } from "@/app/api/registrations/[id]/route";
import { updateRegistrations } from "@/lib/db";
import { jsonRequest, params, signInAsAdmin } from "./support/helpers";

// The audit list cannot be written (as if storage failed just for that key).
vi.mock("@/lib/db", async (orig) => ({
  ...(await orig<typeof import("@/lib/db")>()),
  updateAudit: async () => { throw new Error("audit storage down"); },
}));

describe("audit trail failure", () => {
  it("never undoes the change it describes", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await signInAsAdmin();
    await updateRegistrations(() => [{ id: "r1", createdAt: "", status: "new", playerName: "Kid", email: "k@example.com" } as never]);
    expect((await DELETE(jsonRequest({}), params({ id: "r1" }))).status).toBe(200);
    const { getRegistrations } = await import("@/lib/db");
    expect(await getRegistrations()).toHaveLength(0);
  });
});
