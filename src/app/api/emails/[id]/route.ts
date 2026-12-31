import { asc, eq, and } from "drizzle-orm";
import { type NextRequest } from "next/server";

import { addresses, attachments, db, domains, emailHeaders, emailLabels, labels } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { getOwnedEmail } from "@/lib/email-actions";

export async function GET(
  _request: NextRequest,
  ctx: RouteContext<"/api/emails/[id]">,
) {
  try {
    const user = await requireApiUser();
    const { id } = await ctx.params;
    const email = await getOwnedEmail(user.id, id);

    const [headerRows, attachmentRows, labelRows, addressRow] = await Promise.all([
      db
        .select({ name: emailHeaders.name, value: emailHeaders.value })
        .from(emailHeaders)
        .where(eq(emailHeaders.emailId, email.id))
        .orderBy(asc(emailHeaders.ord)),
      db
        .select({
          id: attachments.id,
          filename: attachments.filename,
          contentType: attachments.contentType,
          size: attachments.size,
          isInline: attachments.isInline,
          contentId: attachments.contentId,
        })
        .from(attachments)
        .where(eq(attachments.emailId, email.id))
        .orderBy(asc(attachments.createdAt)),
      db
        .select({ id: labels.id, name: labels.name, color: labels.color })
        .from(emailLabels)
        .innerJoin(labels, eq(labels.id, emailLabels.labelId))
        .where(and(eq(emailLabels.emailId, email.id), eq(labels.userId, user.id))),
      email.addressId
        ? db
            .select({ localPart: addresses.localPart, domain: domains.name })
            .from(addresses)
            .innerJoin(domains, eq(domains.id, addresses.domainId))
            .where(eq(addresses.id, email.addressId))
            .limit(1)
        : Promise.resolve([]),
    ]);

    return Response.json(
      {
        id: email.id,
        threadId: email.threadId,
        subject: email.subject,
        fromName: email.fromName,
        fromAddr: email.fromAddr,
        toAddrs: email.toAddrs,
        ccAddrs: email.ccAddrs,
        replyTo: email.replyTo,
        messageId: email.messageId,
        inReplyTo: email.inReplyTo,
        receivedAt: email.receivedAt.toISOString(),
        seen: email.seen,
        starred: email.starred,
        archived: email.archived,
        trashed: email.trashedAt !== null,
        textBody: email.textBody,
        htmlBody: email.htmlBody,
        rawSize: email.rawSize,
        auth: { spf: email.spf, dkim: email.dkim, dmarc: email.dmarc },
        address: addressRow[0]
          ? `${addressRow[0].localPart}@${addressRow[0].domain}`
          : email.envelopeTo,
        headers: headerRows,
        attachments: attachmentRows,
        labels: labelRows,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (err) {
    return handleApiError(err, "GET /api/emails/[id]");
  }
}
