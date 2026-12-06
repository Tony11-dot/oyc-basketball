import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import nextConfig from "../next.config";

describe("search engines and the private areas", () => {
  it("robots.txt keeps crawlers out of admin, coach and the API", () => {
    const rules = robots().rules;
    const rule = Array.isArray(rules) ? rules[0] : rules;
    expect(rule.userAgent).toBe("*");
    for (const path of ["/admin", "/coach", "/api"]) expect(rule.disallow).toContain(path);
  });

  it("admin and coach responses carry X-Robots-Tag: noindex, nofollow; public pages do not", async () => {
    const rules = await nextConfig.headers!();
    const tag = (source: string) => rules.find((r) => r.source === source)?.headers.find((h) => h.key === "X-Robots-Tag")?.value;
    expect(tag("/admin/:path*")).toBe("noindex, nofollow");
    expect(tag("/coach/:path*")).toBe("noindex, nofollow");
    expect(tag("/:path*")).toBeUndefined();
  });
});
