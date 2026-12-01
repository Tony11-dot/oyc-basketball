import { getContent, updateContent } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import type { SiteContent } from "@/lib/types";
import { bumped, isStale, staleResponse } from "@/lib/version";

// GET — public site content.
export async function GET() {
  const content = await getContent();
  return Response.json({ content });
}

// PATCH — update site content (admin only). Accepts a partial { hero?, footer? }
// and shallow-merges each provided section over the current value.
export async function PATCH(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: Partial<SiteContent>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  let stale = false;
  const updated = await updateContent((c) => {
    if (isStale(c, body.version)) return ((stale = true), c);
    return bumped({
      version: c.version,
      hero: { ...c.hero, ...(body.hero ?? {}) },
      footer: { ...c.footer, ...(body.footer ?? {}) },
      styles: body.styles ?? c.styles,
      overrides: body.overrides ?? c.overrides,
      blocks: body.blocks ?? c.blocks,
      blocksPosition: body.blocksPosition ?? c.blocksPosition,
      gallery: body.gallery ?? c.gallery,
      staff: body.staff ?? c.staff,
      volunteers: body.volunteers ?? c.volunteers,
      historic: body.historic ?? c.historic,
      register: body.register ?? c.register,
      backgrounds: body.backgrounds ?? c.backgrounds,
      sectionOrder: body.sectionOrder ?? c.sectionOrder,
      hiddenSections: body.hiddenSections ?? c.hiddenSections,
    });
  });

  if (stale) return staleResponse();
  return Response.json({ content: updated });
}
