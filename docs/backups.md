# Off-site backup (nightly, encrypted, on the owner's Mac)

A job on the owner's Mac (`~/Dev/Tools/backups/backup.sh`) copies the database and the signed registration PDFs every
night at 03:30 and encrypts them with `age` before they touch the disk. The key is in the Mac's Keychain.

## The route
`GET /api/backup/export?cursor=<n>` (`src/app/api/backup/export/route.ts`, logic in `src/lib/backupExport*.ts`)

- Needs `Authorization: Bearer <BACKUP_TOKEN>`. Not an admin or coach route; no cookie works.
- With `BACKUP_TOKEN` unset (or under 32 characters) the route answers 404, as if it did not exist.
- Constant-time token check, 300 calls per hour per address (wrong guesses count too).
- Each page writes an audit line `backup.export` (who: "Nightly backup"). No contents.
- A page is a stream of JSON lines, `{"key","type","value"}`, then `{"cursor","keys","skipped"}`. Repeat with the
  returned cursor until it is `0`. A broken page fails the download; it never ends as a short, clean page.
- Left out: `sess:*` (sign-in sessions), `rl:*` (rate counters), `lock:*` (write locks). Everything else is in:
  registrations, players, payments, admin users with their password hashes, coaches, audit trail, site content.

## The PDFs
The signed PDF is the only copy of the family's drawn signature (the registration record keeps `hasSignature`, not the
image), so it cannot be regenerated. The job reads each registration's `pdfUrl` from the export and saves every PDF it
has not saved before, one encrypted file each, under `~/Documents/Backups/oyc-basketball/pdfs/`. PDFs are never
deleted from the backup.

## Setting it up (once)
In Vercel (project settings, Environment Variables) add `BACKUP_TOKEN` for Production. `~/Dev/Tools/backups/setup.sh`
makes the value and copies it to the clipboard; paste it, save, redeploy.
