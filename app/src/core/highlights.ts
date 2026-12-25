// Colour drawn over the text without touching the page (the CSS Custom Highlight API), the only place that does it.
// WebKit (Mac, iPhone, iPad, Linux) leaves the old colour on the screen when a set of ranges is replaced or deleted, so
// a sentence read aloud stayed marked in the paragraph before. Emptying the old set first makes it repaint.
interface Set0 { priority: number; clear(): void }
const reg = () => (globalThis as { CSS?: { highlights?: Map<string, Set0> } }).CSS?.highlights;
const Made = () => (globalThis as { Highlight?: new (...r: Range[]) => Set0 }).Highlight;
export const canColour = () => !!reg() && !!Made();
export const coloured = () => [...(reg()?.keys() ?? [])];
export function colour(name: string, ranges: Range[], priority = 0) {
  const all = reg(), H = Made(); if (!all || !H) return;
  all.get(name)?.clear();
  if (!ranges.length) { all.delete(name); return; }
  const h = new H(...ranges); h.priority = priority; all.set(name, h);
}
