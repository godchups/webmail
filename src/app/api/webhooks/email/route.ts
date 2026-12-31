import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";

import { emails, db } from "@/db/client";
import { computeDedupeHash, timingSafeEqualString } from "@/lib/crypto";
import { getEnv } from "@/lib/env";
import { enqueueIngestJob } from "@/lib/jobs";
import { logger } from "@/lib/logger";
import { enforceRateLimit, RateLimitError } from "@/lib/rate-limit";
import { getClientIp } from "@/lib/request";
import { getStorage } from "@/lib/storage";

/**
 * POST /api/webhooks/email — dipanggil Cloudflare Email Worker.
 * Kontrak TIDAK BOLEH berubah (lihat README).
 */

const payloadSchema = z.object({
  envelope: z.object({
    from: z.string().min(1).max(320),
    to: z.string().min(1).max(320),
  }),
  rawSize: z.number().int().nonnegative().optional(),
  receivedAt: z.string().datetime({ offset: true }),
  headers: z.array(z.tuple([z.string(), z.string()])).optional(),
  rawBase64: z.string().min(1),
});

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

function json(body: unknown, status: number, headers?: Record<string, string>) {
  return NextResponse.json(body, { status, headers });
}

/** Baca body mentah dengan batas ukuran keras; null bila melebihi. */
async function readLimitedBody(request: Request, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > maxBytes) return null;

  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function POST(request: Request) {
  const env = getEnv();
  const ip = getClientIp(request.headers);

  try {
    await enforceRateLimit(`webhook:${ip}`, 120, 60_000);
  } catch (err) {
    if (err instanceof RateLimitError) {
      return json({ error: "rate_limited" }, 429, {
        "Retry-After": String(err.retryAfterSeconds),
      });
    }
    throw err;
  }

  // 1. Autentikasi (timing-safe).
  const authHeader = request.headers.get("authorization") ?? "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
  if (!token || !timingSafeEqualString(token, env.WEBHOOK_SECRET)) {
    return json({ error: "unauthorized" }, 401);
  }

  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("application/json")) {
    return json({ error: "unsupported_media_type" }, 415);
  }

  // 2. Baca body terbatas (Cloudflare Worker mengirim JSON base64).
  const body = await readLimitedBody(request, env.WEBHOOK_MAX_BYTES);
  if (body === null) {
    return json({ error: "payload_too_large" }, 413);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(body.toString("utf8"));
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  const result = payloadSchema.safeParse(parsedJson);
  if (!result.success) {
    return json(
      {
        error: "invalid_payload",
        issues: result.error.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
      400,
    );
  }
  const payload = result.data;

  // 3. Decode base64 mentah.
  const compact = payload.rawBase64.replace(/\s+/g, "");
  if (!BASE64_RE.test(compact)) {
    return json({ error: "invalid_base64" }, 400);
  }
  let raw: Buffer;
  try {
    raw = Buffer.from(compact, "base64");
  } catch {
    return json({ error: "invalid_base64" }, 400);
  }
  if (raw.byteLength === 0 || raw.byteLength > env.WEBHOOK_MAX_BYTES) {
    return json({ error: "invalid_raw_size" }, 400);
  }

  const envelopeTo = payload.envelope.to.trim().toLowerCase();
  const envelopeFrom = payload.envelope.from.trim().toLowerCase();
  const dedupeHash = computeDedupeHash(raw, envelopeTo);

  // 4. Idempoten: coba sisipkan baris email lebih dulu. Bentrok => duplikat.
  //    Baris email dibuat dalam status pra-parse (subject kosong) agar job bisa
  //    langsung menunjuk ke id; diisi worker.
  const receivedAt = new Date(payload.receivedAt);
  if (Number.isNaN(receivedAt.getTime())) {
    return json({ error: "invalid_received_at" }, 400);
  }

  const reuse = await db
    .select({ id: emails.id })
    .from(emails)
    .where(eq(emails.dedupeHash, dedupeHash))
    .limit(1);
  if (reuse[0]) {
    return json({ ok: true, duplicate: true, id: reuse[0].id }, 200);
  }

  const storageKey = `raw/${dedupeHash}.eml`;
  await getStorage().put(storageKey, raw);

  const inserted = await db
    .insert(emails)
    .values({
      dedupeHash,
      envelopeFrom,
      envelopeTo,
      storageKey,
      rawSize: raw.byteLength,
      receivedAt,
    })
    .onConflictDoNothing({ target: emails.dedupeHash })
    .returning({ id: emails.id });

  if (!inserted[0]) {
    // Bentrok balapan dengan request lain.
    return json({ ok: true, duplicate: true }, 200);
  }

  try {
    await enqueueIngestJob(inserted[0].id);
  } catch (err) {
    // Email sudah tersimpan; pekerjaan bisa diantrekan ulang via admin bila gagal.
    logger.error("gagal mengantrekan job ingest", {
      emailId: inserted[0].id,
      error: (err as Error).name,
    });
    return json({ ok: false, error: "queue_unavailable" }, 503);
  }

  return json({ ok: true, duplicate: false, id: inserted[0].id }, 200);
}
