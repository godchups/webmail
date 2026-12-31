import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { reviewAddressClaim } from "@/lib/admin-actions";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bodySchema = z.object({ decision: z.enum(["approve", "reject"]) });

export async function POST(request: Request, ctx: RouteContext<"/api/admin/claims/[id]">) {
  try {
    const actor = await requireApiAdmin();
    const { id } = await ctx.params;
    if (!UUID_RE.test(id)) return Response.json({ error: "not_found" }, { status: 404 });
    const parsed = bodySchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    await reviewAddressClaim(actor, id, parsed.data.decision);
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "POST /api/admin/claims/[id]");
  }
}
