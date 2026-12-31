import { config } from "dotenv";

config({ path: ".env", quiet: true });

(process.env as Record<string, string>).NODE_ENV = "test";
// Bila DATABASE_URL tidak ada, tes DB akan di-skip (lihat tests/db.ts).
process.env.BETTER_AUTH_SECRET ??= "test-secret-test-secret-test-secret-1234";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
process.env.WEBHOOK_SECRET ??= "test-webhook-secret-please-change";
process.env.STORAGE_DRIVER = "local";
process.env.STORAGE_LOCAL_ROOT ??= "./.test-storage";
process.env.LOG_LEVEL = "error";
