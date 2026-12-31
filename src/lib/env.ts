import { z } from "zod";

/**
 * Validasi environment secara lazy (saat dipakai), supaya `next build` tidak
 * gagal hanya karena env runtime belum tersedia di mesin build.
 */
const schema = z.object({
  DATABASE_URL: z.string().min(1),
  BETTER_AUTH_SECRET: z.string().min(32, "BETTER_AUTH_SECRET minimal 32 karakter"),
  BETTER_AUTH_URL: z.string().url().default("http://localhost:3000"),
  WEBHOOK_SECRET: z.string().min(16, "WEBHOOK_SECRET minimal 16 karakter"),

  STORAGE_DRIVER: z.enum(["local", "s3"]).default("local"),
  STORAGE_LOCAL_ROOT: z.string().default("./data/storage"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),

  // Batas ukuran mentah; Cloudflare Worker bisa mengirim puluhan MB.
  WEBHOOK_MAX_BYTES: z.coerce.number().int().positive().default(40 * 1024 * 1024),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;

export function getEnv(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Konfigurasi environment tidak valid:\n${issues}`);
  }
  if (parsed.data.STORAGE_DRIVER === "s3") {
    for (const key of [
      "S3_BUCKET",
      "S3_ACCESS_KEY_ID",
      "S3_SECRET_ACCESS_KEY",
    ] as const) {
      if (!parsed.data[key]) {
        throw new Error(`STORAGE_DRIVER=s3 membutuhkan ${key}`);
      }
    }
  }
  cached = parsed.data;
  return cached;
}

/** Hanya untuk test/skrip yang mengubah env di proses yang sama. */
export function resetEnvCache() {
  cached = null;
}
