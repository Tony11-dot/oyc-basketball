// Runs before every test file. It gives each file:
//  - its own empty data folder (so no test ever touches ./data),
//  - a fake request cookie jar (`jar`) standing in for next/headers,
//  - a test admin password/token (nothing real is read from .env*),
//  - no Redis/Blob/Stripe/SMTP, so nothing leaves the machine.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { vi } from "vitest";

for (const k of Object.keys(process.env)) {
  if (/^(KV_|BLOB_|STRIPE_|SMTP_|MAIL_|PAYMENT_|NEXT_PUBLIC_STRIPE|ADMIN_|VERCEL)/.test(k)) delete process.env[k];
}
process.env.ADMIN_PASSWORD = "test-admin-password";
process.env.ADMIN_TOKEN = "test-admin-token";

const tmp = mkdtempSync(path.join(tmpdir(), "oyc-test-"));
export const jar = new Map<string, string>();
(globalThis as Record<string, unknown>).__jar = jar;

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/dataDir", () => ({ DATA_DIR: tmp }));

// The server fetches its own fonts/logo/template over HTTP from /public. In tests
// those are read straight from disk; any other URL is refused so a test can never
// reach the network.
import { readFileSync } from "node:fs";
vi.stubGlobal("fetch", async (input: URL | string) => {
  const url = new URL(String(input), "http://localhost");
  if (url.hostname !== "localhost" && !/\.test$/.test(url.hostname) || !/^\/(forms\/|logo\.png)/.test(url.pathname)) {
    throw new TypeError(`fetch blocked in tests: ${url.href}`);
  }
  const b = readFileSync(path.resolve(__dirname, "../../public", "." + url.pathname));
  return { ok: true, status: 200, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) };
});
