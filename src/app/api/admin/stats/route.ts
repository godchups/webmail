import { handleApiError, requireApiAdmin } from "@/lib/api";
import { getAdminStats, listFailedJobs } from "@/lib/admin-queries";
import { getSettings } from "@/lib/settings";

export async function GET() {
  try {
    await requireApiAdmin();
    const [stats, settings, recentFailedJobs] = await Promise.all([
      getAdminStats(),
      getSettings(),
      listFailedJobs(20),
    ]);
    return Response.json({ ...stats, settings, recentFailedJobs });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/stats");
  }
}
