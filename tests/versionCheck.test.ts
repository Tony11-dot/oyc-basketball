import { beforeEach, describe, expect, it } from "vitest";
import { PATCH as patchContent } from "@/app/api/content/route";
import { PATCH as patchCoach } from "@/app/api/coaches/[id]/route";
import { POST as saveCoach } from "@/app/api/coaches/route";
import { PATCH as patchHighlight } from "@/app/api/highlights/[id]/route";
import { POST as createHighlight } from "@/app/api/highlights/route";
import { PATCH as patchPlayer } from "@/app/api/players/[id]/route";
import { POST as savePlayer } from "@/app/api/players/route";
import { POST as issueReceipt } from "@/app/api/receipts/route";
import { PATCH as patchTeam } from "@/app/api/teams/[id]/route";
import { POST as saveTeam } from "@/app/api/teams/route";
import { getCoaches, getContent, getPlayers, getTeams, updateCoaches, updateContent, updateHighlights, updatePlayers, updateReceipts, updateTeams } from "@/lib/db";
import { jsonRequest, params, signInAsAdmin, signOut } from "./support/helpers";

const name = (en: string) => ({ ar: "", he: "", en });

beforeEach(async () => {
  await signInAsAdmin();
  await updatePlayers(() => []);
  await updateCoaches(() => []);
  await updateTeams(() => []);
  await updateHighlights(() => []);
  await updateReceipts(() => []);
});

/** What two admins do: both open the item (same version), one saves, then the other. */
async function twoAdmins<T extends { version?: number }>(opts: {
  create: () => Promise<Response>;
  edit: (version: number | undefined, label: string) => Promise<Response>;
  read: () => Promise<T>;
  field: (item: T) => unknown;
}) {
  const created = await opts.create();
  expect([200, 201]).toContain(created.status);
  const opened = (await opts.read()).version; // both admins load this
  const a = await opts.edit(opened, "A");
  expect(a.status).toBe(200);
  const b = await opts.edit(opened, "B"); // B still holds the version A started from
  expect(b.status).toBe(409);
  expect(await b.json()).toMatchObject({ error: "stale", message: expect.stringContaining("Reload") });
  expect(opts.field(await opts.read())).toBe("A"); // A's work was not replaced
  // B reloads and edits again: accepted.
  const reloaded = (await opts.read()).version;
  expect(reloaded).toBe((opened ?? 0) + 1);
  expect((await opts.edit(reloaded, "B")).status).toBe(200);
  expect(opts.field(await opts.read())).toBe("B");
}

describe("two admins editing the same item", () => {
  it("player (POST upsert)", async () => {
    await twoAdmins({
      create: () => savePlayer(jsonRequest({ id: "p1", name: name("start") })),
      edit: (version, label) => savePlayer(jsonRequest({ id: "p1", name: name(label), version })),
      read: async () => (await getPlayers()).find((p) => p.id === "p1")!,
      field: (p) => p.name.en,
    });
  });

  it("player (PATCH)", async () => {
    await twoAdmins({
      create: () => savePlayer(jsonRequest({ id: "p1", name: name("start") })),
      edit: (version, label) => patchPlayer(jsonRequest({ name: name(label), version }), params({ id: "p1" })),
      read: async () => (await getPlayers()).find((p) => p.id === "p1")!,
      field: (p) => p.name.en,
    });
  });

  it("coach (POST upsert and PATCH)", async () => {
    await twoAdmins({
      create: () => saveCoach(jsonRequest({ id: "c1", name: name("start") })),
      edit: (version, label) => saveCoach(jsonRequest({ id: "c1", name: name(label), version })),
      read: async () => (await getCoaches()).find((c) => c.id === "c1")!,
      field: (c) => c.name.en,
    });
    await twoAdmins({
      create: async () => new Response(null, { status: 200 }),
      edit: (version, label) => patchCoach(jsonRequest({ name: name(label), version }), params({ id: "c1" })),
      read: async () => (await getCoaches()).find((c) => c.id === "c1")!,
      field: (c) => c.name.en,
    });
  });

  it("team (POST upsert and PATCH)", async () => {
    const read = async () => (await getTeams()).find((t) => t.id === "t1")!;
    await twoAdmins({
      create: () => saveTeam(jsonRequest({ id: "t1", name: name("start") })),
      edit: (version, label) => saveTeam(jsonRequest({ id: "t1", name: name(label), version })),
      read,
      field: (t) => t.name.en,
    });
    await twoAdmins({
      create: async () => new Response(null, { status: 200 }),
      edit: (version, label) => patchTeam(jsonRequest({ name: name(label), version }), params({ id: "t1" })),
      read,
      field: (t) => t.name.en,
    });
  });

  it("highlight (PATCH)", async () => {
    const created = await (await createHighlight(jsonRequest({ videoUrl: "https://x/v.mp4", caption: name("start") }))).json();
    const id = created.highlight.id as string;
    expect(created.highlight.version).toBe(1);
    const read = async () => (await (await import("@/lib/db")).getHighlights()).find((h) => h.id === id)!;
    await twoAdmins({
      create: async () => new Response(null, { status: 200 }),
      edit: (version, label) => patchHighlight(jsonRequest({ caption: name(label), version }), params({ id })),
      read,
      field: (h) => h.caption.en,
    });
  });

  it("site content (PATCH of the whole document)", async () => {
    await updateContent((c) => ({ ...c, version: undefined }));
    const read = () => getContent();
    await twoAdmins({
      create: async () => new Response(null, { status: 200 }),
      edit: (version, label) => patchContent(jsonRequest({ hero: { title: name(label) }, version }, "http://x/api/content", "PATCH")),
      read,
      field: (c) => c.hero.title.en,
    });
  });
});

