import { db, auditLogs } from "@/db/client";
import type { SessionUser } from "@/lib/session";

export type AuditAction =
  | "user.create"
  | "user.invite"
  | "user.register"
  | "user.update"
  | "user.update_role"
  | "user.update_quota"
  | "user.suspend"
  | "user.delete"
  | "domain.create"
  | "domain.update"
  | "domain.delete"
  | "address.create"
  | "address.assign"
  | "address.unassign"
  | "address.delete"
  | "claim.request"
  | "claim.approve"
  | "claim.reject"
  | "job.requeue"
  | "settings.update"
  | "retention.run"
  | "unclaimed.delete";

/**
 * Catat aksi administratif. Metadata tidak boleh memuat isi email atau secret.
 */
export async function recordAudit(input: {
  actor: SessionUser | null;
  action: AuditAction;
  targetType?: string;
  targetId?: string;
  meta?: Record<string, unknown>;
  ip?: string;
}): Promise<void> {
  await db.insert(auditLogs).values({
    actorId: input.actor?.id ?? null,
    actorEmail: input.actor?.email ?? null,
    action: input.action,
    targetType: input.targetType ?? null,
    targetId: input.targetId ?? null,
    meta: input.meta ?? null,
    ip: input.ip ?? null,
  });
}
