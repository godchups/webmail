import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";

import { db } from "@/db/client";
import * as schema from "@/db/schema";
import { getClientIp } from "@/lib/request";
import { enforceRateLimit, RateLimitError } from "@/lib/rate-limit";

function buildAuth() {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret) throw new Error("BETTER_AUTH_SECRET belum diatur");
  const baseURL = process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

  return betterAuth({
    appName: "Webmail",
    baseURL,
    secret,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Pendaftaran publik dimatikan; user hanya dibuat admin lewat undangan
      // (better-auth tidak boleh membuat akun dari UI sign-up).
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "user",
          input: false,
        },
        storageQuotaBytes: {
          type: "number",
          required: false,
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: false },
    },
    advanced: {
      database: { generateId: () => crypto.randomUUID() },
      useSecureCookies: process.env.NODE_ENV === "production",
    },
    rateLimit: {
      enabled: false, // ditangani rate limiter kita sendiri (lihat proxy)
    },
    trustedOrigins: [baseURL, process.env.TRUSTED_ORIGIN ?? ""].filter(Boolean),
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Batasi percobaan login per IP + per email.
        if (ctx.path === "/sign-in/email") {
          const body = (ctx.body ?? {}) as { email?: string };
          const ip = getClientIp(ctx.headers ?? new Headers());
          const email = (body.email ?? "").toLowerCase().slice(0, 320);
          try {
            await enforceRateLimit(`login:ip:${ip}`, 10, 60_000);
            if (email) await enforceRateLimit(`login:email:${email}`, 5, 60_000);
          } catch (err) {
            if (err instanceof RateLimitError) {
              throw new APIError("TOO_MANY_REQUESTS", {
                message:
                  "Terlalu banyak percobaan masuk. Coba lagi dalam beberapa menit.",
              });
            }
            throw err;
          }
        }
      }),
    },
    plugins: [nextCookies()],
  });
}

export type Auth = ReturnType<typeof buildAuth>;

const globalForAuth = globalThis as unknown as {
  webmailAuth?: Auth;
};

/** Inisialisasi lazy agar `next build` tidak membutuhkan secret runtime. */
export function getAuth(): Auth {
  if (!globalForAuth.webmailAuth) {
    globalForAuth.webmailAuth = buildAuth();
  }
  return globalForAuth.webmailAuth;
}

export const auth: Auth = new Proxy({} as Auth, {
  get(_target, prop) {
    const instance = getAuth() as unknown as Record<PropertyKey, unknown>;
    const value = instance[prop];
    return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(instance) : value;
  },
});
