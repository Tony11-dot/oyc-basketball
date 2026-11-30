import { endAdminSession } from "@/lib/auth";

// POST — sign out: ends the session on the server (a copied cookie stops working) and clears the cookie.
export async function POST() {
  await endAdminSession();
  return Response.json({ ok: true });
}
