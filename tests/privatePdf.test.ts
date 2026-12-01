import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const PUB = "vercel_blob_rw_PUBLIC";
const PRIV = "vercel_blob_rw_PRIVATE";
const PUB_URL = "https://abc.public.blob.vercel-storage.com/registrations/a-1.pdf";
const PRIV_URL = "https://abc.private.blob.vercel-storage.com/registrations/b-1.pdf";
const PDF = new TextEncoder().encode("%PDF-1.7 fake");

const puts: { path: string; opts: Record<string, unknown> }[] = [];
const gets: { url: string; opts: Record<string, unknown> }[] = [];
const dels: { url: string; opts: Record<string, unknown> }[] = [];
// How the mocked private store answers: a private URL (normal), a public one
// (the SDK fell back to the public token), or an error.
const store = { privateAnswer: "private" as "private" | "public" | "error" };
vi.mock("@vercel/blob", () => ({
  put: async (path: string, _b: unknown, opts: Record<string, unknown>) => {
    puts.push({ path, opts });
    if (opts.access === "private" && store.privateAnswer === "error") throw new Error("store refused");
    if (opts.access === "private" && store.privateAnswer === "public") return { url: PUB_URL };
    return { url: opts.access === "private" ? PRIV_URL : PUB_URL };
  },
  get: async (url: string, opts: Record<string, unknown>) => {
    gets.push({ url, opts });
    return { statusCode: 200, stream: new Response(PDF).body, headers: new Headers(), blob: {} };
  },
  del: async (url: string, opts: Record<string, unknown>) => {
    dels.push({ url, opts });
  },
}));

import { isPrivateBlobUrl, resolveBlobToken } from "@/lib/blob";
import { deleteStoredPdf, loadFilledPdf, storeFilledPdf } from "@/lib/registrationPdf";
import { handleBackupPdf } from "@/lib/backupPdfRoute";
import { GET as adminList } from "@/app/api/registrations/route";
import { GET as backupGet } from "@/app/api/backup/pdf/route";
import { getAudit, updateRegistrations } from "@/lib/db";
import { signInAsAdmin } from "./support/helpers";

const reg = (id: string, pdfUrl?: string) => ({ id, createdAt: "", status: "new", playerName: id, email: "a@b.co", pdfUrl }) as never;
const clear = () => {
  for (const k of ["BLOB_READ_WRITE_TOKEN", "PDF_BLOB_READ_WRITE_TOKEN", "PDF_BLOB_STORE_ID", "BACKUP_TOKEN", "OTHER_READ_WRITE_TOKEN"]) delete process.env[k];
  store.privateAnswer = "private";
};

beforeEach(() => {
  puts.length = gets.length = dels.length = 0;
  clear();
});
afterEach(clear);

describe("storing", () => {
  it("puts PRIVATE into the PDF store when its token is set", async () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    const r = await storeFilledPdf("b", PDF);
    expect(r.pdfUrl).toBe(PRIV_URL);
    expect(puts[0].opts).toMatchObject({ access: "private", token: PRIV });
  });

  it("puts public into the public store when it is not set (as before)", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    const r = await storeFilledPdf("a", PDF);
    expect(r.pdfUrl).toBe(PUB_URL);
    expect(puts[0].opts).toMatchObject({ access: "public", token: PUB });
  });
});

describe("a private store connected by id (Vercel's default: PDF_BLOB_STORE_ID, signed with the deployment's OIDC token)", () => {
  it("puts PRIVATE by store id, with no token at all", async () => {
    process.env.PDF_BLOB_STORE_ID = "store_PRIVATE";
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    const r = await storeFilledPdf("b", PDF);
    expect(r.pdfUrl).toBe(PRIV_URL);
    expect(puts).toHaveLength(1);
    expect(puts[0].opts).toMatchObject({ access: "private", storeId: "store_PRIVATE" });
    expect(puts[0].opts).not.toHaveProperty("token");
  });

  it("reads and deletes a private URL by store id", async () => {
    process.env.PDF_BLOB_STORE_ID = "store_PRIVATE";
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    expect(new TextDecoder().decode((await loadFilledPdf(reg("b", PRIV_URL)))!)).toContain("%PDF-");
    expect(gets[0]).toMatchObject({ url: PRIV_URL, opts: { access: "private", storeId: "store_PRIVATE" } });
    expect(gets[0].opts).not.toHaveProperty("token");
    await deleteStoredPdf(reg("b", PRIV_URL));
    expect(dels[0]).toEqual({ url: PRIV_URL, opts: { storeId: "store_PRIVATE" } });
  });

  it("a read-write token, when there is one, wins over the store id", async () => {
    process.env.PDF_BLOB_STORE_ID = "store_PRIVATE";
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    await storeFilledPdf("b", PDF);
    expect(puts[0].opts).toMatchObject({ access: "private", token: PRIV });
    expect(puts[0].opts).not.toHaveProperty("storeId");
  });

  it("an answer that isn't private is taken back down, and the PDF is stored the old way", async () => {
    process.env.PDF_BLOB_STORE_ID = "store_PRIVATE";
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    store.privateAnswer = "public";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await storeFilledPdf("b", PDF);
    expect(dels[0]).toEqual({ url: PUB_URL, opts: { token: PUB } });
    expect(puts[1].opts).toMatchObject({ access: "public", token: PUB });
    expect(r.pdfUrl).toBe(PUB_URL);
    err.mockRestore();
  });

  it("a refusal from the private store never fails the sign-up", async () => {
    process.env.PDF_BLOB_STORE_ID = "store_PRIVATE";
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    store.privateAnswer = "error";
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await storeFilledPdf("b", PDF);
    expect(r.pdfUrl).toBe(PUB_URL);
    expect(puts[1].opts).toMatchObject({ access: "public" });
    err.mockRestore();
  });
});

