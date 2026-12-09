// Annotated EPUB: a copy of the original archive with one extra chapter holding the reader's highlights and notes.
// Every original entry is kept byte for byte; only the package document (and the nav / NCX) gain an entry.
import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from "fflate";
import type { Mark } from "./marks";
import { byPlace } from "./marks";

const APPENDIX_ID = "vicaria-notes";
const APPENDIX_FILE = "vicaria-notes.xhtml";
const TITLE = "Vicaria Notes & Highlights";
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const dirOf = (p: string) => p.includes("/") ? p.slice(0, p.lastIndexOf("/") + 1) : "";

export const safeFileName = (s: string) => s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);

export function appendixXhtml(marks: Mark[], meta: { title: string; author: string }): string {
  const live = marks.filter(m => !m.gone);
  const items: string[] = [];
  for (const m of [...live.filter(x => x.at)].sort(byPlace).concat(live.filter(x => !x.at))) {
    const q = (m.at ?? m.lost)?.exact || "";
    const parts: string[] = [];
    if (q) parts.push(`<blockquote><p>${esc(q)}</p></blockquote>`);
    const tags = [m.color || "", m.loved ? "loved" : "", m.bookmark ? "bookmark" : "", ...m.tags.map(t => "#" + t)].filter(Boolean);
    if (tags.length) parts.push(`<p><small>${esc(tags.join(" · "))}</small></p>`);
    if (m.note) parts.push(`<p>${esc(m.note)}</p>`);
    if (m.ask) parts.push(`<p><b>Q:</b> ${esc(m.ask.q)}</p><p><b>A:</b> ${esc(m.ask.a)}</p>`);
    if (parts.length) items.push(`<section>${parts.join("")}</section>`);
  }
  const body = items.length ? items.join("\n") : "<p>No highlights or notes.</p>";
  return `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en"><head><meta charset="utf-8"/><title>${esc(TITLE)}</title></head><body><h1>${esc(TITLE)}</h1><p>${esc(meta.title)}${meta.author ? ` by ${esc(meta.author)}` : ""}</p>\n${body}\n</body></html>`;
}

