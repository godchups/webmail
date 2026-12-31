import { describe, expect, it } from "vitest";

import {
  extractEmailFromHeader,
  normalizeMessageId,
  normalizeSubject,
  parseAddress,
  splitAddressList,
} from "@/lib/address";
import { parseAuthenticationResults } from "@/lib/mail/auth-results";
import { stemIndonesian, toSearchDocument, toSearchQuery } from "@/lib/mail/search";
import { timingSafeEqualString, computeDedupeHash } from "@/lib/crypto";

describe("parseAddress / plus addressing", () => {
  it("memecah plus addressing", () => {
    expect(parseAddress("Nama+Promo@Domain.Test")).toEqual({
      address: "nama+promo@domain.test",
      localPart: "nama+promo",
      baseLocalPart: "nama",
      tag: "promo",
      domain: "domain.test",
    });
  });
  it("tanpa tag", () => {
    const p = parseAddress("budi@domain.test")!;
    expect(p.baseLocalPart).toBe("budi");
    expect(p.tag).toBeNull();
  });
  it("menolak alamat tidak valid", () => {
    for (const bad of ["", "budi", "@domain.test", "budi@", "a b@c.test", "a@localhost", "a@b.c d"]) {
      expect(parseAddress(bad), bad).toBeNull();
    }
  });
  it("mengekstrak dari header display name", () => {
    expect(extractEmailFromHeader('"Budi, S.Kom" <Budi@Example.com>')).toBe("budi@example.com");
  });
});

describe("normalizeSubject", () => {
  it("membuang prefiks berulang", () => {
    expect(normalizeSubject("Re: Fwd: RE:  Balasan  Anda")).toBe("balasan anda");
    expect(normalizeSubject("Re[2]: Halo")).toBe("halo");
  });
});

describe("splitAddressList / normalizeMessageId", () => {
  it("memisah alamat dengan koma di dalam kutipan", () => {
    expect(splitAddressList('"Doe, John" <j@x.com>, a@b.com')).toEqual([
      '"Doe, John" <j@x.com>',
      "a@b.com",
    ]);
  });
  it("menormalkan message id", () => {
    expect(normalizeMessageId("<ABC@Host>")).toBe("abc@host");
    expect(normalizeMessageId("  x@y  ")).toBe("x@y");
    expect(normalizeMessageId(null)).toBeNull();
  });
});

describe("parseAuthenticationResults", () => {
  it("membaca header pertama dari mx.cloudflare.net", () => {
    const r = parseAuthenticationResults([
      ["Authentication-Results", "mx.cloudflare.net; spf=softfail; dkim=fail; dmarc=pass"],
      ["Authentication-Results", "evil.example; spf=pass; dkim=pass; dmarc=pass"],
    ]);
    expect(r.spf).toBe("softfail");
    expect(r.dkim).toBe("fail");
    expect(r.dmarc).toBe("pass");
    expect(r.trustedSource).toBe("mx.cloudflare.net");
  });
  it("menolak header pertama yang bukan dari Cloudflare meski header kedua dari Cloudflare", () => {
    const r = parseAuthenticationResults([
      ["Authentication-Results", "mx.google.com; spf=pass"],
      ["Authentication-Results", "mx.cloudflare.net; spf=pass"],
    ]);
    expect(r.spf).toBe("unknown");
    expect(r.trustedSource).toBeNull();
  });
  it("menerima authserv-id dengan versi", () => {
    const r = parseAuthenticationResults([["authentication-results", "mx.cloudflare.net 1; dmarc=fail"]]);
    expect(r.dmarc).toBe("fail");
  });
});

describe("pencarian bahasa Indonesia", () => {
  it("stemming prefiks & sufiks dasar", () => {
    // Bentuk berimbuhan harus bertemu pada stem yang sama dengan bentuk dasarnya.
    expect(stemIndonesian("mengirim")).toBe("kirim");
    expect(stemIndonesian("pengiriman")).toBe("kirim");
    expect(stemIndonesian("dikirimkan")).toBe("kirim");
    expect(stemIndonesian("berjalan")).toBe(stemIndonesian("jalan"));
    expect(stemIndonesian("memukul")).toBe(stemIndonesian("pukul"));
  });
  it("membangun dokumen & query", () => {
    const doc = toSearchDocument("Pengiriman paket dikirim ke alamat@gmail.com");
    expect(doc).toContain("kirim");
    expect(doc).toContain("alamat@gmail.com");
    const q = toSearchQuery("pengiriman paket!");
    expect(q).toContain("pengiriman:*");
    expect(q).toContain("kirim:*");
    expect(toSearchQuery("!")).toBeNull();
  });
});

describe("crypto", () => {
  it("timing-safe compare", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
    expect(timingSafeEqualString("abc", "abcd")).toBe(false);
    expect(timingSafeEqualString("", "a")).toBe(false);
  });
  it("dedupe hash peka penerima & isi", () => {
    const raw = Buffer.from("raw");
    expect(computeDedupeHash(raw, "A@x.com")).toBe(computeDedupeHash(raw, "a@x.com"));
    expect(computeDedupeHash(raw, "a@x.com")).not.toBe(computeDedupeHash(raw, "b@x.com"));
    expect(computeDedupeHash(raw, "a@x.com")).not.toBe(computeDedupeHash(Buffer.from("raw2"), "a@x.com"));
  });
});
