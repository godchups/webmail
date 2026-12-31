import { and, desc, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql, type SQL } from "drizzle-orm";

import { db, emailLabels, emails, labels } from "@/db/client";
import { toSearchQuery } from "@/lib/mail/search";

/**
 * SEMUA query inbox wajib menerima `ownerUserId` dan menambahkannya ke WHERE.
 * Tidak ada jalur query email tanpa kepemilikan (kecuali modul admin yang
 * secara eksplisit memakai `ownerUserId: null` untuk email tidak terklaim).
 */
export interface EmailQuery {
  ownerUserId: string;
  folder: "inbox" | "starred" | "archive" | "trash" | "all";
  addressId?: string | null;
  labelId?: string | null;
  q?: string | null;
  from?: Date | null;
  to?: Date | null;
  hasAttachment?: boolean | null;
  unreadOnly?: boolean | null;
  /** Cursor terakhir (receivedAt ISO + id). */
  cursor?: { receivedAt: string; id: string } | null;
  limit?: number;
  threadId?: string | null;
}

export interface EmailListItem {
  id: string;
  threadId: string | null;
  subject: string;
  fromName: string;
  fromAddr: string;
  snippet: string;
  receivedAt: string;
  seen: boolean;
  starred: boolean;
  archived: boolean;
  trashed: boolean;
  hasAttachments: boolean;
  addressId: string | null;
  labelIds: string[];
}

export interface CursorPage<T> {
  items: T[];
  nextCursor: { receivedAt: string; id: string } | null;
}

export interface EmailFilters {
  addressId?: string | null;
  labelId?: string | null;
  q?: string | null;
  from?: Date | null;
  to?: Date | null;
  hasAttachment?: boolean | null;
  unreadOnly?: boolean | null;
  threadId?: string | null;
}

export { toSearchQuery as buildWebsearchQuery } from "@/lib/mail/search";

