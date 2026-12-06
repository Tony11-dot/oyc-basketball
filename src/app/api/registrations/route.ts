import { deleteStoredPdf } from "@/lib/registrationPdf";
import { randomUUID } from "crypto";
import { getRegistrations, updateRegistrations } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { validateRegistration } from "@/lib/validation";
import { sendRegistrationEmails } from "@/lib/mail";
import { getAssets, fillRegistrationPdf, storeFilledPdf } from "@/lib/registrationPdf";
import { verifyPaymentIntent } from "@/lib/payments";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";
import { honeypotFilled } from "@/lib/honeypot";
import { allowRegistrantEmail } from "@/lib/emailBudget";
import type { Registration } from "@/lib/types";

// A real form is a few KB plus a small drawn signature (about 20-60 KB). Anything
// bigger is not a form, and reading/drawing it would tie the server up.
const MAX_BODY_CHARS = 400_000;
const MAX_SIGNATURE_CHARS = 300_000;
const PNG_DATA_URL = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

/** What the person who just registered gets back: no stored-PDF link or payment
 * reference (those are for the club; the PDF holds the child's ID and address). */
function publicRegistration(r: Registration) {
  return { id: r.id, status: r.status, paymentStatus: r.paymentStatus };
}

// GET — list registrations (admin only), newest first.
export async function GET() {
  const denied = await requireAdmin();
  if (denied) return denied;
  const registrations = (await getRegistrations())
    .slice()
    .sort((a, b) => +new Date(b.createdAt) - +new Date(a.createdAt));
  return Response.json({ registrations });
}

// POST — submit a registration (public). Fills + stores the official PDF.
export async function POST(request: Request) {
  const limited = await limitOrReject(LIMITS.registration, request);
  if (limited) return limited;

  let body: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_CHARS) return Response.json({ error: "Request too large" }, { status: 413 });
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  // A hidden field no person sees: a bot filled it. Answer like a success, store and send nothing.
  if (honeypotFilled(body)) {
    return Response.json({ registration: { id: randomUUID(), status: "new" } }, { status: 201 });
  }

  const result = validateRegistration(body);
  if (!result.ok) return Response.json({ error: result.error }, { status: 422 });

  const rawSignature = (body as Record<string, unknown>).signature;
  if (typeof rawSignature === "string" && rawSignature.length > MAX_SIGNATURE_CHARS)
    return Response.json({ error: "signature is too large" }, { status: 422 });
  // Only a PNG image is ever drawn; anything else is treated as "not signed".
  const signature = typeof rawSignature === "string" && PNG_DATA_URL.test(rawSignature) ? rawSignature : undefined;
  let id: string = randomUUID();

  // If a card was paid via the embedded Payment Element, the client passes the
  // PaymentIntent id; we verify it actually succeeded before marking it paid.
  const paymentIntentId =
    typeof (body as Record<string, unknown>).paymentIntentId === "string"
      ? ((body as Record<string, unknown>).paymentIntentId as string)
      : undefined;
  // One id per filled-in form (sent again on every retry). A retry whose first
  // answer got lost (cash, cheque: no payment to recognise it by) gets the saved
  // registration back instead of a second one.
  const rawSubmission = (body as Record<string, unknown>).submissionId;
  const submissionId = typeof rawSubmission === "string" && /^[A-Za-z0-9-]{8,64}$/.test(rawSubmission) ? rawSubmission : undefined;
  if (submissionId) {
    const earlier = (await getRegistrations()).find((r) => r.submissionId === submissionId);
    if (earlier) return Response.json({ registration: publicRegistration(earlier), duplicate: true });
  }
  let paymentStatus: Registration["paymentStatus"];
  let paymentRef: string | undefined;
  if (paymentIntentId) {
    // One card payment pays for one registration. If this payment was already
    // saved (the first answer got lost and the family pressed submit again), say
    // so instead of recording a second registration — and never charge again.
    const earlier = (await getRegistrations()).find((r) => r.paymentRef === paymentIntentId);
    // ...unless that record is only the webhook's placeholder (it saw the payment
    // before this form arrived): then this is the real registration, and it takes
    // the placeholder's place below.
    if (earlier && !earlier.recoveredFromPayment) return Response.json({ registration: publicRegistration(earlier), duplicate: true });
    if (earlier) id = earlier.id;
    // The id is kept even if the check fails (Stripe unreachable): the webhook can
    // then still match this registration to its payment and mark it paid.
    paymentRef = paymentIntentId;
    const { paid } = await verifyPaymentIntent(paymentIntentId);
    if (paid) paymentStatus = "paid";
  }

  // Generate + store the filled official PDF. Best-effort: a PDF/storage hiccup
  // must never lose the registration, so we record it either way.
  let pdf: Uint8Array | undefined;
  let pdfUrl: string | undefined;
  try {
    const { template, font, hebFont } = await getAssets(request.url);
    pdf = await fillRegistrationPdf(template, font, result.value, signature, hebFont);
    ({ pdfUrl } = await storeFilledPdf(id, pdf));
  } catch (e) {
    console.error("[registrations] PDF generation/storage failed:", e);
  }

  const registration: Registration = {
    id,
    createdAt: new Date().toISOString(),
    status: "new",
    ...result.value,
    hasSignature: !!signature,
    pdfUrl,
    paymentStatus,
    paymentRef,
    ...(submissionId ? { submissionId } : {}),
  };

  // A webhook placeholder for this payment is replaced, not duplicated. It is
  // looked for again here, inside the lock: the webhook may have created it while
  // the PDF above was being drawn.
  // Checked again inside the lock: two retries arriving together must not both save.
  let alreadySaved: Registration | undefined;
  await updateRegistrations((list) => {
    alreadySaved = submissionId ? list.find((r) => r.submissionId === submissionId) : undefined;
    if (alreadySaved) return list;
    return [
      registration,
      ...list.filter((r) => r.id !== registration.id && !(r.recoveredFromPayment && paymentRef && r.paymentRef === paymentRef)),
    ];
  });
  if (alreadySaved) {
    // This attempt's PDF belongs to nobody: remove it, send no second email.
    if (registration.pdfUrl && registration.pdfUrl !== alreadySaved.pdfUrl) await deleteStoredPdf(registration);
    return Response.json({ registration: publicRegistration(alreadySaved), duplicate: true });
  }

  // Confirmation + club notification with the filled PDF attached. Never throws;
  // awaited so the serverless function stays alive through the SMTP exchange.
  // Per-address and site-wide daily budgets apply to the mail to the family only; the
  // club's own notification always goes. Over budget: the registration stands, the
  // confirmation is skipped and logged (no address in the log).
  const verdict = await allowRegistrantEmail(registration.email);
  if (!verdict.send) console.warn(`[mail] confirmation skipped for registration ${registration.id}: ${verdict.reason}`);
  await sendRegistrationEmails(registration, pdf, { confirmation: verdict.send });

  return Response.json({ registration: publicRegistration(registration) }, { status: 201 });
}
