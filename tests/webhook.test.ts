import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { db, emailJobs, emails } from "@/db/client";
import { POST as webhook } from "@/app/api/webhooks/email/route";
import { processIngest } from "@/lib/mail/ingest";
import {
  buildRawEmail,
  buildWebhookPayload,
  hasDb,
  resetDb,
  samplePdf,
  samplePng,
  webhookRequest,
} from "./helpers";

const SECRET = process.env.WEBHOOK_SECRET!;

describe.skipIf(!hasDb)("webhook /api/webhooks/email", () => {
  beforeAll(async () => {
    await resetDb();
  });
  beforeEach(async () => {
    await resetDb();
  });

  it("menolak tanpa Authorization (401)", async () => {
    const raw = buildRawEmail({ from: "a@x.com", subject: "tanpa auth" });
    const payload = buildWebhookPayload(raw, { from: "a@x.com", to: "b@domain.test" });
    const res = await webhook(
      new Request("http://localhost:3000/api/webhooks/email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("menolak secret yang salah (401)", async () => {
    const raw = buildRawEmail({ from: "a@x.com", subject: "salah secret" });
    const payload = buildWebhookPayload(raw, { from: "a@x.com", to: "b@domain.test" });
    const res = await webhook(webhookRequest(payload, "secret-yang-salah-total"));
    expect(res.status).toBe(401);
    expect(await db.select().from(emails)).toHaveLength(0);
  });

  it("menolak secret dengan panjang sama tapi berbeda (timing-safe path)", async () => {
    const wrong = SECRET.slice(0, -1) + (SECRET.endsWith("x") ? "y" : "x");
    const raw = buildRawEmail({ from: "a@x.com", subject: "beda 1 huruf" });
    const payload = buildWebhookPayload(raw, { from: "a@x.com", to: "b@domain.test" });
    const res = await webhook(webhookRequest(payload, wrong));
    expect(res.status).toBe(401);
  });

  it("menerima payload valid, menyimpan mentah, dan mengantrekan job", async () => {
    const raw = buildRawEmail({
      from: "pengirim@x.com",
      fromName: "Pengirim",
      subject: "Halo dunia",
      text: "Isi pesan",
      attachments: [{ filename: "laporan.pdf", contentType: "application/pdf", data: samplePdf() }],
    });
    const payload = buildWebhookPayload(raw, { from: "pengirim@x.com", to: "budi@domain.test" });
    const res = await webhook(webhookRequest(payload, SECRET));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; duplicate: boolean; id: string };
    expect(body.ok).toBe(true);
    expect(body.duplicate).toBe(false);

    const rows = await db.select().from(emails);
    expect(rows).toHaveLength(1);
    expect(rows[0].envelopeTo).toBe("budi@domain.test");
    expect(rows[0].rawSize).toBe(raw.byteLength);

    const jobs = await db.select().from(emailJobs);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].type).toBe("ingest");
    expect(jobs[0].status).toBe("pending");
  });

  it("idempoten: kiriman ganda tidak membuat data baru", async () => {
    const raw = buildRawEmail({ from: "a@x.com", subject: "duplikat", text: "isi sama" });
    const payload = buildWebhookPayload(raw, { from: "a@x.com", to: "b@domain.test" });

    const first = await webhook(webhookRequest(payload, SECRET));
    const second = await webhook(webhookRequest(payload, SECRET));
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const secondBody = (await second.json()) as { duplicate: boolean };
    expect(secondBody.duplicate).toBe(true);

    expect(await db.select().from(emails)).toHaveLength(1);
    expect(await db.select().from(emailJobs)).toHaveLength(1);
  });

  it("isi berbeda ke penerima sama bukan duplikat; isi sama ke penerima lain bukan duplikat", async () => {
    const raw1 = buildRawEmail({ from: "a@x.com", subject: "satu", text: "isi 1" });
    const raw2 = buildRawEmail({ from: "a@x.com", subject: "dua", text: "isi 2" });
    await webhook(webhookRequest(buildWebhookPayload(raw1, { from: "a@x.com", to: "b@domain.test" }), SECRET));
    await webhook(webhookRequest(buildWebhookPayload(raw2, { from: "a@x.com", to: "b@domain.test" }), SECRET));
    await webhook(webhookRequest(buildWebhookPayload(raw1, { from: "a@x.com", to: "c@domain.test" }), SECRET));
    expect(await db.select().from(emails)).toHaveLength(3);
  });

  it("duplikat konkuren (parallel) hanya membuat satu baris", async () => {
    const raw = buildRawEmail({ from: "a@x.com", subject: "paralel", text: "x" });
    const payload = buildWebhookPayload(raw, { from: "a@x.com", to: "b@domain.test" });
    const results = await Promise.all(
      Array.from({ length: 5 }, () => webhook(webhookRequest(payload, SECRET))),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    const rows = await db.select().from(emails);
    expect(rows).toHaveLength(1);
    expect(await db.select().from(emailJobs)).toHaveLength(1);
  });

  it("menolak payload tidak valid (400) dan body bukan JSON", async () => {
    const bad = await webhook(
      webhookRequest({ envelope: { from: "a", to: "b" } } as never, SECRET),
    );
    expect(bad.status).toBe(400);

    const notJson = await webhook(
      new Request("http://localhost:3000/api/webhooks/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` },
        body: "bukan json",
      }),
    );
    expect(notJson.status).toBe(400);
  });

  it("menolak content-type selain application/json (415)", async () => {
    const res = await webhook(
      new Request("http://localhost:3000/api/webhooks/email", {
        method: "POST",
        headers: { "Content-Type": "text/plain", Authorization: `Bearer ${SECRET}` },
        body: JSON.stringify({}),
      }),
    );
    expect(res.status).toBe(415);
  });

  it("menjalankan ingest sampai selesai (parser + lampiran + thread)", async () => {
    const userId = await import("./fixtures").then(async (f) => {
      const domain = await f.createDomain("domain.test");
      const u = await f.createTestUser();
      await f.createAddress({ domainId: domain.id, localPart: "budi", userId: u.id });
      return u.id;
    });

    const raw = buildRawEmail({
      from: "pengirim@x.com",
      fromName: "Pengirim",
      subject: "Dengan lampiran",
      text: "Isi teks",
      html: "<p>Isi HTML</p>",
      attachments: [
        { filename: "foto.png", contentType: "image/png", data: samplePng() },
        { filename: "laporan.pdf", contentType: "application/pdf", data: samplePdf() },
      ],
    });
    await webhook(webhookRequest(buildWebhookPayload(raw, { from: "pengirim@x.com", to: "budi@domain.test" }), SECRET));

    const [row] = await db.select().from(emails);
    const result = await processIngest(row.id);
    expect(result.ownerUserId).toBe(userId);
    expect(result.notification?.ownerUserId).toBe(userId);

    const [parsed] = await db.select().from(emails).where(eq(emails.id, row.id));
    expect(parsed.subject).toBe("Dengan lampiran");
    expect(parsed.fromAddr).toBe("pengirim@x.com");
    expect(parsed.ownerUserId).toBe(userId);
    expect(parsed.hasAttachments).toBe(true);
    expect(parsed.threadId).not.toBeNull();
    expect(parsed.spf).toBe("pass");
    expect(parsed.textBody).toContain("Isi teks");
    expect(parsed.htmlBody).toContain("<p>Isi HTML</p>");
    expect(parsed.searchTsv).toBeTruthy();
  });
});
