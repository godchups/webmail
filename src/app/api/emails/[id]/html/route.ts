import { and, eq, isNotNull } from "drizzle-orm";
import { type NextRequest } from "next/server";

import { attachments, db } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { getOwnedEmail } from "@/lib/email-actions";
import { sniffContentType } from "@/lib/mail/parser";
import { buildSafeDocument } from "@/lib/mail/sanitize";
import { getStorage } from "@/lib/storage";

const INLINE_SAFE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const MAX_INLINE_BYTES = 2 * 1024 * 1024;

/**
 * Dokumen HTML email yang sudah disanitasi untuk dimuat ke `iframe[srcdoc]`
 * dengan sandbox="" (tanpa izin script/forms/same-origin). Dikembalikan
 * sebagai text/plain agar tidak pernah dirender langsung oleh browser.
 */
export async function GET(request: NextRequest, ctx: RouteContext<"/api/emails/[id]/html">) {
  try {
    const user = await requireApiUser();
    const { id } = await ctx.params;
    const email = await getOwnedEmail(user.id, id);
    if (!email.htmlBody) {
      return Response.json({ error: "no_html" }, { status: 404 });
    }
    const showImages = request.nextUrl.searchParams.get("images") === "1";

    const inline = await db
      .select({
        id: attachments.id,
        contentId: attachments.contentId,
        contentType: attachments.contentType,
        size: attachments.size,
        storageKey: attachments.storageKey,
      })
      .from(attachments)
      .where(and(eq(attachments.emailId, email.id), isNotNull(attachments.contentId)));

    // Gambar inline (cid:) disematkan sebagai data URL yang sudah diverifikasi
    // magic bytes-nya; tidak ada permintaan jaringan dari dalam iframe.
    const cidMap = new Map<string, string>();
    const storage = getStorage();
    for (const att of inline) {
      if (!att.contentId) continue;
      const cid = att.contentId.trim().replace(/^<|>$/g, "");
      if (!cid || !INLINE_SAFE.has(att.contentType) || att.size > MAX_INLINE_BYTES) continue;
      try {
        const buf = await storage.getBuffer(att.storageKey);
        if (sniffContentType(buf) !== att.contentType) continue;
        cidMap.set(cid, `data:${att.contentType};base64,${buf.toString("base64")}`);
      } catch {
        // lampiran hilang → biarkan tanpa gambar
      }
    }

    const doc = buildSafeDocument(email.htmlBody, { showImages, cidMap });
    return new Response(doc, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/emails/[id]/html");
  }
}
