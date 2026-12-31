import { and, eq, inArray, isNotNull } from "drizzle-orm";

import { db, emails } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { sanitizeIds } from "@/lib/email-actions";
import { purgeEmails } from "@/lib/emails-delete";

/**
 * Hapus permanen. Hanya email milik user DAN yang sudah ada di Sampah.
 * File storage (mentah + lampiran) ikut dihapus.
 */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
    const ids = sanitizeIds(body?.ids);
    if (!ids.length) return Response.json({ error: "no_ids" }, { status: 400 });

    const purgeable = await db
      .select({ id: emails.id })
      .from(emails)
      .where(
        and(
          eq(emails.ownerUserId, user.id),
          inArray(emails.id, ids),
          isNotNull(emails.trashedAt),
        ),
      );

    const deleted = await purgeEmails(purgeable.map((r) => r.id));
    return Response.json({ ok: true, deleted });
  } catch (err) {
    return handleApiError(err, "POST /api/emails/delete");
  }
}
