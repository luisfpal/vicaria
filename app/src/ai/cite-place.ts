// Where a citation opens. The model cites a passage by its first paragraph, and a passage joins several short ones: an
// answer about the third opened the first, a screen too early. The words of the answer beside the number say which.
import { passages, section } from "../core/read";
import { fold } from "../core/find";
import { terms } from "./retrieve";

// the paragraph of a passage that shares the most with what was said; the first one when nothing tells them apart
export function nearest(blocks: string[], b0: number, b1: number, said: string): number {
  const words = [...new Set(terms(said))].filter(w => w.length > 2 || /\d/.test(w)).map(w => w.replace(/(?<=\p{L}{4})(?:ing|ed|es|s)$/u, ""));
  const texts = blocks.slice(b0, b1 + 1).map(b => ` ${terms(fold(b)).join(" ")}`), score = texts.map(() => 0);
  for (const w of words) { const at = texts.flatMap((x, i) => x.includes(` ${w}`) ? [i] : []); for (const i of at) score[i] += w.length / at.length; } // a word of every paragraph tells nothing apart
  let top = 0; score.forEach((s, i) => { if (s > score[top]) top = i; });
  return b0 + top;
}

// what an answer says up to this number, from the one before it
export function saidBefore(chip: HTMLElement): string {
  const all = chip.closest("p,li,td,blockquote,h1,h2,h3,h4") ?? chip.parentElement!, r = document.createRange();
  const before = [...all.querySelectorAll("button.cite")].filter(c => c.compareDocumentPosition(chip) & Node.DOCUMENT_POSITION_FOLLOWING).pop();
  r.selectNodeContents(all); r.setEndBefore(chip); if (before) r.setStartAfter(before);
  if (r.toString().trim().length > 24) return r.toString();
  r.setStart(all, 0); return r.toString();
}

export async function placeOf(book: string, id: string, said: string): Promise<[number, number]> {
  const [s, b] = id.split(".").map(Number) as [number, number];
  const p = (await passages(book).catch(() => undefined))?.find(x => x.section === s && x.b0 === b);
  if (!p || p.b1 <= p.b0) return [s, b];
  return [s, nearest((await section(book, s).catch(() => undefined))?.blocks ?? [], p.b0, p.b1, said)];
}
