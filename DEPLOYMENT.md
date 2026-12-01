# Deploying OYC Nazareth — free tier, no credit card

Everything below is free and needs **no payment method**. Code already lives on
GitHub: `Tony11-dot/oyc-basketball` (**public** — never put a password, token or personal address in the code or in this file).

## 1. Host on Vercel (free Hobby plan)

1. Go to <https://vercel.com> → **Sign up with GitHub** (no card required).
2. **Add New… → Project** → import `oyc-basketball`.
3. Framework preset auto-detects **Next.js** — leave build settings default.
4. Add the environment variables below (Settings → Environment Variables), then
   **Deploy**. You get a free `*.vercel.app` URL.

## 2. Environment variables

| Variable | Value | Needed for |
|---|---|---|
| `ADMIN_PASSWORD` | a strong password, 12+ characters | admin login (required: there is no built-in one) |
| `ADMIN_TOKEN` | a long random string (32+ characters) | signs admin and coach sessions (required; changing it signs everyone out). Sessions are also recorded in Redis, so logout and password changes really end them. It is also the root the admin two-step secrets are encrypted under (HKDF, own label): after changing it, each admin who turned two-step on must turn it on again |
| `ADMIN_2FA_RESET_CODE` | optional; set only when needed, 16+ random characters, a new value each time | the owner's way back when the phone and backup codes are gone: sign in with the password and this value as the code, once; it turns the owner's two-step off |
| `SMTP_HOST` | `smtp-mail.outlook.com` | email |
| `SMTP_PORT` | `587` | email |
| `SMTP_USER` | the club mailbox (no built-in default) | email |
| `SMTP_PASS` | **app password** (see §4) | email |
| `MAIL_FROM` | `OYC Nazareth <club mailbox>` | email |
| `MAIL_TO` | where club notifications go | email |
| `KV_REST_API_URL` / `KV_REST_API_TOKEN` | from Upstash (§3) | saving data, sessions, the audit trail (required in production) |
| `BLOB_READ_WRITE_TOKEN` | from Vercel Blob (§3) | image/video uploads |

## 3. Persistent storage (required for the admin to save in production)

On Vercel the filesystem is read-only, so the local `/data` + `/public/uploads`
fallback **won't persist**. Wire up these free stores:

- **Data → Upstash Redis** (free, no card): create a database at
  <https://upstash.com>, copy the **REST URL** + **REST token** into
  `KV_REST_API_URL` / `KV_REST_API_TOKEN`.
- **Uploads + filled registration PDFs → Vercel Blob** (free allowance on
  Hobby): Vercel project → **Storage → Create → Blob**, then copy
  `BLOB_READ_WRITE_TOKEN`. Without it, registration PDFs are emailed but the
  admin "View PDF" button has nothing persistent to open.

Until these are set the public site still renders (seeded content), but admin
edits, registrations, and uploads won't be saved.

## 4. Email app password (Hotmail/Outlook)

Microsoft blocks plain password SMTP, so create an **app password**:

1. <https://account.microsoft.com/security> → **Advanced security options**.
2. Turn on **Two-step verification** (required to unlock app passwords).
3. **Create a new app password** → paste the generated value into `SMTP_PASS`.

Leave `SMTP_PASS` blank to disable email — registrations still save.

## 5. Redeploys

Every `git push` to `main` auto-deploys. Locally: `npm run dev`.
