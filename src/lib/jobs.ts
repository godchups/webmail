import { and, eq, sql } from "drizzle-orm";

import { db, emailJobs, type emailJobs as EmailJobsTable } from "@/db/client";
import { logger, safeErrorSummary } from "@/lib/logger";

export type JobRow = typeof EmailJobsTable.$inferSelect;


const BASE_BACKOFF_MS = 5_000;
const MAX_BACKOFF_MS = 15 * 60_000;
/** Job yang terkunci lebih lama dari ini dianggap mati (worker crash). */
const STALE_LOCK_MS = 5 * 60_000;

export function backoffDelayMs(attempts: number): number {
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** Math.max(0, attempts - 1));
  // Jitter ±20% agar retry tidak menyambar bersamaan.
  const jitter = exp * 0.2 * (Math.random() * 2 - 1);
  return Math.round(exp + jitter);
}

export async function enqueueIngestJob(emailId: string): Promise<void> {
  await db.insert(emailJobs).values({
    type: "ingest",
    payload: { emailId },
    status: "pending",
  });
}

/**
 * Ambil satu job berikutnya secara atomik. `FOR UPDATE SKIP LOCKED` membuat
 * beberapa worker bisa berjalan bersamaan tanpa memproses job yang sama.
 */
export async function claimNextJob(workerId: string): Promise<JobRow | null> {
  const rows = await db.execute<JobRow>(sql`
    UPDATE ${emailJobs} SET
      status = 'processing',
      attempts = ${emailJobs.attempts} + 1,
      locked_at = now(),
      locked_by = ${workerId},
      updated_at = now()
    WHERE id = (
      SELECT id FROM ${emailJobs}
      WHERE status = 'pending' AND run_at <= now()
      ORDER BY run_at ASC, created_at ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    RETURNING *
  `);
  return rows[0] ?? null;
}

export async function completeJob(id: string): Promise<void> {
  await db
    .update(emailJobs)
    .set({ status: "done", lockedAt: null, lockedBy: null, lastError: null, updatedAt: new Date() })
    .where(eq(emailJobs.id, id));
}

export async function failJob(id: string, err: unknown): Promise<"retry" | "failed"> {
  const summary = safeErrorSummary(err);
  const current = await db
    .select({ attempts: emailJobs.attempts, maxAttempts: emailJobs.maxAttempts })
    .from(emailJobs)
    .where(eq(emailJobs.id, id))
    .limit(1);
  const row = current[0];
  if (!row) return "failed";
  const willRetry = row.attempts < row.maxAttempts;
  const delayMs = willRetry ? backoffDelayMs(row.attempts) : 0;
  await db
    .update(emailJobs)
    .set({
      lastError: summary,
      status: willRetry ? "pending" : "failed",
      runAt: new Date(Date.now() + delayMs),
      lockedAt: null,
      lockedBy: null,
      updatedAt: new Date(),
    })
    .where(eq(emailJobs.id, id));
  logger.warn("job gagal", {
    jobId: id,
    attempts: row.attempts,
    willRetry,
    retryInMs: delayMs,
    error: summary,
  });
  return willRetry ? "retry" : "failed";
}

/** Kembalikan job 'processing' yang terkunci terlalu lama (worker mati). */
export async function recoverStaleJobs(): Promise<number> {
  const rows = await db.execute(sql`
    UPDATE ${emailJobs} SET
      status = (CASE WHEN attempts >= max_attempts THEN 'failed' ELSE 'pending' END)::job_status,
      locked_at = NULL,
      locked_by = NULL,
      updated_at = now()
    WHERE status = 'processing'
      AND locked_at < now() - make_interval(secs => ${STALE_LOCK_MS / 1000}::double precision)
    RETURNING id
  `);
  if (rows.length) logger.warn("job terkunci basi dipulihkan", { count: rows.length });
  return rows.length;
}

/** Admin: ulangi job yang gagal. */
export async function requeueJobs(ids?: string[]): Promise<number> {
  const rows = await db.execute(sql`
    UPDATE ${emailJobs} SET
      status = 'pending', attempts = 0, run_at = now(),
      last_error = NULL, locked_at = NULL, locked_by = NULL, updated_at = now()
    WHERE status = 'failed'
      ${ids && ids.length ? sql`AND id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : sql``}
    RETURNING id
  `);
  return rows.length;
}

const TRANSIENT_PG_CODES = new Set(["25006", "40001", "40P01", "55P03"]);

/**
 * Error sementara (deadlock/serialisasi/DB down) harus melempar agar job
 * dicoba ulang, bukan ditandai "selesai" dengan data setengah jadi.
 */
export function assertTransientOk(err: unknown): never {
  const code = (err as { code?: string }).code;
  if (code && TRANSIENT_PG_CODES.has(code)) {
    const transient = new Error(`Kesalahan database sementara (${code})`);
    (transient as Error & { transient: boolean }).transient = true;
    throw transient;
  }
  throw err;
}

export async function countJobsByStatus(): Promise<Record<string, number>> {
  const rows = await db
    .select({ status: emailJobs.status, count: sql<number>`count(*)::int` })
    .from(emailJobs)
    .groupBy(emailJobs.status);
  const out: Record<string, number> = { pending: 0, processing: 0, done: 0, failed: 0 };
  for (const r of rows) out[r.status] = r.count;
  return out;
}

export async function pendingIngestForEmail(emailId: string) {
  return db
    .select({ id: emailJobs.id, status: emailJobs.status, lastError: emailJobs.lastError })
    .from(emailJobs)
    .where(
      and(
        eq(emailJobs.type, "ingest"),
        sql`${emailJobs.payload} ->> 'emailId' = ${emailId}`,
      ),
    )
    .orderBy(sql`${emailJobs.createdAt} desc`)
    .limit(1);
}