describe("version rules", () => {
  it("a new item starts at version 1 and every real change raises it by one", async () => {
    const first = await (await savePlayer(jsonRequest({ id: "p1", name: name("a") }))).json();
    expect(first.player.version).toBe(1);
    const second = await (await savePlayer(jsonRequest({ id: "p1", name: name("b"), version: 1 }))).json();
    expect(second.player.version).toBe(2);
  });

  it("saving what is already stored changes nothing, not even the version (autosave retries are free)", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a") }));
    const again = await savePlayer(jsonRequest({ id: "p1", name: name("a"), version: 1 }));
    expect(again.status).toBe(200);
    expect((await again.json()).player.version).toBe(1);
    expect((await getPlayers())[0].version).toBe(1);
  });

  it("items saved before versions existed count as version 0 and can be edited by a page that has none", async () => {
    await updatePlayers(() => [{ id: "old", name: name("legacy") }]);
    const res = await savePlayer(jsonRequest({ id: "old", name: name("edited") }));
    expect(res.status).toBe(200);
    expect((await getPlayers())[0].version).toBe(1);
  });

  it("an edit that sends no version is refused once the item has one (a page left open from before)", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a") })); // version 1
    expect((await savePlayer(jsonRequest({ id: "p1", name: name("b") }))).status).toBe(409);
    expect((await getPlayers())[0].name.en).toBe("a");
  });

  it("a made-up version is refused, in either direction", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a") }));
    for (const version of [0, 2, 99, -1, "1", null, 1.5]) {
      expect((await savePlayer(jsonRequest({ id: "p1", name: name("x"), version }))).status, String(version)).toBe(409);
    }
    expect((await getPlayers())[0].name.en).toBe("a");
  });

  it("two saves arriving at the same moment cannot both win", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a") }));
    const [x, y] = await Promise.all([
      savePlayer(jsonRequest({ id: "p1", name: name("X"), version: 1 })),
      savePlayer(jsonRequest({ id: "p1", name: name("Y"), version: 1 })),
    ]);
    expect([x.status, y.status].sort()).toEqual([200, 409]);
    expect((await getPlayers())[0].version).toBe(2);
  });

  it("a refused save is admin-only like any save, and is never reached signed out", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a") }));
    signOut();
    expect((await savePlayer(jsonRequest({ id: "p1", name: name("b"), version: 1 }))).status).toBe(401);
  });

  it("a receipt changes a player's balance, so a page that loaded the player before it is told to reload", async () => {
    await savePlayer(jsonRequest({ id: "p1", name: name("a"), paidAmount: 0 }));
    await issueReceipt(jsonRequest({ name: "a", amount: 50, method: "نقدا", playerId: "p1" }));
    expect((await getPlayers())[0]).toMatchObject({ paidAmount: 50, version: 2 });
    expect((await savePlayer(jsonRequest({ id: "p1", name: name("a"), paidAmount: 0, version: 1 }))).status).toBe(409);
    expect((await getPlayers())[0].paidAmount).toBe(50);
  });
});
