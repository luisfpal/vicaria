// In the dark theme a page of a PDF is turned over, so its white paper is dark. A photograph must not be: a face came out as
// its negative. The photographs are laid over the page as they were printed; a chart on white paper stays with the page.
export interface Box { x: number; y: number; w: number; h: number } // in parts of the page

// PDF.js tells three corners of every picture it drew, in parts of the page
export function boxes(corners: ArrayLike<number>): Box[] {
  const out: Box[] = [], hold = (v: number) => Math.min(1, Math.max(0, v));
  for (let i = 0; i + 5 < corners.length; i += 6) {
    const [ax, ay, bx, by, cx, cy] = Array.from({ length: 6 }, (_, k) => corners[i + k]), xs = [ax, bx, cx, bx + cx - ax], ys = [ay, by, cy, by + cy - ay];
    const x = hold(Math.min(...xs)), y = hold(Math.min(...ys)), w = hold(Math.max(...xs)) - x, h = hold(Math.max(...ys)) - y;
    if (w > 0.03 && h > 0.02 && w * h > 0.002) out.push({ x, y, w, h });
  }
  return out.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, 60);
}
// Drawn on white, or scanned from paper, also paper gone yellow? One light tone fills it, and it goes dark with the page
export function onPaper(px: Uint8ClampedArray): boolean {
  const tones = new Array<number>(18).fill(0), all = px.length / 4; let white = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (Math.min(px[i], px[i + 1], px[i + 2]) > 225) white++;
    tones[1 + (px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11 >> 4)]++;
  }
  const most = tones.indexOf(Math.max(...tones));
  return white > all * 0.4 || most > 10 && tones[most - 1] + tones[most] + tones[most + 1] > all * 0.6;
}

export function layPhotos(page: HTMLElement, corners?: ArrayLike<number>) {
  for (const old of page.querySelectorAll(".photo")) old.remove();
  const from = page.querySelector("canvas"); if (!from || !corners || document.documentElement.dataset.theme !== "dark") return;
  const small = document.createElement("canvas"); small.width = small.height = 32; const s = small.getContext("2d", { willReadFrequently: true })!;
  const all = boxes(corners), laid: Box[] = [], inside = (a: Box, b: Box) => a.x >= b.x - 0.002 && a.y >= b.y - 0.002 && a.x + a.w <= b.x + b.w + 0.002 && a.y + a.h <= b.y + b.h + 0.002;
  for (const b of all) {
    if (laid.some(l => inside(b, l))) continue;
    const at = [Math.round(b.x * from.width), Math.round(b.y * from.height), Math.max(1, Math.round(b.w * from.width)), Math.max(1, Math.round(b.h * from.height))] as const;
    s.drawImage(from, ...at, 0, 0, 32, 32); if (onPaper(s.getImageData(0, 0, 32, 32).data)) continue;
    const c = document.createElement("canvas"); c.className = "photo"; c.setAttribute("aria-hidden", "true"); [, , c.width, c.height] = at;
    c.getContext("2d")!.drawImage(from, ...at, 0, 0, c.width, c.height);
    c.style.cssText = `left:${b.x * 100}%;top:${b.y * 100}%;width:${b.w * 100}%;height:${b.h * 100}%`;
    from.after(c); laid.push(b);
  }
}
