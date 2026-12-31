import { and, eq, inArray, isNotNull, isNull, type SQL } from "drizzle-orm";

import { db, emailLabels, emails, labels } from "@/db/client";

export class EmailAccessError extends Error {
  status = 404 as const;
  constructor() {
    super("Email tidak ditemukan");
    this.name = "EmailAccessError";
  }
}

export class LabelAccessError extends Error {
  status = 400 as const;
  constructor() {
    super("Label tidak valid");
    this.name = "LabelAccessError";
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sanitizeIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out = [...new Set(ids.filter((v): v is string => typeof v === "string" && UUID_RE.test(v)))];
  return out.slice(0, 500);
}

/**
 * Kembalikan id email yang BENAR-BENAR milik user. Semua aksi memakai daftar
 * terfilter ini sehingga user tidak bisa mengubah email orang lain lewat id.
 */
export async function ownedEmailIds(ownerUserId: string, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const rows = await db
    .select({ id: emails.id })
    .from(emails)
    .where(and(eq(emails.ownerUserId, ownerUserId), inArray(emails.id, ids)));
  return rows.map((r) => r.id);
}

async function updateOwned(ownerUserId: string, ids: string[], set: Partial<typeof emails.$inferInsert>) {
  const owned = await ownedEmailIds(ownerUserId, ids);
  if (!owned.length) return 0;
  await db.update(emails).set(set).where(inArray(emails.id, owned));
  return owned.length;
}

export const emailActions = {
  markSeen: (u: string, ids: string[], seen: boolean) =>
    updateOwned(u, ids, { seen }),
  star: (u: string, ids: string[], starred: boolean) => updateOwned(u, ids, { starred }),
  archive: (u: string, ids: string[], archived: boolean) =>
    updateOwned(u, ids, { archived }),
  trash: (u: string, ids: string[]) =>
    updateOwned(u, ids, { trashedAt: new Date(), archived: true }),
  restore: (u: string, ids: string[]) =>
    updateOwned(u, ids, { trashedAt: null, archived: false }),
};

/** Tambah/hapus label. Hanya label milik user dan email milik user yang berlaku. */
export async function mutateLabels(
  ownerUserId: string,
  ids: string[],
  labelIds: string[],
  mode: "add" | "remove",
): Promise<number> {
  const validLabelIds = sanitizeIds(labelIds);
  if (!validLabelIds.length) throw new LabelAccessError();
  const ownedLabels = await db
    .select({ id: labels.id })
    .from(labels)
    .where(and(eq(labels.userId, ownerUserId), inArray(labels.id, validLabelIds)));
  if (ownedLabels.length !== validLabelIds.length) throw new LabelAccessError();

  const owned = await ownedEmailIds(ownerUserId, ids);
  if (!owned.length) return 0;

  if (mode === "add") {
    await db
      .insert(emailLabels)
      .values(
        owned.flatMap((emailId) => ownedLabels.map((l) => ({ emailId, labelId: l.id }))),
      )
      .onConflictDoNothing();
  } else {
    await db
      .delete(emailLabels)
      .where(
        and(
          inArray(emailLabels.emailId, owned),
          inArray(emailLabels.labelId, ownedLabels.map((l) => l.id)),
        ),
      );
  }
  return owned.length;
}

/** Ambil email milik user, atau lempar 404 (tidak membocorkan keberadaan). */
export async function getOwnedEmail(
  ownerUserId: string,
  emailId: string,
  opts: { allowTrashed?: boolean; allowArchived?: boolean } = { allowTrashed: true, allowArchived: true },
) {
  if (!UUID_RE.test(emailId)) throw new EmailAccessError();
  const conds: SQL[] = [eq(emails.id, emailId), eq(emails.ownerUserId, ownerUserId)];
  if (!opts.allowTrashed) conds.push(isNull(emails.trashedAt));
  if (!opts.allowArchived) conds.push(eq(emails.archived, false));
  const rows = await db.select().from(emails).where(and(...conds)).limit(1);
  const row = rows[0];
  if (!row) throw new EmailAccessError();
  return row;
}

export { isNotNull, isNull, UUID_RE };
