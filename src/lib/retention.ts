import { and, eq, isNotNull, lt, sql } from "drizzle-orm";

import { db, emails, user } from "@/db/client";
import { purgeEmails } from "@/lib/emails-delete";
import { logger } from "@/lib/logger";
import { getSettings } from "@/lib/settings";

export interface RetentionResult {
  trashPurged: number;
  inboxPurged: number;
  overQuotaPurged: number;
}

/**
 * Retensi otomatis:
 *  1. Email di Sampah lebih lama dari `trashRetentionDays` dihapus permanen.
 *  2. Bila `inboxRetentionDays > 0`, email lama (bukan bintang, bukan arsip,
 *     bukan sampah) dihapus.
 *  3. Bila pemakaian storage user melebihi kuota, email tertua (bukan bintang)
 *     dihapus sampai di bawah kuota.
 * Email tidak terklaim ikut aturan Sampah global.
 */
export async function runRetention(now = new Date()): Promise<RetentionResult> {
  const cfg = await getSettings();
  let trashPurged = 0;
  let inboxPurged = 0;
  let overQuotaPurged = 0;

  const trashCutoff = new Date(now.getTime() - cfg.trashRetentionDays * 86_400_000);
  const trashRows = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(isNotNull(emails.trashedAt), lt(emails.trashedAt, trashCutoff)))
    .limit(2000);
  if (trashRows.length) {
    trashPurged = await purgeEmails(trashRows.map((r) => r.id));
  }

  if (cfg.inboxRetentionDays > 0) {
    const cutoff = new Date(now.getTime() - cfg.inboxRetentionDays * 86_400_000);
    const rows = await db
      .select({ id: emails.id })
      .from(emails)
      .where(
        and(
          lt(emails.receivedAt, cutoff),
          eq(emails.starred, false),
          eq(emails.archived, false),
          sql`${emails.trashedAt} is null`,
        ),
      )
      .limit(2000);
    if (rows.length) inboxPurged = await purgeEmails(rows.map((r) => r.id));
  }

  // Kuota per user.
  const usage = await db
    .select({
      userId: user.id,
      quota: user.storageQuotaBytes,
      used: sql<number>`coalesce(sum(${emails.rawSize} + ${emails.attachmentSize}), 0)::bigint`,
    })
    .from(user)
    .leftJoin(emails, eq(emails.ownerUserId, user.id))
    .groupBy(user.id, user.storageQuotaBytes);

  for (const u of usage) {
    const used = Number(u.used);
    let remaining = used - Number(u.quota);
    if (remaining <= 0) continue;
    const candidates = await db
      .select({ id: emails.id, size: sql<number>`(${emails.rawSize} + ${emails.attachmentSize})::bigint` })
      .from(emails)
      .where(and(eq(emails.ownerUserId, u.userId), eq(emails.starred, false)))
      .orderBy(emails.receivedAt)
      .limit(2000);
    const toDelete: string[] = [];
    for (const c of candidates) {
      if (remaining <= 0) break;
      toDelete.push(c.id);
      remaining -= Number(c.size);
    }
    if (toDelete.length) {
      overQuotaPurged += await purgeEmails(toDelete);
      logger.info("kuota storage dipangkas", {
        userId: u.userId,
        deleted: toDelete.length,
      });
    }
  }

  return { trashPurged, inboxPurged, overQuotaPurged };
}
