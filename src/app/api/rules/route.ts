import { and, eq } from "drizzle-orm";
import { z } from "zod";

import { db, labels, rules } from "@/db/client";
import { handleApiError, readJson, requireApiUser } from "@/lib/api";
import { compileRuleMatcher } from "@/lib/mail/rules";

const ruleSchema = z
  .object({
    name: z.string().trim().min(1, "Nama aturan wajib diisi").max(100),
    field: z.enum(["from", "subject"]),
    pattern: z.string().trim().min(1, "Pola wajib diisi").max(200),
    action: z.enum(["label", "archive", "trash"]),
    labelId: z.string().uuid().nullable().optional(),
    isActive: z.boolean().default(true),
  })
  .refine((r) => (r.action === "label" ? Boolean(r.labelId) : !r.labelId), {
    message: "Aksi label membutuhkan label; aksi lain tidak boleh memakai label",
    path: ["labelId"],
  });

export async function GET() {
  try {
    const user = await requireApiUser();
    const rows = await db
      .select()
      .from(rules)
      .where(eq(rules.userId, user.id))
      .orderBy(rules.createdAt);
    return Response.json({ rules: rows });
  } catch (err) {
    return handleApiError(err, "GET /api/rules");
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiUser();
    const parsed = ruleSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      return Response.json(
        { error: "invalid_input", message: parsed.error.issues[0]?.message ?? "Input tidak valid" },
        { status: 400 },
      );
    }
    const data = parsed.data;
    // Validasi pola dapat dikompilasi.
    compileRuleMatcher(data.field, data.pattern);
    if (data.labelId) {
      const owned = await db
        .select({ id: labels.id })
        .from(labels)
        .where(and(eq(labels.id, data.labelId), eq(labels.userId, user.id)))
        .limit(1);
      if (!owned[0]) {
        return Response.json({ error: "invalid_label", message: "Label tidak ditemukan" }, { status: 400 });
      }
    }
    const [row] = await db
      .insert(rules)
      .values({
        userId: user.id,
        name: data.name,
        field: data.field,
        pattern: data.pattern,
        action: data.action,
        labelId: data.action === "label" ? data.labelId! : null,
        isActive: data.isActive,
      })
      .returning();
    return Response.json({ ok: true, rule: row }, { status: 201 });
  } catch (err) {
    return handleApiError(err, "POST /api/rules");
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await requireApiUser();
    const body = (await readJson(request)) as Record<string, unknown> | null;
    const id = typeof body?.id === "string" ? body.id : null;
    if (!id || !z.string().uuid().safeParse(id).success) {
      return Response.json({ error: "invalid_input" }, { status: 400 });
    }
    const existing = await db
      .select()
      .from(rules)
      .where(and(eq(rules.id, id), eq(rules.userId, user.id)))
      .limit(1);
    if (!existing[0]) return Response.json({ error: "not_found" }, { status: 404 });

    const patch = z
      .object({
        name: z.string().trim().min(1).max(100).optional(),
        isActive: z.boolean().optional(),
        pattern: z.string().trim().min(1).max(200).optional(),
        action: z.enum(["label", "archive", "trash"]).optional(),
        labelId: z.string().uuid().nullable().optional(),
      })
      .safeParse(body);
    if (!patch.success) return Response.json({ error: "invalid_input" }, { status: 400 });

    const nextAction = patch.data.action ?? existing[0].action;
    const nextLabel = patch.data.labelId !== undefined ? patch.data.labelId : existing[0].labelId;
    if (nextAction === "label" && !nextLabel) {
      return Response.json({ error: "invalid_input", message: "Aksi label membutuhkan label" }, { status: 400 });
    }
    if (nextLabel) {
      const owned = await db
        .select({ id: labels.id })
        .from(labels)
        .where(and(eq(labels.id, nextLabel), eq(labels.userId, user.id)))
        .limit(1);
      if (!owned[0]) return Response.json({ error: "invalid_label", message: "Label tidak ditemukan" }, { status: 400 });
    }
    const [row] = await db
      .update(rules)
      .set({
        ...(patch.data.name !== undefined ? { name: patch.data.name } : {}),
        ...(patch.data.isActive !== undefined ? { isActive: patch.data.isActive } : {}),
        ...(patch.data.pattern !== undefined ? { pattern: patch.data.pattern } : {}),
        action: nextAction,
        labelId: nextAction === "label" ? nextLabel : null,
      })
      .where(and(eq(rules.id, id), eq(rules.userId, user.id)))
      .returning();
    return Response.json({ ok: true, rule: row });
  } catch (err) {
    return handleApiError(err, "PATCH /api/rules");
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
      .delete(rules)
      .where(and(eq(rules.id, id), eq(rules.userId, user.id)))
      .returning({ id: rules.id });
    if (!deleted[0]) return Response.json({ error: "not_found" }, { status: 404 });
    return Response.json({ ok: true });
  } catch (err) {
    return handleApiError(err, "DELETE /api/rules");
  }
}
