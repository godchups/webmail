import { sql } from "drizzle-orm";
import type { Sql } from "postgres";

import { db } from "@/db/client";

export const INBOX_CHANNEL = "webmail_inbox";

export interface InboxNotification {
  ownerUserId: string;
  emailId: string;
  addressId: string | null;
  subject: string;
  fromName: string;
  fromAddr: string;
  snippet: string;
  receivedAt: string;
}

/**
 * Kabari klien SSE bahwa ada email baru untuk owner tertentu.
 * Payload NOTIFY dibatasi < 8 KB, jadi hanya ringkasan (bukan isi email).
 */
export async function notifyInbox(n: InboxNotification): Promise<void> {
  const payload = JSON.stringify(n);
  await db.execute(sql`select pg_notify(${INBOX_CHANNEL}, ${payload})`);
}

let listenPool: Sql | null = null;

/**
 * Pool koneksi terpisah untuk LISTEN (satu koneksi persisten). Instance terpisah
 * agar LISTEN tidak mengganggu pool query aplikasi.
 */
async function getListenPool() {
  if (!listenPool) {
    const { default: postgres } = await import("postgres");
    listenPool = postgres(process.env.DATABASE_URL!, {
      max: 1,
      idle_timeout: 0,
      connection: { application_name: "webmail-sse" },
    });
  }
  return listenPool;
}

export async function createListener(onPayload: (n: InboxNotification) => void) {
  const pool = await getListenPool();
  const subscription = await pool.listen(INBOX_CHANNEL, (raw: string) => {
    try {
      onPayload(JSON.parse(raw) as InboxNotification);
    } catch {
      // abaikan payload rusak
    }
  });

  return {
    async close() {
      await subscription.unlisten();
    },
  };
}

export type Notifier = Awaited<ReturnType<typeof createListener>>;

export const SSE_KEEPALIVE_MS = 25_000;
export const SSE_PING = ": keep-alive\n\n";
