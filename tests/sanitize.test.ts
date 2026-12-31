import { describe, expect, it } from "vitest";

import { buildSafeDocument, sanitizeEmailHtml } from "@/lib/mail/sanitize";

const cidMap = new Map([["logo123", "/api/attachments/att-1/inline"]]);

describe("sanitizeEmailHtml", () => {
  it("membuang script, handler event, dan iframe", () => {
    const out = sanitizeEmailHtml(
      `<p onclick="steal()">hai</p><script>alert(1)</script><iframe src="https://x"></iframe><img src="x" onerror="alert(1)">`,
    );
    expect(out).not.toMatch(/script/i);
    expect(out).not.toMatch(/onclick/i);
    expect(out).not.toMatch(/onerror/i);
    expect(out).not.toMatch(/iframe/i);
    expect(out).toContain("hai");
  });

  it("memblokir gambar eksternal secara default", () => {
    const out = sanitizeEmailHtml('<img src="https://tracker.example/p.gif" alt="x">');
    expect(out).toContain("/blocked-image.svg");
    expect(out).not.toContain("tracker.example/p.gif\"");
  });

  it("menampilkan gambar eksternal hanya bila diminta", () => {
    const out = sanitizeEmailHtml('<img src="https://cdn.example/a.png" alt="a">', {
      showImages: true,
    });
    expect(out).toContain("https://cdn.example/a.png");
    expect(out).not.toContain("/blocked-image.svg");
  });

  it("memetakan cid: ke endpoint lampiran inline", () => {
    const out = sanitizeEmailHtml('<img src="cid:logo123" alt="logo">', { cidMap });
    expect(out).toContain("/api/attachments/att-1/inline");
    expect(out).not.toContain("cid:logo123");
  });

  it("memblokir skema berbahaya pada link", () => {
    const out = sanitizeEmailHtml('<a href="javascript:alert(1)">klik</a>');
    expect(out).not.toContain("javascript:");
  });

  it("menambahkan rel dan target pada link", () => {
    const out = sanitizeEmailHtml('<a href="https://ok.example">ok</a>');
    expect(out).toContain('rel="noopener noreferrer nofollow"');
    expect(out).toContain('target="_blank"');
  });

  it("membersihkan style berbahaya", () => {
    const out = sanitizeEmailHtml(
      `<div style="color:red;background:url(javascript:alert(1));position:fixed">x</div>`,
    );
    expect(out).toContain("color:red");
    expect(out).not.toContain("url(javascript");
    expect(out).not.toContain("position");
  });

  it("menghapus src data non-gambar", () => {
    const out = sanitizeEmailHtml('<img src="data:text/html;base64,PHNjcmlwdD4=">');
    expect(out).not.toContain("data:text/html");
  });
});

describe("buildSafeDocument", () => {
  it("memakai CSP tanpa script dan tanpa jaringan default", () => {
    const doc = buildSafeDocument("<p>halo</p>", { showImages: false });
    expect(doc).toContain("script-src 'none'");
    expect(doc).toContain("default-src 'none'");
    expect(doc).toContain("connect-src 'none'");
    expect(doc).toContain("<p>halo</p>");
  });

  it("mengizinkan gambar https hanya saat showImages", () => {
    const blocked = buildSafeDocument("<img src='https://a/b.png'>", { showImages: false });
    expect(blocked).toContain("img-src 'self' data:;");
    const shown = buildSafeDocument("<img src='https://a/b.png'>", { showImages: true });
    expect(shown).toContain("img-src 'self' data: https: http:");
  });
});
