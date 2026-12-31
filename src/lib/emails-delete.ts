import { eq, inArray } from "drizzle-orm";

import { attachments, db, emails } from "@/db/client";
import { logger } from "@/lib/logger";
import { getStorage } from "@/lib/storage";

/**
 * Hapus email permanen beserta file mentah & lampiran dari storage.
 * Baris DB dihapus lebih dulu (sumber kebenaran); file yatim dihapus setelahnya
 * dan kegagalan file hanya dicatat, tidak menggagalkan operasi.
 */
export async function purgeEmails(emailIds: string[]): Promise<number> {
  if (!emailIds.length) return 0;

  const rows = await db
    .select({ id: emails.id, storageKey: emails.storageKey })
    .from(emails)
    .where(inArray(emails.id, emailIds));

  if (!rows.length) return 0;
  const ids = rows.map((r) => r.id);

  const atts = await db
    .select({ storageKey: attachments.storageKey })
    .from(attachments)
    .where(inArray(attachments.emailId, ids));

  await db.delete(emails).where(inArray(emails.id, ids));

  const storage = getStorage();
  const results = await Promise.allSettled([
    ...rows.map((r) => storage.delete(r.storageKey)),
    ...atts.map((a) => storage.delete(a.storageKey)),
  ]);
  const failed = results.filter((r) => r.status === "rejected").length;
  if (failed) logger.warn("sebagian file gagal dihapus", { failed });

  return ids.length;
}

export async function purgeEmailByStorageKey(storageKey: string) {
  await getStorage().delete(storageKey);
  await db.delete(emails).where(eq(emails.storageKey, storageKey));
}
