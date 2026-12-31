import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";

import {
  account,
  addressClaims,
  addresses,
  db,
  domains,
  emails,
  invitations,
  user,
} from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { sha256Hex, randomToken } from "@/lib/crypto";
import { purgeEmails } from "@/lib/emails-delete";
import { resolveThreadId } from "@/lib/mail/thread";
import type { SessionUser } from "@/lib/session";
import { getSettings } from "@/lib/settings";

export class AdminError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "AdminError";
    this.status = status;
  }
}

const INVITE_TTL_MS = 7 * 86_400_000;

export const emailSchema = z.string().trim().toLowerCase().email().max(254);
export const passwordSchema = z
  .string()
  .min(10, "Kata sandi minimal 10 karakter")
  .max(128, "Kata sandi maksimal 128 karakter");

/* ------------------------------- Undangan -------------------------------- */

export async function inviteUser(
  actor: SessionUser,
  input: { email: string; role: "admin" | "user" },
): Promise<{ id: string; url: string; expiresAt: string }> {
  const email = emailSchema.parse(input.email);
  const existing = await db.select({ id: user.id }).from(user).where(eq(user.email, email)).limit(1);
  if (existing[0]) throw new AdminError("Email sudah terdaftar");

  const pending = await db
    .select({ id: invitations.id })
    .from(invitations)
    .where(and(eq(invitations.email, email), isNull(invitations.usedAt)))
    .limit(1);
  if (pending[0]) throw new AdminError("Masih ada undangan aktif untuk email ini");

  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  const [row] = await db
    .insert(invitations)
    .values({
      email,
      role: input.role,
      tokenHash: sha256Hex(token),
      expiresAt,
      createdBy: actor.id,
    })
    .returning({ id: invitations.id });

  const baseUrl = (process.env.BETTER_AUTH_URL ?? "http://localhost:3000").replace(/\/$/, "");
  await recordAudit({
    actor,
    action: "user.invite",
    targetType: "invitation",
    targetId: row.id,
    meta: { email, role: input.role },
  });

  return {
    id: row.id,
    url: `${baseUrl}/register?token=${encodeURIComponent(token)}`,
    expiresAt: expiresAt.toISOString(),
  };
}

export async function listInvitations() {
  const rows = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      usedAt: invitations.usedAt,
      createdAt: invitations.createdAt,
    })
    .from(invitations)
    .orderBy(sql`${invitations.createdAt} desc`)
    .limit(50);
  return rows.map((r) => ({
    ...r,
    expired: r.expiresAt.getTime() < Date.now(),
    expiresAt: r.expiresAt.toISOString(),
    usedAt: r.usedAt ? r.usedAt.toISOString() : null,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function validateInvitation(token: string) {
  if (!token || token.length > 256) return null;
  const hash = sha256Hex(token);
  const rows = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      role: invitations.role,
      expiresAt: invitations.expiresAt,
      usedAt: invitations.usedAt,
    })
    .from(invitations)
    .where(eq(invitations.tokenHash, hash))
    .limit(1);
  const inv = rows[0];
  if (!inv || inv.usedAt || inv.expiresAt.getTime() < Date.now()) return null;
  return { id: inv.id, email: inv.email, role: inv.role };
}

/**
 * Daftar memakai undangan. Tidak lewat endpoint sign-up Better Auth (yang
 * dimatikan); akun + kredensial dibuat langsung dengan hash Password yang sama.
 */
export async function registerWithInvitation(input: {
  token: string;
  name: string;
  password: string;
}): Promise<{ userId: string; email: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 100) throw new AdminError("Nama tidak valid");
  const password = passwordSchema.parse(input.password);

  const inv = await validateInvitation(input.token);
  if (!inv) throw new AdminError("Undangan tidak valid atau sudah kedaluwarsa", 400);

  const taken = await db.select({ id: user.id }).from(user).where(eq(user.email, inv.email)).limit(1);
  if (taken[0]) throw new AdminError("Email sudah terdaftar", 409);

  const settings = await getSettings();
  const hashed = await hashPassword(password);
  const userId = randomUUID();
  const now = new Date();

  const created = await db.transaction(async (tx) => {
    // Tandai undangan terpakai lebih dulu secara atomik untuk mencegah balapan.
    const used = await tx
      .update(invitations)
      .set({ usedAt: now })
      .where(and(eq(invitations.id, inv.id), isNull(invitations.usedAt)))
      .returning({ id: invitations.id });
    if (!used[0]) throw new AdminError("Undangan sudah dipakai", 409);

    await tx.insert(user).values({
      id: userId,
      name,
      email: inv.email,
      emailVerified: true,
      role: inv.role,
      storageQuotaBytes: settings.defaultQuotaBytes,
    });
    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: hashed,
    });
    return true;
  });

  if (!created) throw new AdminError("Gagal membuat akun", 500);
  await recordAudit({
    actor: null,
    action: "user.register",
    targetType: "user",
    targetId: userId,
    meta: { email: inv.email, role: inv.role },
  });
  return { userId, email: inv.email };
}

/** Tautan reset kata sandi tidak disediakan; admin dapat membuat ulang undangan. */

/* ------------------------------ Kelola user ------------------------------- */

