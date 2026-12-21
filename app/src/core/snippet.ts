// The words around a search hit, cut at word edges ("…ilure" read as a typo), with "…" only where text was cut.
export function around(t: string, i: number, n: number): { before: string; after: string } {
  let a = Math.max(0, i - 50), z = Math.min(t.length, i + n + 70);
  if (a > 0) { const sp = t.indexOf(" ", a); a = sp >= 0 && sp < i ? sp + 1 : a; }
  if (z < t.length) { const sp = t.lastIndexOf(" ", z); z = sp > i + n ? sp : z; }
  return { before: (a > 0 ? "…" : "") + t.slice(a, i), after: t.slice(i + n, z) + (z < t.length ? "…" : "") };
}
