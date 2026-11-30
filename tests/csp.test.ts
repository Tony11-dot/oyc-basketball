import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { buildCsp } from "@/lib/csp";
import { proxy } from "@/proxy";

const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(name + " "))!;

describe("page Content-Security-Policy", () => {
  it("lets scripts run only with the request's nonce: no unsafe-inline, no unsafe-eval in production", () => {
    const script = directive(buildCsp("abc123"), "script-src");
    expect(script).toContain("'nonce-abc123'");
    expect(script).toContain("'strict-dynamic'");
    expect(script).not.toContain("unsafe-inline");
    expect(script).not.toContain("unsafe-eval");
    expect(directive(buildCsp("abc123", true), "script-src")).toContain("'unsafe-eval'"); // dev only
  });

  it("still forbids framing, plugins, a changed <base> and foreign form targets", () => {
    const csp = buildCsp("n");
    for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'"]) expect(csp).toContain(d);
  });

  it("allows what the site really uses: Stripe, YouTube and Instagram embeds, Blob uploads", () => {
    const csp = buildCsp("n");
    expect(directive(csp, "script-src")).toContain("https://js.stripe.com");
    expect(directive(csp, "frame-src")).toContain("https://js.stripe.com");
    expect(directive(csp, "frame-src")).toContain("https://www.youtube.com");
    expect(directive(csp, "frame-src")).toContain("https://www.instagram.com");
    expect(directive(csp, "connect-src")).toContain("https://api.stripe.com");
    expect(directive(csp, "connect-src")).toContain("https://*.blob.vercel-storage.com");
  });
});

describe("proxy", () => {
  it("gives every request its own nonce, in the CSP header and passed on to the page", () => {
    const a = proxy(new NextRequest("http://localhost/"));
    const b = proxy(new NextRequest("http://localhost/"));
    const csp = (r: Response) => r.headers.get("content-security-policy")!;
    const nonce = (r: Response) => /'nonce-([^']+)'/.exec(csp(r))![1];
    expect(nonce(a)).not.toBe(nonce(b));
    // Next hands the request headers on under x-middleware-request-* names
    expect(a.headers.get("x-middleware-request-x-nonce")).toBe(nonce(a));
    expect(a.headers.get("x-middleware-request-content-security-policy")).toBe(csp(a));
  });
});
