import { eq } from "drizzle-orm";
import { type NextRequest } from "next/server";

import { addresses, db, domains } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { getOwnedEmail } from "@/lib/email-actions";
import { attachmentDisposition, nodeToWebStream } from "@/lib/http-stream";
import { getStorage, StorageNotFoundError } from "@/lib/storage";

export async function GET(_request: NextRequest, ctx: RouteContext<"/api/emails/[id]/eml">) {
  try {
    const user = await requireApiUser();
    const { id } = await ctx.params;
    const email = await getOwnedEmail(user.id, id);

    const { stream } = await getStorage().getStream(email.storageKey);

    const addr = email.addressId
      ? await db
          .select({ localPart: addresses.localPart, domain: domains.name })
          .from(addresses)
          .innerJoin(domains, eq(domains.id, addresses.domainId))
          .where(eq(addresses.id, email.addressId))
          .limit(1)
      : [];

    const address = addr[0]
      ? `${addr[0].localPart}@${addr[0].domain}`
      : email.envelopeTo;
    const stamp = email.receivedAt.toISOString().replace(/[:.]/g, "-");
    const filename = `${address}-${stamp}.eml`;

    return new Response(nodeToWebStream(stream), {
      headers: {
        "Content-Type": "message/rfc822",
        "Content-Disposition": attachmentDisposition(filename),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cache-Control": "private, no-store",
      },
    });
  } catch (err) {
    if (err instanceof StorageNotFoundError) {
      return Response.json({ error: "file_missing" }, { status: 404 });
    }
    return handleApiError(err, "GET /api/emails/[id]/eml");
  }
}
