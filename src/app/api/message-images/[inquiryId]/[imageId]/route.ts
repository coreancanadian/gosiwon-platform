import type { NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { MESSAGE_IMAGE_BUCKET, messageImagePath } from "@/lib/message-images";

const uuid = z.string().uuid();

/**
 * A photo from an inquiry conversation. Read with the viewer's own session, so
 * the storage policy (migration 0017) decides: only the two parties get it.
 *
 * Served from here rather than a signed storage URL so there is no link that
 * opens or downloads the file outside the conversation.
 */
export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/message-images/[inquiryId]/[imageId]">,
) {
  const { inquiryId, imageId } = await ctx.params;
  const notFound = () => new Response(null, { status: 404 });
  if (!uuid.safeParse(inquiryId).success || !uuid.safeParse(imageId).success) return notFound();

  // Browsers say what a request is for. Pages load photos as "image"; opening
  // the address in a tab or saving the link is something else.
  const dest = request.headers.get("sec-fetch-dest");
  if (dest && dest !== "image") return notFound();

  const supabase = await createClient();
  const { data, error } = await supabase.storage
    .from(MESSAGE_IMAGE_BUCKET)
    .download(messageImagePath(inquiryId, imageId));
  if (error || !data) return notFound();

  return new Response(data, {
    headers: {
      "Content-Type": "image/jpeg",
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
