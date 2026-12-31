/**
 * Header-based IP extraction. Di deploy di balik reverse proxy (Cloudflare /
 * Traefik / Nginx), `X-Forwarded-For` berisi rantai; entri pertama adalah klien.
 * JANGAN percaya header ini bila app diekspos langsung ke internet tanpa proxy.
 */
export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return headers.get("cf-connecting-ip") ?? headers.get("x-real-ip") ?? "unknown";
}

export function getUserAgent(headers: Headers): string {
  return (headers.get("user-agent") ?? "").slice(0, 512);
}
