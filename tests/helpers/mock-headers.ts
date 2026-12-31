import { vi } from "vitest";

/**
 * Mock `getRequestHeaders` untuk test integrasi yang memanggil route handler
 * langsung (tanpa server Next.js). Import modul ini SEBELUM route handler.
 *
 * Header "saat ini" disimpan di globalThis agar bisa dipakai bersama oleh
 * factory mock (yang di-hoist) dan helper sesi.
 */
export interface RequestStore {
  current: Headers | null;
}

const g = globalThis as unknown as { __testRequestStore?: RequestStore };
g.__testRequestStore ??= { current: null };

export function getRequestStore(): RequestStore {
  return g.__testRequestStore!;
}

vi.mock("@/lib/request-headers", () => ({
  getRequestHeaders: async () => g.__testRequestStore?.current ?? new Headers(),
}));
