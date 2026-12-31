import "./helpers/mock-headers";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it } from "vitest";

import { db, addresses, attachments, emailLabels, emails, labels } from "@/db/client";
import { GET as listRoute } from "@/app/api/emails/route";
import { POST as actionsRoute } from "@/app/api/emails/actions/route";
import { POST as deleteRoute } from "@/app/api/emails/delete/route";
import { GET as detailRoute } from "@/app/api/emails/[id]/route";
import { GET as attachmentRoute } from "@/app/api/attachments/[id]/route";
import { GET as emlRoute } from "@/app/api/emails/[id]/eml/route";
import { GET as htmlRoute } from "@/app/api/emails/[id]/html/route";
import { runRetention } from "@/lib/retention";
import { storageExists } from "./helpers/storage";
import {
  buildRawEmail,
  buildWebhookPayload,
  createAddress,
  createDomain,
  createTestUser,
  hasDb,
  resetDb,
  webhookRequest,
} from "./helpers";
import { POST as webhook } from "@/app/api/webhooks/email/route";
import { processIngest } from "@/lib/mail/ingest";
import { signInAs, withSession } from "./helpers/session";

const SECRET = process.env.WEBHOOK_SECRET!;

async function ingestFor(to: string, subject = "pesan") {
  const raw = buildRawEmail({
    from: "pengirim@luar.test",
    subject,
    text: "isi rahasia",
    attachments: [
      {
        filename: "rahasia.txt",
        contentType: "text/plain",
        data: Buffer.from("isi lampiran rahasia"),
      },
    ],
  });
  const res = await webhook(webhookRequest(buildWebhookPayload(raw, { from: "pengirim@luar.test", to }), SECRET));
  const body = (await res.json()) as { id: string };
  await processIngest(body.id);
  return body.id;
}

