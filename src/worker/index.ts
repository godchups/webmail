import { hostname } from "node:os";

import {
  claimNextJob,
  completeJob,
  failJob,
  recoverStaleJobs,
  type JobRow,
} from "@/lib/jobs";
import { logger, safeErrorSummary } from "@/lib/logger";
import { processIngest } from "@/lib/mail/ingest";
import { notifyInbox } from "@/lib/notify";
import { runRetention } from "@/lib/retention";
import { purgeOldRateLimits } from "@/lib/rate-limit";
import { getSettings } from "@/lib/settings";

const WORKER_ID = `${hostname()}:${process.pid}`;
const POLL_INTERVAL_MS = Number(process.env.WORKER_POLL_MS ?? 2_000);
const RECOVERY_INTERVAL_MS = 60_000;
let retentionIntervalMs = 60 * 60_000;

let running = true;
let lastRecovery = 0;
let lastRetention = 0;

async function handleJob(job: JobRow): Promise<void> {
  switch (job.type) {
    case "ingest": {
      const emailId = job.payload.emailId;
      if (typeof emailId !== "string") throw new Error("Payload job tanpa emailId");
      const result = await processIngest(emailId);
      if (result.notification) await notifyInbox(result.notification);
      return;
    }
    case "retention": {
      await runRetention();
      return;
    }
    default: {
      const exhaustive: never = job.type;
      throw new Error(`Tipe job tidak dikenal: ${String(exhaustive)}`);
    }
  }
}

async function tick(): Promise<boolean> {
  const job = await claimNextJob(WORKER_ID);
  if (!job) return false;
  const started = Date.now();
  try {
    await handleJob(job);
    await completeJob(job.id);
    logger.info("job selesai", { jobId: job.id, type: job.type, ms: Date.now() - started });
  } catch (err) {
    await failJob(job.id, err);
  }
  return true;
}

async function maintenance() {
  const now = Date.now();
  if (now - lastRecovery > RECOVERY_INTERVAL_MS) {
    lastRecovery = now;
    await recoverStaleJobs().catch((e) => logger.error("recover stale gagal", { error: safeErrorSummary(e) }));
  }
  if (now - lastRetention > retentionIntervalMs) {
    lastRetention = now;
    try {
      const cfg = await getSettings();
      retentionIntervalMs = cfg.retentionIntervalMinutes * 60_000;
      const result = await runRetention();
      if (result.trashPurged || result.inboxPurged || result.overQuotaPurged) {
        logger.info("retensi selesai", { ...result });
      }
    } catch (err) {
      logger.error("retensi gagal", { error: safeErrorSummary(err) });
    }
    await purgeOldRateLimits(24 * 60 * 60_000).catch(() => undefined);
  }
}

export function stopWorker() {
  running = false;
}

/**
 * Mode satu kali untuk cron/CLI: pulihkan job basi lalu proses semua job
 * yang siap sampai antrean kosong, kemudian selesai.
 */
export async function runWorkerOnce(): Promise<number> {
  await recoverStaleJobs().catch((e) =>
    logger.error("recover stale gagal", { error: safeErrorSummary(e) }),
  );
  let processed = 0;
  while (await tick()) processed++;
  return processed;
}

export async function startWorker() {
  logger.info("worker dimulai", { workerId: WORKER_ID, pollMs: POLL_INTERVAL_MS });
  while (running) {
    try {
      await maintenance();
      const processed = await tick();
      if (!processed) {
        await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
      }
    } catch (err) {
      // Jangan sampai loop mati karena error transient (DB restart, dsb).
      logger.error("loop worker error", { error: safeErrorSummary(err) });
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS * 2));
    }
  }
  logger.info("worker berhenti");
}
