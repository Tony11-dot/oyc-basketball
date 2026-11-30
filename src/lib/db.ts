// Storage layer. In production it uses Upstash Redis (Vercel KV); locally — when
// no KV env vars are set — it falls back to JSON files so dev keeps working.
// Everything goes through these helpers so the backend stays swappable.
import "server-only";
import { promises as fs } from "fs";
import { randomUUID } from "crypto";
import path from "path";
import { DATA_DIR } from "./dataDir";
import { redis, useRedis } from "./redis";
import type { AdminSettings, AdminUser, AuditEntry, AttendanceRecord, Coach, Highlight, Player, Receipt, Registration, SiteContent, Team } from "./types";
import { demoCoaches, demoGallery, demoHighlights, demoPlayers, demoStaff, demoTeams, demoVolunteers } from "./demoData";
import { currentIbbaLink } from "./ibbaLeagues";
import { seedAttendance, seedCoaches, seedHighlights, seedPlayers, seedReceipts, seedRegistrations, seedTeams, seedContent } from "./seed";

// Local-dev file storage (only used when Redis isn't configured): see ./dataDir.

// Serialise writes per-key to avoid lost updates within a single instance.
const locks = new Map<string, Promise<unknown>>();

// Every write reads the whole list, changes it and writes it all back. On Vercel
// two instances can do that at the same moment (two families registering at once)
// and one write would silently replace the other. So with Redis a short-lived
// lock key is taken across instances as well. It is best effort on purpose: if the
// lock cannot be taken in time (or Redis misbehaves) the write goes ahead without
// it: a save that goes ahead is better than one that is refused.
const LOCK_TTL_SECONDS = 15;
const LOCK_WAIT_MS = 6000;
const RELEASE_IF_MINE =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

async function acquireRemoteLock(key: string): Promise<(() => Promise<void>) | null> {
  if (!useRedis) return null;
  const lockKey = `lock:${key}`;
  const token = randomUUID();
  try {
    const r = await redis();
    const deadline = Date.now() + LOCK_WAIT_MS;
    let delay = 25;
    for (;;) {
      const got = await r.set(lockKey, token, { nx: true, ex: LOCK_TTL_SECONDS });
      if (got) {
        return async () => {
          try {
            await r.eval(RELEASE_IF_MINE, [lockKey], [token]);
          } catch {
            /* the lock expires by itself */
          }
        };
      }
      if (Date.now() >= deadline) return null;
      await new Promise((res) => setTimeout(res, delay + Math.random() * delay));
      delay = Math.min(delay * 2, 400);
    }
  } catch (e) {
    console.error("[db] lock failed, writing without it:", e);
    return null;
  }
}

// ---- Sample-data purge --------------------------------------------------------
// Earlier versions seeded sample teams/players/coaches/etc. into a fresh
// database. Any stored copy the admin never touched is removed on read (and the
// cleaned value written back). Anything the admin edited — even a single field —
// no longer matches and is kept as their own data.

/** JSON with sorted keys, so equality doesn't depend on property order. */
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, val) =>
    val && typeof val === "object" && !Array.isArray(val)
      ? Object.fromEntries(Object.keys(val).sort().map((k) => [k, (val as Record<string, unknown>)[k]]))
      : val,
  );
}

/** Drops list items identical to the sample item with the same id. */
function withoutDemo<T extends { id: string }>(list: T[], demo: T[]): T[] {
  const byId = new Map(demo.map((d) => [d.id, stable(d)]));
  const out = list.filter((item) => byId.get(item.id) !== stable(item));
  return out.length === list.length ? list : out;
}

function purgeTeams(teams: Team[]): Team[] {
  let changed = false;
  const out: Team[] = [];
  for (const t of teams) {
    const demo = demoTeams.find((d) => d.id === t.id);
    if (!demo) {
      out.push(t);
      continue;
    }
    // Strip untouched sample fixtures, then drop the team itself if what's left
    // is still just the untouched sample team (roster links aside — those only
    // pointed at sample players/coaches).
    const matches = withoutDemo(t.matches, demo.matches);
    const rest = (x: Team) => stable({ ...x, playerIds: [], coachIds: [], matches: [] });
    if (matches.length === 0 && rest(t) === rest(demo)) {
      changed = true;
      continue;
    }
    if (matches !== t.matches) changed = true;
    out.push(matches === t.matches ? t : { ...t, matches });
  }
  return changed ? out : teams;
}

