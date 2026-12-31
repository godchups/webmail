import { z } from "zod";

import { handleApiError, requireApiUser } from "@/lib/api";
import { emailActions, mutateLabels, sanitizeIds } from "@/lib/email-actions";

const bodySchema = z.object({
  action: z.enum(["read", "unread", "star", "unstar", "archive", "unarchive", "trash", "restore", "label", "unlabel"]),
  ids: z.array(z.string()).min(1).max(500),
  labelIds: z.array(z.string()).max(50).optional(),
});

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return Response.json({ error: "invalid_body" }, { status: 400 });
    }
    const { action } = parsed.data;
    const ids = sanitizeIds(parsed.data.ids);
    if (!ids.length) return Response.json({ error: "no_ids" }, { status: 400 });

    let affected = 0;
    switch (action) {
      case "read":
        affected = await emailActions.markSeen(user.id, ids, true);
        break;
      case "unread":
        affected = await emailActions.markSeen(user.id, ids, false);
        break;
      case "star":
        affected = await emailActions.star(user.id, ids, true);
        break;
      case "unstar":
        affected = await emailActions.star(user.id, ids, false);
        break;
      case "archive":
        affected = await emailActions.archive(user.id, ids, true);
        break;
      case "unarchive":
        affected = await emailActions.archive(user.id, ids, false);
        break;
      case "trash":
        affected = await emailActions.trash(user.id, ids);
        break;
      case "restore":
        affected = await emailActions.restore(user.id, ids);
        break;
      case "label":
        affected = await mutateLabels(user.id, ids, parsed.data.labelIds ?? [], "add");
        break;
      case "unlabel":
        affected = await mutateLabels(user.id, ids, parsed.data.labelIds ?? [], "remove");
        break;
    }
    return Response.json({ ok: true, affected });
  } catch (err) {
    return handleApiError(err, "POST /api/emails/actions");
  }
}
