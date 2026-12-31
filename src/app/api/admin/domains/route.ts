import { z } from "zod";

import { db, domains } from "@/db/client";
import { handleApiError, readJson, requireApiAdmin } from "@/lib/api";
import { recordAudit } from "@/lib/audit";
import { listAdminDomains } from "@/lib/admin-queries";
import { normalizeDomain } from "@/lib/address";

export async function GET() {
  try {
    await requireApiAdmin();
    return Response.json({ domains: await listAdminDomains() });
  } catch (err) {
    return handleApiError(err, "GET /api/admin/domains");
  }
}

const createSchema = z.object({ name: z.string().min(1).max(253) });

export async function POST(request: Request) {
  try {
    const actor = await requireApiAdmin();
    const parsed = createSchema.safeParse(await readJson(request));
    const name = parsed.success ? normalizeDomain(parsed.data.name) : null;
    if (!name) {
      return Response.json({ error: "invalid_domain", message: "Nama domain tidak valid" }, { status: 400 });
    }
    const inserted = await db
      .insert(domains)
      .values({ name })
      .onConflictDoNothing({ target: domains.name })
      .returning();
    if (!inserted[0]) {
      return Response.json({ error: "domain_exists", message: "Domain sudah terdaftar" }, { status: 409 });
    }
    await recordAudit({ actor, action: "domain.create", targetType: "domain", targetId: inserted[0].id, meta: { name } });
    return Response.json({ ok: true, domain: { id: inserted[0].id, name, isActive: true } }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/admin/domains");
  }
}

