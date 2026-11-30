import { beforeEach, describe, expect, it } from "vitest";
import { GET, POST } from "@/app/api/attendance/route";
import { updateAttendance, updateCoaches, updatePlayers, updateTeams } from "@/lib/db";
import { jsonRequest, signInAsAdmin, signInAsCoach, signOut } from "./support/helpers";

const L = { ar: "", he: "", en: "x" };
const team = (id: string, coachIds: string[]) => ({
  id, name: L, description: L, image: "", playerIds: ["p1"], coachIds, matches: [], enabled: true, order: 0, createdAt: "",
});
const post = (body: unknown) => POST(jsonRequest(body));
const get = (q = "") => GET(new Request("http://x/api/attendance" + q));

beforeEach(async () => {
  signOut();
  await updatePlayers(() => [{ id: "p1", name: L }]);
  await updateCoaches(() => [{ id: "c1", name: L, idNumber: "111" }, { id: "c2", name: L, idNumber: "222" }]);
  await updateTeams(() => [team("t1", ["c1"]), team("t2", ["c2"])]);
  await updateAttendance(() => []);
});

describe("attendance", () => {
  it("needs an admin or coach sign-in", async () => {
    expect((await get()).status).toBe(401);
    expect((await post({ teamId: "t1", date: "2026-11-01" })).status).toBe(401);
  });

  it("a coach can take attendance for their own team only", async () => {
    await signInAsCoach("c1");
    expect((await post({ teamId: "t1", date: "2026-11-01", statuses: { p1: "present" } })).status).toBe(201);
    expect((await post({ teamId: "t2", date: "2026-11-01", statuses: {} })).status).toBe(403);
  });

  it("a coach only sees their own teams' sheets", async () => {
    await signInAsAdmin();
    await post({ teamId: "t1", date: "2026-11-01", statuses: {} });
    await post({ teamId: "t2", date: "2026-11-01", statuses: {} });
    signOut();
    await signInAsCoach("c1");
    const { records } = await (await get()).json();
    expect(records.map((r: { teamId: string }) => r.teamId)).toEqual(["t1"]);
  });

  it("a coach cannot sign a sheet as someone else", async () => {
    await signInAsCoach("c1");
    const { record } = await (await post({ teamId: "t1", date: "2026-11-01", statuses: {}, coachId: "c2" })).json();
    expect(record.coachId).toBe("c1");
  });

  it("re-submitting a day replaces that day's sheet instead of adding a second", async () => {
    await signInAsAdmin();
    await post({ teamId: "t1", date: "2026-11-01", statuses: { p1: "present" } });
    await post({ teamId: "t1", date: "2026-11-01", statuses: { p1: "absent" } });
    const { records } = await (await get("?teamId=t1&date=2026-11-01")).json();
    expect(records).toHaveLength(1);
    expect(records[0].statuses).toEqual({ p1: "absent" });
  });

  it("keeps only present/absent for the team's own players, and needs a real team and a YYYY-MM-DD date", async () => {
    await signInAsAdmin();
    const { record } = await (await post({ teamId: "t1", date: "2026-11-01", statuses: { p1: "present", x: "maybe", stranger: "present" } })).json();
    expect(record.statuses).toEqual({ p1: "present" });
    expect((await post({ teamId: "t1", date: "11/01/2026" })).status).toBe(422);
    expect((await post({ teamId: "nope", date: "2026-11-01" })).status).toBe(404);
  });
});