export function buildWhere(ownerUserId: string | null, q: EmailQuery | EmailFilters & { folder?: EmailQuery["folder"] }): SQL | undefined {
  const conds: (SQL | undefined)[] = [];

  if (ownerUserId === null) {
    conds.push(isNull(emails.ownerUserId));
  } else {
    conds.push(eq(emails.ownerUserId, ownerUserId));
  }

  const folder = "folder" in q ? q.folder : undefined;
  if (folder === "inbox") {
    conds.push(and(eq(emails.archived, false), isNull(emails.trashedAt)));
  } else if (folder === "starred") {
    conds.push(and(eq(emails.starred, true), isNull(emails.trashedAt)));
  } else if (folder === "archive") {
    conds.push(and(eq(emails.archived, true), isNull(emails.trashedAt)));
  } else if (folder === "trash") {
    conds.push(isNotNull(emails.trashedAt));
  }

  if (q.addressId) conds.push(eq(emails.addressId, q.addressId));
  if (q.labelId) {
    conds.push(
      sql`exists (select 1 from ${emailLabels} el where el.email_id = ${emails.id} and el.label_id = ${q.labelId})`,
    );
  }
  if (q.from) conds.push(gte(emails.receivedAt, q.from));
  if (q.to) conds.push(lte(emails.receivedAt, q.to));
  if (q.hasAttachment === true) conds.push(eq(emails.hasAttachments, true));
  if (q.unreadOnly === true) conds.push(eq(emails.seen, false));
  if (q.threadId) conds.push(eq(emails.threadId, q.threadId));

  if (q.q) {
    const tsq = toSearchQuery(q.q);
    if (tsq) {
      const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(
        sql`(${emails.searchTsv} @@ to_tsquery('simple', ${tsq}) OR ${emails.snippet} ILIKE ${like} OR ${emails.fromAddr} ILIKE ${like} OR ${emails.fromName} ILIKE ${like} OR ${emails.subject} ILIKE ${like})`,
      );
    } else {
      const like = `%${q.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(
        or(
          sql`${emails.fromAddr} ILIKE ${like}`,
          sql`${emails.fromName} ILIKE ${like}`,
          sql`${emails.subject} ILIKE ${like}`,
        ),
      );
    }
  }

  const filtered = conds.filter((c): c is SQL => Boolean(c));
  return filtered.length ? and(...filtered) : undefined;
}

export async function listEmails(query: EmailQuery): Promise<CursorPage<EmailListItem>> {
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
  const conditions: (SQL | undefined)[] = [buildWhere(query.ownerUserId, query)];

  if (query.cursor) {
    const c = query.cursor;
    // (receivedAt, id) < cursor, urut DESC.
    conditions.push(
      sql`(${emails.receivedAt}, ${emails.id}) < (${new Date(c.receivedAt).toISOString()}::timestamptz, ${c.id}::uuid)`,
    );
  }

  const rows = await db
    .select({
      id: emails.id,
      threadId: emails.threadId,
      subject: emails.subject,
      fromName: emails.fromName,
      fromAddr: emails.fromAddr,
      snippet: emails.snippet,
      receivedAt: emails.receivedAt,
      seen: emails.seen,
      starred: emails.starred,
      archived: emails.archived,
      trashedAt: emails.trashedAt,
      hasAttachments: emails.hasAttachments,
      addressId: emails.addressId,
    })
    .from(emails)
    .where(and(...conditions.filter((c): c is SQL => Boolean(c))))
    .orderBy(desc(emails.receivedAt), desc(emails.id))
    .limit(limit + 1);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;

  const labelMap = new Map<string, string[]>();
  if (page.length) {
    const labelRows = await db
      .select({ emailId: emailLabels.emailId, labelId: emailLabels.labelId })
      .from(emailLabels)
      .where(inArray(emailLabels.emailId, page.map((r) => r.id)));
    for (const l of labelRows) {
      const arr = labelMap.get(l.emailId) ?? [];
      arr.push(l.labelId);
      labelMap.set(l.emailId, arr);
    }
  }

  const items: EmailListItem[] = page.map((r) => ({
    id: r.id,
    threadId: r.threadId,
    subject: r.subject,
    fromName: r.fromName,
    fromAddr: r.fromAddr,
    snippet: r.snippet,
    receivedAt: r.receivedAt.toISOString(),
    seen: r.seen,
    starred: r.starred,
    archived: r.archived,
    trashed: r.trashedAt !== null,
    hasAttachments: r.hasAttachments,
    addressId: r.addressId,
    labelIds: labelMap.get(r.id) ?? [],
  }));

  const last = page[page.length - 1];
  return {
    items,
    nextCursor:
      hasMore && last
        ? { receivedAt: last.receivedAt.toISOString(), id: last.id }
        : null,
  };
}

export async function countFolder(
  ownerUserId: string,
  folder: EmailQuery["folder"],
  extra: Partial<EmailFilters> = {},
): Promise<{ total: number; unread: number }> {
  const where = buildWhere(ownerUserId, { folder, ...extra });
  const rows = await db
    .select({
      total: sql<number>`count(*)::int`,
      unread: sql<number>`count(*) filter (where ${emails.seen} = false)::int`,
    })
    .from(emails)
    .where(where);
  return rows[0] ?? { total: 0, unread: 0 };
}

/** Untuk memperbarui label dinamis di sidebar (jumlah belum dibaca per label). */
export async function labelUnreadCounts(ownerUserId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({
      labelId: emailLabels.labelId,
      unread: sql<number>`count(*)::int`,
    })
    .from(emailLabels)
    .innerJoin(emails, eq(emails.id, emailLabels.emailId))
    .where(
      and(
        eq(emails.ownerUserId, ownerUserId),
        eq(emails.seen, false),
        isNull(emails.trashedAt),
      ),
    )
    .groupBy(emailLabels.labelId);
  const out: Record<string, number> = {};
  for (const r of rows) out[r.labelId] = r.unread;
  return out;
}

export async function listUserLabels(userId: string) {
  return db.select().from(labels).where(eq(labels.userId, userId)).orderBy(labels.name);
}

export { lt };
