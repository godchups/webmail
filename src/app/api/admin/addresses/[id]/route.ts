import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { updateAddress } from "@/lib/address-admin";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const patchSchema = z.object({
  userId: z.string().nullable().optional(),
  displayName: z.string().max(200).nullable().optional(),
});

export async function PATCH(request: Request, ctx: RouteContext<"/api/admin/addresses/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    await updateAddress(actor, id, parsed.data);
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "PATCH /api/admin/addresses/[id]");
  }
}

export async function DELETE(_request: Request, ctx: RouteContext<"/api/admin/addresses/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const { deleteAddress } = await import("@/lib/address-admin");
    await deleteAddress(actor, id);
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "DELETE /api/admin/addresses/[id]");
  }
}
