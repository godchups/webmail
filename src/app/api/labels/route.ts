import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db, labels } from "@/db/client";
import { handleApiError, readJson, requireApiUser } from "@/lib/api";

const labelSchema = z.object({
  name: z.string().trim().min(1, "Nama label wajib diisi").max(64),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Warna harus format #RRGGBB").default("#64748b"),
});

export async function GET() {
  try {
    const user = await requireApiUser();
    const rows = await db.select().from(labels).where(eq(labels.userId, user.id)).orderBy(labels.name);
    return Response.json({ labels: rows });
  } catch (err) {
    return handleApiError(err, "GET /api/labels");
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const parsed = labelSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Input tidak valid" },
        { status: 400 },
      );
    }
    const inserted = await db
      .insert(labels)
      .values({ userId: user.id, name: parsed.data.name, color: parsed.data.color })
      .onConflictDoNothing()
      .returning();
    if (!inserted[0]) {
      return Response.json({ error: "label_exists", message: "Nama label sudah dipakai" }, { status: 409 });
    }
    return Response.json({ ok: true, label: inserted[0] }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/labels");
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireApiUser();
    const body = (await readJson(request)) as { id?: string; name?: string; color?: string } | null;
    const parsed = z
      .object({ id: z.string().uuid(), name: z.string().trim().min(1).max(64), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) })
      .safeParse(body);
    if (!parsed.success) return Response.json({ error: "invalid_input" }, { status: 400 });
    const updated = await db
      .update(labels)
      .set({ name: parsed.data.name, color: parsed.data.color })
      .where(and(eq(labels.id, parsed.data.id), eq(labels.userId, user.id)))
      .returning();
    if (!updated[0]) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json({ ok: true, label: updated[0] });
  } catch (err) {
    if ((err as { code?: string }).code === "23505") {
      return Response.json({ error: "label_exists", message: "Nama label sudah dipakai" }, { status: 409 });
    }
    return handleApiError(err, "PATCH /api/labels");
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await requireApiUser();
    const id = new URL(request.url).searchParams.get("id");
    if (!id || !z.string().uuid().safeParse(id).success) {
      return Response.json({ error: "invalid_input" }, { status: 400 });
    }
    const deleted = await db
      .delete(labels)
      .where(and(eq(labels.id, id), eq(labels.userId, user.id)))
      .returning({ id: labels.id });
    if (!deleted[0]) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "DELETE /api/labels");
  }
}

