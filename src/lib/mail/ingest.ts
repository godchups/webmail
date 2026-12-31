import { and, eq, sql } from "drizzle-orm";

import {
  addresses,
  attachments as attachmentsTable,
  db,
  domains,
  emailHeaders,
  emails,
  user,
} from "@/db/client";
import { parseAddress } from "@/lib/address";
import { logger } from "@/lib/logger";
import type { InboxNotification } from "@/lib/notify";
import { applyRules } from "@/lib/mail/rules";
import { buildSnippet, htmlToTextFallback, parseRawEmail } from "@/lib/mail/parser";
import { toSearchDocument } from "@/lib/mail/search";
import { resolveThreadId } from "@/lib/mail/thread";
import { getStorage } from "@/lib/storage";

export interface IngestResult {
  emailId: string;
  ownerUserId: string | null;
  notification: InboxNotification | null;
}

/**
 * Tentukan pemilik inbox dari alamat penerima envelope.
 *
 *  - `nama+tag@domain` dimiliki pemilik `nama@domain` selama alamat dasarnya
 *    terklaim. Bila alamat dasar tidak terklaim tetapi `nama+tag@domain` sendiri
 *    terdaftar & terklaim, pemilik alamat itu yang dipakai.
 *  - `addressId` yang dicatat adalah alamat inbox pemilik (alamat dasar untuk
 *    plus addressing), sehingga filter per alamat mencakup semua tag.
 *  - Alamat tidak terdaftar / belum terklaim → owner NULL (daftar tidak terklaim).
 */
export async function resolveOwner(
  envelopeTo: string,
): Promise<{ addressId: string | null; ownerUserId: string | null }> {
  const parsed = parseAddress(envelopeTo);
  if (!parsed) return { addressId: null, ownerUserId: null };

  const lookup = async (localPart: string) => {
    const rows = await db
      .select({
        addressId: addresses.id,
        userId: addresses.userId,
        domainActive: domains.isActive,
      })
      .from(addresses)
      .innerJoin(domains, eq(domains.id, addresses.domainId))
      .where(and(eq(domains.name, parsed.domain), eq(addresses.localPart, localPart)))
      .limit(1);
    return rows[0] ?? null;
  };

  const base = await lookup(parsed.baseLocalPart);
  const exact = parsed.tag !== null ? await lookup(parsed.localPart) : null;

  if (base?.domainActive && base.userId) {
    return { addressId: base.addressId, ownerUserId: base.userId };
  }
  if (exact?.domainActive && exact.userId) {
    return { addressId: exact.addressId, ownerUserId: exact.userId };
  }
  // Terdaftar tetapi belum diklaim: simpan addressId agar admin bisa memfilter.
  const known = base ?? exact;
  return { addressId: known?.addressId ?? null, ownerUserId: null };
}

async function userExists(id: string): Promise<boolean> {
  const rows = await db.select({ id: user.id }).from(user).where(eq(user.id, id)).limit(1);
  return rows.length > 0;
}

/**
 * Proses satu email yang sudah disimpan mentahnya.
 * Idempoten: bila dipanggil ulang (retry) setelah sebagian data tersimpan,
 * hasil akhir tetap sama (attachment/header lama dihapus lebih dulu).
 */
