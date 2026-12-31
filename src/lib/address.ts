/**
 * Utilitas alamat email. Semua alamat disimpan lowercase.
 * Dukungan plus addressing: `nama+tag@domain` dimiliki oleh `nama@domain`.
 */

const LOCAL_PART_RE = /^[a-z0-9._+-]{1,64}$/i;
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export interface ParsedAddress {
  /** Alamat lengkap lowercase, mis. nama+tag@domain.com */
  address: string;
  localPart: string;
  /** Bagian sebelum "+" (termasuk nama jika ada). */
  baseLocalPart: string;
  /** Tag plus addressing, null bila tidak ada. */
  tag: string | null;
  domain: string;
}

/** Parse alamat polos (bukan "Nama <a@b>"). Kembalikan null bila tidak valid. */
export function parseAddress(input: string): ParsedAddress | null {
  const trimmed = input.trim().toLowerCase();
  if (trimmed.length > 320) return null;
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const localPart = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  if (!LOCAL_PART_RE.test(localPart)) return null;
  if (!DOMAIN_RE.test(domain)) return null;
  const plus = localPart.indexOf("+");
  const baseLocalPart = plus === -1 ? localPart : localPart.slice(0, plus);
  if (!baseLocalPart) return null;
  const tag = plus === -1 ? null : localPart.slice(plus + 1);
  return {
    address: `${localPart}@${domain}`,
    localPart,
    baseLocalPart,
    tag,
    domain,
  };
}

/** Ambil alamat dari header seperti `"Nama" <a@b.com>`; null bila tidak ada. */
export function extractEmailFromHeader(header: string): string | null {
  const angle = header.match(/<([^<>]+)>/);
  const candidate = (angle ? angle[1] : header).trim();
  const parsed = parseAddress(candidate);
  return parsed ? parsed.address : null;
}

const DINAS_NON_ADMIN = new Set(["info", "no-reply", "noreply", "postmaster", "abuse"]);

export function isReservedLocalPart(localPart: string): boolean {
  return DINAS_NON_ADMIN.has(localPart.toLowerCase()) || localPart.startsWith("_");
}

export function normalizeDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/\.$/, "");
  return DOMAIN_RE.test(d) ? d : null;
}

/**
 * Normalisasi subjek untuk pengelompokan thread: buang prefiks Re:/Fwd:/Balas:
 * berulang dan spasi berlebih.
 */
export function normalizeSubject(subject: string): string {
  let s = subject.trim();
  const prefix = /^\s*(re|fw|fwd|aw|sv|balas|balasan)\s*(\[\d+\])?\s*:\s*/i;
  let changed = true;
  while (changed) {
    changed = false;
    const next = s.replace(prefix, "");
    if (next !== s) {
      s = next;
      changed = true;
    }
  }
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** Pecah daftar alamat di header (dipisah koma, hormati tanda kutip). */
export function splitAddressList(value: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let inQuote = false;
  let current = "";
  for (const ch of value) {
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote) {
      if (ch === "<" || ch === "(") depth++;
      if (ch === ">" || ch === ")") depth = Math.max(0, depth - 1);
      if (ch === "," && depth === 0) {
        if (current.trim()) out.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** Pesan Message-ID tanpa kurung siku, untuk perbandingan References. */
export function normalizeMessageId(id: string | null | undefined): string | null {
  if (!id) return null;
  const trimmed = id.trim();
  const m = trimmed.match(/<([^<>]+)>/);
  const value = (m ? m[1] : trimmed).trim();
  return value ? value.toLowerCase() : null;
}