function purgeContent(c: SiteContent): SiteContent {
  const gallery = c.gallery && withoutDemo(c.gallery, demoGallery);
  const staff = c.staff && withoutDemo(c.staff, demoStaff);
  const volunteers = c.volunteers && withoutDemo(c.volunteers, demoVolunteers);
  return gallery === c.gallery && staff === c.staff && volunteers === c.volunteers
    ? c
    : { ...c, gallery, staff, volunteers };
}

const PURGE: Record<string, (v: never) => unknown> = {
  players: (v: Player[]) => withoutDemo(v, demoPlayers),
  coaches: (v: Coach[]) => withoutDemo(v, demoCoaches),
  highlights: (v: Highlight[]) => withoutDemo(v, demoHighlights),
  teams: purgeTeams,
  content: purgeContent,
};

async function read<T>(key: string, fallback: T): Promise<T> {
  const val = await readRaw<T>(key, fallback);
  const purge = PURGE[key] as ((v: T) => T) | undefined;
  if (!purge) return val;
  const cleaned = purge(val);
  if (cleaned !== val) {
    try {
      await write(key, cleaned);
    } catch {
      /* serve the cleaned view regardless */
    }
  }
  return cleaned;
}

async function readRaw<T>(key: string, fallback: T): Promise<T> {
  if (useRedis) {
    const r = await redis();
    const val = await r.get<T>(key);
    if (val == null) {
      await r.set(key, fallback);
      return fallback;
    }
    return val;
  }
  await fs.mkdir(DATA_DIR, { recursive: true });
  const file = path.join(DATA_DIR, `${key}.json`);
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as T;
  } catch {
    await fs.writeFile(file, JSON.stringify(fallback, null, 2), "utf8");
    return fallback;
  }
}

async function write<T>(key: string, value: T): Promise<void> {
  if (useRedis) {
    const r = await redis();
    await r.set(key, value);
    return;
  }
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(path.join(DATA_DIR, `${key}.json`), JSON.stringify(value, null, 2), "utf8");
}

/** Run a read-modify-write against a key under a per-key lock. */
async function mutate<T>(key: string, fn: (current: T) => T | Promise<T>, fallback: T): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  locks.set(key, prev.then(() => next));
  await prev;
  const unlock = await acquireRemoteLock(key);
  try {
    const current = await read<T>(key, fallback);
    const updated = await fn(current);
    await write(key, updated);
    return updated;
  } finally {
    await unlock?.();
    release();
  }
}

// ---- Registrations ----------------------------------------------------------

export const getRegistrations = () => read<Registration[]>("registrations", seedRegistrations);

export const updateRegistrations = (fn: (list: Registration[]) => Registration[]) =>
  mutate<Registration[]>("registrations", fn, seedRegistrations);

// ---- Players (shared roster pool) -------------------------------------------

export const getPlayers = () => read<Player[]>("players", seedPlayers);

export const updatePlayers = (fn: (list: Player[]) => Player[]) =>
  mutate<Player[]>("players", fn, seedPlayers);

// ---- Coaches (shared pool) --------------------------------------------------

export const getCoaches = () => read<Coach[]>("coaches", seedCoaches);

export const updateCoaches = (fn: (list: Coach[]) => Coach[]) =>
  mutate<Coach[]>("coaches", fn, seedCoaches);

// ---- Attendance -------------------------------------------------------------

export const getAttendance = () => read<AttendanceRecord[]>("attendance", seedAttendance);

export const updateAttendance = (fn: (list: AttendanceRecord[]) => AttendanceRecord[]) =>
  mutate<AttendanceRecord[]>("attendance", fn, seedAttendance);

// ---- Teams ------------------------------------------------------------------

/**
 * Teams are always served with their rosters sanitized: any playerIds/coachIds
 * that no longer resolve to an existing player/coach are dropped, so counts and
 * lists are accurate everywhere (admin, public site, coach portal). When stale
 * ids are found the cleanup is also written back, permanently healing the data.
 */
