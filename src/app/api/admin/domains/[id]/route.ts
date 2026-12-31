import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, domains } from "@/db/client";
import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { recordAudit } from "@/lib/audit";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const patchSchema = z.object({ isActive: z.boolean() });

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/domains/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });

    const [row] = await db
      .update(domains)
      .set({ isActive: parsed.data.isActive })
      .where(eq(domains.id, id))
      .returning();
    if (!row) return Response.json({ error: "not_found" }, { status: 404 });
    await recordAudit({
      actor,
      action: "domain.update",
      targetType: "domain",
      targetId: id,
      meta: { name: row.name, isActive: row.isActive },
    });
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "PATCH /api/admin/domains/[id]");
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/admin/domains/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const [row] = await db.delete(domains).where(eq(domains.id, id)).returning({ name: domains.name });
    if (!row) return Response.json({ error: "not_found" }, { status: 404 });
    await recordAudit({ actor, action: "domain.delete", targetType: "domain", targetId: id, meta: { name: row.name } });
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "DELETE /api/admin/domains/[id]");
  }
}
