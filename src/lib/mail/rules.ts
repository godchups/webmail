import { and, eq } from "drizzle-orm";

import { db, emailLabels, emails, rules } from "@/db/client";

export class RuleValidationError extends Error {}

/** Validasi pola aturan. `from` bisa berisi alamat polos atau "Nama <a@b>". */
export function compileRuleMatcher(field: "from" | "subject", pattern: string): (m: {
  fromAddr: string;
  fromName: string;
  subject: string;
}) => boolean {
  const needle = pattern.trim().toLowerCase();
  if (!needle) throw new RuleValidationError("Pola aturan tidak boleh kosong");
  return (m) => {
    if (field === "from") {
      const hay = `${m.fromAddr} ${m.fromName}`.toLowerCase();
      if (hay.includes(needle)) return true;
      // Cocokkan juga domain: @example.com
      if (needle.startsWith("@")) return m.fromAddr.toLowerCase().endsWith(needle);
      return false;
    }
    return m.subject.toLowerCase().includes(needle);
  };
}

/**
 * Terapkan aturan milik owner pada email yang baru di-parse.
 * Mengembalikan ringkasan perubahan agar bisa dicatat di audit/job.
 */
export async function applyRules(params: {
  emailId: string;
  ownerUserId: string;
  fromAddr: string;
  fromName: string;
  subject: string;
  receivedAt: Date;
}): Promise<{ archived: boolean; trashed: boolean; labelIds: string[] }> {
  const userRules = await db
    .select()
    .from(rules)
    .where(and(eq(rules.userId, params.ownerUserId), eq(rules.isActive, true)));

  let archived = false;
  let trashed = false;
  const labelIds: string[] = [];

  for (const rule of userRules) {
    const matches = compileRuleMatcher(rule.field, rule.pattern)(params);
    if (!matches) continue;
    if (rule.action === "archive") archived = true;
    if (rule.action === "trash") trashed = true;
    if (rule.action === "label" && rule.labelId) labelIds.push(rule.labelId);
  }

  if (archived || trashed) {
    await db
      .update(emails)
      .set({
        archived,
        trashedAt: trashed ? params.receivedAt : null,
      })
      .where(eq(emails.id, params.emailId));
  }

  if (labelIds.length) {
    await db
      .insert(emailLabels)
      .values(labelIds.map((labelId) => ({ emailId: params.emailId, labelId })))
      .onConflictDoNothing();
  }

  return { archived, trashed, labelIds };
}
