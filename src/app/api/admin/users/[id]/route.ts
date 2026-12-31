import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { adminDeleteUser, adminUpdateUser } from "@/lib/admin-actions";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const patchSchema = z.object({
  role: z.enum(["admin", "user"]).optional(),
  storageQuotaBytes: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  name: z.string().min(1).max(100).optional(),
});

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/users/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    await adminUpdateUser(actor, id, parsed.data);
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "PATCH /api/admin/users/[id]");
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/admin/users/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    await adminDeleteUser(actor, id);
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "DELETE /api/admin/users/[id]");
  }
}
