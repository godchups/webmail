
import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { getSettings, settingsSchema, updateSettings } from "@/lib/settings";

export async function GET() {
  try {
    await requireApiAdmin();
    return Response.json({ settings: await getSettings() });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/settings");
  }
}

const patchSchema = settingsSchema.partial();

export async function PATCH(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Input tidak valid" },
        { status: 400 },
      );
    }
    const next = await updateSettings(parsed.data);
    await recordAudit({ actor, action: "settings.update", targetType: "settings", meta: parsed.data });
    return Response.json({ ok: true, settings: next });
  } catch (err) {
    return handleApiError(err, "PATCH /api/admin/settings");
  }
}

