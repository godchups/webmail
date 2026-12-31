import { and, inArray, isNull } from "drizzle-orm";
import { z } from "zod";

import { db, emails } from "@/db/client";
import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { listUnclaimedEmails } from "@/lib/admin-queries";
import { recordAudit } from "@/lib/audit";
import { purgeEmails } from "@/lib/emails-delete";

/** Daftar email tidak terklaim — HANYA admin. */
export async function GET(request: Request) {
  try {
    await requireApiAdmin();
    const sp = new URL(request.url).searchParams;
    const cr = sp.get("cursorReceivedAt");
    const cid = sp.get("cursorId");
    const cursor = cr && cid && z.string().uuid().safeParse(cid).success ? { receivedAt: cr, id: cid } : null;
    return Response.json(await listUnclaimedEmails(cursor));
  } catch (err) {
    return handleApiError(err, "GET /api/admin/unclaimed");
  }
}

const deleteSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) });

export async function DELETE(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    // Hanya email yang benar-benar tidak terklaim yang boleh dihapus lewat rute ini.
    const targets = await db
      .select({ id: emails.id })
      .from(emails)
      .where(and(inArray(emails.id, parsed.data.ids), isNull(emails.ownerUserId)));
    const deleted = await purgeEmails(targets.map((t) => t.id));
    await recordAudit({ actor, action: "unclaimed.delete", meta: { ids: targets.map((t) => t.id), deleted } });
    return Response.json({ ok: true, deleted });
  } catch (err) {
    return handleApiError(err, "DELETE /api/admin/unclaimed");
  }
}
