import { describe, expect, it } from "vitest";
import { UPLOAD_EXTENSIONS, UPLOAD_TYPES } from "@/lib/uploadTypes";

describe("upload types", () => {
  it("allows only images and videos, each with an extension", () => {
    expect(UPLOAD_TYPES.length).toBeGreaterThan(0);
    for (const t of UPLOAD_TYPES) {
      expect(t).toMatch(/^(image|video)\//);
      expect(UPLOAD_EXTENSIONS[t]).toMatch(/^[a-z0-9]+$/);
    }
  });

  it("does not allow documents, scripts or HTML", () => {
    for (const t of ["application/pdf", "text/html", "application/javascript", "application/x-msdownload"]) {
      expect(UPLOAD_TYPES).not.toContain(t);
    }
  });
});
