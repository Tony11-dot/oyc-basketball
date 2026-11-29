import { defineConfig } from "vitest/config";
import path from "node:path";

// Unit tests for the server-side rules (auth, fees, payments, validation, PDFs).
// "server-only" throws outside a Next bundle, so tests get an empty stand-in.
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "src"),
      "server-only": path.resolve(__dirname, "tests/support/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/support/setup.ts"],
    testTimeout: 30000,
  },
});
