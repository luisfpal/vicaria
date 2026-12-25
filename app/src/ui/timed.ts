// A transcript whose paragraphs carry their time (a video's, an episode's): each shows it, the one being said is
// marked as it is said and the page goes along with it, and the player's line takes its shape and its chapters.
import { formatTimestamp } from "../core/timestamp";
import { podKey } from "../core/listen-state";
import { clock, drawLine, sound } from "../core/sound";
import { cachedSection } from "./bookcache";

let touched = 0; // the reader moved the page by hand
for (const ev of ["wheel", "touchmove"]) addEventListener(ev, () => { touched = Date.now(); }, { passive: true });

export function follow(root: HTMLElement, { ytId, audioUrl, book, sections }: { ytId: string | null; audioUrl?: string; book: string; sections: number }): () => void {
  const id = ytId ? `yt:${ytId}` : podKey(audioUrl!);
  for (const b of root.querySelectorAll<HTMLElement>("[data-b][id*='-yt-']")) {
    const sec = b.id.match(/-yt-(\d+)$/)?.[1]; if (!sec) continue;
    b.dataset.ytSec = sec;
    // a chapter's heading already shows its time: the paragraph right under it does not repeat it
    const over = b.previousElementSibling as HTMLElement | null;
    if (over?.tagName === "H2" && over.dataset.ytSec && Math.abs(+over.dataset.ytSec - +sec) <= 5) delete b.dataset.ytTs;
    else b.dataset.ytTs = formatTimestamp(+sec);
  }
  const ps = [...root.querySelectorAll<HTMLElement>("p[data-yt-sec]")], at = ps.map(p => +p.dataset.ytSec!);
  let now = -1;
  const mark = () => {
    const on = sound.get()?.id === id, t = clock.get().at + 0.5;
    let a = -1; if (on) for (let lo = 0, hi = at.length - 1; lo <= hi;) { const m = (lo + hi) >> 1; if (at[m] <= t) { a = m; lo = m + 1; } else hi = m - 1; }
    if (a === now) return;
    const was = ps[now], is = ps[a]; now = a;
    was?.classList.remove("said"); is?.classList.add("said");
    // a reader who was with it goes along; one who scrolled elsewhere is left where they are
    if (!was || !is || !sound.get()?.playing || Date.now() - touched < 4000) return;
    const r = was.getBoundingClientRect(), n = is.getBoundingClientRect();
    if (r.bottom > 60 && r.top < innerHeight && (n.top < 90 || n.bottom > (document.querySelector(".player")?.getBoundingClientRect().top ?? innerHeight - 160) - 12)) scrollBy({ top: n.top - innerHeight * 0.3, behavior: "smooth" });
  };
  const offs = [clock.sub(mark), sound.sub(mark)]; mark();
  void outline({ id, book, sections }).catch(() => {});
  return () => { offs.forEach(f => f()); ps[now]?.classList.remove("said"); };
}

// the words of the whole transcript over time, from every section's text (only one of them is on the page)
async function outline({ id, book, sections }: { id: string; book: string; sections: number }) {
  const parts: { at: number; weight: number }[] = [], marks: { at: number; title: string }[] = [];
  for (let k = 0; k < sections; k++) {
    const html = (await cachedSection(book, k))?.html ?? "";
    for (const m of html.matchAll(/<(p|h2|h3)\b[^>]*\bid="[^"]*yt-(\d+)"[^>]*>([\s\S]*?)<\/\1>/g)) {
      const text = m[3].replace(/<[^>]+>/g, " ").trim();
      if (m[1] === "p") parts.push({ at: +m[2], weight: text.split(/\s+/).length }); else marks.push({ at: +m[2], title: text.replace(/\s+/g, " ") });
    }
  }
  if (parts.length) drawLine(id, parts, marks);
}
