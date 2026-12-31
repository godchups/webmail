import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { beforeEach, describe } from "vitest";

import { db, sqlClient } from "@/db/client";

/**
 * Test integrasi memakai PostgreSQL sungguhan dari DATABASE_URL_TEST
 * (fallback ke DATABASE_URL). Test di-skip bila tidak tersedia.
 */
const TEST_URL = process.env.DATABASE_URL_TEST ?? process.env.DATABASE_URL;

export const hasDb = Boolean(TEST_URL);

if (TEST_URL && TEST_URL !== process.env.DATABASE_URL) {
  process.env.DATABASE_URL = TEST_URL;
}

let migrated = false;

export async function ensureSchema() {
  if (!hasDb) throw new Error("DATABASE_URL tidak tersedia untuk test integrasi");
  if (!migrated) {
    await migrate(db, { migrationsFolder: "./drizzle" });
    migrated = true;
  }
}

/** Kosongkan semua tabel aplikasi antar test. */
export async function truncateAll() {
  await sqlClient.unsafe(`
    TRUNCATE TABLE
      email_labels, email_headers, attachments, emails, threads,
      email_jobs, audit_logs, rate_limits, invitations, rules, labels,
      address_claims, addresses, domains, session, account, verification, "user", settings
    RESTART IDENTITY CASCADE
  `);
}

export function describeDb(name: string, fn: () => void) {
  return describe.skipIf(!hasDb)(name, fn);
}

export async function resetDb() {
  await ensureSchema();
  await truncateAll();
}

export { sqlClient as rawSql };
export { beforeEach };
export { postgres };
