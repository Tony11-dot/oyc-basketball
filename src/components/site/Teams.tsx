"use client";

import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n/LanguageProvider";
import type { Coach, Match, Player, Team } from "@/lib/types";
import { formatMatchDateTime } from "@/lib/matchDate";
import { byDate, teamRounds } from "@/lib/rounds";
import { ImageBlock } from "@/components/ui/ImageBlock";
import { SectionHeading } from "./SectionHeading";
import { SectionBg } from "./SectionBg";
import { GameDetailModal } from "./GameDetailModal";
import { cn } from "@/lib/cn";

interface Fixture {
  match: Match;
  team: Team;
}

// Public "Teams" section. Each card opens a full-screen detail sheet listing the
// team's players and matches, plus a link to the team's IBBA page. Tapping a
// match opens the same dramatic team-vs-team detail view used on the Games section.
export function Teams({ teams, players, coaches = [], bg }: { teams: Team[]; players: Player[]; coaches?: Coach[]; bg?: string }) {
  const { t, pick, locale } = useI18n();
  const [openId, setOpenId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Fixture | null>(null);
  const open = teams.find((tm) => tm.id === openId) ?? null;
  const openRounds = open ? teamRounds(open) : null;

  const byId = new Map(players.map((p) => [p.id, p]));
  const teamPlayers = (tm: Team): Player[] => tm.playerIds.map((id) => byId.get(id)).filter((p): p is Player => !!p);
  const coachById = new Map(coaches.map((c) => [c.id, c]));
  const teamCoaches = (tm: Team): Coach[] => (tm.coachIds ?? []).map((id) => coachById.get(id)).filter((c): c is Coach => !!c);

  // Close the detail on Escape.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpenId(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const formatMatch = (m: Match) => formatMatchDateTime(m, locale);

  return (
    <section id="teams" className={`relative scroll-mt-20 overflow-hidden py-20 md:py-28 ${bg ? "flex min-h-screen flex-col justify-center" : ""}`}>
      <SectionBg url={bg} />
      <div className="container-x">
        <SectionHeading eyebrow={t.teams.eyebrow} title={t.teams.heading} subtitle={t.teams.subheading} />

        {teams.length === 0 ? (
          <p className="mt-12 text-center text-muted">{t.teams.empty}</p>
        ) : (
          <div className="mx-auto mt-12 grid max-w-5xl items-stretch gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {teams.map((tm, i) => (
              <motion.article
                key={tm.id}
                initial={{ opacity: 0, y: 24 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true, amount: 0.2 }}
                transition={{ duration: 0.5, delay: (i % 3) * 0.1, ease: [0.22, 1, 0.36, 1] }}
                onClick={() => setOpenId(tm.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setOpenId(tm.id)}
                className="group flex cursor-pointer flex-col overflow-hidden rounded-2xl border border-line bg-white shadow-sm transition-[transform,box-shadow] duration-300 hover:-translate-y-1 hover:shadow-card"
              >
                {/* The admin's crop ratio on phones (one column); a uniform frame
                    in the multi-column grid so every row lines up. */}
                <div
                  className="overflow-hidden [aspect-ratio:var(--team-ar)] sm:[aspect-ratio:16/10]"
                  style={{ "--team-ar": tm.aspectRatio ?? "16 / 10" } as React.CSSProperties}
                >
                  <ImageBlock src={tm.image} alt={pick(tm.name)} rounded="rounded-none" objectPosition={tm.imagePosition} />
                </div>
                <div className="flex flex-1 flex-col p-5 pt-4">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="whitespace-pre-line text-xl font-bold text-ink">{pick(tm.name)}</h3>
                    {tm.number && (
                      <span dir="ltr" className="mt-0.5 shrink-0 rounded-full bg-brand-50 px-2.5 py-0.5 text-sm font-extrabold text-brand-dark">#{tm.number}</span>
                    )}
                  </div>
                  {pick(tm.description) && (
                    <p className="mt-2 line-clamp-3 whitespace-pre-line text-base leading-relaxed text-muted">{pick(tm.description)}</p>
                  )}
                  <div className="mb-4 mt-4 flex flex-wrap gap-3 text-sm font-semibold text-brand-dark">
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden>👥</span> {t.teams.players}: {teamPlayers(tm).length}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span aria-hidden>🏀</span> {t.teams.matches}: {tm.matches.length}
                    </span>
                  </div>
                  <span className="mt-auto inline-flex h-11 items-center justify-center rounded-xl bg-brand px-5 text-base font-semibold text-white transition group-hover:bg-brand-dark">
                    {t.teams.open}
                  </span>
                </div>
              </motion.article>
            ))}
          </div>
        )}
      </div>

      {/* Full-screen detail sheet */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setOpenId(null)}
            className="fixed inset-0 z-[70] overflow-y-auto"
          >
            {/* Backdrop: the custom detail background if set, else the team's own
                photo — blurred + dimmed so it reads as ambience, fixed so it
                covers the full viewport with no dead space while scrolling. */}
            {(() => {
              const bg = open.detailBg || open.image;
              if (!bg) return <div className="fixed inset-0 brand-gradient" />;
              return (
                <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={bg}
                    alt=""
                    style={!open.detailBg ? { objectPosition: open.imagePosition ?? "center" } : undefined}
                    className="h-full w-full scale-110 object-cover blur-lg"
                  />
                  <div className="absolute inset-0 bg-ink/60" />
                </div>
              );
            })()}

            <button
              type="button"
              onClick={() => setOpenId(null)}
              aria-label="Close"
              className="fixed end-4 top-4 z-10 grid size-11 place-items-center rounded-full bg-white/90 text-2xl text-ink shadow-lg transition hover:bg-white"
            >
              ✕
            </button>

            <div className="relative z-0 flex min-h-full items-start justify-center p-4 py-16 md:p-8">
              <motion.div
                initial={{ scale: 0.96, y: 16, opacity: 0 }}
                animate={{ scale: 1, y: 0, opacity: 1 }}
                exit={{ scale: 0.96, opacity: 0 }}
                transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="w-full max-w-3xl overflow-hidden rounded-3xl bg-white shadow-2xl"
              >
                {/* header */}
                <div className="relative">
                  <div className="overflow-hidden" style={{ aspectRatio: open.aspectRatio ?? "16 / 9" }}>
                    <ImageBlock src={open.image} alt={pick(open.name)} rounded="rounded-none" objectPosition={open.imagePosition} />
                  </div>
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-5 md:p-7">
                    <h3 className="whitespace-pre-line text-2xl font-extrabold text-white drop-shadow md:text-4xl">{pick(open.name)}</h3>
                    {open.number && (
                      <span dir="ltr" className="mt-2 inline-block rounded-full bg-white/20 px-3 py-0.5 text-sm font-extrabold text-white backdrop-blur">#{open.number}</span>
                    )}
                  </div>
                </div>

                <div className="space-y-8 p-5 md:p-8">
                  {pick(open.description) && (
                    <p className="whitespace-pre-line text-base leading-relaxed text-muted md:text-lg">{pick(open.description)}</p>
                  )}

                  {open.ibbaLink && (
                    <a
                      href={open.ibbaLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-accent px-5 text-sm font-bold text-brand-darker shadow-sm transition hover:-translate-y-0.5 hover:bg-accent-dark hover:text-white"
                    >
                      🔗 {t.teams.teamIbba}
                    </a>
                  )}

                  {/* Coaches */}
                  {teamCoaches(open).length > 0 && (
                    <div>
                      <h4 className="text-sm font-bold uppercase tracking-wider text-brand">{t.teams.coaches}</h4>
                      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {teamCoaches(open).map((co) => (
                          <div key={co.id} className="overflow-hidden rounded-2xl border border-line">
                            <div className="relative" style={{ aspectRatio: co.aspectRatio ?? "4 / 5" }}>
                              <ImageBlock src={co.image} alt={pick(co.name)} icon="user" rounded="rounded-none" objectPosition={co.imagePosition} />
                            </div>
                            <div className="p-3">
                              <p className="truncate text-sm font-bold text-ink">{pick(co.name)}</p>
                              {co.phone && (
                                <a href={`tel:${co.phone}`} dir="ltr" className="truncate text-xs font-semibold text-brand-dark hover:underline">📞 {co.phone}</a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Players */}
                  <div>
                    <h4 className="text-sm font-bold uppercase tracking-wider text-brand">{t.teams.players}</h4>
                    {teamPlayers(open).length === 0 ? (
                      <p className="mt-3 text-sm text-muted">{t.teams.noPlayers}</p>
                    ) : (
                      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3">
                        {teamPlayers(open).map((p) => (
                          <div key={p.id} className="overflow-hidden rounded-2xl border border-line">
                            <div className="relative" style={{ aspectRatio: p.aspectRatio ?? "4 / 5" }}>
                              <ImageBlock src={p.image} alt={pick(p.name)} icon="user" rounded="rounded-none" objectPosition={p.imagePosition} />
                              {p.number && (
                                <span className="absolute end-2 top-2 grid size-8 place-items-center rounded-full bg-brand text-sm font-extrabold text-white shadow">
                                  {p.number}
                                </span>
                              )}
                            </div>
                            <div className="p-3">
                              <p className="truncate text-sm font-bold text-ink">{pick(p.name)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Matches */}
                  <div>
                    <h4 className="text-sm font-bold uppercase tracking-wider text-brand">{t.teams.matches}</h4>
                    {open.matches.length === 0 ? (
                      <p className="mt-3 text-sm text-muted">{t.teams.noMatches}</p>
                    ) : (
                      <ul className="mt-4 space-y-3">
                        {byDate(open.matches).map((m) => ({ m, round: openRounds?.get(m.id) })).map(({ m, round }) => (
                          <li
                            key={m.id}
                            onClick={() => setSelected({ match: m, team: open })}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSelected({ match: m, team: open })}
                            className={cn(
                              "cursor-pointer rounded-2xl border border-line p-4 transition hover:-translate-y-0.5 hover:shadow-card border-s-4",
                              m.isHome === false ? "border-s-accent" : "border-s-brand-200",
                            )}
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-bold text-muted">{t.teams.vs}</span>
                              {m.opponentLogo && (
                                <span className="size-6 overflow-hidden rounded-full">
                                  <ImageBlock src={m.opponentLogo} alt={pick(m.opponent)} rounded="rounded-none" />
                                </span>
                              )}
                              <span className="text-base font-bold text-ink">{pick(m.opponent)}</span>
                              {m.opponentNumber && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-bold text-slate-500">#{m.opponentNumber}</span>
                              )}
                              <span
                                className={cn(
                                  "rounded-full border px-2.5 py-0.5 text-xs font-bold",
                                  m.isHome === false
                                    ? "border-accent bg-accent text-white"
                                    : "border-line bg-white text-ink",
                                )}
                              >
                                {m.isHome === false ? t.teams.away : t.teams.home}
                              </span>
                              {round && (
                                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-500">
                                  {t.teams.round} {round}
                                </span>
                              )}
                            </div>
                            {formatMatch(m) && <p className="mt-1.5 text-sm text-muted">🗓️ {formatMatch(m)}</p>}
                            {m.isHome === false && (
                              <>
                                {pick(m.where) && <p className="mt-0.5 text-sm text-muted">📍 {t.teams.at} {pick(m.where)}</p>}
                                {m.contactName && pick(m.contactName) && (
                                  <p className="mt-0.5 text-sm text-muted">🧑‍💼 {t.teams.responsible}: {pick(m.contactName)}</p>
                                )}
                                {m.contactPhone && (
                                  <p className="mt-0.5 text-sm text-muted">
                                    📞 <a href={`tel:${m.contactPhone}`} dir="ltr" onClick={(e) => e.stopPropagation()} className="font-semibold text-brand-dark hover:underline">{m.contactPhone}</a>
                                  </p>
                                )}
                              </>
                            )}
                            {m.ibbaLink && (
                              <a
                                href={m.ibbaLink}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="mt-2 inline-flex items-center gap-1.5 text-sm font-bold text-brand-dark transition hover:text-brand"
                              >
                                🔗 {t.teams.viewIbba}
                              </a>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {selected && (
        <GameDetailModal match={selected.match} team={selected.team} onClose={() => setSelected(null)} />
      )}
    </section>
  );
}