export async function processIngest(emailId: string): Promise<IngestResult> {
  const rows = await db.select().from(emails).where(eq(emails.id, emailId)).limit(1);
  const email = rows[0];
  if (!email) throw new Error("Email tidak ditemukan di antrean");

  // Alamat/owner bisa berubah antara waktu webhook dan waktu parse (mis. klaim
  // disetujui). Hitung ulang dari envelope agar pasti.
  const { addressId, ownerUserId } = await resolveOwner(email.envelopeTo);

  const raw = await getStorage().getBuffer(email.storageKey);
  const parsed = await parseRawEmail(new Uint8Array(raw));

  const attachmentBaseKey = `attachments/${emailId}`;

  // Bersihkan sisa percobaan sebelumnya (retry).
  const oldAttachments = await db
    .select({ storageKey: attachmentsTable.storageKey })
    .from(attachmentsTable)
    .where(eq(attachmentsTable.emailId, emailId));
  if (oldAttachments.length) {
    await db.delete(attachmentsTable).where(eq(attachmentsTable.emailId, emailId));
    await Promise.allSettled(
      oldAttachments.map((a) => getStorage().delete(a.storageKey)),
    );
  }
  await db.delete(emailHeaders).where(eq(emailHeaders.emailId, emailId));

  let attachmentSize = 0;
  if (parsed.attachments.length) {
    const storage = getStorage();
    for (const att of parsed.attachments) {
      const key = `${attachmentBaseKey}/${att.partIndex}-${crypto.randomUUID()}`;
      await storage.put(key, Buffer.from(att.data), { contentType: att.contentType });
      await db.insert(attachmentsTable).values({
        emailId,
        filename: att.filename,
        contentType: att.contentType,
        size: att.data.byteLength,
        storageKey: key,
        contentId: att.contentId,
        isInline: att.isInline,
      });
      attachmentSize += att.data.byteLength;
    }
  }

  if (parsed.headers.length) {
    await db.insert(emailHeaders).values(
      parsed.headers.map(([name, value], ord) => ({
        emailId,
        ord,
        name: name.slice(0, 256),
        value: value.slice(0, 65536),
      })),
    );
  }

  const receivedAt = email.receivedAt;
  const threadId = await resolveThreadId({
    ownerUserId,
    messageId: parsed.messageId,
    inReplyTo: parsed.inReplyTo,
    references: parsed.references,
    subjectNorm: parsed.subjectNorm,
    receivedAt,
  });

  const snippet = buildSnippet(parsed.textBody || htmlToTextFallback(parsed.htmlBody ?? ""));
  const searchDocument = toSearchDocument(
    [parsed.subject, parsed.fromName, parsed.fromAddr, parsed.textBody].join("\n"),
  );

  await db
    .update(emails)
    .set({
      addressId,
      ownerUserId,
      messageId: parsed.messageId,
      inReplyTo: parsed.inReplyTo,
      references: parsed.references,
      threadId,
      subject: parsed.subject.slice(0, 998),
      fromName: parsed.fromName.slice(0, 512),
      fromAddr: parsed.fromAddr,
      toAddrs: parsed.toAddrs,
      ccAddrs: parsed.ccAddrs,
      replyTo: parsed.replyTo,
      textBody: parsed.textBody,
      htmlBody: parsed.htmlBody,
      snippet,
      hasAttachments: parsed.attachments.length > 0,
      attachmentSize,
      spf: parsed.auth.spf,
      dkim: parsed.auth.dkim,
      dmarc: parsed.auth.dmarc,
      parsedAt: new Date(),
      searchTsv: sql`to_tsvector('simple', ${searchDocument})`,
    })
    .where(eq(emails.id, emailId));

  // Owner bisa berubah saat klaim; pastikan user masih ada sebelum menerapkan aturan.
  if (ownerUserId && (await userExists(ownerUserId))) {
    await applyRules({
      emailId,
      ownerUserId,
      fromAddr: parsed.fromAddr,
      fromName: parsed.fromName,
      subject: parsed.subject,
      receivedAt,
    });
  }

  logger.info("email diparse", {
    emailId,
    claimed: Boolean(ownerUserId),
    attachments: parsed.attachments.length,
    bytes: raw.byteLength,
  });

  const notification: InboxNotification | null = ownerUserId
    ? {
        ownerUserId,
        emailId,
        addressId,
        subject: parsed.subject.slice(0, 200),
        fromName: parsed.fromName.slice(0, 100),
        fromAddr: parsed.fromAddr,
        snippet,
        receivedAt: receivedAt.toISOString(),
      }
    : null;

  return { emailId, ownerUserId, notification };
}

/** Proses ulang email setelah owner berubah (mis. klaim disetujui). */
export async function reassignEmailOwner(emailId: string, ownerUserId: string): Promise<void> {
  const rows = await db.select().from(emails).where(eq(emails.id, emailId)).limit(1);
  const email = rows[0];
  if (!email) return;
  const threadId = await resolveThreadId({
    ownerUserId,
    messageId: email.messageId,
    inReplyTo: email.inReplyTo,
    references: email.references,
    subjectNorm: "",
    receivedAt: email.receivedAt,
  });
  await db.update(emails).set({ ownerUserId, threadId }).where(eq(emails.id, emailId));
}
