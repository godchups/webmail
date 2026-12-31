import { z } from "zod";

import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { listAdminAddresses } from "@/lib/admin-queries";
import { createAddress } from "@/lib/address-admin";

export async function GET() {
  try {
    await requireApiAdmin();
    return Response.json({ addresses: await listAdminAddresses() });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/addresses");
  }
}

const createSchema = z.object({
  domainId: z.string().uuid(),
  localPart: z.string().min(1).max(64),
  userId: z.string().nullable().optional(),
  displayName: z.string().max(200).nullable().optional(),
});

export async function POST(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    const address = await createAddress(actor, parsed.data);
    return Response.json({ ok: true, address }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/admin/addresses");
  }
}
