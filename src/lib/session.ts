import { eq } from "drizzle-orm";

import { db, user } from "@/db/client";
import { auth } from "@/lib/auth";
import { getRequestHeaders } from "@/lib/request-headers";

export type SessionUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
  storageQuotaBytes: number;
};

export class UnauthorizedError extends Error {
  status = 401 as const;
  constructor() {
    super("Tidak terautentikasi");
    this.name = "UnauthorizedError";
  }
}

export class ForbiddenError extends Error {
  status = 403 as const;
  constructor() {
    super("Akses ditolak");
    this.name = "ForbiddenError";
  }
}

/**
 * Ambil user dari sesi DB. Role SELALU dibaca dari database (bukan dari input
 * klien), sehingga perubahan role langsung berlaku di request berikutnya.
 */
export async function getSessionUser(): Promise<SessionUser | null> {
  const session = await auth.api.getSession({ headers: await getRequestHeaders() });
  if (!session?.user) return null;
  const row = await db.query.user.findFirst({
    where: eq(user.id, session.user.id),
    columns: {
      id: true,
      name: true,
      email: true,
      role: true,
      storageQuotaBytes: true,
    },
  });
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    storageQuotaBytes: row.storageQuotaBytes,
  };
}

export async function requireUser(): Promise<SessionUser> {
  const u = await getSessionUser();
  if (!u) throw new UnauthorizedError();
  return u;
}

export async function requireAdmin(): Promise<SessionUser> {
  const u = await requireUser();
  if (u.role !== "admin") throw new ForbiddenError();
  return u;
}
