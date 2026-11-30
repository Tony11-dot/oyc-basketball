// The admin check every protected route starts with, written once.
import "server-only";
import { currentAdmin } from "./auth";

/** The 401 response for a request that has no admin session. */
export const unauthorized = () => Response.json({ error: "Unauthorized" }, { status: 401 });

/** `null` when the request has an admin session, otherwise the 401 to return:
 *    const denied = await requireAdmin();
 *    if (denied) return denied; */
export async function requireAdmin(): Promise<Response | null> {
  return (await currentAdmin()) ? null : unauthorized();
}

/** Like requireAdmin, but only the owner passes (managing other admins). */
export async function requireOwner(): Promise<Response | null> {
  const admin = await currentAdmin();
  if (!admin) return unauthorized();
  return admin.isOwner ? null : Response.json({ error: "Forbidden" }, { status: 403 });
}
