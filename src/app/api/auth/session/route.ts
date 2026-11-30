import { currentAdmin } from "@/lib/auth";

// GET — report whether the current request has an admin session, and who it is.
export async function GET() {
  const me = await currentAdmin();
  return Response.json({ authed: me !== null, ...(me && { name: me.name, isOwner: me.isOwner }) });
}
