import { randomUUID } from "node:crypto";

import type { InboxNotification } from "@/lib/notify";

/**
 * Bangun pesan MIME mentah untuk test & skrip `send-test-webhook`.
 * Tidak memakai dependensi eksternal agar mudah dibaca.
 */

export interface BuildEmailOptions {
  from: string;
  fromName?: string;
  /** Alamat di header To (bisa berbeda dari envelope untuk test). */
  to?: string;
  subject: string;
  text?: string;
  html?: string;
  messageId?: string;
  inReplyTo?: string;
  references?: string[];
  attachments?: Array<{ filename: string; contentType: string; data: Buffer }>;
  /** Header Authentication-Results persis (default: dari mx.cloudflare.net). */
  authenticationResults?: string | null;
  extraHeaders?: Array<[string, string]>;
}

function b64(data: Buffer, lineLen = 76): string {
  const s = data.toString("base64");
  return s.match(new RegExp(`.{1,${lineLen}}`, "g"))?.join("\r\n") ?? "";
}

export function encodeHeaderValue(value: string): string {
  // Encode nilai non-ASCII sebagai RFC 2047 encoded-word.
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  return `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
}

export function buildRawEmail(opts: BuildEmailOptions): Buffer {
  const messageId = opts.messageId ?? `${randomUUID()}@test.webmail`;
  const boundaryMixed = `mixed_${randomUUID()}`;
  const boundaryAlt = `alt_${randomUUID()}`;

  const headers: Array<[string, string]> = [
    ["From", opts.fromName ? `"${encodeHeaderValue(opts.fromName)}" <${opts.from}>` : opts.from],
    ["To", opts.to ?? opts.from],
    ["Subject", encodeHeaderValue(opts.subject)],
    ["Date", new Date().toUTCString()],
    ["Message-ID", `<${messageId}>`],
    ["MIME-Version", "1.0"],
  ];
  if (opts.inReplyTo) headers.push(["In-Reply-To", `<${opts.inReplyTo}>`]);
  if (opts.references?.length)
    headers.push(["References", opts.references.map((r) => `<${r}>`).join(" ")]);
  if (opts.authenticationResults !== null) {
    headers.push([
      "Authentication-Results",
      opts.authenticationResults ??
        "mx.cloudflare.net; spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com",
    ]);
  }
  for (const [k, v] of opts.extraHeaders ?? []) headers.push([k, v]);

  const attachments = opts.attachments ?? [];
  headers.push([
    "Content-Type",
    attachments.length
      ? `multipart/mixed; boundary="${boundaryMixed}"`
      : `multipart/alternative; boundary="${boundaryAlt}"`,
  ]);

  const altPart = [
    `--${boundaryAlt}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    b64(Buffer.from(opts.text ?? "", "utf8")),
  ];
  if (opts.html !== undefined) {
    altPart.push(
      `--${boundaryAlt}`,
      "Content-Type: text/html; charset=utf-8",
      "Content-Transfer-Encoding: base64",
      "",
      b64(Buffer.from(opts.html, "utf8")),
    );
  }
  altPart.push(`--${boundaryAlt}--`, "");

  const altBody = altPart.join("\r\n");

  let body: string;
  if (!attachments.length) {
    body = altBody;
  } else {
    const parts = [
      `--${boundaryMixed}`,
      `Content-Type: multipart/alternative; boundary="${boundaryAlt}"`,
      "",
      altBody,
    ];
    for (const a of attachments) {
      parts.push(
        `--${boundaryMixed}`,
        `Content-Type: ${a.contentType}; name="${a.filename}"`,
        `Content-Disposition: attachment; filename="${a.filename}"`,
        "Content-Transfer-Encoding: base64",
        "",
        b64(a.data),
        "",
      );
    }
    parts.push(`--${boundaryMixed}--`, "");
    body = parts.join("\r\n");
  }

  const headerBlock = headers.map(([k, v]) => `${k}: ${v}`).join("\r\n");
  return Buffer.from(`${headerBlock}\r\n\r\n${body}`, "utf8");
}

export interface WebhookPayload {
  envelope: { from: string; to: string };
  rawSize: number;
  receivedAt: string;
  headers: Array<[string, string]>;
  rawBase64: string;
}

export function buildWebhookPayload(
  raw: Buffer,
  envelope: { from: string; to: string },
  receivedAt = new Date(),
): WebhookPayload {
  return {
    envelope,
    rawSize: raw.byteLength,
    receivedAt: receivedAt.toISOString(),
    headers: [
      ["Subject", "test"],
      ["Content-Type", "multipart/mixed"],
    ],
    rawBase64: raw.toString("base64"),
  };
}

export function webhookRequest(
  payload: WebhookPayload,
  secret: string,
  init: { ip?: string; headers?: Record<string, string> } = {},
): Request {
  return new Request("http://localhost:3000/api/webhooks/email", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${secret}`,
      "X-Forwarded-For": init.ip ?? "203.0.113.10",
      ...init.headers,
    },
    body: JSON.stringify(payload),
  });
}

export function samplePng(): Buffer {
  // PNG 1x1 transparan.
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
    "base64",
  );
}

export function samplePdf(): Buffer {
  return Buffer.from("%PDF-1.7\n% contoh lampiran untuk test\n%%EOF\n", "utf8");
}

export function serializeNotification(n: InboxNotification): InboxNotification {
  return n;
}
