import { randomUUID } from "crypto";
import { getHighlights, updateHighlights } from "@/lib/db";
import { requireAdmin } from "@/lib/guard";
import { localized } from "@/lib/api";
import type { Highlight } from "@/lib/types";
import { bumped } from "@/lib/version";

// GET — list highlight reels (in stored order).
export async function GET() {
  const highlights = await getHighlights();
  return Response.json({ highlights });
}

// POST — create a highlight reel (admin only).
export async function POST(request: Request) {
  const denied = await requireAdmin();
  if (denied) return denied;
  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const highlight = bumped<Highlight>({
    id: randomUUID(),
    videoUrl: typeof body.videoUrl === "string" ? body.videoUrl : undefined,
    embedUrl: typeof body.embedUrl === "string" ? body.embedUrl : undefined,
    poster: typeof body.poster === "string" ? body.poster : undefined,
    caption: localized(body.caption),
    aspectRatio: typeof body.aspectRatio === "string" ? body.aspectRatio : undefined,
  });

  await updateHighlights((list) => [...list, highlight]);
  return Response.json({ highlight }, { status: 201 });
}
