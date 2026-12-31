import sanitizeHtml from "sanitize-html";

/**
 * Sanitasi HTML email yang merupakan data TIDAK TEPERCAYA.
 *
 * Prinsip:
 *  - allowlist tag/atribut ketat; tanpa script, form, iframe, object, embed,
 *    event handler, atau style yang bisa memuat script (url(...), expression()).
 *  - semua gambar eksternal diganti placeholder; CSP di dokumen iframe juga
 *    memblokir jaringan sehingga tidak ada panggilan keluar sebelum user setuju.
 *  - link target _blank dengan rel noopener noreferrer.
 */

export interface SanitizeOptions {
  /** Tampilkan gambar eksternal (opt-in dari user). */
  showImages?: boolean;
  /** Map cid:xxx -> /api/attachments/<id>/inline untuk gambar inline. */
  cidMap?: Map<string, string>;
}

const ALLOWED_TAGS = [
  "a", "abbr", "address", "b", "blockquote", "br", "caption", "center", "code",
  "col", "colgroup", "dd", "div", "dl", "dt", "em", "figcaption", "figure",
  "font", "h1", "h2", "h3", "h4", "h5", "h6", "hr", "i", "img", "li", "ol", "p",
  "pre", "s", "small", "span", "strike", "strong", "sub", "sup", "table",
  "tbody", "td", "tfoot", "th", "thead", "tr", "u", "ul",
];

const SAFE_STYLE_PROPERTY = /^(color|background-color|font-size|font-weight|font-style|font-family|text-align|text-decoration|line-height|margin|margin-(top|right|bottom|left)|padding|padding-(top|right|bottom|left)|border|border-(top|right|bottom|left|color|width|style)|width|max-width|min-width|height|max-height|min-height|display|vertical-align|white-space|letter-spacing|word-break|overflow-wrap|text-transform)$/i;
const UNSAFE_STYLE_VALUE = /url\s*\(|expression\s*\(|javascript\s*:|@import|behavior\s*:|-moz-binding/i;

function sanitizeStyle(style: string): string {
  return style
    .split(";")
    .map((decl) => decl.trim())
    .filter(Boolean)
    .filter((decl) => {
      const idx = decl.indexOf(":");
      if (idx === -1) return false;
      const prop = decl.slice(0, idx).trim();
      const val = decl.slice(idx + 1).trim();
      if (!SAFE_STYLE_PROPERTY.test(prop)) return false;
      if (UNSAFE_STYLE_VALUE.test(val)) return false;
      return true;
    })
    .join("; ");
}

function isSafeSrc(src: string): "remote" | "inline" | "data" | null {
  const s = src.trim();
  if (/^https?:\/\//i.test(s)) return "remote";
  if (s.startsWith("/api/attachments/")) return "inline";
  if (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(s)) return "data";
  return null;
}

export function sanitizeEmailHtml(html: string, opts: SanitizeOptions = {}): string {
  const { showImages = false, cidMap } = opts;
  let blockedImages = 0;

  const sanitized = sanitizeHtml(html, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      "*": ["style", "align", "valign", "width", "height", "dir", "lang", "title", "class"],
      a: ["href", "title", "name", "target", "rel"],
      img: ["src", "alt", "width", "height", "border", "title"],
      font: ["color", "face", "size"],
      table: ["cellpadding", "cellspacing", "border", "width", "bgcolor"],
      td: ["colspan", "rowspan", "bgcolor"],
      th: ["colspan", "rowspan", "bgcolor"],
    },
    allowedSchemes: ["http", "https", "mailto", "tel"],
    allowedSchemesByTag: { img: ["http", "https", "cid"] },
    allowProtocolRelative: false,
    disallowedTagsMode: "discard",
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      img: (tagName, attribs) => {
        const cid = attribs.src?.match(/^cid:([^"'>]+)$/i)?.[1];
        if (cid) {
          const mapped = cidMap?.get(cid) ?? cidMap?.get(decodeURIComponent(cid));
          if (mapped) return { tagName, attribs: { ...attribs, src: mapped } };
        }
        const kind = attribs.src ? isSafeSrc(attribs.src) : null;
        if (kind === "remote" && !showImages) {
          blockedImages++;
          return {
            tagName: "img",
            attribs: {
              src: "/blocked-image.svg",
              alt: attribs.alt ?? "[gambar diblokir]",
              title: "Gambar eksternal diblokir",
              width: attribs.width ?? "",
              height: attribs.height ?? "",
            },
          };
        }
        if (!kind) {
          return { tagName: "img", attribs: { alt: attribs.alt ?? "" } };
        }
        return { tagName, attribs };
      },
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
    parser: { lowerCaseTags: true },
  });

  // sanitize-html tidak menangani atribut style; bersihkan terpisah.
  const cleaned = sanitized.replace(/\sstyle="([^"]*)"/gi, (_m, style: string) => {
    const safe = sanitizeStyle(style.replace(/&quot;/g, '"'));
    return safe ? ` style="${safe.replace(/"/g, "&quot;")}"` : "";
  });

  return cleaned.replace("</body>", `${blockedImagesMarker(blockedImages)}</body>`);
}

function blockedImagesMarker(count: number): string {
  // Tidak dipakai di HTML akhir; disisipkan agar bisa dihitung bila diperlukan.
  return count > 0 ? `<!--blocked-images:${count}-->` : "";
}

export function countBlockedImagesCount(html: string, opts: SanitizeOptions = {}): number {
  const out = sanitizeEmailHtml(html, opts);
  return Number(out.match(/<!--blocked-images:(\d+)-->/)?.[1] ?? 0);
}

/**
 * Bangun dokumen HTML lengkap untuk iframe sandbox (srcdoc).
 * CSP memblokir semua jaringan kecuali yang diperlukan untuk gambar inline
 * (blob dari origin sendiri tidak dipakai; inline memakai data:).
 */
export function buildSafeDocument(
  bodyHtml: string,
  opts: { showImages: boolean; cidMap?: Map<string, string> },
): string {
  const body = sanitizeEmailHtml(bodyHtml, {
    showImages: opts.showImages,
    cidMap: opts.cidMap,
  });
  // Tanpa script, tanpa network. Gambar eksternal hanya jika showImages, yang
  // memang disetujui user; tetap hanya https/http/img.
  const imgSources = opts.showImages ? "https: http:" : "";
  const csp = [
    "default-src 'none'",
    "script-src 'none'",
    "style-src 'unsafe-inline'",
    `img-src 'self' data: ${imgSources}`.trim(),
    "font-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
  ].join("; ");

  return `<!doctype html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="referrer" content="no-referrer">
<style>
  html,body{margin:0;padding:0;background:#fff;color:#111;font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;overflow-wrap:anywhere}
  body{padding:16px}
  img{max-width:100%;height:auto}
  table{max-width:100%}
  a{color:#2563eb}
  blockquote{border-left:3px solid #ddd;margin:0 0 0 8px;padding-left:12px;color:#555}
  pre{white-space:pre-wrap}
</style></head><body>${body}</body></html>`;
}
