import { sql } from "drizzle-orm";

import { db, rateLimits } from "@/db/client";

export class RateLimitError extends Error {
  readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super("Rate limit terlampaui");
    this.name = "RateLimitError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * Rate limiter sliding-window sederhana berbasis PostgreSQL, atomik per key.
 * `limit` permintaan per `windowMs`. Melempar RateLimitError bila terlampaui.
 */
export async function enforceRateLimit(
  key: string,
  limit: number,
  windowMs: number,
): Promise<void> {
  const windowSeconds = Math.ceil(windowMs / 1000);
  const rows = await db.execute<{ count: number; window_start: Date }>(sql`
    INSERT INTO ${rateLimits} (key, window_start, count)
    VALUES (${key}, now(), 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN ${rateLimits.windowStart} < now() - (${windowSeconds} * interval '1 second')
        THEN 1 ELSE ${rateLimits.count} + 1
      END,
      window_start = CASE
        WHEN ${rateLimits.windowStart} < now() - (${windowSeconds} * interval '1 second')
        THEN now() ELSE ${rateLimits.windowStart}
      END
    RETURNING count, window_start
  `);

  const row = rows[0];
  if (row && row.count > limit) {
    const windowStart =
      row.window_start instanceof Date ? row.window_start : new Date(row.window_start);
    const elapsed = Date.now() - windowStart.getTime();
    const retry = Math.max(1, windowSeconds - Math.floor(elapsed / 1000));
    throw new RateLimitError(retry);
  }
}

/** Bersihkan bucket basi. Dipanggil worker retensi. */
export async function purgeOldRateLimits(olderThanMs: number): Promise<number> {
  const rows = await db.execute(sql`
    DELETE FROM ${rateLimits}
    WHERE ${rateLimits.windowStart} < now() - (${Math.ceil(olderThanMs / 1000)} * interval '1 second')
    RETURNING key
  `);
  return rows.length;
}
