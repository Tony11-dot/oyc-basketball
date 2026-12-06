import { beforeEach, describe, expect, it } from "vitest";
import { GET as listTeams, POST as saveTeam } from "@/app/api/teams/route";
import { POST as upload } from "@/app/api/upload-local/route";
import nextConfig, { securityHeaders } from "../next.config";
import { UPLOAD_TYPES } from "@/lib/uploadTypes";
import { jsonRequest, signInAsAdmin, signOut } from "./support/helpers";

beforeEach(signOut);

describe("hidden teams", () => {
  it("are listed with ?all=1 only for the admin", async () => {
    await signInAsAdmin();
    await saveTeam(jsonRequest({ id: "shown", name: { en: "Shown" }, enabled: true }));
    await saveTeam(jsonRequest({ id: "hidden", name: { en: "Hidden" }, enabled: false }));
    const ids = async (url: string) => (await (await listTeams(new Request(url))).json()).teams.map((t: { id: string }) => t.id);
    expect(await ids("http://x/api/teams?all=1")).toEqual(["shown", "hidden"]);
    signOut();
    expect(await ids("http://x/api/teams?all=1")).toEqual(["shown"]);
    expect(await ids("http://x/api/teams")).toEqual(["shown"]);
  });
});

describe("browser protections", () => {
  it("every page and API response says: never in a frame, no sniffing, no referrer leaks", async () => {
    const rules = await nextConfig.headers!();
    // the protections cover every path; the only other rules are the noindex tags for admin and coach
    expect(rules[0].source).toBe("/:path*");
    expect(rules.slice(1).map((r) => r.source)).toEqual(["/admin/:path*", "/coach/:path*"]);
    const h = Object.fromEntries(securityHeaders.map((x) => [x.key, x.value]));
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'none'");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});

describe("uploads", () => {
  it("do not accept SVG (it can carry script)", async () => {
    expect(UPLOAD_TYPES).not.toContain("image/svg+xml");
    await signInAsAdmin();
    const form = new FormData();
    form.set("file", new File(["<svg onload=alert(1)/>"], "x.svg", { type: "image/svg+xml" }));
    expect((await upload(new Request("http://x", { method: "POST", body: form }))).status).toBe(415);
  });
});
