import { useEffect, useRef, useState } from "preact/hooks";
import { image } from "../core/read";

const urls = new Map<string, Promise<string | null>>();
export function imageUrl(book: string, path: string): Promise<string | null> {
  const k = book + "|" + path;
  if (!urls.has(k)) urls.set(k, image(book, path).then(b => (b ? URL.createObjectURL(b) : null)).catch(() => null));
  return urls.get(k)!;
}

export const hue = (s: string) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

// the length of a title's longest word (a line may also end at a hyphen: "Self-Reliance"): the cover sizes the title so that word fits (styles.css .book-card .cover strong)
const longWord = (t: string) => Math.max(0, ...t.split(/[\s-]+/).map(w => w.length));
export function Cover(p: { id?: string; cover?: string | null; title: string; author: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!p.id || !p.cover || !ref.current) return;
    const io = new IntersectionObserver(es => { if (es.some(e => e.isIntersecting)) { io.disconnect(); imageUrl(p.id!, p.cover!).then(setSrc); } }, { rootMargin: "400px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [p.id, p.cover]);
  return (
    <div ref={ref} class="cover" aria-hidden="true" data-i={p.title.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase()} style={{ background: `hsl(${hue(p.title + p.author)} 28% 32%)` }}>
      <strong style={{ "--w": Math.max(8, longWord(p.title)) }}>{p.title}</strong><em>{p.author}</em>
      {src && <img src={src} alt="" onLoad={e => { const i = e.target as HTMLImageElement, ok = () => i.classList.add("ok"); if (i.naturalWidth < i.naturalHeight * .85) ok(); else void import("./cover-art").then(m => { m.whole(i); ok(); }).catch(ok); }} />}
    </div>
  );
}
