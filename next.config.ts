import type { NextConfig } from "next";
import path from "node:path";

// Browser protections sent with every response. HSTS comes from Vercel. A full
// script-src policy is deliberately not set: Next's inline scripts, Stripe and the
// YouTube/Instagram embeds would need a nonce set-up and testing on the live site.
// These directives need none of that: nobody can frame the site or the admin
// (clickjacking), inject a <base>, or point a form somewhere else.
export const securityHeaders = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

const nextConfig: NextConfig = {
  // Pin the workspace root to this project — a stray lockfile in the home
  // directory otherwise makes Next infer the wrong root.
  turbopack: {
    root: path.resolve(__dirname),
  },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
