import { describe, expect, it } from "vitest";
import { formatMatchDateTime, matchDateParts } from "@/lib/matchDate";
import { byDate, matchRound, teamRounds } from "@/lib/rounds";
import { IBBA_SEASON, currentIbbaLink } from "@/lib/ibbaLeagues";
import { localized, localizedWith, parseMatches, strList } from "@/lib/api";

describe("match dates", () => {
  it("reads the stored wall time as written, never shifted by the server's zone", () => {
    const p = matchDateParts({ date: "2026-10-28T20:30" }, "en");
    expect(p).toEqual({ weekday: "Wednesday", date: "28/10/2026", time: "20:30" });
    expect(matchDateParts({ date: "2026-10-28T00:05" }, "en")?.time).toBe("00:05");
  });

  it("names the weekday in each language and has no time for a date-only match", () => {
    expect(matchDateParts({ date: "2026-10-31" }, "he")).toMatchObject({ weekday: "שבת", time: "" });
    expect(formatMatchDateTime({ date: "2026-10-31" }, "ar")).toBe("السبت · 31/10/2026");
  });

  it("returns nothing for a missing or invalid date", () => {
    expect(matchDateParts({ date: "" }, "en")).toBeNull();
    expect(matchDateParts({ date: "soon" }, "en")).toBeNull();
    expect(formatMatchDateTime({ date: "" }, "en")).toBe("");
  });
});

describe("rounds", () => {
  const m = (id: string, date: string, round?: string) => ({ id, date, round });
  it("numbers games by date order unless the admin typed a round", () => {
    const team = { matches: [m("b", "2026-11-08"), m("a", "2026-11-01"), m("c", "2026-11-15", "final")] } as never;
    expect(matchRound(team, { id: "a" })).toBe("1");
    expect(matchRound(team, { id: "b" })).toBe("2");
    expect(matchRound(team, { id: "c" })).toBe("final");
    expect(teamRounds({ matches: [m("u", "")] } as never).size).toBe(0);
  });

  it("sorts earliest first with undated games last", () => {
    expect(byDate([m("u", ""), m("b", "2026-11-08"), m("a", "2026-11-01")]).map((x) => x.id)).toEqual(["a", "b", "u"]);
  });
});

describe("IBBA league link", () => {
  const id = "83088a4d-2ae6-48b2-92f5-ed654d328c02";
  it("fills an empty or last-season link with the current season's league page", () => {
    const want = `https://ibasketball.co.il/league/${IBBA_SEASON}-11/`;
    expect(currentIbbaLink({ id, ibbaLink: undefined })).toBe(want);
    expect(currentIbbaLink({ id, ibbaLink: "https://ibasketball.co.il/league/2025-11/" })).toBe(want);
  });

  it("keeps a link the admin set for this season or any other site, and ignores unknown teams", () => {
    const own = `https://ibasketball.co.il/league/${IBBA_SEASON}-999/`;
    expect(currentIbbaLink({ id, ibbaLink: own })).toBe(own);
    expect(currentIbbaLink({ id, ibbaLink: "https://example.com/x" })).toBe("https://example.com/x");
    expect(currentIbbaLink({ id: "other", ibbaLink: undefined })).toBeUndefined();
  });
});

describe("api helpers", () => {
  it("localized trims and fills all three languages", () => {
    expect(localized({ en: "  A " })).toEqual({ ar: "", he: "", en: "A" });
    expect(localized(null)).toEqual({ ar: "", he: "", en: "" });
  });

  it("localizedWith keeps the old value for fields not sent", () => {
    const old = { ar: "a", he: "h", en: "e" };
    expect(localizedWith(undefined, old)).toBe(old);
    expect(localizedWith({ en: "new" }, old)).toEqual({ ar: "a", he: "h", en: "new" });
  });

  it("strList keeps only non-blank strings", () => {
    expect(strList(["a", "", "  ", 3, "b"])).toEqual(["a", "b"]);
    expect(strList("a")).toEqual([]);
  });

  it("parseMatches gives every match an id and defaults to a home game", () => {
    const [a, b] = parseMatches([{ id: "keep", opponent: { en: "X" } }, { isHome: false, date: "2026-11-01T10:00" }]);
    expect(a.id).toBe("keep");
    expect(a.isHome).toBe(true);
    expect(b.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.isHome).toBe(false);
    expect(parseMatches("nope")).toEqual([]);
  });
});
