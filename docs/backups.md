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
image), so it cannot be regenerated. The job reads each registration's `id` and `pdfUrl` from the export and saves
every PDF it has not saved before, one encrypted file each, under `~/Documents/Backups/oyc-basketball/pdfs/`. PDFs are
never deleted from the backup. A public blob URL is fetched directly; a PRIVATE one (host `*.private.blob.*`) cannot be
opened by its link, so the job fetches it through the route below. Either way it checks the `%PDF-` header and encrypts
on arrival.

### `GET /api/backup/pdf?id=<registrationId>`
(`src/app/api/backup/pdf/route.ts`, logic in `src/lib/backupPdfRoute.ts`) Streams one registration's PDF, private or
public. Same `BACKUP_TOKEN` check as the export (404 when unset, 401 for a missing or wrong token, constant-time),
its own rate limit (3000 per hour per address), and an audit line `backup.pdf` (the registration id, never the PDF).

## Where the PDFs live (private store)
Each PDF holds a child's ID number, address and a parent's signature, so new ones go into a PRIVATE Vercel Blob store
(`oyc-pdfs`) that has no public links. It is connected to the project with the env prefix `PDF_BLOB`, so its token is
`PDF_BLOB_READ_WRITE_TOKEN`, read by that exact name only. The public store (`BLOB_READ_WRITE_TOKEN`) keeps the site's
images (`uploads/`); its token lookup skips any `PDF_BLOB*` variable, so the two tokens never cross.
- `PDF_BLOB_READ_WRITE_TOKEN` set: new PDFs are put with `access: 'private'`. Not set: public store, as before.
- Reads and deletes go by the URL's store: private URLs through `get(..., { access: 'private' })` / `del` with the PDF
  token, older public URLs as before. The admin download (`/api/registrations/<id>/pdf`) and this backup route both
  work for either kind.
- Families only ever get `{ id, status, paymentStatus }` back; a PDF link is never sent to anyone but admins.
- PDFs saved before the private store exists stay in the public store until moved by hand.

## Setting it up (once)
In Vercel (project settings, Environment Variables) add `BACKUP_TOKEN` for Production. `~/Dev/Tools/backups/setup.sh`
makes the value and copies it to the clipboard; paste it, save, redeploy.
