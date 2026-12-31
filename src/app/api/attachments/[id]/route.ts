import { and, eq } from "drizzle-orm";
import { type NextRequest } from "next/server";

import { attachments, db, emails } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { UUID_RE } from "@/lib/email-actions";
import { attachmentDisposition, inlineDisposition, nodeToWebStream } from "@/lib/http-stream";
import { sniffContentType } from "@/lib/mail/parser";
import { getStorage, StorageNotFoundError } from "@/lib/storage";

/** MIME yang boleh disajikan inline (untuk gambar cid: di dalam iframe). */
const INLINE_SAFE = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export async function GET(request: NextRequest, ctx: RouteContext<"/api/attachments/[id]">) {
  try {
    const user = await requireApiUser();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });

    // Kepemilikan ditegakkan lewat join ke emails.owner_user_id (bukan dari klien).
    const rows = await db
      .select({
        storageKey: attachments.storageKey,
        filename: attachments.filename,
        contentType: attachments.contentType,
        size: attachments.size,
      })
      .from(attachments)
      .innerJoin(emails, eq(emails.id, attachments.emailId))
      .where(and(eq(attachments.id, id), eq(emails.ownerUserId, user.id)))
      .limit(1);

    const att = rows[0];
    if (!att) return Response.json({ error: "not_found" }, { status: 404 });

    const { stream } = await getStorage().getStream(att.storageKey);

    const wantsInline = request.nextUrl.searchParams.get("inline") === "1";
    // Jangan percaya MIME dari pengirim: verifikasi lewat magic bytes untuk inline.
    if (wantsInline) {
      if (!INLINE_SAFE.has(att.contentType) || att.size > 5 * 1024 * 1024) {
        return Response.json({ error: "not_inline_safe" }, { status: 415 });
      }
      const head = await getStorage().readRange(att.storageKey, 0, 16);
      if (sniffContentType(head) !== att.contentType) {
        return Response.json({ error: "not_inline_safe" }, { status: 415 });
      }
      return new Response(nodeToWebStream(stream), {
        headers: {
          "Content-Type": att.contentType,
          "Content-Disposition": inlineDisposition(att.filename),
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "sandbox; default-src 'none'",
          "Cache-Control": "private, max-age=3600, immutable",
          "Content-Length": String(att.size),
        },
      });
    }

    return new Response(nodeToWebStream(stream), {
      headers: {
        // Selalu dikirim sebagai download, tipe generik (jangan percaya MIME).
        "Content-Type": "application/octet-stream",
        "Content-Disposition": attachmentDisposition(att.filename),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
        "Content-Length": String(att.size),
      },
    });
  } catch (err) {
    if (err instanceof StorageNotFoundError) {
      return Response.json({ error: "file_missing" }, { status: 404 });
    }
    return handleApiError(err, "GET /api/attachments/[id]");
  }
}
