import { and, count, desc, eq, gte, isNull, sql } from "drizzle-orm";

import {
  addressClaims,
  addresses,
  attachments,
  auditLogs,
  db,
  domains,
  emailJobs,
  emails,
  user,
} from "@/db/client";

export interface DailyCount {
  day: string;
  count: number;
}

export async function emailsPerDay(days = 14): Promise<DailyCount[]> {
  const rows = await db.execute<{ day: string; count: number }>(sql`
    SELECT to_char(d.day, 'YYYY-MM-DD') AS day, coalesce(count(e.id), 0)::int AS count
    FROM generate_series(
      (now() AT TIME ZONE 'UTC')::date - (${days - 1} * interval '1 day'),
      (now() AT TIME ZONE 'UTC')::date,
      interval '1 day'
    ) AS d(day)
    LEFT JOIN emails e
      ON (e.received_at AT TIME ZONE 'UTC')::date = d.day
    GROUP BY d.day
    ORDER BY d.day ASC
  `);
  return rows.map((r) => ({ day: r.day, count: Number(r.count) }));
}

export interface AdminStats {
  totalEmails: number;
  unclaimedEmails: number;
  totalUsers: number;
  totalAddresses: number;
  storageRawBytes: number;
  storageAttachmentBytes: number;
  failedJobs: number;
  pendingJobs: number;
  processingJobs: number;
  daily: DailyCount[];
  topUsers: Array<{
    id: string;
    email: string;
    name: string;
    quotaBytes: number;
    usedBytes: number;
    emailCount: number;
  }>;
}

export async function getAdminStats(): Promise<AdminStats> {
  const [totals, usage, jobs, daily, topUsers] = await Promise.all([
    db
      .select({
        totalEmails: sql<number>`count(*)::int`,
        unclaimedEmails: sql<number>`count(*) filter (where ${emails.ownerUserId} is null)::int`,
        storageRawBytes: sql<number>`coalesce(sum(${emails.rawSize}), 0)::bigint`,
        storageAttachmentBytes: sql<number>`coalesce(sum(${emails.attachmentSize}), 0)::bigint`,
      })
      .from(emails),
    db
      .select({
        users: sql<number>`count(*)::int`,
      })
      .from(user),
    db
      .select({ status: emailJobs.status, count: sql<number>`count(*)::int` })
      .from(emailJobs)
      .groupBy(emailJobs.status),
    emailsPerDay(14),
    db
      .select({
        id: user.id,
        email: user.email,
        name: user.name,
        quotaBytes: user.storageQuotaBytes,
        usedBytes: sql<number>`coalesce((select sum(e.raw_size + e.attachment_size) from emails e where e.owner_user_id = "user"."id"), 0)::bigint`,
        emailCount: sql<number>`coalesce((select count(*) from emails e where e.owner_user_id = "user"."id"), 0)::int`,
      })
      .from(user)
      .orderBy(
        desc(
          sql`coalesce((select sum(e.raw_size + e.attachment_size) from emails e where e.owner_user_id = "user"."id"), 0)`,
        ),
      )
      .limit(10),
  ]);

  const addressCount = await db.select({ n: count() }).from(addresses);

  const jobsBy = Object.fromEntries(jobs.map((j) => [j.status, j.count]));
  const t = totals[0];

  return {
    totalEmails: t?.totalEmails ?? 0,
    unclaimedEmails: t?.unclaimedEmails ?? 0,
    totalUsers: usage[0]?.users ?? 0,
    totalAddresses: addressCount[0]?.n ?? 0,
    storageRawBytes: Number(t?.storageRawBytes ?? 0),
    storageAttachmentBytes: Number(t?.storageAttachmentBytes ?? 0),
    failedJobs: jobsBy.failed ?? 0,
    pendingJobs: (jobsBy.pending ?? 0) + (jobsBy.processing ?? 0),
    processingJobs: jobsBy.processing ?? 0,
    daily,
    topUsers: topUsers.map((u) => ({
      ...u,
      usedBytes: Number(u.usedBytes),
    })),
  };
}

/* ------------------------------- Admin lists ------------------------------ */

export async function listAdminUsers() {
  const rows = await db
    .select({
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      storageQuotaBytes: user.storageQuotaBytes,
      createdAt: user.createdAt,
      usedBytes: sql<number>`coalesce((select sum(e.raw_size + e.attachment_size) from emails e where e.owner_user_id = "user"."id"), 0)::bigint`,
      emailCount: sql<number>`coalesce((select count(*) from emails e where e.owner_user_id = "user"."id"), 0)::int`,
      addressCount: sql<number>`coalesce((select count(*) from addresses a where a.user_id = "user"."id"), 0)::int`,
      addressList: sql<string>`coalesce((select string_agg(a.local_part || '@' || d.name, ', ' order by d.name, a.local_part) from addresses a join domains d on d.id = a.domain_id where a.user_id = "user"."id"), '')`,
    })
    .from(user)
    .orderBy(user.createdAt);
  return rows.map((u) => ({
    ...u,
    usedBytes: Number(u.usedBytes),
    createdAt: u.createdAt.toISOString(),
  }));
}

