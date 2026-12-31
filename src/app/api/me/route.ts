import { sql } from "drizzle-orm";

import { db, emails } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { countFolder, labelUnreadCounts, listUserLabels } from "@/lib/email-queries";

export async function GET() {
  try {
    const user = await requireApiUser();
    const [usageRows, inbox, starred, archive, trash, labelCounts, labels] = await Promise.all([
      db
        .select({
          used: sql<number>`coalesce(sum(${emails.rawSize} + ${emails.attachmentSize}), 0)::bigint`,
          total: sql<number>`count(*)::int`,
        })
        .from(emails)
        .where(sql`${emails.ownerUserId} = ${user.id}`),
      countFolder(user.id, "inbox"),
      countFolder(user.id, "starred"),
      countFolder(user.id, "archive"),
      countFolder(user.id, "trash"),
      labelUnreadCounts(user.id),
      listUserLabels(user.id),
    ]);

    return Response.json({
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        storageQuotaBytes: user.storageQuotaBytes,
      },
      storage: {
        usedBytes: Number(usageRows[0]?.used ?? 0),
        totalEmails: usageRows[0]?.total ?? 0,
        quotaBytes: user.storageQuotaBytes,
      },
      counts: {
        inbox: inbox.unread,
        inboxTotal: inbox.total,
        starred: starred.total,
        archive: archive.total,
        archiveUnread: archive.unread,
        trash: trash.total,
        labels: labelCounts,
      },
      labels,
    });
  } catch (err) {
    return handleApiError(err, "GET /api/me");
  }
}
