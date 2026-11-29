import { randomUUID } from "crypto";
import { getRegistrations, updateRegistrations } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { validateRegistration } from "@/lib/validation";
import { sendRegistrationEmails } from "@/lib/mail";
import { getAssets, fillRegistrationPdf, storeFilledPdf } from "@/lib/registrationPdf";
import { verifyPaymentIntent } from "@/lib/payments";
import { LIMITS, limitOrReject } from "@/lib/rateLimit";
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

  const result = validateRegistration(body);
  if (!result.ok) return Response.json({ error: result.error }, { status: 422 });

  const rawSignature = (body as Record<string, unknown>).signature;
  if (typeof rawSignature === "string" && rawSignature.length > MAX_SIGNATURE_CHARS)
    return Response.json({ error: "signature is too large" }, { status: 422 });
  // Only a PNG image is ever drawn; anything else is treated as "not signed".
  const signature = typeof rawSignature === "string" && PNG_DATA_URL.test(rawSignature) ? rawSignature : undefined;
  const id = randomUUID();

  // If a card was paid via the embedded Payment Element, the client passes the
  // PaymentIntent id; we verify it actually succeeded before marking it paid.
  const paymentIntentId =
    typeof (body as Record<string, unknown>).paymentIntentId === "string"
      ? ((body as Record<string, unknown>).paymentIntentId as string)
      : undefined;
  let paymentStatus: Registration["paymentStatus"];
  let paymentRef: string | undefined;
  if (paymentIntentId) {
    // One card payment pays for one registration. If this payment was already
    // saved (the first answer got lost and the family pressed submit again), say
    // so instead of recording a second registration — and never charge again.
    const earlier = (await getRegistrations()).find((r) => r.paymentRef === paymentIntentId);
    if (earlier) return Response.json({ registration: publicRegistration(earlier), duplicate: true });
    const { paid } = await verifyPaymentIntent(paymentIntentId);
    if (paid) {
      paymentStatus = "paid";
      paymentRef = paymentIntentId;
    }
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
  };

  await updateRegistrations((list) => [registration, ...list]);

  // Confirmation + club notification with the filled PDF attached. Never throws;
  // awaited so the serverless function stays alive through the SMTP exchange.
  await sendRegistrationEmails(registration, pdf);

  return Response.json({ registration: publicRegistration(registration) }, { status: 201 });
}
