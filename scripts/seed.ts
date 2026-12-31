import "dotenv/config";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";

import { account, addresses, db, domains, sqlClient, user } from "@/db/client";
import { recordAudit } from "@/lib/audit";
import { normalizeDomain } from "@/lib/address";
import { getSettings } from "@/lib/settings";

/**
 * Seed admin pertama (idempoten).
 * Env: SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD (min 10 karakter),
 *      SEED_ADMIN_NAME (opsional), SEED_DOMAIN & SEED_ADDRESS (opsional).
 */
async function main() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD;
  const name = process.env.SEED_ADMIN_NAME?.trim() || "Administrator";

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("SEED_ADMIN_EMAIL tidak valid");
  }
  if (!password || password.length < 10 || password.length > 128) {
    throw new Error("SEED_ADMIN_PASSWORD wajib diisi, minimal 10 karakter");
  }

  const existing = await db.select({ id: user.id, role: user.role }).from(user).where(eq(user.email, email)).limit(1);
  if (existing[0]) {
    console.log(`Admin/akun ${email} sudah ada (peran: ${existing[0].role}); seed dilewati.`);
    return;
  }

  const settings = await getSettings();
  const userId = randomUUID();
  const hashed = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.insert(user).values({
      id: userId,
      name,
      email,
      emailVerified: true,
      role: "admin",
      storageQuotaBytes: settings.defaultQuotaBytes,
    });
    await tx.insert(account).values({
      id: randomUUID(),
      accountId: userId,
      providerId: "credential",
      userId,
      password: hashed,
    });
  });
  await recordAudit({
    actor: null,
    action: "user.create",
    targetType: "user",
    targetId: userId,
    meta: { email, role: "admin", via: "seed" },
  });
  console.log(`Admin dibuat: ${email}`);

  const domainEnv = process.env.SEED_DOMAIN?.trim();
  const localPart = process.env.SEED_ADDRESS?.trim().toLowerCase();
  if (domainEnv) {
    const domainName = normalizeDomain(domainEnv);
    if (!domainName) throw new Error("SEED_DOMAIN tidak valid");
    const [dom] = await db
      .insert(domains)
      .values({ name: domainName })
      .onConflictDoNothing({ target: domains.name })
      .returning();
    const domainRow =
      dom ?? (await db.select().from(domains).where(eq(domains.name, domainName)).limit(1))[0];
    console.log(`Domain siap: ${domainName}`);
    if (localPart && domainRow) {
      const inserted = await db
        .insert(addresses)
        .values({ domainId: domainRow.id, localPart, userId, displayName: name })
        .onConflictDoNothing({ target: [addresses.domainId, addresses.localPart] })
        .returning();
      console.log(
        inserted[0]
          ? `Alamat dibuat: ${localPart}@${domainName}`
          : `Alamat ${localPart}@${domainName} sudah ada; dilewati.`,
      );
    }
  }
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end({ timeout: 5 }).catch(() => undefined);
  });
