import { and, eq, isNull, sql } from "drizzle-orm";

import { addressClaims, addresses, db, domains, user } from "@/db/client";
import { AdminError } from "@/lib/admin-actions";
import { recordAudit } from "@/lib/audit";
import { isReservedLocalPart, parseAddress } from "@/lib/address";
import type { SessionUser } from "@/lib/session";

/** Administrasi alamat email: satu user bisa punya banyak alamat. */

export async function createAddress(
  actor: SessionUser,
  input: { domainId: string; localPart: string; userId?: string | null; displayName?: string | null },
) {
  const domain = await db.select().from(domains).where(eq(domains.id, input.domainId)).limit(1);
  if (!domain[0]) throw new AdminError("Domain tidak ditemukan", 404);

  const localPart = input.localPart.trim().toLowerCase();
  const parsed = parseAddress(`${localPart}@${domain[0].name}`);
  if (!parsed || parsed.localPart !== localPart) {
    throw new AdminError("Nama alamat tidak valid (huruf kecil, angka, titik, minus, garis bawah, plus)");
  }
  if (parsed.tag !== null) {
    throw new AdminError("Alamat dengan tanda plus tidak perlu didaftarkan; plus addressing otomatis mengikuti alamat dasar");
  }
  if (isReservedLocalPart(localPart)) {
    throw new AdminError("Nama alamat ini dicadangkan sistem");
  }
  if (input.userId) {
    const u = await db.select({ id: user.id }).from(user).where(eq(user.id, input.userId)).limit(1);
    if (!u[0]) throw new AdminError("Pengguna tidak ditemukan", 404);
  }

  const inserted = await db
    .insert(addresses)
    .values({
      domainId: input.domainId,
      localPart,
      userId: input.userId ?? null,
      displayName: input.displayName?.trim() || null,
    })
    .onConflictDoNothing({ target: [addresses.domainId, addresses.localPart] })
    .returning();
  if (!inserted[0]) throw new AdminError("Alamat sudah ada di domain ini", 409);

  // Setujui permintaan klaim yang menunggu untuk alamat ini bila langsung ditetapkan.
  if (input.userId) {
    await db
      .update(addressClaims)
      .set({ status: "approved", reviewedBy: actor.id, reviewedAt: new Date() })
      .where(and(eq(addressClaims.addressId, inserted[0].id), eq(addressClaims.status, "pending")));
  }

  await recordAudit({
    actor,
    action: "address.create",
    targetType: "address",
    targetId: inserted[0].id,
    meta: { address: `${localPart}@${domain[0].name}`, userId: input.userId ?? null },
  });
  return { id: inserted[0].id, address: `${localPart}@${domain[0].name}`, userId: inserted[0].userId };
}

export async function updateAddress(
  actor: SessionUser,
  addressId: string,
  patch: { userId?: string | null; displayName?: string | null },
) {
  const existing = await db
    .select({ id: addresses.id, userId: addresses.userId, localPart: addresses.localPart })
    .from(addresses)
    .where(eq(addresses.id, addressId))
    .limit(1);
  if (!existing[0]) throw new AdminError("Alamat tidak ditemukan", 404);

  const set: Partial<typeof addresses.$inferInsert> = {};
  if (patch.displayName !== undefined) set.displayName = patch.displayName?.trim() || null;

  if (patch.userId !== undefined) {
    if (patch.userId) {
      const u = await db.select({ id: user.id }).from(user).where(eq(user.id, patch.userId)).limit(1);
      if (!u[0]) throw new AdminError("Pengguna tidak ditemukan", 404);
    }
    set.userId = patch.userId;
  }

  if (Object.keys(set).length) {
    await db.update(addresses).set(set).where(eq(addresses.id, addressId));
  }

  // Perubahan pemilik: pindahkan email lama agar konsisten dengan alamat.
  if (patch.userId !== undefined && patch.userId !== existing[0].userId) {
    if (patch.userId) {
      await db
        .update(addressClaims)
        .set({ status: "approved", reviewedBy: actor.id, reviewedAt: new Date() })
        .where(and(eq(addressClaims.addressId, addressId), eq(addressClaims.status, "pending")));
    }
    await recordAudit({
      actor,
      action: patch.userId ? "address.assign" : "address.unassign",
      targetType: "address",
      targetId: addressId,
      meta: { from: existing[0].userId, to: patch.userId, localPart: existing[0].localPart },
    });
  }
  return { ok: true };
}

export async function deleteAddress(actor: SessionUser, addressId: string) {
  const [row] = await db
    .delete(addresses)
    .where(eq(addresses.id, addressId))
    .returning({ localPart: addresses.localPart });
  if (!row) throw new AdminError("Alamat tidak ditemukan", 404);
  await recordAudit({
    actor,
    action: "address.delete",
    targetType: "address",
    targetId: addressId,
    meta: { localPart: row.localPart },
  });
}

/** Alamat tersedia untuk diklaim user: domain aktif, belum punya pemilik. */
export async function listClaimableAddresses(userId: string) {
  const rows = await db
    .select({
      id: addresses.id,
      localPart: addresses.localPart,
      domainName: domains.name,
    })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(and(eq(domains.isActive, true), isNull(addresses.userId)))
    .orderBy(domains.name, addresses.localPart)
    .limit(200);

  const myPending = await db
    .select({ addressId: addressClaims.addressId })
    .from(addressClaims)
    .where(and(eq(addressClaims.userId, userId), eq(addressClaims.status, "pending")));
  const pendingSet = new Set(myPending.map((p) => p.addressId));

  return rows
    .filter((r) => !isReservedLocalPart(r.localPart))
    .map((r) => ({
      id: r.id,
      address: `${r.localPart}@${r.domainName}`,
      requested: pendingSet.has(r.id),
    }));
}

export async function listMyAddresses(userId: string) {
  const rows = await db
    .select({
      id: addresses.id,
      localPart: addresses.localPart,
      displayName: addresses.displayName,
      domainName: domains.name,
      domainActive: domains.isActive,
      emailCount: sql<number>`(select count(*) from emails e where e.address_id = ${addresses.id})::int`,
    })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(eq(addresses.userId, userId))
    .orderBy(domains.name, addresses.localPart);
  return rows.map((r) => ({
    id: r.id,
    address: `${r.localPart}@${r.domainName}`,
    displayName: r.displayName,
    domainActive: r.domainActive,
    emailCount: r.emailCount,
  }));
}

export async function listMyClaims(userId: string) {
  const rows = await db
    .select({
      id: addressClaims.id,
      status: addressClaims.status,
      createdAt: addressClaims.createdAt,
      reviewedAt: addressClaims.reviewedAt,
      localPart: addresses.localPart,
      domainName: domains.name,
    })
    .from(addressClaims)
    .innerJoin(addresses, eq(addresses.id, addressClaims.addressId))
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .where(eq(addressClaims.userId, userId))
    .orderBy(addressClaims.createdAt);
  return rows.map((r) => ({
    id: r.id,
    status: r.status,
    address: `${r.localPart}@${r.domainName}`,
    createdAt: r.createdAt.toISOString(),
    reviewedAt: r.reviewedAt ? r.reviewedAt.toISOString() : null,
  }));
}

