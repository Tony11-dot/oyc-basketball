// Browser side of saving an admin item (see lib/version.ts for the server side).
// A save the server refuses because someone else changed the item first (409 "stale")
// throws StaleError, which the autosave bar shows as "reload"; any other failure throws a
// plain Error, shown as "save failed".

/** Someone else changed this item since this page loaded it. */
export class StaleError extends Error {}

/** What an admin is told when a save is refused as stale. */
export const STALE_TOAST = {
  ar: "عدّل شخص آخر هذا العنصر. أعد تحميل الصفحة ثم كرّر التعديل.",
  he: "מישהו אחר שינה את הפריט. טענו את הדף מחדש ואז חזרו על העריכה.",
  en: "Someone else changed this. Reload the page, then make your edit again.",
};

/** Send `body` as JSON and return the parsed answer. */
export async function saveJson<T>(url: string, method: "POST" | "PATCH", body: unknown): Promise<T> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (res.status === 409 && (await res.json().catch(() => null))?.error === "stale") throw new StaleError();
  if (!res.ok) throw new Error(`save failed: ${res.status}`);
  return res.json() as Promise<T>;
}

/** Put the versions the server just assigned onto a list. Everything else stays exactly as it
 * is, so edits typed while the save was in flight are not overwritten. */
export const withVersions = <T extends { id: string; version?: number }>(list: T[], saved: ReadonlyMap<string, number | undefined>): T[] =>
  list.map((item) => (saved.has(item.id) ? { ...item, version: saved.get(item.id) } : item));
