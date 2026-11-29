import { getReceipts } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { buildReceiptPdf } from "@/lib/receiptPdf";

// GET — generate + stream the receipt PDF on the fly (admin only).
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const denied = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const receipt = (await getReceipts()).find((r) => r.id === id);
  if (!receipt) return Response.json({ error: "Not found" }, { status: 404 });

  const baseUrl = new URL(request.url).origin;
  const bytes = await buildReceiptPdf(baseUrl, receipt);

  return new Response(Buffer.from(bytes), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="receipt-${receipt.number}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
