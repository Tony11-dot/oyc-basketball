"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/LanguageProvider";
import { passwordProblem } from "@/lib/validation";

interface Row {
  id: string;
  name: string;
  email: string;
  createdAt: string;
  createdBy: string;
}

const inputCls =
  "h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10";

/** The admin list, or null when the signed-in admin is not the owner (the panel stays hidden). */
async function fetchAdminUsers(): Promise<Row[] | null> {
  const res = await fetch("/api/admin-users");
  if (!res.ok) return null;
  return (await res.json()).users ?? [];
}

/** Owner-only: add and remove the other admins (each signs in with their own email and password). */
export function AdminUsersPanel() {
  const { pick } = useI18n();
  const toast = useToast();
  const [owner, setOwner] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const users = await fetchAdminUsers();
    setOwner(users !== null);
    if (users) setRows(users);
  }, []);
  // First load applies its result from the promise callback, never synchronously in the effect.
  useEffect(() => {
    let live = true;
    fetchAdminUsers().then((users) => {
      if (!live) return;
      setOwner(users !== null);
      if (users) setRows(users);
    });
    return () => { live = false; };
  }, []);

  if (!owner) return null;

  const tooShortMessage = () => pick({ ar: "كلمة المرور قصيرة جداً (١٠ أحرف على الأقل)", he: "הסיסמה קצרה מדי (10 תווים לפחות)", en: "Password too short (10 characters at least)" });
  const tooCommonMessage = () => pick({
    ar: "كلمة المرور سهلة التخمين (أرقام متسلسلة، حرف مكرر، «password» أو اسم النادي). اختر عبارة أطول وغير متوقعة",
    he: "הסיסמה קלה מדי לניחוש (מספרים עוקבים, תו חוזר, \"password\" או שם המועדון). בחרו ביטוי ארוך ובלתי צפוי יותר",
    en: "That password is too easy to guess (a run of numbers, one repeated character, \"password\" or the club name). Choose a longer, less predictable phrase",
  });

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const weak = passwordProblem(password);
    if (weak) return toast.error(weak === "too_common" ? tooCommonMessage() : tooShortMessage());
    setSaving(true);
    try {
      const res = await fetch("/api/admin-users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, password }),
      });
      if (res.status === 409) return toast.error(pick({ ar: "هذا البريد مستخدم", he: "האימייל כבר קיים", en: "That email already has an account" }));
      if (res.status === 422) {
        const { error } = await res.json().catch(() => ({ error: "" }));
        if (error === "too_common") return toast.error(tooCommonMessage());
        if (error === "too_short") return toast.error(tooShortMessage());
      }
      if (!res.ok) return toast.error(pick({ ar: "تحقق من الاسم والبريد", he: "בדקו את השם והאימייל", en: "Check the name and email" }));
      setName("");
      setEmail("");
      setPassword("");
      await load();
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: Row) {
    if (!confirm(pick({ ar: `حذف ${row.name}؟ سيُخرَج فوراً.`, he: `למחוק את ${row.name}? הוא ינותק מיד.`, en: `Remove ${row.name}? They are signed out at once.` }))) return;
    const res = await fetch(`/api/admin-users/${row.id}`, { method: "DELETE" });
    if (res.ok) await load();
    else toast.error("!");
  }

  async function resetTwoFactor(row: Row) {
    if (!confirm(pick({ ar: `إعادة ضبط التحقق بخطوتين لـ ${row.name}؟ سيُخرَج من الحساب.`, he: `לאפס את האימות הדו-שלבי של ${row.name}? הוא ינותק.`, en: `Reset ${row.name}'s two-step sign-in? They are signed out.` }))) return;
    const res = await fetch(`/api/admin-users/${row.id}/2fa`, { method: "DELETE" });
    if (res.ok) toast.success(pick({ ar: "تمت إعادة الضبط", he: "האימות אופס", en: "Reset" }));
    else toast.error("!");
  }

  return (
    <section className="mt-10 max-w-2xl">
      <h2 className="text-xl font-extrabold text-ink">{pick({ ar: "المديرون", he: "מנהלים", en: "Admins" })}</h2>
      <p className="mt-1 text-sm text-muted">
        {pick({
          ar: "كل مدير يدخل ببريده وكلمة مروره، وتُسجَّل تغييراته باسمه. كلمة مرورك أنت (المالك) تبقى كما هي.",
          he: "כל מנהל נכנס עם האימייל והסיסמה שלו, ושינוייו נרשמים בשמו. הסיסמה שלך (הבעלים) נשארת כפי שהיא.",
          en: "Each admin signs in with their own email and password, and their changes are logged under their name. Your own (owner) password stays as it is.",
        })}
      </p>

      {rows.length > 0 && (
        <ul className="mt-4 divide-y divide-line rounded-2xl border border-line bg-white shadow-sm">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
              <span>
                <span className="font-semibold text-ink">{r.name}</span>{" "}
                <span className="text-muted" dir="ltr">{r.email}</span>
              </span>
              <span className="flex gap-4">
                <button type="button" onClick={() => resetTwoFactor(r)} className="font-semibold text-brand hover:underline">
                  {pick({ ar: "إعادة ضبط التحقق بخطوتين", he: "איפוס אימות דו-שלבי", en: "Reset two-step" })}
                </button>
                <button type="button" onClick={() => remove(r)} className="font-semibold text-rose-600 hover:underline">
                  {pick({ ar: "حذف", he: "הסרה", en: "Remove" })}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={add} className="mt-4 space-y-3 rounded-2xl border border-line bg-white p-5 shadow-sm">
        <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder={pick({ ar: "الاسم", he: "שם", en: "Name" })} maxLength={80} />
        <input className={inputCls} dir="ltr" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="email@example.com" />
        <input
          className={inputCls}
          dir="ltr"
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder={pick({ ar: "كلمة مرور (١٠ أحرف على الأقل)", he: "סיסמה (10 תווים לפחות)", en: "Password (10 characters at least)" })}
        />
        <div className="flex justify-end">
          <Button type="submit" disabled={saving || !name || !email || !password}>
            {pick({ ar: "إضافة مدير", he: "הוספת מנהל", en: "Add admin" })}
          </Button>
        </div>
      </form>
    </section>
  );
}
