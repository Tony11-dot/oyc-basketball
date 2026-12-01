"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { LocalizedField } from "@/components/admin/LocalizedField";
import { ImageUpload } from "@/components/admin/ImageUpload";
import { ImagePositioner } from "@/components/admin/ImagePositioner";
import { ViewToggle, Thumb, TapChevron, AutosaveBar, DetailPanel, useSelection, SelectModeToggle, SelectionBar, BulkActionButton, SelectDot, type ViewMode } from "@/components/admin/EntityList";
import { PlayerReceipts } from "@/components/admin/PlayerReceipts";
import { Button } from "@/components/ui/Button";
import { DateField } from "@/components/ui/Calendar";
import { useI18n } from "@/lib/i18n/LanguageProvider";
import { useAutosave } from "@/lib/useAutosave";
import { saveJson, withVersions } from "@/lib/saveJson";
import { registrationFee } from "@/lib/fees";
import type { Localized, Player, SiteContent } from "@/lib/types";

const emptyLoc = (): Localized => ({ ar: "", he: "", en: "" });
const plainInput =
  "h-10 w-full rounded-xl border border-line bg-white px-3.5 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10";

const initialOf = (name: Localized, fallback = "?") =>
  (name.ar || name.he || name.en || "").trim().charAt(0) || fallback;

