import { beforeEach, describe, expect, it } from "vitest";
import { requireAdmin } from "@/lib/guard";
import { jar, signInAsAdmin, signOut } from "./support/helpers";
import { SESSION_COOKIE } from "@/lib/auth";

beforeEach(signOut);

describe("requireAdmin", () => {
  it("returns a 401 when there is no session", async () => {
    const denied = await requireAdmin();
    expect(denied?.status).toBe(401);
    expect(await denied?.json()).toEqual({ error: "Unauthorized" });
  });

  it("returns a 401 for a wrong session token", async () => {
    jar.set(SESSION_COOKIE, "something-else");
    expect((await requireAdmin())?.status).toBe(401);
  });

  it("returns null for a valid admin session", async () => {
    await signInAsAdmin();
    expect(await requireAdmin()).toBeNull();
  });
});
