"use client";

import { useEffect, useState } from "react";
import { AdminShell } from "@/components/admin/AdminShell";
import { useI18n } from "@/lib/i18n/LanguageProvider";
import type { AuditEntry } from "@/lib/types";

// What each action in the trail is called on screen. Unknown actions show as they are.
const ACTIONS: Record<string, { ar: string; he: string; en: string }> = {
  login: { ar: "تسجيل دخول", he: "כניסה", en: "Signed in" },
  "password.change": { ar: "تغيير كلمة المرور", he: "החלפת סיסמה", en: "Changed password" },
  "admin.add": { ar: "إضافة مدير", he: "הוספת מנהל", en: "Added admin" },
  "admin.remove": { ar: "حذف مدير", he: "הסרת מנהל", en: "Removed admin" },
  "registration.update": { ar: "تحديث تسجيل", he: "עדכון הרשמה", en: "Updated registration" },
  "registration.delete": { ar: "حذف تسجيل", he: "מחיקת הרשמה", en: "Deleted registration" },
  "registration.recovered": { ar: "تسجيل مُستعاد من دفعة", he: "הרשמה ששוחזרה מתשלום", en: "Registration recovered from a payment" },
  "payment.paid": { ar: "دفعة مؤكدة", he: "תשלום אושר", en: "Payment confirmed" },
  "payment.refunded": { ar: "استرداد دفعة", he: "החזר תשלום", en: "Payment refunded" },
  "player.create": { ar: "إضافة لاعب", he: "הוספת שחקן", en: "Added player" },
  "player.update": { ar: "تعديل لاعب", he: "עדכון שחקן", en: "Updated player" },
  "player.delete": { ar: "حذف لاعب", he: "מחיקת שחקן", en: "Deleted player" },
  "receipt.create": { ar: "إصدار إيصال", he: "הנפקת קבלה", en: "Issued receipt" },
  "receipt.delete": { ar: "حذف إيصال", he: "מחיקת קבלה", en: "Deleted receipt" },
  "receipts.backfill": { ar: "مطابقة المدفوعات", he: "התאמת תשלומים", en: "Reconciled payments" },
};

export default function ActivityPage() {
  const { pick, locale } = useI18n();
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);

  useEffect(() => {
    fetch("/api/audit")
      .then((r) => (r.ok ? r.json() : { entries: [] }))
      .then((d) => setEntries(d.entries ?? []));
  }, []);

  return (
    <AdminShell>
      <h1 className="text-2xl font-extrabold text-ink">{pick({ ar: "سجل النشاط", he: "יומן פעילות", en: "Activity" })}</h1>
      <p className="mt-1 text-sm text-muted">
        {pick({
          ar: "من غيّر ماذا في التسجيلات والدفعات واللاعبين. يُحفظ لمدة سنة.",
          he: "מי שינה מה בהרשמות, בתשלומים ובשחקנים. נשמר לשנה.",
          en: "Who changed what in registrations, payments and players. Kept for a year.",
        })}
      </p>

      <div className="mt-6 overflow-x-auto rounded-2xl border border-line bg-white shadow-sm">
        {entries === null ? (
          <p className="p-5 text-sm text-muted">…</p>
        ) : entries.length === 0 ? (
          <p className="p-5 text-sm text-muted">{pick({ ar: "لا يوجد نشاط بعد.", he: "אין פעילות עדיין.", en: "Nothing recorded yet." })}</p>
        ) : (
          <table className="w-full text-start text-sm">
            <tbody className="divide-y divide-line">
              {entries.map((e) => (
                <tr key={e.id}>
                  <td className="whitespace-nowrap px-4 py-3 text-muted" dir="ltr">
                    {new Date(e.at).toLocaleString(locale === "en" ? "en-GB" : locale === "he" ? "he-IL" : "ar-EG-u-nu-latn", { timeZone: "Asia/Jerusalem" })}
                  </td>
                  <td className="px-4 py-3 font-semibold text-ink">{e.byName}</td>
                  <td className="px-4 py-3 text-ink">{ACTIONS[e.action] ? pick(ACTIONS[e.action]) : e.action}</td>
                  <td className="px-4 py-3 text-muted">{e.target}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </AdminShell>
  );
}