// Dedicated admin view of the shared player roster — independent of teams. Browse
// players as blocks or a list; tap any one to open a detail sheet with the full
// editor. Players managed here are then available to every team.
export default function PlayersAdmin() {
  const { t, pick } = useI18n();
  const [players, setPlayers] = useState<Player[]>([]);
  const [content, setContent] = useState<SiteContent | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<ViewMode>("grid");
  const [editingId, setEditingId] = useState<string | null>(null);
  const sel = useSelection();
  // Club default fee (admin → Content → Register) — used only to prefill a new
  // receipt's amount with the player's remaining balance.
  const defaultFee = registrationFee(content?.register?.feeAmount);

  useEffect(() => {
    Promise.all([
      fetch("/api/players").then((r) => r.json()),
      fetch("/api/content").then((r) => r.json()),
    ]).then(([pl, ct]) => {
      setPlayers(pl.players ?? []);
      setContent(ct.content ?? null);
      setLoaded(true);
    });
  }, []);

  const update = (id: string, patch: Partial<Player>) =>
    setPlayers((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const remove = (id: string) => setPlayers((list) => list.filter((p) => p.id !== id));
  const removeMany = (ids: Set<string>) => setPlayers((list) => list.filter((p) => !ids.has(p.id)));
  const add = () => {
    const id = crypto.randomUUID();
    setPlayers((list) => [{ id, name: emptyLoc(), number: "", image: "" }, ...list]);
    setEditingId(id);
  };

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return players;
    return players.filter((p) => {
      const hay = [p.name.ar, p.name.he, p.name.en, p.number, p.phone, p.fatherPhone, p.motherPhone].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(q);
    });
  }, [players, query]);

  const editing = editingId ? players.find((p) => p.id === editingId) ?? null : null;

  // Persist the roster: delete removed, upsert only what changed. Ids are
  // client-generated and permanent (POST upserts), so saving is safe even while
  // a detail sheet is open, retries can't duplicate, and no refetch ever
  // overwrites keystrokes typed while a save is in flight.
  const persist = useCallback(async (list: Player[], prev: Player[]): Promise<Player[]> => {
    const removed = prev.filter((o) => !list.some((p) => p.id === o.id));
    await Promise.all(removed.map((p) => fetch(`/api/players/${p.id}`, { method: "DELETE" }).then((r) => {
      if (!r.ok && r.status !== 404) throw new Error(`delete failed: ${r.status}`);
    })));
    const changed = list.filter((p) => {
      const before = prev.find((o) => o.id === p.id);
      return !before || JSON.stringify(before) !== JSON.stringify(p);
    });
    // The server numbers every change; adopt the new numbers so the next save starts from them.
    const versions = new Map<string, number | undefined>();
    await Promise.all(changed.map(async (p) => versions.set(p.id, (await saveJson<{ player: Player }>("/api/players", "POST", p)).player.version)));
    setPlayers((cur) => withVersions(cur, versions));
    return withVersions(list, versions);
  }, []);

  const { saveState, undo, canUndo } = useAutosave({
    value: players,
    setValue: setPlayers,
    onSave: persist,
    ready: loaded,
  });

  if (!loaded) {
    return (
      <AdminShell>
        <p className="text-muted">{t.admin.loading}</p>
      </AdminShell>
    );
  }

  const tapToEdit = pick({ ar: "اضغط للتعديل", he: "לחצו לעריכה", en: "Tap to edit" });

  return (
    <AdminShell>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t.admin.titles.players}</h1>
          <p className="mt-1 text-sm text-muted">{t.admin.titles.playersSub}</p>
        </div>
        <div className="flex items-center gap-2">
          <ViewToggle mode={view} onChange={setView} labels={{ grid: pick({ ar: "بطاقات", he: "כרטיסים", en: "Cards" }), list: pick({ ar: "قائمة", he: "רשימה", en: "List" }) }} />
          <SelectModeToggle active={sel.active} onToggle={sel.toggleActive} />
          <Button variant="subtle" size="sm" onClick={add}>+ {t.admin.players.add}</Button>
          <AutosaveBar saveState={saveState} onUndo={undo} canUndo={canUndo} />
        </div>
      </div>

      {!editing && (<>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.admin.players.search}
          className={`${plainInput} max-w-sm`}
        />
        <span className="text-xs text-muted">{filtered.length} / {players.length}</span>
      </div>

      {sel.active && (
        <SelectionBar count={sel.ids.size} total={filtered.length} onSelectAll={() => sel.setAll(filtered.map((p) => p.id))} onExit={sel.exit}>
          <BulkActionButton
            count={sel.ids.size}
            label={pick({ ar: "حذف المحدد", he: "מחיקת הנבחרים", en: "Delete selected" })}
            confirmText={pick({ ar: `حذف ${sel.ids.size} لاعب؟ لا يمكن التراجع.`, he: `למחוק ${sel.ids.size} שחקנים? לא ניתן לבטל.`, en: `Delete ${sel.ids.size} player(s)? This can't be undone.` })}
            onRun={() => { removeMany(sel.ids); sel.exit(); }}
          />
        </SelectionBar>
      )}

      {players.length === 0 ? (
        <p className="mt-8 text-sm text-muted">{t.admin.players.none}</p>
      ) : view === "grid" ? (
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {filtered.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => (sel.active ? sel.toggle(p.id) : setEditingId(p.id))}
              className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-white text-start shadow-sm transition hover:-translate-y-0.5 hover:border-brand hover:shadow-card"
            >
              <div className="relative aspect-[4/5] w-full">
                <Thumb src={p.image} position={p.imagePosition} fallback={initialOf(p.name)} className="h-full w-full" />
                {sel.active && <SelectDot checked={sel.isSelected(p.id)} onClick={() => sel.toggle(p.id)} className="absolute start-2 top-2" />}
                {p.number ? (
                  <span className="absolute end-2 top-2 grid min-w-7 place-items-center rounded-full bg-ink/80 px-1.5 py-0.5 text-xs font-bold text-white backdrop-blur">
                    #{p.number}
                  </span>
                ) : null}
              </div>
              <div className="min-w-0 px-3 py-2.5">
                <p className="truncate text-sm font-bold text-ink">{pick(p.name) || tapToEdit}</p>
                <p className="truncate text-xs text-muted" dir="ltr">{p.phone || p.fatherPhone || p.motherPhone || "—"}</p>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <div className="mt-5 overflow-hidden rounded-2xl border border-line bg-white shadow-sm">
          {filtered.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => (sel.active ? sel.toggle(p.id) : setEditingId(p.id))}
              className={`group flex w-full items-center gap-3 px-3 py-2.5 text-start transition hover:bg-surface ${i > 0 ? "border-t border-line" : ""}`}
            >
              {sel.active && <SelectDot checked={sel.isSelected(p.id)} onClick={() => sel.toggle(p.id)} />}
              <Thumb src={p.image} position={p.imagePosition} fallback={initialOf(p.name)} className="size-11 shrink-0 rounded-xl" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-ink">{pick(p.name) || tapToEdit}</p>
                <p className="truncate text-xs text-muted" dir="ltr">{p.phone || p.fatherPhone || p.motherPhone || "—"}</p>
              </div>
              {p.number ? <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-bold text-brand-dark">#{p.number}</span> : null}
              <TapChevron className="text-lg" />
            </button>
          ))}
        </div>
      )}

      <p className="mt-4 text-xs text-muted">{pick({ ar: "تُحفظ التغييرات تلقائياً.", he: "השינויים נשמרים אוטומטית.", en: "Changes save automatically." })}</p>
      </>)}

      {/* Detail — expands inline */}
      {editing && (
        <DetailPanel title={pick(editing.name) || t.admin.players.name} onBack={() => setEditingId(null)}>
          <div className="space-y-4">
            <ImageUpload value={editing.image ?? ""} icon="user" onChange={(image) => update(editing.id, { image })} />
            {editing.image && (
              <ImagePositioner src={editing.image} value={editing.imagePosition} onChange={(imagePosition) => update(editing.id, { imagePosition })} aspectRatio={editing.aspectRatio ?? "4 / 5"} onAspectChange={(aspectRatio) => update(editing.id, { aspectRatio })} />
            )}
            <LocalizedField label={t.admin.players.name} value={editing.name} onChange={(name) => update(editing.id, { name })} />
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink">{t.admin.team.number}</span>
                <input value={editing.number ?? ""} onChange={(e) => update(editing.id, { number: e.target.value })} className={plainInput} />
              </label>
              <DateField
                label={pick({ ar: "تاريخ الميلاد", he: "תאריך לידה", en: "Date of birth" })}
                value={editing.birthDate}
                onChange={(birthDate) => update(editing.id, { birthDate })}
                max={new Date().toISOString().slice(0, 10)}
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink">{pick({ ar: "هاتف اللاعب (اختياري)", he: "טלפון השחקן (רשות)", en: "Player phone (optional)" })}</span>
                <input dir="ltr" type="tel" value={editing.phone ?? ""} onChange={(e) => update(editing.id, { phone: e.target.value })} className={plainInput} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink">{pick({ ar: "هاتف الأب (اختياري)", he: "טלפון האב (רשות)", en: "Father's phone (optional)" })}</span>
                <input dir="ltr" type="tel" value={editing.fatherPhone ?? ""} onChange={(e) => update(editing.id, { fatherPhone: e.target.value })} className={plainInput} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink">{pick({ ar: "هاتف الأم (اختياري)", he: "טלפון האם (רשות)", en: "Mother's phone (optional)" })}</span>
                <input dir="ltr" type="tel" value={editing.motherPhone ?? ""} onChange={(e) => update(editing.id, { motherPhone: e.target.value })} className={plainInput} />
              </label>
            </div>
            <PlayerReceipts
              player={editing}
              defaultFee={defaultFee}
              onPaidChange={(delta) => update(editing.id, { paidAmount: Math.max((editing.paidAmount ?? 0) + delta, 0) })}
            />
            <div className="flex items-center justify-between border-t border-line pt-3">
              <button
                type="button"
                onClick={() => { if (confirm(t.admin.reg.deleteConfirm)) { remove(editing.id); setEditingId(null); } }}
                className="text-sm font-semibold text-rose-600 hover:underline"
              >
                {t.admin.actions.delete}
              </button>
              <Button size="sm" onClick={() => setEditingId(null)}>{pick({ ar: "تم", he: "סיום", en: "Done" })}</Button>
            </div>
          </div>
        </DetailPanel>
      )}
    </AdminShell>
  );
}