describe("tokens never cross", () => {
  it("the public lookup skips the PDF token, even when it is the only blob token", () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    expect(resolveBlobToken()).toBeUndefined();
  });
  it("the public lookup still scans other names", () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    process.env.OTHER_READ_WRITE_TOKEN = PUB;
    expect(resolveBlobToken()).toBe(PUB);
  });
  it("PDFs never use the public token for a private put, read or delete", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = PUB; // no PDF token
    expect(isPrivateBlobUrl(PRIV_URL)).toBe(true);
    expect(await loadFilledPdf(reg("b", PRIV_URL))).toBeNull();
    await deleteStoredPdf(reg("b", PRIV_URL));
    expect(gets).toEqual([]);
    expect(dels).toEqual([]);
  });
});

describe("reading and deleting by URL type", () => {
  it("private URL: get(access private) and del with the PDF token", async () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    expect(new TextDecoder().decode((await loadFilledPdf(reg("b", PRIV_URL)))!)).toContain("%PDF-");
    expect(gets[0]).toMatchObject({ url: PRIV_URL, opts: { access: "private", token: PRIV } });
    await deleteStoredPdf(reg("b", PRIV_URL));
    expect(dels[0]).toEqual({ url: PRIV_URL, opts: { token: PRIV } });
  });

  it("public URL: plain fetch, and del with the public token", async () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    const f = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(PDF));
    expect((await loadFilledPdf(reg("a", PUB_URL)))!.length).toBe(PDF.length);
    expect(f).toHaveBeenCalledWith(PUB_URL);
    expect(gets).toEqual([]);
    f.mockRestore();
    await deleteStoredPdf(reg("a", PUB_URL));
    expect(dels[0]).toEqual({ url: PUB_URL, opts: { token: PUB } });
  });
});

describe("GET /api/backup/pdf", () => {
  const TOKEN = "t".repeat(48);
  let n = 0;
  const req = (id: string, auth?: string) =>
    new Request(`http://x/api/backup/pdf?id=${id}`, { headers: { "x-forwarded-for": `8.8.8.${++n}`, ...(auth ? { authorization: auth } : {}) } });

  beforeEach(async () => {
    process.env.PDF_BLOB_READ_WRITE_TOKEN = PRIV;
    process.env.BLOB_READ_WRITE_TOKEN = PUB;
    await updateRegistrations(() => [reg("b", PRIV_URL)]);
  });

  it("does not exist without BACKUP_TOKEN", async () => {
    expect((await handleBackupPdf(req("b", `Bearer ${TOKEN}`))).status).toBe(404);
  });
  it("refuses a missing or wrong token", async () => {
    process.env.BACKUP_TOKEN = TOKEN;
    expect((await handleBackupPdf(req("b"))).status).toBe(401);
    expect((await handleBackupPdf(req("b", `Bearer ${"u".repeat(48)}`))).status).toBe(401);
    expect(gets).toEqual([]);
  });
  it("streams a private PDF with the right token and audits it", async () => {
    process.env.BACKUP_TOKEN = TOKEN;
    const res = await backupGet(req("b", `Bearer ${TOKEN}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect((await res.text()).startsWith("%PDF-")).toBe(true);
    const trail = await getAudit();
    expect(trail[0].action).toBe("backup.pdf");
    expect(JSON.stringify(trail)).not.toContain(TOKEN);
    expect(JSON.stringify(trail)).not.toContain("blob.vercel");
  });
  it("404 for an unknown id, 400 for a malformed one", async () => {
    process.env.BACKUP_TOKEN = TOKEN;
    expect((await handleBackupPdf(req("zzz", `Bearer ${TOKEN}`))).status).toBe(404);
    expect((await handleBackupPdf(req("../x", `Bearer ${TOKEN}`))).status).toBe(400);
  });
});

describe("pdfUrl stays with admins", () => {
  it("the registrations list is admin only", async () => {
    await updateRegistrations(() => [reg("b", PRIV_URL)]);
    const anon = await adminList();
    expect(anon.status).toBeGreaterThanOrEqual(401);
    expect(await anon.text()).not.toContain("private.blob");
    await signInAsAdmin();
    expect(await (await adminList()).text()).toContain(PRIV_URL);
  });
});
