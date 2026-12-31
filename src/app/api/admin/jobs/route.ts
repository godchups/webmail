import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { listFailedJobs } from "@/lib/admin-queries";
import { recordAudit } from "@/lib/audit";
import { countJobsByStatus, requeueJobs } from "@/lib/jobs";

export async function GET() {
  try {
    await requireApiAdmin();
    const [counts, failed] = await Promise.all([countJobsByStatus(), listFailedJobs(100)]);
    return Response.json({ counts, failed });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/jobs");
  }
}

const bodySchema = z.object({ ids: z.array(z.string().uuid()).max(500).optional() });

/** Proses ulang job gagal (semua, atau id tertentu). */
export async function POST(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = bodySchema.safeParse((await readJson(request)) ?? {});
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    const count = await requeueJobs(parsed.data.ids);
    await recordAudit({
      actor,
      action: "job.requeue",
      targetType: "email_job",
      meta: { count, ids: parsed.data.ids ?? "all" },
    });
    return Response.json({ ok: true, requeued: count });
  } catch (err) {
    return handleApiError(err, "POST /api/admin/jobs");
  }
}
