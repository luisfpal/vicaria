// The pictures of a web page, kept with the article: which address of each one to take, and the files themselves.
import type { Element } from "domhandler";
import type { ArticleImage } from "./article";

const WIDE = 1600; // enough for a phone held close and for the column on a computer
const NOT_A_PICTURE = /\b(?:avatar|gravatar|icon|logo|emoji|badge|pixel|tracking|spinner|author-(?:image|photo)|mwe-math-fallback\S*)\b/i;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// "a.jpg 400w, b.jpg 1600w": the widest one that is not wider than needed. An address may hold commas of its own
function fromSet(set = ""): string {
  const all = [...set.matchAll(/(\S*[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g)].map(m => ({ url: m[1], w: m[3] === "x" ? +m[2] * 800 : +(m[2] ?? 1) })).sort((a, b) => a.w - b.w);
  return (all.filter(x => x.w <= WIDE).at(-1) ?? all[0])?.url ?? "";
}
const size = (v?: string) => /^\s*[\d.]+(?:px)?\s*$/.test(v ?? "") ? parseFloat(v!) : null;

// The address of the picture an <img> shows, or "" for a spacer, an icon, a face beside a name. Pages that load a
// picture late keep its address in another attribute.
export function pictureAddress(img: Element, base: string): string {
  const a = img.attribs, w = size(a.width), h = size(a.height);
  if (w != null && w < 100 || h != null && h < 50 || NOT_A_PICTURE.test(`${a.class ?? ""} ${a.id ?? ""}`)) return "";
  for (const said of [fromSet(a["data-srcset"]), fromSet(a.srcset), a["data-src"], a["data-original"], a["data-lazy-src"], a.src]) {
    if (said && /^\s*data:image\/[\w+.-]+;base64,/i.test(said) && said.length > 4000) return said.trim(); // a picture written into the page; a short one is the blur that stands for it
    if (!said?.trim() || /^(?:data|blob):/i.test(said.trim())) continue;
    try { const u = new URL(said.trim(), base); if (u.protocol === "http:") u.protocol = "https:"; if (u.protocol === "https:") return u.href; } catch { /* the next one */ }
  }
  return "";
}

export const pictureHtml = (url: string, alt: string) => `<img src="${esc(url)}" alt="${esc(alt.replace(/\s+/g, " ").trim())}"/>`;

const KINDS: [RegExp, string, string][] = [[/^\x89PNG/, "png", "image/png"], [/^\xff\xd8\xff/, "jpg", "image/jpeg"], [/^GIF8/, "gif", "image/gif"], [/^RIFF[\s\S]{4}WEBP/, "webp", "image/webp"], [/^[\s\S]{4}ftypavi[fs]/, "avif", "image/avif"], [/<svg[\s>]/i, "svg", "image/svg+xml"]];
const kindOf = (b: Uint8Array) => { const head = String.fromCharCode(...b.subarray(0, 600)); return KINDS.find(k => k[0].test(head)); };

// width and height as the file says them; null when it does not say it at once
function measure(b: Uint8Array, kind: string): [number, number] | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (kind === "png" && b.length > 24 && v.getUint32(12) === 0x49484452) return [v.getUint32(16), v.getUint32(20)];
  if (kind === "gif" && b.length > 10) return [v.getUint16(6, true), v.getUint16(8, true)];
  if (kind === "jpg") for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + v.getUint16(i + 2)) if (b[i + 1] >= 0xc0 && b[i + 1] <= 0xc3) return [v.getUint16(i + 7), v.getUint16(i + 5)];
  return null;
}

// Fetches the pictures the article names and puts the files in their place. One that does not come leaves a link to it,
// so the reader knows that something stood there.
export async function keepPictures(html: string, get: (url: string) => Promise<Uint8Array | null>): Promise<{ html: string; images: ArticleImage[] }> {
  const plain = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const IMG = /<img src="((?:https|data):[^"]*)" alt="([^"]*)"\/>/g;
  const inPage = (url: string) => Uint8Array.from(atob(url.slice(url.indexOf(",") + 1).replace(/\s+|%0A/g, "")), c => c.charCodeAt(0));
  const urls = [...new Set([...html.matchAll(IMG)].map(m => m[1]))], images: ArticleImage[] = [], place = new Map<string, string>();
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let i; (i = next++) < urls.length;) {
      const url = plain(urls[i]), bytes = await (async () => url.startsWith("data:") ? inPage(url) : get(url))().catch(() => null), kind = bytes && kindOf(bytes);
      if (!bytes || !kind) continue;
      const size = measure(bytes, kind[1]);
      if (bytes.length < 200 || size && Math.min(...size) < 48) { place.set(urls[i], ""); continue; } // a dot that counts visitors, a line, an icon
      const href = `pic-${i}.${kind[1]}`;
      images.push({ id: `pic${i}`, href, mime: kind[2], bytes }); place.set(urls[i], href);
    }
  }));
  const out = html.replace(IMG, (_, url: string, alt: string) => {
    const href = place.get(url);
    if (href == null && url.startsWith("data:")) return "";
    return href ? `<img src="${href}" alt="${alt}"/>` : href === "" ? "" : `<p><a href="${url}">${alt || new URL(plain(url)).pathname.split("/").pop() || "…"}</a></p>`;
  });
  return { html: out.replace(/<figure>\s*<\/figure>/g, ""), images: images.sort((a, b) => a.href.localeCompare(b.href, "en", { numeric: true })) };
}
