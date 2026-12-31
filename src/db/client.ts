import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schema";

/**
 * Koneksi dibuat secara lazy agar `next build` tidak membutuhkan DATABASE_URL,
 * dan agar hot reload Next.js tidak membocorkan pool koneksi.
 */
function createSql() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL belum diatur");
  return postgres(url, {
    max: Number(process.env.DATABASE_POOL_SIZE ?? 10),
    idle_timeout: 30,
    connection: { application_name: "webmail" },
  });
}

function createDb() {
  return drizzle(getSqlClient(), { schema });
}

export type Database = ReturnType<typeof createDb>;
type SqlClient = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as {
  webmailSql?: SqlClient;
  webmailDb?: Database;
};

export function getSqlClient(): SqlClient {
  if (!globalForDb.webmailSql) {
    globalForDb.webmailSql = createSql();
  }
  return globalForDb.webmailSql;
}

export function getDb(): Database {
  if (!globalForDb.webmailDb) {
    globalForDb.webmailDb = createDb();
  }
  return globalForDb.webmailDb;
}

function lazyProxy<T extends object>(get: () => T): T {
  return new Proxy({} as T, {
    get(_target, prop) {
      const instance = get() as unknown as Record<PropertyKey, unknown>;
      const value = instance[prop];
      return typeof value === "function"
        ? (value as (...args: unknown[]) => unknown).bind(instance)
        : value;
    },
  });
}

export const sqlClient: SqlClient = lazyProxy(getSqlClient);
export const db: Database = lazyProxy(getDb);

export { sql };
export * from "./schema";
