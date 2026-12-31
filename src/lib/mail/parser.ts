import PostalMime from "postal-mime";

import {
  extractEmailFromHeader,
  normalizeMessageId,
  normalizeSubject,
  parseAddress,
} from "@/lib/address";
import { parseAuthenticationResults, type EmailAuthResults } from "@/lib/mail/auth-results";

export interface ParsedAttachment {
  partIndex: number;
  filename: string;
  contentType: string;
  contentId: string | null;
  isInline: boolean;
  data: Uint8Array;
}

export interface ParsedEmail {
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  subject: string;
  subjectNorm: string;
  fromName: string;
  fromAddr: string;
  toAddrs: string[];
  ccAddrs: string[];
  replyTo: string | null;
  textBody: string;
  htmlBody: string | null;
  headers: Array<[string, string]>;
  attachments: ParsedAttachment[];
  auth: EmailAuthResults;
}

const MAX_TEXT_CHARS = 2_000_000;

function cleanFilename(name: string | undefined | null, fallback: string): string {
  if (!name) return fallback;
  // Jangan percaya nama file: buang path, kontrol karakter, dan batasi panjang.
  const base = name.split(/[\\/]/).pop() ?? fallback;
  const cleaned = base
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_")
    .trim()
    .slice(0, 200);
  return cleaned || fallback;
}

function truncate(text: string): string {
  return text.length > MAX_TEXT_CHARS ? text.slice(0, MAX_TEXT_CHARS) : text;
}

function parseHeadersList(raw: string | undefined): string[] {
  if (!raw) return [];
  // References berisi banyak Message-ID dipisah spasi/newline atau koma.
  return raw.split(/[\s,]+/).filter(Boolean);
}

export async function parseRawEmail(raw: Uint8Array): Promise<ParsedEmail> {
  const parser = new PostalMime();
  const email = await parser.parse(raw);

  const headers: Array<[string, string]> = [...email.headers].map((h) => [
    h.key,
    h.value,
  ]);

  const headerGet = (name: string): string | undefined =>
    headers.find(([k]) => k.toLowerCase() === name)?.[1];

  const fromHeader = email.from;
  const parsedFrom = fromHeader?.address ? parseAddress(fromHeader.address) : null;
  const fromAddr = parsedFrom?.address ?? "";
  const fromName = (fromHeader?.name ?? "").trim();

  const toAddrs = (email.to ?? [])
    .map((a) => (a.address ? parseAddress(a.address)?.address ?? null : null))
    .filter((x): x is string => Boolean(x));
  const ccAddrs = (email.cc ?? [])
    .map((a) => (a.address ? parseAddress(a.address)?.address ?? null : null))
    .filter((x): x is string => Boolean(x));

  const references = parseHeadersList(headerGet("references"))
    .map(normalizeMessageId)
    .filter((x): x is string => Boolean(x));

  const inReplyTo =
    normalizeMessageId(headerGet("in-reply-to")) ??
    (references.length ? references[references.length - 1] : null);

  const subject = (email.subject ?? "").trim();

  const htmlBody = email.html ? truncate(String(email.html)) : null;
  const textBody = email.text
    ? truncate(String(email.text)).trimEnd()
    : htmlBody
      ? truncate(htmlToTextFallback(htmlBody))
      : "";

  const attachments: ParsedAttachment[] = [];
  (email.attachments ?? []).forEach((att, idx) => {
    const data =
      att.content instanceof Uint8Array
        ? att.content
        : new TextEncoder().encode(String(att.content ?? ""));
    if (!data.byteLength) return;
    attachments.push({
      partIndex: idx,
      filename: cleanFilename(att.filename, `lampiran-${idx + 1}`),
      contentType: (att.mimeType || "application/octet-stream").toLowerCase(),
      contentId: att.contentId ? att.contentId.replace(/^<|>$/g, "") : null,
      isInline: att.disposition === "inline",
      data,
    });
  });

  const auth = parseAuthenticationResults(headers);

  const replyTo = extractEmailFromHeader(headerGet("reply-to") ?? "");

  return {
    messageId: normalizeMessageId(headerGet("message-id")),
    inReplyTo,
    references,
    subject,
    subjectNorm: normalizeSubject(subject),
    fromName,
    fromAddr,
    toAddrs,
    ccAddrs,
    replyTo,
    textBody,
    htmlBody,
    headers,
    attachments,
    auth,
  };
}

/** Fallback teks untuk email HTML-only: buang tag & decode entitas dasar. */
export function htmlToTextFallback(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Sniff tipe konten dari magic bytes. Dipakai sebagai pengaman untuk tipe yang
 * dipaksakan (mis. HTML yang disamarkan sebagai gambar); isi selalu dikirim
 * sebagai download sehingga sniffing hanya untuk membatasi tipe yang disajikan.
 */
export function sniffContentType(data: Uint8Array): string | null {
  const b = data;
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return "image/gif";
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  )
    return "image/webp";
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)
    return "application/pdf";
  return null;
}

export function buildSnippet(text: string, max = 240): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}…` : flat;
}
