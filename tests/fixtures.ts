import { randomUUID } from "node:crypto";

import { hashPassword } from "better-auth/crypto";

import { account, addresses, db, domains, user } from "@/db/client";

export interface TestUser {
  id: string;
  email: string;
  password: string;
  role: "admin" | "user";
}

export async function createTestUser(opts: {
  email?: string;
  role?: "admin" | "user";
  password?: string;
  quotaBytes?: number;
} = {}): Promise<TestUser> {
  const email = opts.email ?? `user-${randomUUID()}@webmail.test`;
  const password = opts.password ?? "rahasia-panjang-123";
  const id = randomUUID();
  await db.insert(user).values({
    id,
    name: "Pengguna Uji",
    email,
    emailVerified: true,
    role: opts.role ?? "user",
    ...(opts.quotaBytes ? { storageQuotaBytes: opts.quotaBytes } : {}),
  });
  await db.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(password),
  });
  return { id, email, password, role: opts.role ?? "user" };
}

export async function createDomain(name = "domain.test") {
  const [row] = await db.insert(domains).values({ name }).returning();
  return row;
}

export async function createAddress(opts: {
  domainId: string;
  localPart: string;
  userId: string | null;
}) {
  const [row] = await db
    .insert(addresses)
    .values({ domainId: opts.domainId, localPart: opts.localPart, userId: opts.userId })
    .returning();
  return row;
}
