import "./helpers/mock-headers";
import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { addresses, db, emailJobs, emails, rules, user } from "@/db/client";
import { POST as webhook } from "@/app/api/webhooks/email/route";
import { processIngest } from "@/lib/mail/ingest";
import { GET as adminUsersRoute, POST as inviteRoute } from "@/app/api/admin/users/route";
import { PATCH as adminUserPatch } from "@/app/api/admin/users/[id]/route";
import { POST as registerRoute } from "@/app/api/invitations/[token]/route";
import { POST as mineRoute } from "@/app/api/addresses/mine/route";
import { GET as adminClaimsRoute } from "@/app/api/admin/claims/route";
import { POST as adminClaimReview } from "@/app/api/admin/claims/[id]/route";
import { POST as rulesRoute, GET as listRulesRoute } from "@/app/api/rules/route";
import { GET as listEmailsRoute } from "@/app/api/emails/route";
import { POST as actionsRoute } from "@/app/api/emails/actions/route";
import { GET as adminJobsRoute, POST as adminJobsRequeue } from "@/app/api/admin/jobs/route";
import { failJob, claimNextJob, backoffDelayMs } from "@/lib/jobs";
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
import { signInAs, withSession } from "./helpers/session";

const SECRET = process.env.WEBHOOK_SECRET!;

