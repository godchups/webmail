import { z } from "zod";

import { handleApiError, requireApiAdmin } from "@/lib/api";
import { listClaims } from "@/lib/admin-queries";

export async function GET(request: Request) {
  try {
    await requireApiAdmin();
    const status = new URL(request.url).searchParams.get("status") ?? "pending";
    const parsed = z.enum(["pending", "approved", "rejected"]).safeParse(status);
    if (!parsed.success) return Response.json({ error: "invalid_status" }, { status: 400 });
    return Response.json({ claims: await listClaims(parsed.data) });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/claims");
  }
}
