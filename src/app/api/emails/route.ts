import { type NextRequest } from "next/server";

import { apiError, handleApiError, requireApiUser } from "@/lib/api";
import { listEmails } from "@/lib/email-queries";
import { parseListParams } from "@/lib/list-params";

export async function GET(request: NextRequest) {
  try {
    const user = await requireApiUser();
    const params = parseListParams(request.nextUrl.searchParams);
    if (!params) return apiError(400, "invalid_query");

    const page = await listEmails({ ownerUserId: user.id, ...params });
    return Response.json(page, {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (err) {
    return handleApiError(err, "GET /api/emails");
  }
}
