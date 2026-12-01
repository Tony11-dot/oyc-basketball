import { beforeEach, describe, expect, it } from "vitest";
import type { ExportClient } from "@/lib/backupExport";
import { handleBackupExport } from "@/lib/backupExportRoute";
import { getAudit } from "@/lib/db";

const TOKEN = "t".repeat(48);

/** A stand-in Redis: strings, a list and a sorted set, scanned two keys at a time. */
function fakeClient(extra: Record<string, { type: string; value: unknown }> = {}): ExportClient {
  const data: Record<string, { type: string; value: unknown }> = {
    "registrations": { type: "string", value: [{ id: "r1", pdfUrl: "https://blob.test/r1.pdf" }] },
    "players": { type: "string", value: [{ id: "p1" }] },
    "scores": { type: "zset", value: ["b", 20, "a", 10] },
    "audit-list": { type: "list", value: [{ action: "read" }] },
    "sess:admin:abc": { type: "string", value: "x" },
    "rl:book:1.1.1.1": { type: "string", value: 3 },
    "lock:registrations": { type: "string", value: "tok" },
    ...extra,
  };
  const names = Object.keys(data);
  return {
    async scan(cursor, { count }) {
      const start = Number(cursor);
      const end = Math.min(start + Math.min(count, 2), names.length);
      return [end >= names.length ? "0" : String(end), names.slice(start, end)];
    },
    async type(k) {
      return data[k]?.type ?? "none";
    },
    async get(k) {
      return data[k].value;
    },
    async lrange(k) {
      return data[k].value as unknown[];
    },
    async zrange(k) {
      return data[k].value as unknown[];
    },
    async hgetall(k) {
      return data[k].value;
    },
    async smembers(k) {
      return data[k].value as unknown[];
    },
  };
}

let n = 0;
const req = (headers: Record<string, string> = {}, qs = "") =>
  new Request(`http://x/api/backup/export${qs}`, { headers: { "x-forwarded-for": `9.9.9.${n}`, ...headers } });
const withToken = (qs = "") => req({ authorization: `Bearer ${TOKEN}` }, qs);

async function lines(res: Response) {
  return (await res.text()).split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
async function readAll(client: ExportClient) {
  const rows: { key: string; type: string; value: unknown }[] = [];
  let cursor = "0";
  let skipped = 0;
  do {
    const res = await handleBackupExport(withToken(`?cursor=${cursor}`), async () => client);
    expect(res.status).toBe(200);
    const page = await lines(res);
    const last = page.pop();
    cursor = last.cursor;
    skipped += last.skipped;
    rows.push(...page);
  } while (cursor !== "0");
  return { rows, skipped };
}

beforeEach(() => {
  n++;
  process.env.BACKUP_TOKEN = TOKEN;
});

describe("GET /api/backup/export", () => {
  it("does not exist while no token is set, even for a caller that sends one", async () => {
    delete process.env.BACKUP_TOKEN;
    expect((await handleBackupExport(withToken(), async () => fakeClient())).status).toBe(404);
    process.env.BACKUP_TOKEN = "short";
    expect((await handleBackupExport(req({ authorization: "Bearer short" }), async () => fakeClient())).status).toBe(404);
  });

  it("refuses a missing or wrong token", async () => {
    expect((await handleBackupExport(req(), async () => fakeClient())).status).toBe(401);
    expect((await handleBackupExport(req({ authorization: `Bearer ${"u".repeat(48)}` }), async () => fakeClient())).status).toBe(401);
  });

  it("refuses a cursor that is not a number", async () => {
    expect((await handleBackupExport(withToken("?cursor=*"), async () => fakeClient())).status).toBe(400);
  });

  it("pages through everything the app owns, leaving out sessions, counters and locks", async () => {
    const { rows, skipped } = await readAll(fakeClient());
    expect(rows.map((r) => r.key).sort()).toEqual(["audit-list", "players", "registrations", "scores"]);
    expect(skipped).toBe(3);
  });

  it("rows carry type and the full value (lists and sorted sets too)", async () => {
    const { rows } = await readAll(fakeClient());
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    expect(byKey.scores).toEqual({ key: "scores", type: "zset", value: ["b", 20, "a", 10] });
    expect(byKey.registrations.value).toEqual([{ id: "r1", pdfUrl: "https://blob.test/r1.pdf" }]);
    expect(byKey["audit-list"].type).toBe("list");
  });

  it("a failure while reading cuts the stream instead of ending it cleanly", async () => {
    const client = fakeClient();
    client.get = async () => { throw new Error("redis down"); };
    const res = await handleBackupExport(withToken(), async () => client);
    await expect(res.text()).rejects.toThrow();
  });

  it("each page leaves an audit line with no contents and no token", async () => {
    await handleBackupExport(withToken(), async () => fakeClient());
    const trail = await getAudit();
    expect(trail[0].action).toBe("backup.export");
    expect(JSON.stringify(trail)).not.toContain(TOKEN);
    expect(JSON.stringify(trail)).not.toContain("blob.test");
  });

  it("a caller is limited per hour, wrong guesses included", async () => {
    let last = 0;
    for (let i = 0; i < 301; i++) last = (await handleBackupExport(req(), async () => fakeClient())).status;
    expect(last).toBe(429);
  });

  it("answers 503 without a database", async () => {
    expect((await handleBackupExport(withToken(), () => null)).status).toBe(503);
  });
});
