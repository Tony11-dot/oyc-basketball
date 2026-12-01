"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { useToast } from "@/components/ui/Toast";
import { useI18n } from "@/lib/i18n/LanguageProvider";

interface Status {
  available: boolean;
  enabled: boolean;
  backupCodesLeft: number;
}

const inputCls =
  "h-11 w-full rounded-xl border border-line bg-white px-3.5 text-sm outline-none transition focus:border-brand focus:ring-4 focus:ring-brand/10";

// The signed-in admin's own opt-in second sign-in step (Settings page).
export function TwoFactorPanel() {
  const { pick } = useI18n();
  const toast = useToast();
  const [status, setStatus] = useState<Status | null>(null);
  const [pending, setPending] = useState<{ secret: string; uri: string } | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const tooMany = pick({ ar: "محاولات كثيرة. حاول لاحقاً.", he: "יותר מדי ניסיונות. נסו שוב מאוחר יותר.", en: "Too many attempts. Try again later." });
  const wrong = pick({ ar: "كلمة المرور أو الرمز غير صحيحة.", he: "הסיסמה או הקוד שגויים.", en: "The password or code is wrong." });

  async function reload() {
    const res = await fetch("/api/auth/2fa");
    if (res.ok) setStatus(await res.json());
  }

  useEffect(() => {
    let current = true;
    fetch("/api/auth/2fa")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => current && data && setStatus(data));
    return () => {
      current = false;
    };
  }, []);

  async function send(body: object): Promise<Response> {
    setBusy(true);
    try {
      return await fetch("/api/auth/2fa", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } finally {
      setBusy(false);
    }
  }

  async function begin() {
    const res = await send({ action: "begin" });
    if (!res.ok) return toast.error("!");
    setPending(await res.json());
  }

  async function confirm(e: React.FormEvent) {
    e.preventDefault();
    const res = await send({ action: "confirm", code });
    if (res.status === 429) return toast.error(tooMany);
    if (!res.ok) return toast.error(wrong);
    setBackupCodes((await res.json()).backupCodes);
    setPending(null);
    setCode("");
    await reload();
  }

  async function disable(e: React.FormEvent) {
    e.preventDefault();
    const res = await send({ action: "disable", password, code });
    if (res.status === 429) return toast.error(tooMany);
    if (!res.ok) return toast.error(wrong);
    setPassword("");
    setCode("");
    setBackupCodes(null);
    await reload();
  }

  if (!status) return null;

  return (
    <section className="mt-10 max-w-md space-y-4 rounded-2xl border border-line bg-white p-6 shadow-sm">
      <h2 className="text-xl font-extrabold text-ink">{pick({ ar: "تسجيل الدخول بخطوتين", he: "כניסה דו-שלבית", en: "Two-step sign-in" })}</h2>
      <p className="text-sm text-muted">
        {pick({
          ar: "خطوة ثانية عند الدخول: رمز من تطبيق مصادقة على هاتفك. تعمل لحسابك فقط؛ وما لم تُفعّلها يبقى الدخول كما هو.",
          he: "שלב שני בכניסה: קוד מאפליקציית אימות בטלפון. ההפעלה היא לחשבון שלכם בלבד; ללא הפעלה הכניסה נשארת כמו היום.",
          en: "A second step at sign-in: a code from an authenticator app on your phone. It is on for your account only; until you turn it on, sign-in stays as it is.",
        })}
      </p>

      {!status.available && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-700">
          {pick({ ar: "غير متاح الآن (سرّ الخادم غير مضبوط).", he: "אינו זמין כרגע (חסר סוד בהגדרות השרת).", en: "Not available right now (a server secret is missing)." })}
        </p>
      )}

      {status.available && !status.enabled && !pending && (
        <Button onClick={begin} disabled={busy}>{pick({ ar: "تفعيل", he: "הפעלה", en: "Turn on" })}</Button>
      )}

      {pending && (
        <form onSubmit={confirm} className="space-y-3">
          <p className="text-sm text-ink">
            {pick({
              ar: "أضف المفتاح إلى تطبيق المصادقة (أو افتح الرابط على هاتفك) ثم اكتب الرمز المكوّن من 6 أرقام.",
              he: "הוסיפו את המפתח לאפליקציית האימות (או פתחו את הקישור בטלפון), ואז הקלידו את הקוד בן 6 הספרות.",
              en: "Add the key to your authenticator app (or open the link on your phone), then type the 6-digit code it shows.",
            })}
          </p>
          <code dir="ltr" className="block break-all rounded-xl bg-surface p-3 text-sm select-all">{pending.secret}</code>
          <a href={pending.uri} className="text-sm font-semibold text-brand underline">{pick({ ar: "فتح في التطبيق", he: "פתיחה באפליקציה", en: "Open in app" })}</a>
          <input dir="ltr" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} />
          <Button type="submit" disabled={busy || !code}>{pick({ ar: "تأكيد وتفعيل", he: "אישור והפעלה", en: "Confirm and turn on" })}</Button>
        </form>
      )}

      {backupCodes && (
        <div className="space-y-2">
          <h3 className="text-sm font-extrabold text-ink">{pick({ ar: "رموز احتياطية", he: "קודי גיבוי", en: "Backup codes" })}</h3>
          <p className="text-sm text-muted">
            {pick({
              ar: "احفظها في مكان آمن. كل رمز يعمل مرة واحدة ولا يُعرض مجدداً.",
              he: "שמרו אותם במקום בטוח. כל קוד עובד פעם אחת ואינו מוצג שוב.",
              en: "Keep them somewhere safe. Each code works once and is never shown again.",
            })}
          </p>
          <ul dir="ltr" className="grid grid-cols-2 gap-2 font-mono text-sm">
            {backupCodes.map((c) => (
              <li key={c} className="rounded-lg bg-surface px-3 py-1.5 select-all">{c}</li>
            ))}
          </ul>
        </div>
      )}

      {status.enabled && (
        <form onSubmit={disable} className="space-y-3">
          <p className="text-sm font-semibold text-ink">{pick({ ar: "التحقق بخطوتين مفعّل.", he: "אימות דו-שלבי פעיל.", en: "Two-step sign-in is on." })}</p>
          <p className="text-xs text-muted">
            {pick({ ar: "رموز احتياطية متبقية:", he: "קודי גיבוי שנותרו:", en: "Backup codes left:" })} {status.backupCodesLeft}
          </p>
          <p className="text-xs text-muted">
            {pick({
              ar: "للإيقاف أدخل كلمة المرور ورمزاً حالياً (أو رمزاً احتياطياً).",
              he: "לכיבוי יש להזין את הסיסמה ואת קוד האימות הנוכחי (או קוד גיבוי).",
              en: "To turn it off, enter your password and a current code (or a backup code).",
            })}
          </p>
          <input type="password" dir="ltr" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} placeholder={pick({ ar: "كلمة المرور", he: "סיסמה", en: "Password" })} />
          <input dir="ltr" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} className={inputCls} placeholder={pick({ ar: "الرمز", he: "קוד", en: "Code" })} />
          <Button type="submit" variant="danger" disabled={busy || !password || !code}>{pick({ ar: "إيقاف", he: "כיבוי", en: "Turn off" })}</Button>
        </form>
      )}
    </section>
  );
}
