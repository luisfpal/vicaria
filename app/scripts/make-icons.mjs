// Canonical Vicaria icon: the original 5-node V-lattice (connecting ideas) on futuristic obsidian carbon
// with platinum-silver lattice nodes converging into an electric AI cyan-blue focal orb.
// Regenerates web icons, README icon, fastlane icons, and Tauri desktop/Android/iOS icons:
//   node scripts/make-icons.mjs && npx tauri icon src-tauri/icon-src/icon.json
import { chromium } from "playwright";
import { readdirSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url).pathname;
const repo = root + "../";
const OBSIDIAN = "#0b0d14";

function defs(id = "v") {
  return `<defs>
    <linearGradient id="${id}bg" x1="0" y1="0" x2="0.2" y2="1">
      <stop offset="0%" stop-color="#191d28"/>
      <stop offset="55%" stop-color="#0d1017"/>
      <stop offset="100%" stop-color="#05060a"/>
    </linearGradient>
    <radialGradient id="${id}top" cx="50%" cy="14%" r="58%">
      <stop offset="0%" stop-color="#94a3b8" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#94a3b8" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}glw" cx="50%" cy="82%" r="38%">
      <stop offset="0%" stop-color="#0ea5e9" stop-opacity="0.44"/>
      <stop offset="55%" stop-color="#0ea5e9" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#0ea5e9" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id}line" gradientUnits="userSpaceOnUse" x1="50" y1="16" x2="50" y2="84">
      <stop offset="0%" stop-color="#f8fafc"/>
      <stop offset="58%" stop-color="#94a3b8"/>
      <stop offset="100%" stop-color="#38bdf8"/>
    </linearGradient>
    <linearGradient id="${id}node" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#cbd5e1"/>
    </linearGradient>
    <linearGradient id="${id}mid" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#e2e8f0"/>
      <stop offset="100%" stop-color="#94a3b8"/>
    </linearGradient>
    <radialGradient id="${id}vtx" cx="35%" cy="30%" r="72%">
      <stop offset="0%" stop-color="#67e8f9"/>
      <stop offset="50%" stop-color="#0ea5e9"/>
      <stop offset="100%" stop-color="#2563eb"/>
    </radialGradient>
  </defs>`;
}

function glyph({ id = "v", mono = false } = {}) {
  const stroke = mono ? "#000000" : `url(#${id}line)`;
  const topFill = mono ? "#000000" : `url(#${id}node)`;
  const midFill = mono ? "#000000" : `url(#${id}mid)`;
  const vtxFill = mono ? "#000000" : `url(#${id}vtx)`;
  return [
    `<g stroke="${stroke}" stroke-width="6.2" stroke-linecap="round">`,
    `<line x1="22" y1="18" x2="33.2" y2="44"/>`,
    `<line x1="78" y1="18" x2="66.8" y2="44"/>`,
    `<line x1="33.2" y1="44" x2="66.8" y2="44"/>`,
    `<line x1="33.2" y1="44" x2="50" y2="82"/>`,
    `<line x1="66.8" y1="44" x2="50" y2="82"/>`,
    `</g>`,
    `<circle cx="22" cy="18" r="7.5" fill="${topFill}"/>`,
    `<circle cx="78" cy="18" r="7.5" fill="${topFill}"/>`,
    `<circle cx="33.2" cy="44" r="6.9" fill="${midFill}"/>`,
    `<circle cx="66.8" cy="44" r="6.9" fill="${midFill}"/>`,
    `<circle cx="50" cy="82" r="9.0" fill="${vtxFill}"/>`,
  ].join("");
}

function tile({ rx = 22, s = 1, id = "v" } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${defs(id)}<rect width="100" height="100" rx="${rx}" fill="url(#${id}bg)"/><rect width="100" height="100" rx="${rx}" fill="url(#${id}top)"/><rect width="100" height="100" rx="${rx}" fill="url(#${id}glw)"/>${rx ? `<rect x="0.75" y="0.75" width="98.5" height="98.5" rx="${rx - 0.75}" fill="none" stroke="#ffffff" stroke-opacity="0.11" stroke-width="1.5"/>` : ""}<g transform="translate(${50 - 50 * s} ${50 - 50 * s}) scale(${s})">${glyph({ id })}</g></svg>`;
}

const wrap = (size, inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}">${inner}</svg>`;
const place = (k, opts) => `<g transform="translate(${512 - 50 * k} ${512 - 50.6 * k}) scale(${k})">${glyph(opts)}</g>`;

const src = root + "src-tauri/icon-src/";
writeFileSync(
  src + "app-icon.svg",
  wrap(1024, `${defs("a")}<rect x="100" y="100" width="824" height="824" rx="185" fill="url(#abg)"/><rect x="100" y="100" width="824" height="824" rx="185" fill="url(#atop)"/><rect x="100" y="100" width="824" height="824" rx="185" fill="url(#aglw)"/><rect x="103" y="103" width="818" height="818" rx="182" fill="none" stroke="#ffffff" stroke-opacity="0.11" stroke-width="6"/>${place(6.2, { id: "a" })}`),
);
writeFileSync(src + "bg.svg", wrap(1024, `${defs("b")}<rect width="1024" height="1024" fill="url(#bbg)"/><rect width="1024" height="1024" fill="url(#btop)"/><rect width="1024" height="1024" fill="url(#bglw)"/>`));
writeFileSync(src + "fg.svg", wrap(1024, `${defs("f")}${place(6.3, { id: "f" })}`));
writeFileSync(src + "mono.svg", wrap(1024, place(6.3, { mono: true })));
writeFileSync(src + "icon.json", JSON.stringify({ default: "app-icon.svg", bg_color: OBSIDIAN, android_bg: "bg.svg", android_fg: "fg.svg", android_fg_scale: 100, android_monochrome: "mono.svg" }) + "\n");

const out = root + "public/icons/";
const fav = tile({ rx: 22 });
writeFileSync(out + "favicon.svg", fav);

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
await png(repo + "fastlane/metadata/android/en-US/images/icon.png", 512, tile({ rx: 22 }));
await png(repo + "fastlane/metadata/android/es-ES/images/icon.png", 512, tile({ rx: 22 }));
// iOS rounds the corners itself and wants a full-bleed square: the macOS tile, margins and all, drew a frame inside
// the frame. Every file in the set keeps its name; the size comes from it ("AppIcon-20x20@3x.png" is 60 px).
const iosDir = root + "src-tauri/icons/ios/";
for (const f of readdirSync(iosDir).filter(f => f.endsWith(".png"))) {
  const m = /AppIcon-(\d+(?:\.\d+)?)(?:x[\d.]+)?@(\d)x/.exec(f);
  if (m) await png(iosDir + f, Math.round(+m[1] * +m[2]), tile({ rx: 0, s: 0.84 }));
}
await b.close();
console.log("futuristic AI 5-dot lattice icons regenerated ok");
