# Untangle — decisions (29 Nov 2026)

Read: the whole server side (`src/lib`, every route in `src/app/api`, about 5,400 lines) and the places the browser
shares its rules (`Register.tsx`, the admin pages that compute fees). The large admin pages and `dictionary.ts` were
skimmed for repeated rules, not rewritten. Branch `refactor/untangle`. Extras: Comments and Tests.
Behaviour does not change (see "Proof" below).

## Fixes, each above the problems it solves

- **One admin check** (`lib/guard.ts` — `requireAdmin()`, `unauthorized()`).
  - The same four lines (`if (!(await isAuthed())) return 401`) were pasted into 26 route handlers. Each route now
    starts with `const denied = await requireAdmin(); if (denied) return denied;`. The one place that changes the
    answer (for example, later, a login limit or an audit log) is now one file.
- **One registration-fee rule** (`lib/fees.ts` — `registrationFee()`, `registrationFeeAgorot()`, `FEE_AGOROT`).
  - "The admin's amount if it is a positive number, otherwise ₪3,530" was written five different ways in nine places
    (intent route, payment verification, the card form, three admin pages, the team report), and the default existed
    twice (`DEFAULT_FEE = 3530` and `FEE_AGOROT = 353000`) so a price change had to be made in two files. Now the
    agorot value is `DEFAULT_FEE * 100`.
  - The card form also sent `amount: FEE_AGOROT` to the intent route, which has always ignored it (the server prices
    the payment). That dead field is gone.
  - One tiny difference on purpose: the team report and three admin pages used `feeAmount || DEFAULT_FEE`, which
    would take a negative amount; they now use the same "positive only" rule as the card payment. A negative fee
    cannot be typed in the admin form's number box, so nothing visible changes.
- **PDFs share their fonts, club name and date** (`lib/pdfAssets.ts`).
  - The receipt and the team report each had their own copy of "fetch the font, the Hebrew font and the logo and
    keep them", the club name (`CLUB_AR`, `CITY_AR`) and the `DD/MM/YYYY` function; the registration PDF had a third
    copy of the font fetch and its own copy of `hasArabic` and `drawGlyphs`. Now there is one of each.
- **Vercel Blob token, data folder and upload types each written once** (`lib/blob.ts`, `lib/dataDir.ts`,
  `lib/uploadTypes.ts`).
  - `resolveBlobToken()` was copy-pasted in the upload route and the registration PDF; the local data folder path
    was computed in `db.ts` and again in `registrationPdf.ts`; the list of uploadable file types was typed out in
    both upload routes.
- **Removed**: `lib/config.ts` (the DocuSign link helper — nothing imports it; the form is filled on the site now),
  `PDF_CHOICE_FIELDS` (unused), the stale DocuSign variables in `.env.example` and README, and the README's
  published "default" admin password and token (the code stopped honouring them in 561312a; the README still printed
  them on a public repo).

## Kept, on purpose

- **`registrationPdf.toVisual` is not merged with `pdfArabic.toVisual`.** They look like duplicates but are not the
  same rule: the registration one splits "1,200" or "50%" into pieces and reverses them, the shared one keeps them
  whole. Merging would change what the registration PDF prints for such text, which breaks "behaviour does not
  change". It is marked with a comment and is fixed in the audit-fixes branch instead.
- **The Hebrew/Arabic PDF colour palettes** in the receipt and the report: each PDF's palette is its own design
  (the report has amber and green, the receipt does not).
- **`createCheckout` (hosted card page) and the Tranzila/Cardcom/PayPlus placeholders**: still reachable from the
  card form when Stripe's publishable key is missing; unused-looking but live code.
- **Admin pages** (`admin/teams` 998 lines, `content` 474, `attendance` 533): large but each is one screen with
  its own state; splitting them is a redesign, not an untangle.
- **Seed lists that are empty on purpose** (`seed.ts`) and the sample-data purge in `db.ts`: old databases still
  hold the early sample entries and the purge removes them.

## Proof that nothing changed

- `npm run build` passes (same route table, 41 routes).
- A 126-call API run (public pages, every protected route with and without a session, login and password change,
  coaches, players, teams, receipts and balances, attendance as admin and as coach, registrations, payments off,
  uploads, validation errors) against a clean copy of the old code and of the new code: **0 differences** in status,
  content type and body (ids and timestamps normalised).
- The three generated PDFs (registration form with Arabic, Hebrew and a signature; receipts; a 40-player team
  report) are **byte-identical** old versus new (dates pinned).

## Tests (new — the repo had none; `npm test`, vitest)

Rules touched or that the audit relies on: the admin session and password (including the env break-glass),
`requireAdmin`, the fee rule and the payment check (paid only if succeeded, at least the fee, right currency),
registration validation (blank, spaces, bad email/phone/size/method), registrations end to end (public submit,
admin-only list/change/delete), receipts (numbering, validation, credit and take-back on the player's balance,
backfill never lowers), attendance (coach only for their own teams, cannot sign as another coach, a day is
replaced not duplicated), storage (no lost updates, stale roster ids healed, home/away backfill, sample purge),
match dates and rounds, IBBA league links, upload types, the Blob token, and the PDFs.