describe.skipIf(!hasDb)("isolasi data antar user", () => {
  let alice: Awaited<ReturnType<typeof createTestUser>>;
  let bob: Awaited<ReturnType<typeof createTestUser>>;
  let aliceEmailId: string;
  let bobEmailId: string;
  let aliceToken: string;

  beforeAll(async () => {
    await resetDb();
    alice = await createTestUser({ email: "alice@webmail.test" });
    bob = await createTestUser({ email: "bob@webmail.test" });
    const domain = await createDomain("domain.test");
    await createAddress({ domainId: domain.id, localPart: "alice", userId: alice.id });
    await createAddress({ domainId: domain.id, localPart: "bob", userId: bob.id });

    aliceEmailId = await ingestFor("alice@domain.test", "untuk alice");
    bobEmailId = await ingestFor("bob@domain.test", "untuk bob");
    await ingestFor("tidak-ada@domain.test", "tidak terklaim");

    aliceToken = await signInAs(alice);
  });

  it("daftar inbox hanya berisi email milik user", async () => {
    const res = await withSession(
      () => listRoute(new NextRequest("http://localhost:3000/api/emails?folder=inbox")),
      aliceToken,
    );
    const body = (await res.json()) as { items: Array<{ id: string }> };
    expect(body.items.map((i) => i.id)).toEqual([aliceEmailId]);
  });

  it("detail email milik orang lain => 404", async () => {
    const res = await withSession(
      () => detailRoute(new NextRequest(`http://localhost:3000/api/emails/${bobEmailId}`), {
        params: Promise.resolve({ id: bobEmailId }),
      }),
      aliceToken,
    );
    expect(res.status).toBe(404);
  });

  it("unduh .eml email milik orang lain => 404", async () => {
    const res = await withSession(
      () => emlRoute(new NextRequest(`http://localhost:3000/api/emails/${bobEmailId}/eml`), {
        params: Promise.resolve({ id: bobEmailId }),
      }),
      aliceToken,
    );
    expect(res.status).toBe(404);
  });

  it("dokumen HTML email disanitasi dan hanya untuk pemilik", async () => {
    const raw = buildRawEmail({
      from: "pengirim@luar.test",
      to: "alice@domain.test",
      subject: "html aman",
      text: "versi teks",
      html: '<p>Halo <b>Alice</b></p><script>alert(1)</script><img src="https://tracker.example/p.png">',
    });
    const res = await webhook(
      webhookRequest(buildWebhookPayload(raw, { from: "pengirim@luar.test", to: "alice@domain.test" }), SECRET),
    );
    const { id } = (await res.json()) as { id: string };
    await processIngest(id);

    const own = await withSession(
      () => htmlRoute(new NextRequest(`http://localhost:3000/api/emails/${id}/html`), {
        params: Promise.resolve({ id }),
      }),
      aliceToken,
    );
    expect(own.status).toBe(200);
    expect(own.headers.get("content-type")).toContain("text/plain");
    const doc = await own.text();
    expect(doc).toContain("Halo");
    expect(doc).not.toContain("<script");
    // Gambar remote diblokir saat belum diizinkan, diizinkan setelah images=1.
    expect(doc).not.toContain("img-src 'self' data: https: http:");
    const withImages = await withSession(
      () => htmlRoute(new NextRequest(`http://localhost:3000/api/emails/${id}/html?images=1`), {
        params: Promise.resolve({ id }),
      }),
      aliceToken,
    );
    expect(await withImages.text()).toContain("img-src 'self' data: https: http:");

    const other = await withSession(
      () => htmlRoute(new NextRequest(`http://localhost:3000/api/emails/${id}/html`), {
        params: Promise.resolve({ id }),
      }),
      await signInAs(bob),
    );
    expect(other.status).toBe(404);
  });

  it("unduh lampiran email milik orang lain => 404", async () => {
    const [att] = await db
      .select()
      .from(attachments)
      .where(eq(attachments.emailId, bobEmailId));
    expect(att).toBeTruthy();
    const res = await withSession(
      () =>
        attachmentRoute(new NextRequest(`http://localhost:3000/api/attachments/${att.id}`), {
          params: Promise.resolve({ id: att.id }),
        }),
      aliceToken,
    );
    expect(res.status).toBe(404);
  });

  it("aksi massal tidak mengubah email milik orang lain", async () => {
    const res = await withSession(
      () =>
        actionsRoute(
          new Request("http://localhost:3000/api/emails/actions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "trash", ids: [aliceEmailId, bobEmailId] }),
          }),
        ),
      aliceToken,
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { affected: number }).affected).toBe(1);

    const [bobRow] = await db.select().from(emails).where(eq(emails.id, bobEmailId));
    expect(bobRow.trashedAt).toBeNull();
    const [aliceRow] = await db.select().from(emails).where(eq(emails.id, aliceEmailId));
    expect(aliceRow.trashedAt).not.toBeNull();
  });

  it("label milik user lain ditolak saat melabeli", async () => {
    const [bobLabel] = await db
      .insert(labels)
      .values({ userId: bob.id, name: "Rahasia Bob" })
      .returning();
    const res = await withSession(
      () =>
        actionsRoute(
          new Request("http://localhost:3000/api/emails/actions", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "label", ids: [aliceEmailId], labelIds: [bobLabel.id] }),
          }),
        ),
      aliceToken,
    );
    expect(res.status).toBe(400);
    const rows = await db.select().from(emailLabels).where(eq(emailLabels.labelId, bobLabel.id));
    expect(rows).toHaveLength(0);
  });

  it("hapus permanen hanya berlaku untuk email sendiri di Sampah", async () => {
    // Email bob ada di inbox (bukan sampah); alice juga tidak boleh menghapusnya.
    const res = await withSession(
      () =>
        deleteRoute(
          new Request("http://localhost:3000/api/emails/delete", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ids: [bobEmailId] }),
          }),
        ),
      aliceToken,
    );
    expect(((await res.json()) as { deleted: number }).deleted).toBe(0);
    expect(await db.select().from(emails).where(eq(emails.id, bobEmailId))).toHaveLength(1);
  });

  it("tanpa sesi semua endpoint menolak (401)", async () => {
    const res = await listRoute(new NextRequest("http://localhost:3000/api/emails"));
    expect(res.status).toBe(401);
  });

  it("email tidak terklaim tidak muncul di inbox siapa pun", async () => {
    const [unclaimed] = await db
      .select()
      .from(emails)
      .where(eq(emails.envelopeTo, "tidak-ada@domain.test"));
    expect(unclaimed).toBeTruthy();
    expect(unclaimed.ownerUserId).toBeNull();

    for (const token of [aliceToken, await signInAs(bob)]) {
      const res = await withSession(
        () => listRoute(new NextRequest("http://localhost:3000/api/emails?folder=all")),
        token,
      );
      const body = (await res.json()) as { items: Array<{ id: string }> };
      expect(body.items.map((i) => i.id)).not.toContain(unclaimed.id);
    }
  });

  it("pemilik didapat dari alamat terklaim dan plus addressing mengikuti base", async () => {
    const id = await ingestFor("alice+promo@domain.test", "plus addressing");
    const [row] = await db.select().from(emails).where(eq(emails.id, id));
    expect(row.ownerUserId).toBe(alice.id);
    // Email dicatat ke alamat inbox pemilik (base), envelope tetap alamat lengkap.
    const [addr] = await db.select().from(addresses).where(eq(addresses.id, row.addressId!));
    expect(addr.localPart).toBe("alice");
    expect(row.envelopeTo).toBe("alice+promo@domain.test");
  });

  it("penerima dari envelope, bukan header To", async () => {
    const raw = buildRawEmail({
      from: "penipu@luar.test",
      to: "alice@domain.test", // header To sengaja menunjuk alice
      subject: "palsu",
      text: "x",
    });
    // Envelope menunjuk bob.
    const res = await webhook(webhookRequest(buildWebhookPayload(raw, { from: "penipu@luar.test", to: "bob@domain.test" }), SECRET));
    const { id } = (await res.json()) as { id: string };
    await processIngest(id);
    const [row] = await db.select().from(emails).where(eq(emails.id, id));
    expect(row.ownerUserId).toBe(bob.id);
    expect(row.envelopeTo).toBe("bob@domain.test");
  });

  it("retensi sampah menghapus email lama beserta file storage", async () => {
    const domain = await createDomain("retensi.test");
    const carol = await createTestUser({ email: "carol@webmail.test" });
    await createAddress({ domainId: domain.id, localPart: "carol", userId: carol.id });
    const id = await ingestFor("carol@retensi.test", "akan dihapus");
    const [row] = await db.select().from(emails).where(eq(emails.id, id));
    expect(await storageExists(row.storageKey)).toBe(true);

    // Pindahkan ke sampah dengan waktu lampau melebihi retensi.
    await db
      .update(emails)
      .set({ trashedAt: new Date(Date.now() - 60 * 86_400_000) })
      .where(eq(emails.id, id));

    const result = await runRetention();
    expect(result.trashPurged).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(emails).where(eq(emails.id, id))).toHaveLength(0);
    expect(await storageExists(row.storageKey)).toBe(false);
  });
});
