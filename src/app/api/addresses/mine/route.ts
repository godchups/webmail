import { handleApiError, readJson, requireApiUser } from "@/lib/api";
import {
  listClaimableAddresses,
  listMyAddresses,
  listMyClaims,
} from "@/lib/address-admin";
import { requestAddressClaim } from "@/lib/admin-actions";
import { z } from "zod";

export async function GET() {
  try {
    const user = await requireApiUser();
    const [addresses, claimable, claims] = await Promise.all([
      listMyAddresses(user.id),
      listClaimableAddresses(user.id),
      listMyClaims(user.id),
    ]);
    return Response.json({ addresses, claimable, claims });
  } catch (err) {
    return handleApiError(err, "GET /api/addresses/mine");
  }
}

const claimSchema = z.object({ addressId: z.string().uuid(), note: z.string().max(500).optional() });

/** User mengajukan klaim alamat; tetap butuh persetujuan admin. */
export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const parsed = claimSchema.safeParse(await readJson(request));
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    const result = await requestAddressClaim(user, parsed.data.addressId, parsed.data.note);
    return Response.json({ ok: true, id: result.id }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/addresses/mine");
  }
}