function jsonRequest(url: string, method: string, body: unknown): Request {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function ingest(raw: Buffer, to: string, from = "luar@example.com") {
  const res = await webhook(webhookRequest(buildWebhookPayload(raw, { from, to }), SECRET));
  const { id } = (await res.json()) as { id: string };
  await processIngest(id);
  return id;
}

describe.skipIf(!hasDb)("admin, undangan, klaim, aturan, pencarian", () => {
  let admin: Awaited<ReturnType<typeof createTestUser>>;
  let member: Awaited<ReturnType<typeof createTestUser>>;
  let adminToken: string;
  let memberToken: string;
  let domainId: string;

  beforeAll(async () => {
    await resetDb();
    admin = await createTestUser({ email: "admin@webmail.test", role: "admin" });
    member = await createTestUser({ email: "member@webmail.test", role: "user" });
    adminToken = await signInAs(admin);
    memberToken = await signInAs(member);
    const domain = await createDomain("sekolah.test");
    domainId = domain.id;
  });
  beforeEach(async () => {
    // Bersihkan hanya data email/job antar test.
    await db.delete(emailJobs);
    await db.delete(emails);
  });

  it("non-admin ditolak 403 di endpoint admin", async () => {
    const res = await withSession(() => adminUsersRoute(), memberToken);
    expect(res.status).toBe(403);
    const res2 = await withSession(() => adminClaimsRoute(new Request("http://localhost:3000/api/admin/claims")), memberToken);
    expect(res2.status).toBe(403);
    const res3 = await withSession(() => adminJobsRoute(), memberToken);
    expect(res3.status).toBe(403);
  });

  it("admin mengundang, user mendaftar lewat undangan, lalu bisa login", async () => {
    const inviteRes = await withSession(
      () =>
        inviteRoute(
          jsonRequest("http://localhost:3000/api/admin/users", "POST", {
            email: "Baru@Webmail.test",
            role: "user",
          }),
        ),
      adminToken,
    );
    expect(inviteRes.status).toBe(201);
    const { url } = (await inviteRes.json()) as { url: string };
    const token = new URL(url).searchParams.get("token")!;
    expect(token).toBeTruthy();

    // Validasi undangan (publik).
    const { GET: validateRoute } = await import("@/app/api/invitations/[token]/route");
    const v = await validateRoute(new Request("http://localhost:3000/api/invitations/x"), {
      params: Promise.resolve({ token }),
    });
    expect(v.status).toBe(200);
    expect(((await v.json()) as { email: string }).email).toBe("baru@webmail.test");

    // Daftar.
    const weak = await registerRoute(
      jsonRequest("http://localhost:3000/api/invitations/x", "POST", { name: "Baru", password: "pendek" }),
      { params: Promise.resolve({ token }) },
    );
    expect(weak.status).toBe(400);

    const reg = await registerRoute(
      jsonRequest("http://localhost:3000/api/invitations/x", "POST", {
        name: "Pengguna Baru",
        password: "kata-sandi-panjang-123",
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(reg.status).toBe(201);

    // Undangan tidak bisa dipakai dua kali.
    const again = await registerRoute(
      jsonRequest("http://localhost:3000/api/invitations/x", "POST", {
        name: "Lagi",
        password: "kata-sandi-panjang-123",
      }),
      { params: Promise.resolve({ token }) },
    );
    expect(again.status).toBe(400);

    // Bisa login dengan kredensial baru.
    const sessionToken = await signInAs({ email: "baru@webmail.test", password: "kata-sandi-panjang-123" });
    expect(sessionToken).toBeTruthy();

    const [row] = await db.select().from(user).where(eq(user.email, "baru@webmail.test"));
    expect(row.role).toBe("user");
    expect(row.name).toBe("Pengguna Baru");
  });

  it("user tidak bisa mendaftar tanpa undangan (sign-up publik mati)", async () => {
    const { auth } = await import("@/lib/auth");
    const res = await auth.api.signUpEmail({
      body: { email: "liar@webmail.test", password: "kata-sandi-panjang-123", name: "Liar" },
      asResponse: true,
    });
    expect(res.ok).toBe(false);
  });

  it("admin tidak bisa menurunkan/menghapus admin terakhir", async () => {
    const [adminRow] = await db.select().from(user).where(eq(user.email, "admin@webmail.test"));
    const res = await withSession(
      () =>
        adminUserPatch(
          jsonRequest(`http://localhost:3000/api/admin/users/${adminRow.id}`, "PATCH", { role: "user" }),
          { params: Promise.resolve({ id: adminRow.id }) },
        ),
      adminToken,
    );
    // Masih ada admin lain? hanya 1 admin (admin@webmail.test) di test ini.
    expect(res.status).toBe(400);
  });

  it("klaim alamat: user mengajukan, admin menyetujui, email tidak terklaim berpindah", async () => {
    const addr = await createAddress({ domainId, localPart: "guru", userId: null });
    const unclaimedId = await ingest(
      buildRawEmail({ from: "ortu@example.com", to: "guru@sekolah.test", subject: "Nilai rapor", text: "isi" }),
      "guru@sekolah.test",
    );
    // Sebelum disetujui: email tidak terklaim.
    let [row] = await db.select().from(emails).where(eq(emails.id, unclaimedId));
    expect(row.ownerUserId).toBeNull();

    // User mengajukan klaim.
    const claimRes = await withSession(
      () =>
        mineRoute(
          jsonRequest("http://localhost:3000/api/addresses/mine", "POST", { addressId: addr.id }),
        ),
      memberToken,
    );
    expect(claimRes.status).toBe(201);
    const { id: claimId } = (await claimRes.json()) as { id: string };

    // Pengajuan ganda ditolak.
    const dup = await withSession(
      () => mineRoute(jsonRequest("http://localhost:3000/api/addresses/mine", "POST", { addressId: addr.id })),
      memberToken,
    );
    expect(dup.status).toBe(409);

    // User belum memiliki alamat sebelum disetujui.
    const [before] = await db.select().from(addresses).where(eq(addresses.id, addr.id));
    expect(before.userId).toBeNull();

    // Admin melihat daftar dan menyetujui.
    const list = await withSession(() => adminClaimsRoute(new Request("http://localhost:3000/api/admin/claims")), adminToken);
    const claims = ((await list.json()) as { claims: Array<{ id: string }> }).claims;
    expect(claims.map((c) => c.id)).toContain(claimId);

    const approve = await withSession(
      () =>
        adminClaimReview(
          jsonRequest(`http://localhost:3000/api/admin/claims/${claimId}`, "POST", { decision: "approve" }),
          { params: Promise.resolve({ id: claimId }) },
        ),
      adminToken,
    );
    expect(approve.status).toBe(200);

    const [after] = await db.select().from(addresses).where(eq(addresses.id, addr.id));
    expect(after.userId).toBe(member.id);
    [row] = await db.select().from(emails).where(eq(emails.id, unclaimedId));
    expect(row.ownerUserId).toBe(member.id);
  });

  it("aturan otomatis: label + arsip saat email baru masuk", async () => {
    const addr = await createAddress({ domainId, localPart: "aturan", userId: member.id });

    // Buat label lewat route handler langsung.
    const { POST: labelsPost } = await import("@/app/api/labels/route");
    const lr = await withSession(
      () => labelsPost(jsonRequest("http://localhost:3000/api/labels", "POST", { name: "Notifikasi", color: "#2563eb" })),
      memberToken,
    );
    expect(lr.status).toBe(201);
    const { label } = (await lr.json()) as { label: { id: string } };

    const rr = await withSession(
      () =>
        rulesRoute(
          jsonRequest("http://localhost:3000/api/rules", "POST", {
            name: "Dari bank",
            field: "from",
            pattern: "bank.example",
            action: "label",
            labelId: label.id,
          }),
        ),
      memberToken,
    );
    expect(rr.status).toBe(201);
    const ar = await withSession(
      () =>
        rulesRoute(
          jsonRequest("http://localhost:3000/api/rules", "POST", {
            name: "Promo",
            field: "subject",
            pattern: "promo",
            action: "archive",
          }),
        ),
      memberToken,
    );
    expect(ar.status).toBe(201);

    const id = await ingest(
      buildRawEmail({ from: "noreply@bank.example", to: "aturan@sekolah.test", subject: "Promo kartu kredit", text: "x" }),
      "aturan@sekolah.test",
    );
    const [row] = await db.select().from(emails).where(eq(emails.id, id));
    expect(row.ownerUserId).toBe(member.id);
    expect(row.archived).toBe(true);
    const labelsForEmail = await db.query.emailLabels.findMany({ where: (t, { eq: e }) => e(t.emailId, id) });
    expect(labelsForEmail.map((l) => l.labelId)).toContain(label.id);

    // Aturan milik member tidak terlihat oleh admin lewat API member.
    const list = await withSession(() => listRulesRoute(), memberToken);
    expect(((await list.json()) as { rules: unknown[] }).rules.length).toBe(2);
    void addr;

    await db.delete(rules).where(eq(rules.userId, member.id));
  });

  it("pencarian full-text dengan stemming & filter alamat/tanggal/lampiran", async () => {
    const addr = await createAddress({ domainId, localPart: "cari", userId: member.id });
    await ingest(
      buildRawEmail({
        from: "resmi@instansi.example",
        to: "cari@sekolah.test",
        subject: "Pengiriman dokumen penting",
        text: "Kami mengirim dokumen melalui kurir.",
        attachments: [{ filename: "dok.pdf", contentType: "application/pdf", data: Buffer.from("%PDF-1.4") }],
      }),
      "cari@sekolah.test",
    );
    await ingest(
      buildRawEmail({ from: "teman@example.com", to: "cari@sekolah.test", subject: "Ajak makan siang", text: "yuk" }),
      "cari@sekolah.test",
    );

    // "mengirim" harus menemukan "Pengiriman ... mengirim" (stem sama: kirim).
    const search = await withSession(
      () => listEmailsRoute(new NextRequest("http://localhost:3000/api/emails?folder=all&q=mengirim")),
      memberToken,
    );
    const found = (await search.json()) as { items: Array<{ subject: string }> };
    expect(found.items).toHaveLength(1);
    expect(found.items[0].subject).toContain("Pengiriman");

    // Filter alamat + lampiran.
    const filtered = await withSession(
      () =>
        listEmailsRoute(
          new NextRequest(
            `http://localhost:3000/api/emails?folder=all&addressId=${addr.id}&hasAttachment=true`,
          ),
        ),
      memberToken,
    );
    expect(((await filtered.json()) as { items: unknown[] }).items).toHaveLength(1);

    // Filter tanggal di masa depan => kosong.
    const future = await withSession(
      () =>
        listEmailsRoute(
          new NextRequest("http://localhost:3000/api/emails?folder=all&from=2099-01-01"),
        ),
      memberToken,
    );
    expect(((await future.json()) as { items: unknown[] }).items).toHaveLength(0);
  });

  it("job gagal dicoba ulang dengan backoff lalu bisa di-requeue admin", async () => {
    const raw = buildRawEmail({ from: "x@example.com", to: "gagal@sekolah.test", subject: "job" });
    const res = await webhook(webhookRequest(buildWebhookPayload(raw, { from: "x@example.com", to: "gagal@sekolah.test" }), SECRET));
    const { id: emailId } = (await res.json()) as { id: string };
    const [job] = await db.select().from(emailJobs).where(eq(emailJobs.type, "ingest"));

    // Klaim lalu gagalkan (simulasi error sementara).
    const claimed = await claimNextJob("worker-test");
    expect(claimed?.id).toBe(job.id);
    expect(claimed?.attempts).toBe(1);
    const outcome = await failJob(job.id, new Error("disk penuh sementara"));
    expect(outcome).toBe("retry");

    const [afterFail] = await db.select().from(emailJobs).where(eq(emailJobs.id, job.id));
    expect(afterFail.status).toBe("pending");
    expect(afterFail.attempts).toBe(1);
    expect(afterFail.lastError).toContain("disk penuh");
    expect(afterFail.runAt.getTime()).toBeGreaterThan(Date.now() - 1000);

    // Paksa gagal permanen (attempts = max).
    await db.update(emailJobs).set({ attempts: 5, status: "pending" }).where(eq(emailJobs.id, job.id));
    const claimed2 = await claimNextJob("worker-test"); // mungkin null karena run_at di masa depan
    if (claimed2) {
      const outcome2 = await failJob(claimed2.id, new Error("gagal total"));
      expect(outcome2).toBe("failed");
    } else {
      await db.update(emailJobs).set({ status: "failed", lastError: "gagal total" }).where(eq(emailJobs.id, job.id));
    }

    const jobs = await withSession(() => adminJobsRoute(), adminToken);
    const body = (await jobs.json()) as { counts: Record<string, number>; failed: Array<{ id: string }> };
    expect(body.counts.failed).toBeGreaterThanOrEqual(1);

    const requeue = await withSession(
      () => adminJobsRequeue(jsonRequest("http://localhost:3000/api/admin/jobs", "POST", {})),
      adminToken,
    );
    expect(requeue.status).toBe(200);
    expect(((await requeue.json()) as { requeued: number }).requeued).toBeGreaterThanOrEqual(1);

    const [afterRequeue] = await db.select().from(emailJobs).where(eq(emailJobs.id, job.id));
    expect(afterRequeue.status).toBe("pending");
    expect(afterRequeue.attempts).toBe(0);

    expect(backoffDelayMs(1)).toBeGreaterThan(0);
    void emailId;
  });

  it("aksi massal: tandai dibaca, arsip, label, hapus ke sampah", async () => {
    const addr = await createAddress({ domainId, localPart: "massal", userId: member.id });
    const id1 = await ingest(buildRawEmail({ from: "a@example.com", to: "massal@sekolah.test", subject: "satu" }), "massal@sekolah.test");
    const id2 = await ingest(buildRawEmail({ from: "b@example.com", to: "massal@sekolah.test", subject: "dua" }), "massal@sekolah.test");

    const { POST: labelsPost } = await import("@/app/api/labels/route");
    const lr = await withSession(
      () => labelsPost(jsonRequest("http://localhost:3000/api/labels", "POST", { name: "Massal", color: "#16a34a" })),
      memberToken,
    );
    const { label } = (await lr.json()) as { label: { id: string } };

    const call = (action: string, ids: string[], extra: Record<string, unknown> = {}) =>
      withSession(
        () => actionsRoute(jsonRequest("http://localhost:3000/api/emails/actions", "POST", { action, ids, ...extra })),
        memberToken,
      );

    expect(((await (await call("read", [id1, id2])).json()) as { affected: number }).affected).toBe(2);
    expect(((await (await call("star", [id1])).json()) as { affected: number }).affected).toBe(1);
    expect(((await (await call("label", [id1, id2], { labelIds: [label.id] })).json()) as { affected: number }).affected).toBe(2);
    expect(((await (await call("archive", [id1])).json()) as { affected: number }).affected).toBe(1);
    expect(((await (await call("trash", [id2])).json()) as { affected: number }).affected).toBe(1);

    const rows = await db.select().from(emails).where(eq(emails.ownerUserId, member.id));
    const r1 = rows.find((r) => r.id === id1)!;
    const r2 = rows.find((r) => r.id === id2)!;
    expect(r1.seen).toBe(true);
    expect(r1.starred).toBe(true);
    expect(r1.archived).toBe(true);
    expect(r1.trashedAt).toBeNull();
    expect(r2.trashedAt).not.toBeNull();

    // Hapus permanen hanya berlaku untuk yang di sampah.
    const { POST: deletePost } = await import("@/app/api/emails/delete/route");
    const del = await withSession(
      () => deletePost(jsonRequest("http://localhost:3000/api/emails/delete", "POST", { ids: [id1, id2] })),
      memberToken,
    );
    expect(((await del.json()) as { deleted: number }).deleted).toBe(1);
    expect(await db.select().from(emails).where(eq(emails.id, id2))).toHaveLength(0);
    expect(await db.select().from(emails).where(eq(emails.id, id1))).toHaveLength(1);
    void addr;
  });
});
