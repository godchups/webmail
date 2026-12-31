import { z } from "zod";

import { handleApiError, readJson } from "@/lib/api";
import { AdminError, registerWithInvitation, validateInvitation } from "@/lib/admin-actions";
import { getClientIp } from "@/lib/request";
import { enforceRateLimit, RateLimitError } from "@/lib/rate-limit";

/** Validasi undangan (publik, rate-limited). */
export async function GET(request: Request, ctx: RouteContext<"/api/invitations/[token]">) {
  try {
    await enforceRateLimit(`invite-get:${getClientIp(request.headers)}`, 30, 60_000);
    const { token } = await ctx.params;
    const inv = await validateInvitation(token);
    if (!inv) return Response.json({ valid: false }, { status: 404 });
    return Response.json({ valid: true, email: inv.email, role: inv.role });
  } catch (err) {
    if (err instanceof RateLimitError) {
      return Response.json({ error: "rate_limited" }, { status: 429, headers: { "Retry-After": String(err.retryAfterSeconds) } });
    }
    return handleApiError(err, "GET /api/invitations/[token]");
  }
}

const registerSchema = z.object({
  name: z.string().min(1).max(100),
  password: z.string().min(10).max(128),
});

/** Pendaftaran lewat undangan admin. */
export async function POST(request: Request, ctx: RouteContext<"/api/invitations/[token]">) {
  try {
    await enforceRateLimit(`invite-post:${getClientIp(request.headers)}`, 10, 60_000);
    const { token } = await ctx.params;
    const parsed = registerSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Input tidak valid" },
        { status: 400 },
      );
    }
    try {
      const result = await registerWithInvitation({ token, ...parsed.data });
      return Response.json({ ok: true, email: result.email }, { status: 201 });
    } catch (err) {
      if (err instanceof AdminError) {
        return Response.json({ error: "register_failed", message: err.message }, { status: err.status });
      }
      if (err instanceof z.ZodError) {
        return Response.json({ error: "invalid_input", message: err.issues[0]?.message }, { status: 400 });
      }
      throw err;
    }
  } catch (err) {
    if (err instanceof RateLimitError) {
      return Response.json({ error: "rate_limited", message: "Terlalu banyak percobaan. Coba lagi nanti." }, { status: 429, headers: { "Retry-After": String(err.retryAfterSeconds) } });
    }
    return handleApiError(err, "POST /api/invitations/[token]");
  }
}
