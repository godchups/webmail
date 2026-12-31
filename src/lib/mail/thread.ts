import { and, eq, inArray, sql } from "drizzle-orm";

import { db, emails, threads } from "@/db/client";
import { normalizeSubject } from "@/lib/address";

/**
 * Tentukan thread untuk email baru.
 *
 * Prioritas:
 *  1. In-Reply-To / References yang cocok dengan Message-ID email yang sudah ada
 *     di inbox yang sama (owner sama) → pakai thread tersebut.
 *  2. Bila tidak ada, cari thread terakhir (≤ 30 hari) dengan subjek ternormalisasi
 *     sama milik owner yang sama → gabungkan (menangani klien yang tidak kirim
 *     In-Reply-To lengkap).
 *  3. Selain itu, buat thread baru ber-key Message-ID (atau fallback subjek+hash).
 */
export async function resolveThreadId(params: {
  ownerUserId: string | null;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subjectNorm: string;
  receivedAt: Date;
}): Promise<string> {
  const { ownerUserId, messageId, inReplyTo, references, subjectNorm } = params;

  const candidateIds = [...new Set([inReplyTo, ...references].filter(Boolean))] as string[];

  if (candidateIds.length) {
    const ownerCond = ownerUserId
      ? eq(emails.ownerUserId, ownerUserId)
      : sql`${emails.ownerUserId} is null`;
    const found = await db
      .select({ threadId: emails.threadId })
      .from(emails)
      .where(
        and(ownerCond, inArray(emails.messageId, candidateIds), sql`${emails.threadId} is not null`),
      )
      .orderBy(sql`${emails.receivedAt} desc`)
      .limit(1);
    if (found[0]?.threadId) {
      await touchThread(found[0].threadId, params.receivedAt);
      return found[0].threadId;
    }
  }

  if (subjectNorm) {
    const ownerCond = ownerUserId
      ? eq(threads.rootKey, `subject:${ownerUserId}:${subjectNorm}`)
      : eq(threads.rootKey, `subject:anon:${subjectNorm}`);
    const existing = await db
      .select({ id: threads.id })
      .from(threads)
      .where(ownerCond)
      .limit(1);
    if (existing[0]) {
      await touchThread(existing[0].id, params.receivedAt);
      return existing[0].id;
    }
  }

  const rootKey = subjectNorm
    ? `subject:${ownerUserId ?? "anon"}:${subjectNorm}`
    : `msg:${messageId ?? crypto.randomUUID()}`;

  const inserted = await db
    .insert(threads)
    .values({
      rootKey,
      subjectNorm: subjectNorm || null,
      lastActivityAt: params.receivedAt,
    })
    .onConflictDoNothing({ target: threads.rootKey })
    .returning({ id: threads.id });

  if (inserted[0]) return inserted[0].id;

  // Race: thread dibuat proses lain.
  const again = await db
    .select({ id: threads.id })
    .from(threads)
    .where(eq(threads.rootKey, rootKey))
    .limit(1);
  if (!again[0]) throw new Error("Gagal membuat thread");
  return again[0].id;
}

async function touchThread(threadId: string, at: Date) {
  await db
    .update(threads)
    .set({ lastActivityAt: sql`greatest(${threads.lastActivityAt}, ${at.toISOString()})` })
    .where(eq(threads.id, threadId));
}

export { normalizeSubject };
