import { eq } from "drizzle-orm";
import { z } from "zod";

import { db, settings } from "@/db/client";

const settingsSchema = z.object({
  /** Retensi email di Sampah sebelum dihapus permanen. */
  trashRetentionDays: z.number().int().min(1).max(365).default(30),
  /** Retensi email non-arsip di Inbox (0 = tanpa batas). */
  inboxRetentionDays: z.number().int().min(0).max(3650).default(0),
  /** Kuota storage default user baru (byte). */
  defaultQuotaBytes: z
    .number()
    .int()
    .min(1024 * 1024)
    .default(1024 * 1024 * 1024),
  retentionIntervalMinutes: z.number().int().min(10).max(24 * 60).default(60),
});

export type AppSettings = z.infer<typeof settingsSchema>;

const SETTINGS_KEY = "app";

export const DEFAULT_SETTINGS: AppSettings = settingsSchema.parse({});

export async function getSettings(): Promise<AppSettings> {
  const rows = await db
    .select({ value: settings.value })
    .from(settings)
    .where(eq(settings.key, SETTINGS_KEY))
    .limit(1);
  if (!rows[0]) return DEFAULT_SETTINGS;
  return settingsSchema.parse({ ...DEFAULT_SETTINGS, ...(rows[0].value as object) });
}

export async function updateSettings(patch: Partial<AppSettings>): Promise<AppSettings> {
  const current = await getSettings();
  const next = settingsSchema.parse({ ...current, ...patch });
  await db
    .insert(settings)
    .values({ key: SETTINGS_KEY, value: next })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: next, updatedAt: new Date() },
    });
  return next;
}

export { settingsSchema };
