import { handleApiError, requireApiAdmin } from "@/lib/api";
import { listAuditLogs } from "@/lib/admin-queries";

export async function GET(request: Request) {
  try {
    await requireApiAdmin();
    const url = new URL(request.url);
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 50) || 50, 200);
    const cursorRaw = url.searchParams.get("cursor");
    const cursor = cursorRaw && /^\d+$/.test(cursorRaw) ? Number(cursorRaw) : undefined;
    const page = await listAuditLogs({ limit, cursor });
    return Response.json(page);
  } catch (err) {
    return handleApiError(err, "GET /api/admin/audit");
  }
}