export function exportAnnotatedEpub(originalBytes: Uint8Array, marks: Mark[], meta: { title: string; author: string }): Uint8Array {
  const files = unzipSync(originalBytes);
  const container = files["META-INF/container.xml"];
  const opfPath = container && /full-path\s*=\s*["']([^"']+)["']/.exec(strFromU8(container))?.[1];
  if (!opfPath || !files[opfPath]) throw new Error("This file is not an EPUB (no package document).");
  const base = dirOf(opfPath);
  let opf = strFromU8(files[opfPath]);
  if (!/<\/manifest>/.test(opf) || !/<\/spine>/.test(opf)) throw new Error("This EPUB has no reading order.");
  const taken = (s: string) => new RegExp(`(["'/])${s.replace(/\./g, "\\.")}["']|id=["']${s}["']`).test(opf);
  let id = APPENDIX_ID, file = APPENDIX_FILE;
  for (let n = 2; taken(id) || files[base + file]; n++) { id = `${APPENDIX_ID}-${n}`; file = `vicaria-notes-${n}.xhtml`; }
  opf = opf.replace("</manifest>", `<item id="${id}" href="${file}" media-type="application/xhtml+xml"/></manifest>`)
    .replace("</spine>", `<itemref idref="${id}"/></spine>`);
  const out: Zippable = {};
  for (const [name, bytes] of Object.entries(files)) {
    if (name.endsWith("/")) continue;
    out[name] = name === "mimetype" ? [bytes, { level: 0 }] : name === opfPath ? strToU8(opf) : bytes;
  }

  // EPUB 3 nav: add a link to the last list of the toc nav
  const navHref = /<item\b[^>]*\bproperties\s*=\s*["'][^"']*\bnav\b[^"']*["'][^>]*>/.exec(opf)?.[0].match(/\bhref\s*=\s*["']([^"']+)["']/)?.[1];
  const navPath = navHref && decodeURI(base + navHref);
  if (navPath && files[navPath]) {
    const nav = strFromU8(files[navPath]);
    const start = nav.search(/<nav\b[^>]*epub:type\s*=\s*["'][^"']*\btoc\b/);
    const end = start >= 0 ? nav.indexOf("</nav>", start) : -1;
    const ol = end >= 0 ? nav.lastIndexOf("</ol>", end) : -1;
    if (ol > start) {
      const rel = relPath(navPath, base + file);
      out[navPath] = strToU8(nav.slice(0, ol) + `<li><a href="${rel}">${esc(TITLE)}</a></li>` + nav.slice(ol));
    }
  }
  // EPUB 2 NCX
  const ncxHref = /<item\b[^>]*media-type\s*=\s*["']application\/x-dtbncx\+xml["'][^>]*>/.exec(opf)?.[0].match(/\bhref\s*=\s*["']([^"']+)["']/)?.[1];
  const ncxPath = ncxHref && decodeURI(base + ncxHref);
  if (ncxPath && files[ncxPath]) {
    const ncx = strFromU8(files[ncxPath]);
    const order = Math.max(0, ...[...ncx.matchAll(/playOrder\s*=\s*["'](\d+)["']/g)].map(m => +m[1])) + 1;
    if (ncx.includes("</navMap>")) {
      const rel = relPath(ncxPath, base + file);
      out[ncxPath] = strToU8(ncx.replace("</navMap>", `<navPoint id="${id}" playOrder="${order}"><navLabel><text>${esc(TITLE)}</text></navLabel><content src="${rel}"/></navPoint></navMap>`));
    }
  }
  out[base + file] = strToU8(appendixXhtml(marks, meta));
  // mimetype first and stored, as the EPUB container format requires
  const ordered: Zippable = {};
  if (out["mimetype"]) ordered["mimetype"] = out["mimetype"];
  for (const k of Object.keys(out)) if (k !== "mimetype") ordered[k] = out[k];
  return zipSync(ordered);
}

// path of `to` as seen from the folder of `from`
function relPath(from: string, to: string): string {
  const f = from.split("/").slice(0, -1), t = to.split("/");
  let i = 0; while (i < f.length && i < t.length - 1 && f[i] === t[i]) i++;
  return "../".repeat(f.length - i) + t.slice(i).join("/");
}

export interface CollectionBook { id: string; title: string; bytes: Uint8Array; marks: Mark[] }
export interface CollectionShelf { name: string; bookIds: string[] }

// One ZIP for a set of shelves: each book's annotated EPUB once, however many shelves hold it.
export function exportCollectionZip(books: CollectionBook[], shelves: CollectionShelf[]): Uint8Array {
  const out: Zippable = {}, used = new Set<string>(), fileOf = new Map<string, string>();
  const md: string[] = ["# Highlights and notes", ""];
  for (const b of books) {
    let name = safeFileName(b.title) || b.id;
    if (used.has(name.toLowerCase())) name = `${name} (${b.id.slice(0, 6)})`;
    used.add(name.toLowerCase());
    const path = `books/${name}.epub`;
    fileOf.set(b.id, path);
    out[path] = [exportAnnotatedEpub(b.bytes, b.marks, { title: b.title, author: "" }), { level: 0 }];
    const live = b.marks.filter(m => !m.gone);
    md.push(`## ${b.title}`, "");
    for (const m of live) {
      const q = (m.at ?? m.lost)?.exact;
      if (q) md.push("> " + q.replace(/\s+/g, " "), "");
      if (m.note) md.push(m.note, "");
    }
    if (!live.length) md.push("(no highlights or notes)", "");
  }
  const manifest = {
    books: books.map(b => ({ id: b.id, title: b.title, file: fileOf.get(b.id), marks: b.marks.filter(m => !m.gone).length })),
    shelves: shelves.map(s => ({ name: s.name, bookIds: s.bookIds.filter(i => fileOf.has(i)), files: s.bookIds.map(i => fileOf.get(i)).filter(Boolean) })),
  };
  out["manifest.json"] = strToU8(JSON.stringify(manifest, null, 2));
  out["annotations.md"] = strToU8(md.join("\n"));
  return zipSync(out);
}
