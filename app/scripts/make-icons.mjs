// Precision 5-node V-graph icon: preserves the original five-node convergence graph with razor-sharp
// faceted diamond nodes, electric ice-cyan luminous edges, and a vivid neon ember vertex on obsidian.
// Regenerates web icons, GitHub Pages icons/favicon, README icon, and all Tauri desktop/Android icons:
//   node scripts/make-icons.mjs && npx tauri icon src-tauri/icon-src/icon.json
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url).pathname;
const repo = root + "../";
const OBSIDIAN = "#090b12";

function defs(id = "v") {
  return `<defs>
    <linearGradient id="${id}bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#131622"/><stop offset="100%" stop-color="#07080d"/></linearGradient>
    <linearGradient id="${id}line" gradientUnits="userSpaceOnUse" x1="20" y1="16" x2="80" y2="84"><stop offset="0%" stop-color="#7ef9ff"/><stop offset="55%" stop-color="#e8f7ff"/><stop offset="100%" stop-color="#38bdf8"/></linearGradient>
    <linearGradient id="${id}emb" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff9933"/><stop offset="50%" stop-color="#ff4d1a"/><stop offset="100%" stop-color="#ff2e63"/></linearGradient>
    <radialGradient id="${id}glw" cx="50%" cy="82%" r="44%"><stop offset="0%" stop-color="#ff4d1a" stop-opacity="0.46"/><stop offset="100%" stop-color="#ff4d1a" stop-opacity="0"/></radialGradient>
    <radialGradient id="${id}glw2" cx="50%" cy="28%" r="48%"><stop offset="0%" stop-color="#38bdf8" stop-opacity="0.2"/><stop offset="100%" stop-color="#38bdf8" stop-opacity="0"/></radialGradient>
  </defs>`;
}

function glyph({ id = "v", mono = false } = {}) {
  const stroke = mono ? "#000000" : `url(#${id}line)`;
  const topFill = mono ? "#000000" : "#f0fbff";
  const midFill = mono ? "#000000" : "#7ef9ff";
  const vtxFill = mono ? "#000000" : `url(#${id}emb)`;
  return [
    `<g stroke="${stroke}" stroke-width="5.2" stroke-linecap="butt" stroke-linejoin="miter">`,
    `<line x1="21" y1="19" x2="33.2" y2="45"/>`,
    `<line x1="79" y1="19" x2="66.8" y2="45"/>`,
    `<line x1="33.2" y1="45" x2="66.8" y2="45"/>`,
    `<line x1="33.2" y1="45" x2="50" y2="82"/>`,
    `<line x1="66.8" y1="45" x2="50" y2="82"/>`,
    `</g>`,
    `<polygon points="21,11.2 28.8,19 21,26.8 13.2,19" fill="${topFill}"/>`,
    `<polygon points="79,11.2 86.8,19 79,26.8 71.2,19" fill="${topFill}"/>`,
    `<polygon points="33.2,37.8 40.4,45 33.2,52.2 26,45" fill="${midFill}"/>`,
    `<polygon points="66.8,37.8 74,45 66.8,52.2 59.6,45" fill="${midFill}"/>`,
    `<polygon points="50,71.2 60.8,82 50,92.8 39.2,82" fill="${vtxFill}"/>`,
  ].join("");
}

function tile({ rx = 22, s = 1, id = "v" } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${defs(id)}<rect width="100" height="100" rx="${rx}" fill="url(#${id}bg)"/><rect width="100" height="100" rx="${rx}" fill="url(#${id}glw2)"/><rect width="100" height="100" rx="${rx}" fill="url(#${id}glw)"/>${rx ? `<rect x="0.75" y="0.75" width="98.5" height="98.5" rx="${rx - 0.75}" fill="none" stroke="#7ef9ff" stroke-opacity="0.18" stroke-width="1.5"/>` : ""}<g transform="translate(${50 - 50 * s} ${50 - 50 * s}) scale(${s})">${glyph({ id })}</g></svg>`;
}

const wrap = (size, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${inner}</svg>`;
const place = (k, opts) => `<g transform="translate(${512 - 50 * k} ${512 - 51.5 * k}) scale(${k})">${glyph(opts)}</g>`;

const src = root + "src-tauri/icon-src/";
writeFileSync(
  src + "app-icon.svg",
  wrap(1024, `${defs("a")}<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#abg)"/><rect x="100" y="100" width="824" height="824" rx="185" fill="url(#aglw2)"/><rect x="100" y="100" width="824" height="824" rx="185" fill="url(#aglw)"/><rect x="103" y="103" width="818" height="818" rx="182" fill="none" stroke="#7ef9ff" stroke-opacity="0.18" stroke-width="6"/>${place(6.3, { id: "a" })}`),
);
writeFileSync(src + "bg.svg", wrap(1024, `${defs("b")}<rect width="1024" height="1024" fill="url(#bbg)"/><rect width="1024" height="1024" fill="url(#bglw2)"/><rect width="1024" height="1024" fill="url(#bglw)"/>`));
writeFileSync(src + "fg.svg", wrap(1024, `${defs("f")}${place(6.2, { id: "f" })}`));
writeFileSync(src + "mono.svg", wrap(1024, place(6.2, { mono: true })));
writeFileSync(src + "icon.json", JSON.stringify({ default: "app-icon.svg", bg_color: OBSIDIAN, android_bg: "bg.svg", android_fg: "fg.svg", android_fg_scale: 100, android_monochrome: "mono.svg" }) + "\n");

const out = root + "public/icons/";
const fav = tile({ rx: 22 });
writeFileSync(out + "favicon.svg", fav);
writeFileSync(repo + "get/media/favicon.svg", fav);

const b = await chromium.launch();
const png = async (path, size, markup) => {
  const p = await b.newPage({ viewport: { width: size, height: size } });
  await p.setContent(`<body style="margin:0;background:transparent">${markup.replace("<svg ", `<svg width="${size}" height="${size}" `)}</body>`);
  await p.screenshot({ path, omitBackground: true });
  await p.close();
};
await png(out + "favicon-32.png", 32, tile({ rx: 22 }));
await png(out + "apple-touch-icon.png", 180, tile({ rx: 0, s: 0.84 }));
await png(out + "icon-192.png", 192, tile({ rx: 22 }));
await png(out + "icon-512.png", 512, tile({ rx: 22 }));
await png(out + "maskable-512.png", 512, tile({ rx: 0, s: 0.78 }));
await png(repo + "docs/media/icon.png", 512, tile({ rx: 22 }));
await png(repo + "get/media/icon.png", 128, tile({ rx: 22 }));
await b.close();
console.log("neon 5-node graph icons regenerated ok");
