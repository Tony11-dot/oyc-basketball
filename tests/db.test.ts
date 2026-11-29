import { describe, expect, it } from "vitest";
import { getCoaches, getPlayers, getTeams, updateCoaches, updatePlayers, updateTeams } from "@/lib/db";
import type { Team } from "@/lib/types";

const L = { ar: "", he: "", en: "x" };
const team = (over: Partial<Team>): Team => ({
  id: "t1", name: L, description: L, image: "", playerIds: [], coachIds: [], matches: [], enabled: true, order: 0, createdAt: "", ...over,
});

describe("storage", () => {
  it("starts empty and keeps what was written", async () => {
    expect(await getPlayers()).toEqual([]);
    await updatePlayers(() => [{ id: "p1", name: L }]);
    expect((await getPlayers()).map((p) => p.id)).toEqual(["p1"]);
  });

  it("does not lose updates made at the same time", async () => {
    await updateCoaches(() => []);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => updateCoaches((list) => [...list, { id: `c${i}`, name: L }])),
    );
    expect(await getCoaches()).toHaveLength(20);
  });

  it("teams drop players and coaches that no longer exist, and the cleanup is saved", async () => {
    await updatePlayers(() => [{ id: "p1", name: L }]);
    await updateCoaches(() => [{ id: "c1", name: L }]);
    await updateTeams(() => [team({ playerIds: ["p1", "gone"], coachIds: ["c1", "gone"] })]);
    const [t] = await getTeams();
    expect(t.playerIds).toEqual(["p1"]);
    expect(t.coachIds).toEqual(["c1"]);
    let stored: Team[] = [];
    await updateTeams((l) => (stored = l));
    expect(stored[0].playerIds).toEqual(["p1"]);
  });

  it("a match saved before home/away existed is a home game unless it has a contact person", async () => {
    const old = (id: string, extra: object) => ({ id, opponent: L, date: "2026-11-01T10:00", where: L, ...extra }) as never;
    await updateTeams(() => [team({ matches: [old("m1", {}), old("m2", { contactPhone: "050" })] })]);
    const [t] = await getTeams();
    expect(t.matches.map((m) => m.isHome)).toEqual([true, false]);
  });

  it("untouched sample entries from old versions are purged, edited ones are kept", async () => {
    const { demoPlayers } = await import("@/lib/demoData");
    const sample = demoPlayers[0];
    await updatePlayers(() => [sample, { ...demoPlayers[1], phone: "050-edited" }, { id: "mine", name: L }]);
    const left = (await getPlayers()).map((p) => p.id);
    expect(left).not.toContain(sample.id);
    expect(left).toContain(demoPlayers[1].id);
    expect(left).toContain("mine");
  });
});
