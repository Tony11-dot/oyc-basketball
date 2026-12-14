"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { useI18n } from "@/lib/i18n/LanguageProvider";
import type { Match, Player, Team } from "@/lib/types";
import { matchDateParts } from "@/lib/matchDate";
import { teamRounds } from "@/lib/rounds";
import { ImageBlock } from "@/components/ui/ImageBlock";
import { Logo } from "@/components/ui/Logo";
import { SectionHeading } from "./SectionHeading";
import { SectionBg } from "./SectionBg";
import { GameDetailModal } from "./GameDetailModal";
import { cn } from "@/lib/cn";
import { useIsClient } from "@/lib/browserStore";

interface Fixture {
  match: Match;
  team: Team;
}

type LocationFilter = "all" | "home" | "away";

// Public "Games" section. Aggregates every team's fixtures into one schedule in
// date order, filterable by teams (several at once), player, home/away and round.
// Tapping a fixture opens a dramatic team-vs-team detail view. The data comes
// straight from the teams' matches — the single source managed in admin.
export function Games({ teams, players, bg }: { teams: Team[]; players: Player[]; bg?: string }) {
  const { t, pick, locale } = useI18n();
  const [teamFilter, setTeamFilter] = useState<string[]>([]); // empty = all teams
  const [playerFilter, setPlayerFilter] = useState<string>("all");
  const [locationFilter, setLocationFilter] = useState<LocationFilter>("all");
  const [roundFilter, setRoundFilter] = useState<string>("all");
  const [selected, setSelected] = useState<Fixture | null>(null);

  // Round of every fixture, per team (admin's label, else its schedule position).
  const rounds = useMemo(() => new Map(teams.map((tm) => [tm.id, teamRounds(tm)])), [teams]);

  // Every round label in use, in natural order (1, 2, … 10), for the filter.
  const roundOptions = useMemo(
    () =>
      [...new Set([...rounds.values()].flatMap((m) => [...m.values()]))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    [rounds],
  );

  // Flatten all fixtures and sort ascending by date (undated games sort last).
  const fixtures = useMemo<Fixture[]>(() => {
    const all: Fixture[] = [];
    for (const team of teams) for (const match of team.matches) all.push({ match, team });
    return all.sort((a, b) => {
      const da = a.match.date ? +new Date(a.match.date) : Infinity;
      const db = b.match.date ? +new Date(b.match.date) : Infinity;
      return da - db;
    });
  }, [teams]);

  // Computed after mount so SSR and the first client render agree (avoids a
  // hydration mismatch on the upcoming/past label and ordering).
  const [openedAt] = useState(() => Date.now());
  const now = useIsClient() ? openedAt : null;

  const visible = useMemo(
    () =>
      fixtures.filter(({ match, team }) => {
        if (teamFilter.length > 0 && !teamFilter.includes(team.id)) return false;
        if (playerFilter !== "all" && !team.playerIds.includes(playerFilter)) return false;
        if (locationFilter === "home" && match.isHome === false) return false;
        if (locationFilter === "away" && match.isHome !== false) return false;
        if (roundFilter !== "all" && rounds.get(team.id)?.get(match.id) !== roundFilter) return false;
        return true;
      }),
    [fixtures, teamFilter, playerFilter, locationFilter, roundFilter, rounds],
  );

  // The list stays in date order but opens at the next upcoming game — a season
  // can hold 100+ fixtures, so what's next matters. Earlier games are revealed
  // above it on demand, later ones a page at a time below; any filter change
  // starts again from the next game.
  const PAGE = 8;
  const filterKey = JSON.stringify([teamFilter, playerFilter, locationFilter, roundFilter]);
  const [paging, setPaging] = useState({ key: filterKey, limit: PAGE, earlier: 0 });
  const { limit, earlier } = paging.key === filterKey ? paging : { limit: PAGE, earlier: 0 };
  const page = (more: Partial<{ limit: number; earlier: number }>) => setPaging({ key: filterKey, limit, earlier, ...more });
  const firstUpcoming = useMemo(() => {
    if (now == null) return 0;
    const i = visible.findIndex((f) => !f.match.date || +new Date(f.match.date) >= now);
    // All games past: open on the last page of results rather than an empty list.
    return i === -1 ? Math.max(0, visible.length - PAGE) : i;
  }, [visible, now]);
  const start = Math.max(0, firstUpcoming - earlier);
  const end = firstUpcoming + limit;

  const selectCls =
    "h-11 rounded-xl border border-line bg-white px-3.5 text-sm font-semibold text-ink outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10";

  return (
    <section id="games" className={`relative scroll-mt-20 overflow-hidden bg-surface py-20 md:py-28 ${bg ? "flex min-h-screen flex-col justify-center" : ""}`}>
      <SectionBg url={bg} />
      <div className="container-x">
        <SectionHeading eyebrow={t.games.eyebrow} title={t.games.heading} subtitle={t.games.subheading} />

        {fixtures.length === 0 ? (
          <p className="mt-12 text-center text-muted">{t.games.empty}</p>
        ) : (
          <>
            {/* Filters */}
            <div className="mx-auto mt-10 flex max-w-3xl flex-wrap items-center justify-center gap-3">
              <TeamMultiSelect teams={teams} value={teamFilter} onChange={setTeamFilter} className={selectCls} />
              <select value={playerFilter} onChange={(e) => setPlayerFilter(e.target.value)} className={selectCls} aria-label={t.games.filterPlayer}>
                <option value="all">{t.games.allPlayers}</option>
                {players.map((p) => (
                  <option key={p.id} value={p.id}>{pick(p.name)}</option>
                ))}
              </select>
              <select
                value={locationFilter}
                onChange={(e) => setLocationFilter(e.target.value as LocationFilter)}
                className={selectCls}
                aria-label={t.games.filterLocation}
              >
                <option value="all">{t.games.allLocations}</option>
                <option value="home">{t.games.home}</option>
                <option value="away">{t.games.away}</option>
              </select>
              {roundOptions.length > 0 && (
                <select value={roundFilter} onChange={(e) => setRoundFilter(e.target.value)} className={selectCls} aria-label={t.games.filterRound}>
                  <option value="all">{t.games.allRounds}</option>
                  {roundOptions.map((r) => (
                    <option key={r} value={r}>{t.games.round} {r}</option>
                  ))}
                </select>
              )}
            </div>

            {visible.length === 0 ? (
              <p className="mt-10 text-center text-muted">{t.games.empty}</p>
            ) : (
              <>
              {start > 0 && (
                <div className="mt-10 text-center">
                  <button
                    type="button"
                    onClick={() => page({ earlier: earlier + PAGE * 2 })}
                    className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-3 text-sm font-bold text-brand-dark shadow-sm transition hover:-translate-y-0.5 hover:shadow-card"
                  >
                    ↑ {t.games.showEarlier} <span className="text-muted">({start})</span>
                  </button>
                </div>
              )}
              <ul className={cn("mx-auto max-w-3xl space-y-5", start > 0 ? "mt-6" : "mt-10")}>
                {visible.slice(start, end).map(({ match, team }, i) => {
                  const past = now != null && match.date ? +new Date(match.date) < now : false;
                  const dp = matchDateParts(match, locale);
                  const round = rounds.get(team.id)?.get(match.id);
                  return (
                    <motion.li
                      key={`${team.id}-${match.id}`}
                      initial={{ opacity: 0, y: 16 }}
                      whileInView={{ opacity: 1, y: 0 }}
                      viewport={{ once: true, amount: 0.2 }}
                      transition={{ duration: 0.4, delay: Math.min(i, 6) * 0.05 }}
                      onClick={() => setSelected({ match, team })}
                      className={cn(
                        "group relative cursor-pointer overflow-hidden rounded-3xl text-white shadow-lg ring-1 ring-black/5 transition duration-300 hover:-translate-y-1 hover:shadow-2xl focus-within:ring-4 focus-within:ring-white",
                        match.isHome === false
                          ? "bg-gradient-to-br from-brand-darker via-accent-dark to-accent"
                          : "bg-gradient-to-br from-brand-darker via-brand-dark to-brand-light",
                        past && "opacity-60 saturate-50",
                      )}
                    >
                      {/* The card's keyboard way in: a real button under the content, so the list stays a list */}
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setSelected({ match, team }); }}
                        className="absolute inset-0 cursor-pointer rounded-3xl focus:outline-none"
                      >
                        <span className="sr-only">{`${pick(team.name)} ${t.games.vs} ${pick(match.opponent)}`}</span>
                      </button>
                      {/* Full team photo (the squad) as a wide banner, fading into the card */}
                      <div className="relative w-full overflow-hidden" style={{ aspectRatio: team.aspectRatio ?? "16 / 9" }}>
                        <ImageBlock src={team.image} alt={pick(team.name)} rounded="rounded-none" objectPosition={team.imagePosition} className="transition duration-500 group-hover:scale-105" />
                        <div
                          className={cn(
                            "pointer-events-none absolute inset-0 bg-gradient-to-t via-transparent to-black/30",
                            match.isHome === false ? "from-accent-dark" : "from-brand-dark",
                          )}
                        />
                          {/* Badges */}
                          <div className="absolute inset-x-0 top-0 flex flex-wrap items-center gap-2 p-4 md:p-5">
                            <span
                              className={cn(
                                "rounded-full px-3 py-1 text-xs font-black uppercase tracking-wider md:text-sm",
                                match.isHome === false ? "bg-white text-accent-dark" : "bg-white text-brand-dark",
                              )}
                            >
                              {match.isHome === false ? t.games.away : t.games.home}
                            </span>
                            <span
                              className={cn(
                                "rounded-full px-3 py-1 text-xs font-bold md:text-sm",
                                past ? "bg-white/15 text-white/70" : "bg-emerald-400 text-emerald-950",
                              )}
                            >
                              {past ? t.games.past : t.games.upcoming}
                            </span>
                            {round && (
                              <span className="rounded-full bg-black/40 px-3 py-1 text-xs font-black text-white ring-1 ring-white/30 backdrop-blur-sm md:text-sm">
                                {t.games.round} {round}
                              </span>
                            )}
                          </div>

                      </div>
                      <div className="relative p-5 pt-3 md:p-7 md:pt-4">
                        {/* Team vs opponent */}
                        <div className="mt-5 flex items-center justify-between gap-3">
                          <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
                            <span className="grid size-20 place-items-center rounded-2xl bg-white p-2 shadow-xl ring-4 ring-white/80 md:size-28">
                              <Logo className="h-full w-auto" />
                            </span>
                            <span className="line-clamp-2 text-base font-black leading-tight drop-shadow md:text-xl">{pick(team.name)}</span>
                          </div>
                          <span className="shrink-0 text-3xl font-black italic tracking-tighter text-white/90 drop-shadow-lg md:text-5xl">
                            {t.games.vs}
                          </span>
                          <div className="flex min-w-0 flex-1 flex-col items-center gap-2 text-center">
                            <span className="size-20 overflow-hidden rounded-full bg-white/10 shadow-xl ring-4 ring-white/30 md:size-28">
                              <ImageBlock src={match.opponentLogo} alt={pick(match.opponent)} rounded="rounded-none" />
                            </span>
                            <span className="line-clamp-2 text-base font-black leading-tight drop-shadow md:text-xl">
                              {pick(match.opponent)}
                              {match.opponentNumber && <span className="ms-1 text-sm font-bold text-white/60">#{match.opponentNumber}</span>}
                            </span>
                          </div>
                        </div>

                        {/* Date + time — big and unambiguous */}
                        {dp && (
                          <div className="mt-6 grid grid-cols-2 overflow-hidden rounded-2xl bg-black/30 text-center ring-1 ring-white/15 backdrop-blur-sm">
                            <div className="px-3 py-3">
                              <p className="text-xs font-bold text-white/60 md:text-sm">🗓️ {dp.weekday}</p>
                              <p dir="ltr" className="mt-0.5 text-2xl font-black tabular-nums tracking-tight md:text-3xl">{dp.date}</p>
                            </div>
                            <div className="border-s border-white/15 px-3 py-3">
                              <p className="text-xs font-bold text-white/60 md:text-sm">⏰</p>
                              <p dir="ltr" className="mt-0.5 text-2xl font-black tabular-nums tracking-tight md:text-3xl">{dp.time}</p>
                            </div>
                          </div>
                        )}

                        {match.isHome === false && (
                          <div className="mt-4 space-y-1 text-sm font-semibold text-white/85 md:text-base">
                            {pick(match.where) && <p>📍 {t.games.at} {pick(match.where)}</p>}
                            {match.contactName && pick(match.contactName) && (
                              <p>🧑‍💼 {t.games.responsible}: {pick(match.contactName)}</p>
                            )}
                            {match.contactPhone && (
                              <p>
                                📞 <a href={`tel:${match.contactPhone}`} dir="ltr" onClick={(e) => e.stopPropagation()} className="font-bold text-white underline-offset-2 hover:underline">{match.contactPhone}</a>
                              </p>
                            )}
                          </div>
                        )}
                        {match.ibbaLink && (
                          <a
                            href={match.ibbaLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white transition hover:bg-white/25"
                          >
                            🔗 {t.games.viewIbba}
                          </a>
                        )}
                      </div>
                    </motion.li>
                  );
                })}
              </ul>
              {visible.length > end && (
                <div className="mt-6 text-center">
                  <button
                    type="button"
                    onClick={() => page({ limit: limit + PAGE * 2 })}
                    className="inline-flex items-center gap-2 rounded-xl border border-line bg-white px-5 py-3 text-sm font-bold text-brand-dark shadow-sm transition hover:-translate-y-0.5 hover:shadow-card"
                  >
                    {t.games.showMore} <span className="text-muted">({visible.length - end})</span>
                  </button>
                </div>
              )}
              </>
            )}
          </>
        )}
      </div>

      {selected && (
        <GameDetailModal match={selected.match} team={selected.team} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}

// Team filter that takes several teams at once: a select-styled button opening
// a checklist. No teams ticked means every team.
function TeamMultiSelect({
  teams,
  value,
  onChange,
  className,
}: {
  teams: Team[];
  value: string[];
  onChange: (ids: string[]) => void;
  className: string;
}) {
  const { t, pick } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  const label =
    value.length === 0
      ? t.games.allTeams
      : value.length === 1
        ? pick(teams.find((tm) => tm.id === value[0])?.name ?? { ar: "", he: "", en: "" })
        : `${t.games.teamsSelected} (${value.length})`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t.games.filterTeam}
        className={cn(className, "inline-flex max-w-[16rem] items-center gap-2", value.length > 0 && "border-brand text-brand-dark")}
      >
        <span className="truncate">{label}</span>
        <span aria-hidden className={cn("text-xs transition", open && "rotate-180")}>▾</span>
      </button>
      {open && (
        <ul
          role="listbox"
          aria-multiselectable="true"
          className="absolute start-0 z-20 mt-2 max-h-80 w-64 overflow-y-auto rounded-xl border border-line bg-white py-1 shadow-card"
        >
          <li>
            <button
              type="button"
              role="option"
              aria-selected={value.length === 0}
              onClick={() => onChange([])}
              className={cn(
                "flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm transition hover:bg-brand-50",
                value.length === 0 ? "font-bold text-brand-dark" : "text-ink",
              )}
            >
              <Check checked={value.length === 0} />
              {t.games.allTeams}
            </button>
          </li>
          {teams.map((tm) => {
            const on = value.includes(tm.id);
            return (
              <li key={tm.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={on}
                  onClick={() => toggle(tm.id)}
                  className={cn(
                    "flex w-full items-center gap-3 px-4 py-2.5 text-start text-sm transition hover:bg-brand-50",
                    on ? "font-bold text-brand-dark" : "text-ink",
                  )}
                >
                  <Check checked={on} />
                  {pick(tm.name)}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function Check({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "grid size-5 shrink-0 place-items-center rounded-md border text-xs font-black transition",
        checked ? "border-brand bg-brand text-white" : "border-line bg-white text-transparent",
      )}
    >
      ✓
    </span>
  );
}
