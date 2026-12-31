import { describe, expect, it } from "vitest";

import { parseRawEmail } from "@/lib/mail/parser";

function buildMime(parts: {
  headers: string;
  body: string;
}): Uint8Array {
  return new TextEncoder().encode(parts.headers + "\r\n\r\n" + parts.body);
}

const RANDOM_BOUNDARY = "b1_boundary";
const ALT_BOUNDARY = "b2_alt";

function multipartEmail(): Uint8Array {
  const body = [
    `--${RANDOM_BOUNDARY}`,
    "Content-Type: multipart/alternative; boundary=\"" + ALT_BOUNDARY + "\"",
    "",
    `--${ALT_BOUNDARY}`,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "Halo, ini pesan uji.",
    "Baris kedua dengan =C3=A9.",
    `--${ALT_BOUNDARY}`,
    "Content-Type: text/html; charset=utf-8",
    "",
    "<html><body><p>Halo <b>dunia</b></p><img src=\"https://tracker.example/p.png\"><script>alert(1)</script></body></html>",
    `--${ALT_BOUNDARY}--`,
    "",
    `--${RANDOM_BOUNDARY}`,
    "Content-Type: application/pdf; name=\"../../evil.pdf\"",
    "Content-Disposition: attachment; filename=\"../../evil.pdf\"",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("%PDF-1.4 fake").toString("base64"),
    "",
    `--${RANDOM_BOUNDARY}`,
    "Content-Type: image/png; name=\"logo.png\"",
    "Content-Disposition: inline; filename=\"logo.png\"",
    "Content-ID: <logo123>",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64"),
    "",
    `--${RANDOM_BOUNDARY}--`,
  ].join("\r\n");

  return buildMime({
    headers: [
      "From: \"Budi Santoso\" <budi@example.com>",
      "To: Nama <nama@domain.test>",
      "Cc: cc1@example.com, cc2@example.com",
      "Subject: =?UTF-8?Q?Tes_=E2=9C=93?=",
      "Message-ID: <msg-1@example.com>",
      "In-Reply-To: <parent@example.com>",
      "References: <root@example.com> <parent@example.com>",
      'Content-Type: multipart/mixed; boundary="' + RANDOM_BOUNDARY + '"',
      "Authentication-Results: mx.cloudflare.net; spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com",
      "Authentication-Results: evil.example; spf=fail",
    ].join("\r\n"),
    body,
  });
}

describe("parseRawEmail", () => {
  it("mengekstrak metadata, isi, dan lampiran", async () => {
    const parsed = await parseRawEmail(multipartEmail());

    expect(parsed.messageId).toBe("msg-1@example.com");
    expect(parsed.inReplyTo).toBe("parent@example.com");
    expect(parsed.references).toEqual(["root@example.com", "parent@example.com"]);
    expect(parsed.fromAddr).toBe("budi@example.com");
    expect(parsed.fromName).toBe("Budi Santoso");
    expect(parsed.toAddrs).toEqual(["nama@domain.test"]);
    expect(parsed.ccAddrs).toEqual(["cc1@example.com", "cc2@example.com"]);
    expect(parsed.subject).toBe("Tes ✓");
    expect(parsed.textBody).toContain("Halo, ini pesan uji.");
    expect(parsed.textBody).toContain("é");
    expect(parsed.htmlBody).toContain("<b>dunia</b>");
    expect(parsed.attachments).toHaveLength(2);

    const pdf = parsed.attachments.find((a) => a.contentType === "application/pdf")!;
    // Path traversal pada nama file dibuang.
    expect(pdf.filename).toBe("evil.pdf");
    expect(pdf.isInline).toBe(false);

    const img = parsed.attachments.find((a) => a.contentType === "image/png")!;
    expect(img.contentId).toBe("logo123");
    expect(img.isInline).toBe(true);
  });

  it("hanya mempercayai Authentication-Results pertama dari mx.cloudflare.net", async () => {
    const parsed = await parseRawEmail(multipartEmail());
    expect(parsed.auth).toEqual({
      spf: "pass",
      dkim: "pass",
      dmarc: "pass",
      trustedSource: "mx.cloudflare.net",
    });
  });

  it("mengabaikan Authentication-Results yang tidak dari Cloudflare", async () => {
    const raw = buildMime({
      headers: [
        "From: a@example.com",
        "To: b@domain.test",
        "Subject: x",
        "Authentication-Results: attacker.example; spf=pass",
      ].join("\r\n"),
      body: "isi",
    });
    const parsed = await parseRawEmail(raw);
    expect(parsed.auth.spf).toBe("unknown");
    expect(parsed.auth.trustedSource).toBeNull();
  });

  it("menangani email teks polos tanpa lampiran", async () => {
    const raw = buildMime({
      headers: [
        "From: a@example.com",
        "Subject: Re: Halo",
        "Content-Type: text/plain; charset=utf-8",
      ].join("\r\n"),
      body: "balasan",
    });
    const parsed = await parseRawEmail(raw);
    expect(parsed.attachments).toHaveLength(0);
    expect(parsed.subjectNorm).toBe("halo");
    expect(parsed.textBody).toBe("balasan");
  });

  it("menolak input yang bukan email valid tanpa crash fatal", async () => {
    const parsed = await parseRawEmail(new TextEncoder().encode("bukan email sama sekali"));
    expect(parsed.subject).toBe("");
    expect(parsed.attachments).toHaveLength(0);
  });
});