export async function getTeams(): Promise<Team[]> {
  const [teams, players, coaches] = await Promise.all([
    read<Team[]>("teams", seedTeams),
    read<Player[]>("players", seedPlayers),
    read<Coach[]>("coaches", seedCoaches),
  ]);
  const pids = new Set(players.map((p) => p.id));
  const cids = new Set(coaches.map((c) => c.id));
  // Backfill home/away on older matches saved before that field existed: a
  // recorded contact person only ever makes sense for an away fixture, so its
  // presence is the signal; everything else defaults to a home game.
  const healMatch = (m: Team["matches"][number]): Team["matches"][number] => {
    if (m.isHome !== undefined) return m;
    const hasContact = Boolean(m.contactName?.ar || m.contactName?.he || m.contactName?.en || m.contactPhone);
    return { ...m, isHome: !hasContact };
  };
  const clean = (t: Team): Team => {
    const playerIds = t.playerIds.filter((id) => pids.has(id));
    const coachIds = (t.coachIds ?? []).filter((id) => cids.has(id));
    const matches = t.matches.map(healMatch);
    const matchesChanged = matches.some((m, i) => m !== t.matches[i]);
    // Point the team at its IBBA league page for the current season.
    const ibbaLink = currentIbbaLink(t);
    return playerIds.length !== t.playerIds.length || coachIds.length !== (t.coachIds ?? []).length || matchesChanged || ibbaLink !== t.ibbaLink
      ? { ...t, playerIds, coachIds, matches, ibbaLink }
      : t;
  };
  const cleaned = teams.map(clean);
  if (cleaned.some((t, i) => t !== teams[i])) {
    // Self-heal in storage (re-filter inside the lock so a concurrent update
    // isn't clobbered). Never let a healing hiccup break the read path.
    try {
      await mutate<Team[]>("teams", (cur) => cur.map(clean), seedTeams);
    } catch {
      /* serve the cleaned view regardless */
    }
  }
  return cleaned;
}

export const updateTeams = (fn: (list: Team[]) => Team[]) =>
  mutate<Team[]>("teams", fn, seedTeams);

// ---- Highlights -------------------------------------------------------------

// Placeholder reels from early development (stock tech-promo clips and the old
// seeded YouTube link). They're dropped on read and the cleanup written back.
const PLACEHOLDER_REELS = [
  "clip-COBp2LgM13sX4th4NUNShR1nADqe2C.mp4",
  "clip-WqOpVIAoKVE30oGBwH5qwmyFxA4dJx.mp4",
  "clip-nF6BnrNTMuz6bW3l3894eFa0j1oza3.mp4",
  "youtube.com/watch?v=dQw4w9WgXcQ",
];
const isPlaceholderReel = (h: Highlight) =>
  PLACEHOLDER_REELS.some((p) => h.videoUrl?.includes(p) || h.embedUrl?.includes(p));

export async function getHighlights(): Promise<Highlight[]> {
  const list = await read<Highlight[]>("highlights", seedHighlights);
  if (!list.some(isPlaceholderReel)) return list;
  try {
    await mutate<Highlight[]>("highlights", (cur) => cur.filter((h) => !isPlaceholderReel(h)), seedHighlights);
  } catch {
    /* serve the cleaned view regardless */
  }
  return list.filter((h) => !isPlaceholderReel(h));
}

export const updateHighlights = (fn: (list: Highlight[]) => Highlight[]) =>
  mutate<Highlight[]>("highlights", fn, seedHighlights);

// ---- Site content -----------------------------------------------------------

export const getContent = () => read<SiteContent>("content", seedContent);

export const updateContent = (fn: (c: SiteContent) => SiteContent) =>
  mutate<SiteContent>("content", fn, seedContent);

// ---- Receipts ---------------------------------------------------------------

export const getReceipts = () => read<Receipt[]>("receipts", seedReceipts);

export const updateReceipts = (fn: (list: Receipt[]) => Receipt[]) =>
  mutate<Receipt[]>("receipts", fn, seedReceipts);

// ---- Admin settings ---------------------------------------------------------

export const getSettings = () => read<AdminSettings>("settings", {});

export const updateSettings = (fn: (s: AdminSettings) => AdminSettings) =>
  mutate<AdminSettings>("settings", fn, {});

// ---- Admin users and audit trail ---------------------------------------------

export const getAdminUsers = () => read<AdminUser[]>("adminUsers", []);

export const updateAdminUsers = (fn: (list: AdminUser[]) => AdminUser[]) =>
  mutate<AdminUser[]>("adminUsers", fn, []);

export const getAudit = () => read<AuditEntry[]>("audit", []);

export const updateAudit = (fn: (list: AuditEntry[]) => AuditEntry[]) =>
  mutate<AuditEntry[]>("audit", fn, []);
