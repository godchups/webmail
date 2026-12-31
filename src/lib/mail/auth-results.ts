import type { authResult as AuthResultEnum } from "@/db/schema";

export type AuthResult = (typeof AuthResultEnum.enumValues)[number];

export interface EmailAuthResults {
  spf: AuthResult;
  dkim: AuthResult;
  dmarc: AuthResult;
  /** Sumber header yang dipercaya, untuk ditampilkan di UI. */
  trustedSource: string | null;
}

const RESULT_VALUES: Record<string, AuthResult> = {
  pass: "pass",
  fail: "fail",
  softfail: "softfail",
  neutral: "neutral",
  none: "none",
  temperror: "temperror",
  permerror: "permerror",
};

const TRUSTED_HOST = "mx.cloudflare.net";

function mapResult(value: string | undefined): AuthResult {
  if (!value) return "unknown";
  return RESULT_VALUES[value.toLowerCase()] ?? "unknown";
}

/**
 * Hanya header `Authentication-Results` PERTAMA yang dibuat oleh
 * `mx.cloudflare.net` yang dipercaya. Header lain (dari pengirim, atau dari MTA
 * sebelum Cloudflare) diabaikan — itu bisa dipalsukan pengirim.
 */
export function parseAuthenticationResults(
  headers: ReadonlyArray<readonly [string, string]>,
): EmailAuthResults {
  const empty: EmailAuthResults = {
    spf: "unknown",
    dkim: "unknown",
    dmarc: "unknown",
    trustedSource: null,
  };

  const first = headers.find(
    ([name]) => name.toLowerCase() === "authentication-results",
  );
  if (!first) return empty;

  const value = first[1];
  const authservId = value.split(";")[0]?.trim().toLowerCase() ?? "";
  // authserv-id bisa berupa hostname atau "mx.cloudflare.net 1".
  const host = authservId.split(/\s+/)[0];
  if (host !== TRUSTED_HOST) return empty;

  // php=..; spf=pass smtp.mailfrom=...; dkim=pass header.d=...; dmarc=pass ...
  // Pisahkan dengan ";" level teratas; cukup ambil metode yang kita butuhkan.
  const segments = value
    .split(";")
    .slice(1)
    .map((s) => s.trim())
    .filter(Boolean);

  const results: EmailAuthResults = {
    spf: "unknown",
    dkim: "unknown",
    dmarc: "unknown",
    trustedSource: host,
  };

  for (const seg of segments) {
    const m = seg.match(/^(spf|dkim|dmarc)\s*=\s*([a-z]+)/i);
    if (!m) continue;
    const method = m[1].toLowerCase() as "spf" | "dkim" | "dmarc";
    const result = mapResult(m[2]);
    // dkim bisa muncul beberapa kali (multi-signature). Jika salah satu pass, anggap pass
    // kecuali metode lain hanya unknown.
    if (method === "dkim" && results.dkim === "pass") continue;
    results[method] = result;
  }

  return results;
}
