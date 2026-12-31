import type { NextConfig } from "next";

/**
 * CSP ketat. Tanpa 'unsafe-eval'; 'unsafe-inline' pada style diperlukan oleh
 * Tailwind dan style inline email (di iframe yang punya CSP terpisah).
 * Attachment & unduhan dilayani dengan sandbox sendiri (lihat route).
 */
const csp = [
  "default-src 'self'",
  // 'unsafe-inline' diperlukan untuk inline bootstrap Next.js. Tanpa 'unsafe-eval'.
  // Dokumen HTML email memakai CSP sendiri di dalam iframe sandbox.
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  // Remote http(s) images hanya dimuat di dalam iframe email setelah user
  // menyetujui "tampilkan gambar"; dokumen iframe punya CSP sendiri yang
  // memblokir gambar eksternal saat belum disetujui.
  "img-src 'self' data: blob: https: http:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' blob:",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "off" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=31536000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  serverExternalPackages: ["postgres", "postal-mime", "@aws-sdk/client-s3"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
      },
    },
  },
  experimental: {
    // Body webhook bisa 40 MB (JSON base64).
    serverActions: { bodySizeLimit: "2mb" },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/api/webhooks/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
