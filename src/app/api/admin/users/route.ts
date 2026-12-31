import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { inviteUser, listInvitations } from "@/lib/admin-actions";
import { listAdminUsers } from "@/lib/admin-queries";

export async function GET() {
  try {
    await requireApiAdmin();
    const [users, invitations] = await Promise.all([listAdminUsers(), listInvitations()]);
    return Response.json({ users, invitations });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/users");
  }
}

const inviteSchema = z.object({
  email: z.string().email().max(254),
  role: z.enum(["admin", "user"]).default("user"),
});

export async function POST(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = inviteSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json({ error: "invalid_input", message: "Email atau peran tidak valid" }, { status: 400 });
    }
    const result = await inviteUser(actor, parsed.data);
    return Response.json({ ok: true, ...result }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/admin/users");
  }
}
