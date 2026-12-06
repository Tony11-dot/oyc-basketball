import { randomUUID } from "crypto";
import { currentAdmin, newPasswordHash } from "@/lib/auth";
import { recordAudit } from "@/lib/audit";
import { getAdminUsers, updateAdminUsers } from "@/lib/db";
import { requireOwner } from "@/lib/guard";
import { isValidEmail, passwordProblem } from "@/lib/validation";
import type { AdminUser } from "@/lib/types";

const MAX_ADMINS = 20;

/** What the owner sees of an account: never the salt or hash. */
const shown = ({ id, name, email, createdAt, createdBy }: AdminUser) => ({ id, name, email, createdAt, createdBy });

// GET — the admin users the owner has added (owner only).
export async function GET() {
  const denied = await requireOwner();
  if (denied) return denied;
  return Response.json({ users: (await getAdminUsers()).map(shown) });
}

// POST — add an admin user (owner only). Body: { name, email, password }
export async function POST(request: Request) {
  const denied = await requireOwner();
  if (denied) return denied;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";

  if (!name || name.length > 80) return Response.json({ error: "name_invalid" }, { status: 422 });
  if (email.length > 254 || !isValidEmail(email)) return Response.json({ error: "email_invalid" }, { status: 422 });
  const weak = password.length > 200 ? "too_short" : passwordProblem(password);
  if (weak) return Response.json({ error: weak }, { status: 422 });

  const me = (await currentAdmin())!;
  const user: AdminUser = { id: randomUUID(), name, email, ...newPasswordHash(password), createdAt: new Date().toISOString(), createdBy: me.name };
  let problem: "exists" | "limit" | undefined;
  await updateAdminUsers((list) => {
    if (list.some((u) => u.email.toLowerCase() === email)) return ((problem = "exists"), list);
    if (list.length >= MAX_ADMINS) return ((problem = "limit"), list);
    return [...list, user];
  });
  if (problem) return Response.json({ error: problem }, { status: problem === "exists" ? 409 : 422 });

  await recordAudit("admin.add", `${name} <${email}>`, me);
  return Response.json({ user: shown(user) }, { status: 201 });
}