export async function adminUpdateUser(
  actor: SessionUser,
  userId: string,
  patch: { role?: "admin" | "user"; storageQuotaBytes?: number; name?: string },
): Promise<void> {
  const target = await db.select().from(user).where(eq(user.id, userId)).limit(1);
  if (!target[0]) throw new AdminError("Pengguna tidak ditemukan", 404);

  const set: Partial<typeof user.$inferInsert> = { updatedAt: new Date() };
  const meta: Record<string, unknown> = {};

  if (patch.role && patch.role !== target[0].role) {
    if (target[0].role === "admin" && patch.role === "user") {
      await assertNotLastAdmin(userId);
    }
    set.role = patch.role;
    meta.role = { from: target[0].role, to: patch.role };
  }
  if (patch.storageQuotaBytes !== undefined) {
    if (!Number.isSafeInteger(patch.storageQuotaBytes) || patch.storageQuotaBytes < 0) {
      throw new AdminError("Kuota tidak valid");
    }
    set.storageQuotaBytes = patch.storageQuotaBytes;
    meta.storageQuotaBytes = patch.storageQuotaBytes;
  }
  if (patch.name !== undefined) {
    const name = patch.name.trim();
    if (!name || name.length > 100) throw new AdminError("Nama tidak valid");
    set.name = name;
  }

  await db.update(user).set(set).where(eq(user.id, userId));
  await recordAudit({
    actor,
    action: patch.role || patch.storageQuotaBytes !== undefined ? "user.update_quota" : "user.update",
    targetType: "user",
    targetId: userId,
    meta,
  });
}

async function assertNotLastAdmin(userId: string) {
  const admins = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.role, "admin"));
  if (admins.length <= 1 && admins.some((a) => a.id === userId)) {
    throw new AdminError("Tidak bisa menghapus admin terakhir");
  }
}

export async function adminDeleteUser(actor: SessionUser, userId: string): Promise<void> {
  if (actor.id === userId) throw new AdminError("Tidak bisa menghapus akun sendiri");
  const target = await db.select().from(user).where(eq(user.id, userId)).limit(1);
  if (!target[0]) throw new AdminError("Pengguna tidak ditemukan", 404);
  if (target[0].role === "admin") await assertNotLastAdmin(userId);

  // Hapus email milik user beserta file storage sebelum baris user dihapus.
  const owned = await db.select({ id: emails.id }).from(emails).where(eq(emails.ownerUserId, userId));
  if (owned.length) await purgeEmails(owned.map((o) => o.id));

  await db.update(addresses).set({ userId: null }).where(eq(addresses.userId, userId));
  await db.update(addressClaims).set({ reviewedBy: null }).where(eq(addressClaims.reviewedBy, userId));
  await db.delete(user).where(eq(user.id, userId));

  await recordAudit({
    actor,
    action: "user.delete",
    targetType: "user",
    targetId: userId,
    meta: { email: target[0].email },
  });
}

/* ---------------------------- Klaim alamat -------------------------------- */

export async function requestAddressClaim(
  actor: SessionUser,
  addressId: string,
  note?: string,
): Promise<{ id: string }> {
  const addr = await db
    .select({ id: addresses.id, userId: addresses.userId, domainId: addresses.domainId })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(and(eq(addresses.id, addressId), eq(domains.isActive, true)))
    .limit(1);
  if (!addr[0]) throw new AdminError("Alamat tidak ditemukan", 404);
  if (addr[0].userId) throw new AdminError("Alamat sudah dimiliki pengguna lain", 409);

  const inserted = await db
    .insert(addressClaims)
    .values({
      addressId,
      userId: actor.id,
      note: note?.slice(0, 500) ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: addressClaims.id });

  if (!inserted[0]) throw new AdminError("Permintaan klaim untuk alamat ini sudah menunggu", 409);

  await recordAudit({
    actor,
    action: "claim.request",
    targetType: "address",
    targetId: addressId,
  });
  return { id: inserted[0].id };
}

export async function reviewAddressClaim(
  actor: SessionUser,
  claimId: string,
  decision: "approve" | "reject",
): Promise<void> {
  const rows = await db
    .select({
      claimId: addressClaims.id,
      status: addressClaims.status,
      userId: addressClaims.userId,
      addressId: addressClaims.addressId,
    })
    .from(addressClaims)
    .where(eq(addressClaims.id, claimId))
    .limit(1);
  const claim = rows[0];
  if (!claim) throw new AdminError("Permintaan tidak ditemukan", 404);
  if (claim.status !== "pending") throw new AdminError("Permintaan sudah diproses", 409);

  await db.transaction(async (tx) => {
    await tx
      .update(addressClaims)
      .set({ status: decision === "approve" ? "approved" : "rejected", reviewedBy: actor.id, reviewedAt: new Date() })
      .where(eq(addressClaims.id, claimId));

    if (decision === "approve") {
      await tx.update(addresses).set({ userId: claim.userId }).where(eq(addresses.id, claim.addressId));
    }
  });

  if (decision === "approve") {
    // Pindahkan email tidak terklaim untuk alamat ini ke pemilik baru.
    const moved = await db
      .update(emails)
      .set({ ownerUserId: claim.userId })
      .where(and(eq(emails.addressId, claim.addressId), isNull(emails.ownerUserId)))
      .returning({
        id: emails.id,
        messageId: emails.messageId,
        inReplyTo: emails.inReplyTo,
        references: emails.references,
        receivedAt: emails.receivedAt,
      });
    for (const m of moved) {
      const threadId = await resolveThreadId({
        ownerUserId: claim.userId,
        messageId: m.messageId,
        inReplyTo: m.inReplyTo,
        references: m.references ?? [],
        subjectNorm: "",
        receivedAt: m.receivedAt,
      });
      await db.update(emails).set({ threadId }).where(eq(emails.id, m.id));
    }
  }

  await recordAudit({
    actor,
    action: decision === "approve" ? "claim.approve" : "claim.reject",
    targetType: "address_claim",
    targetId: claimId,
    meta: { addressId: claim.addressId, userId: claim.userId },
  });
}
