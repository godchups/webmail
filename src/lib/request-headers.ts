import { headers } from "next/headers";

/**
 * Header request saat ini. Dipisah di modul sendiri supaya mudah diganti di
 * test integrasi (route handler dipanggil langsung tanpa server Next.js).
 */
export async function getRequestHeaders(): Promise<Headers> {
  return headers();
}
