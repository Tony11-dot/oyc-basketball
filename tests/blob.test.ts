import { afterEach, describe, expect, it } from "vitest";
import { resolveBlobToken } from "@/lib/blob";

afterEach(() => {
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.MY_STORE_READ_WRITE_TOKEN;
});

describe("resolveBlobToken", () => {
  it("is undefined when no Blob store is connected (local dev falls back to disk)", () => {
    expect(resolveBlobToken()).toBeUndefined();
  });

  it("uses BLOB_READ_WRITE_TOKEN when set", () => {
    process.env.BLOB_READ_WRITE_TOKEN = "vercel_blob_rw_primary";
    expect(resolveBlobToken()).toBe("vercel_blob_rw_primary");
  });

  it("finds a token exposed under another variable name and pins it for the SDK", () => {
    process.env.MY_STORE_READ_WRITE_TOKEN = "vercel_blob_rw_custom";
    expect(resolveBlobToken()).toBe("vercel_blob_rw_custom");
    expect(process.env.BLOB_READ_WRITE_TOKEN).toBe("vercel_blob_rw_custom");
  });
});
