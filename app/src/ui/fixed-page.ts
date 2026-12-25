// A fixed-layout page (a comic, a picture book, a fixed EPUB): the page as its maker laid it out, in a sandboxed frame
// with its pictures, scaled to fit the screen. Loaded only when a book has such pages.
import { imageUrl } from "./covers";
import type { Section } from "../core/types";

export function drawFixed(el: HTMLElement, sec: Section, title: string, id: string): () => void {
  const { w: W, h: H } = sec.fixed!;
  const fr = document.createElement("iframe");
  fr.setAttribute("sandbox", "allow-same-origin");
  fr.title = title; fr.className = "fixed-page";
  const paths = [...new Set([...sec.html.matchAll(/vic-res:([^"')\s]+)/g)].map(m => m[1]))];
  void Promise.all(paths.map(p => imageUrl(id, p).then(u => [p, u] as const))).then(pairs => {
    let html = sec.html; for (const [p, u] of pairs) if (u) html = html.split(`vic-res:${p}`).join(u);
    fr.srcdoc = html;
  });
  // a page that is one picture is drawn as one: the frame swallows every touch, and a comic could not be made larger on a phone
  const words = sec.html.replace(/^[\s\S]*<body\b[^>]*>|<style\b[\s\S]*?<\/style>|<[^>]+>/gi, "").trim();
  const alone = paths.length === 1 && !words && /\.(jpe?g|png|gif|webp|avif|svg)$/i.test(paths[0]) ? new Image() : null;
  if (alone) {
    alone.alt = /<img\b[^>]*\balt="([^"]*)"/i.exec(sec.html)?.[1] ?? ""; alone.className = "fixed-page";
    void imageUrl(id, paths[0]).then(u => { if (u) alone.src = u; else alone.replaceWith(fr); });
  }
  const wrap = document.createElement("div"); wrap.className = "fixed-wrap"; wrap.append(alone ?? fr); el.append(wrap);
  const fit = () => { const s = Math.min(el.clientWidth / W, (innerHeight - 120) / H); for (const it of [fr, alone]) if (it) { it.style.width = W + "px"; it.style.height = H + "px"; it.style.transform = `scale(${s})`; } wrap.style.height = H * s + "px"; wrap.style.width = W * s + "px"; };
  fit(); addEventListener("resize", fit);
  return () => removeEventListener("resize", fit);
}
