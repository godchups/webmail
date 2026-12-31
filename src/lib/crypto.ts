import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** Bandingkan string dalam waktu konstan. Panjang berbeda selalu 0. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a, "utf8").digest();
  const hb = createHash("sha256").update(b, "utf8").digest();
  return timingSafeEqual(ha, hb);
}

export function sha256Hex(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * Kunci idempotensi: hash isi mentah + alamat penerima envelope.
 * \0 sebagai pemisah agar ("ab","c") dan ("a","bc") tidak bentrok.
 */
export function computeDedupeHash(raw: Buffer, envelopeTo: string): string {
  const to = envelopeTo.trim().toLowerCase();
  const input = Buffer.concat([raw, Buffer.from("\0" + to, "utf8")]);
  return sha256Hex(input);
}

export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}
