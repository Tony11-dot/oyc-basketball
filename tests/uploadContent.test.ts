import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as verify } from "@/app/api/upload/verify/route";
import { POST as uploadLocal } from "@/app/api/upload-local/route";
import { SNIFF_BYTES, UPLOAD_TYPES, sniffUploadType } from "@/lib/uploadTypes";
import { jsonRequest, signInAsAdmin, signOut } from "./support/helpers";

const del = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("@vercel/blob", () => ({ del }));

const bytes = (...parts: (number[] | string | Buffer)[]) =>
  Buffer.concat(parts.map((p) => (typeof p === "string" ? Buffer.from(p, "latin1") : Buffer.from(p))));
const PAD = Buffer.alloc(40, 7);

// The first bytes of each allowed kind of file.
const SAMPLES: Record<string, Buffer> = {
  "image/jpeg": bytes([0xff, 0xd8, 0xff, 0xe0], PAD),
  "image/png": bytes([0x89], "PNG\r\n", [0x1a, 0x0a], PAD),
  "image/gif": bytes("GIF89a", PAD),
  "image/webp": bytes("RIFF", [1, 2, 3, 4], "WEBP", PAD),
  "video/mp4": bytes([0, 0, 0, 0x18], "ftypisom", PAD),
  "video/quicktime": bytes([0, 0, 0, 0x14], "ftypqt  ", PAD),
  "video/webm": bytes([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x82, 0x84], "webm", PAD),
};

// What an attacker might upload while claiming it is a picture.
const HOSTILE: Record<string, Buffer> = {
  html: Buffer.from("<!doctype html><script>alert(1)</script>"),
  svg: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'),
  javascript: Buffer.from("fetch('/api/x')"),
  pdf: Buffer.from("%PDF-1.7\n"),
  zip: Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 0]),
  exe: Buffer.from([0x4d, 0x5a, 0x90, 0]),
  mkvNotWebm: bytes([0x1a, 0x45, 0xdf, 0xa3], "matroska", PAD), // Matroska, not WebM
  empty: Buffer.alloc(0),
  textWithPngName: Buffer.from("PNG"),
};

describe("sniffUploadType", () => {
  it("recognises every allowed type by its first bytes", () => {
    for (const [type, head] of Object.entries(SAMPLES)) expect(sniffUploadType(head)).toBe(type);
    expect(Object.keys(SAMPLES).sort()).toEqual([...UPLOAD_TYPES].sort());
  });

  it("refuses HTML, SVG, scripts, documents, programs and anything else", () => {
    for (const [name, head] of Object.entries(HOSTILE)) expect(sniffUploadType(head), name).toBeNull();
  });
});

describe("POST /api/upload/verify (browser-to-Blob uploads)", () => {
  const URL_OK = "https://abc123.public.blob.vercel-storage.com/uploads/photo-xyz.png";
  const stubBlob = (body: Buffer, status = 200) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(status === 200 ? new Uint8Array(body) : null, { status })));

  beforeEach(async () => {
    del.mockClear();
    await signInAsAdmin();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("lets a real image through, reading only its first bytes", async () => {
    stubBlob(SAMPLES["image/png"]);
    const res = await verify(jsonRequest({ url: URL_OK }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, type: "image/png" });
    expect(del).not.toHaveBeenCalled();
    const [, init] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Range).toBe(`bytes=0-${SNIFF_BYTES - 1}`);
  });

  it("refuses a file that only claims to be an image, and deletes it", async () => {
    for (const [name, body] of Object.entries(HOSTILE)) {
      del.mockClear();
      stubBlob(body);
      const res = await verify(jsonRequest({ url: URL_OK }));
      expect(res.status, name).toBe(422);
      expect(del, name).toHaveBeenCalledWith(URL_OK, expect.anything());
    }
  });

  it("is admin only", async () => {
    signOut();
    stubBlob(SAMPLES["image/png"]);
    expect((await verify(jsonRequest({ url: URL_OK }))).status).toBe(401);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("only ever fetches the public Blob host (no way to aim the server elsewhere)", async () => {
    stubBlob(SAMPLES["image/png"]);
    for (const url of [
      "http://abc123.public.blob.vercel-storage.com/x.png", // not https
      "https://evil.example/x.png",
      "https://abc123.public.blob.vercel-storage.com.evil.example/x.png",
      "https://169.254.169.254/latest/meta-data",
      "https://abc.private.blob.vercel-storage.com/x.png",
      "file:///etc/passwd",
      "not a url",
      "",
    ]) {
      expect((await verify(jsonRequest({ url }))).status, url).toBe(400);
    }
    expect((await verify(jsonRequest({}))).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("answers 502, and deletes nothing, when the file cannot be read", async () => {
    stubBlob(Buffer.alloc(0), 404);
    expect((await verify(jsonRequest({ url: URL_OK }))).status).toBe(502);
    expect(del).not.toHaveBeenCalled();
  });
});

describe("POST /api/upload-local (local dev)", () => {
  const send = (body: Buffer, name: string, type: string) => {
    const form = new FormData();
    form.append("file", new File([new Uint8Array(body)], name, { type }));
    return uploadLocal(new Request("http://localhost/api/upload-local", { method: "POST", body: form }));
  };
  beforeEach(async () => void (await signInAsAdmin()));

  it("refuses hostile content whatever the name and declared type say", async () => {
    for (const [name, body] of Object.entries(HOSTILE)) {
      expect((await send(body, "photo.png", "image/png")).status, name).toBe(415);
    }
  });

  it("is admin only", async () => {
    signOut();
    expect((await send(SAMPLES["image/png"], "photo.png", "image/png")).status).toBe(401);
  });
});