export async function listAdminDomains() {
  const rows = await db
    .select({
      id: domains.id,
      name: domains.name,
      isActive: domains.isActive,
      createdAt: domains.createdAt,
      addressCount: sql<number>`(select count(*) from addresses a where a.domain_id = "domains"."id")::int`,
    })
    .from(domains)
    .orderBy(domains.name);
  return rows.map((d) => ({ ...d, createdAt: d.createdAt.toISOString() }));
}

export async function listAdminAddresses() {
  const rows = await db
    .select({
      id: addresses.id,
      localPart: addresses.localPart,
      displayName: addresses.displayName,
      domainId: addresses.domainId,
      domainName: domains.name,
      domainActive: domains.isActive,
      userId: addresses.userId,
      userName: user.name,
      userEmail: user.email,
      emailCount: sql<number>`(select count(*) from emails e where e.address_id = "addresses"."id")::int`,
    })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .leftJoin(user, eq(user.id, addresses.userId))
    .orderBy(domains.name, addresses.localPart);
  return rows.map((a) => ({
    ...a,
    address: `${a.localPart}@${a.domainName}`,
  }));
}

export async function listClaims(status: "pending" | "approved" | "rejected" = "pending") {
  const rows = await db
    .select({
      id: addressClaims.id,
      status: addressClaims.status,
      note: addressClaims.note,
      createdAt: addressClaims.createdAt,
      userId: user.id,
      userName: user.name,
      userEmail: user.email,
      addressId: addresses.id,
      localPart: addresses.localPart,
      domainName: domains.name,
      currentOwnerId: addresses.userId,
    })
    .from(addressClaims)
    .innerJoin(user, eq(user.id, addressClaims.userId))
    .innerJoin(addresses, eq(addresses.id, addressClaims.addressId))
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(eq(addressClaims.status, status))
    .orderBy(desc(addressClaims.createdAt));
  return rows.map((c) => ({
    ...c,
    address: `${c.localPart}@${c.domainName}`,
    createdAt: c.createdAt.toISOString(),
  }));
}

export async function listFailedJobs(limit = 100) {
  const rows = await db
    .select()
    .from(emailJobs)
    .where(eq(emailJobs.status, "failed"))
    .orderBy(desc(emailJobs.updatedAt))
    .limit(limit);
  return rows.map((j) => ({
    id: j.id,
    type: j.type,
    payload: j.payload,
    attempts: j.attempts,
    maxAttempts: j.maxAttempts,
    lastError: j.lastError,
    createdAt: j.createdAt.toISOString(),
    updatedAt: j.updatedAt.toISOString(),
  }));
}

export async function listAuditLogs(opts: { limit?: number; cursor?: number } = {}) {
  const limit = Math.min(opts.limit ?? 50, 200);
  const rows = await db
    .select()
    .from(auditLogs)
    .where(opts.cursor ? sql`${auditLogs.id} < ${opts.cursor}` : undefined)
    .orderBy(desc(auditLogs.id))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: page.map((r) => ({
      id: Number(r.id),
      actorEmail: r.actorEmail,
      action: r.action,
      targetType: r.targetType,
      targetId: r.targetId,
      meta: r.meta,
      ip: r.ip,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: hasMore ? Number(page[page.length - 1].id) : null,
  };
}

/** Email tidak terklaim (owner NULL), hanya untuk admin. */
export async function listUnclaimedEmails(cursor?: { receivedAt: string; id: string } | null) {
  const conditions = [isNull(emails.ownerUserId)];
  if (cursor) {
    conditions.push(
      sql`(${emails.receivedAt}, ${emails.id}) < (${new Date(cursor.receivedAt).toISOString()}::timestamptz, ${cursor.id}::uuid)`,
    );
  }
  const rows = await db
    .select({
      id: emails.id,
      subject: emails.subject,
      fromName: emails.fromName,
      fromAddr: emails.fromAddr,
      envelopeTo: emails.envelopeTo,
      snippet: emails.snippet,
      receivedAt: emails.receivedAt,
      rawSize: emails.rawSize,
      hasAttachments: emails.hasAttachments,
      seen: emails.seen,
    })
    .from(emails)
    .where(and(...conditions))
    .orderBy(desc(emails.receivedAt), desc(emails.id))
    .limit(31);
  const hasMore = rows.length > 30;
  const page = hasMore ? rows.slice(0, 30) : rows;
  return {
    items: page.map((r) => ({
      ...r,
      receivedAt: r.receivedAt.toISOString(),
    })),
    nextCursor:
      hasMore && page.length
        ? { receivedAt: page[page.length - 1].receivedAt.toISOString(), id: page[page.length - 1].id }
        : null,
  };
}

export async function countAttachments(): Promise<number> {
  const [row] = await db.select({ n: count() }).from(attachments);
  return row?.n ?? 0;
}

export async function emailSizes() {
  const [row] = await db
    .select({
      raw: sql<number>`coalesce(sum(${emails.rawSize}), 0)::bigint`,
      att: sql<number>`coalesce(sum(${emails.attachmentSize}), 0)::bigint`,
    })
    .from(emails)
    .where(gte(emails.receivedAt, new Date(0)));
  return { raw: Number(row?.raw ?? 0), att: Number(row?.att ?? 0) };
}
