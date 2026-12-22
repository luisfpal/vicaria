// Where the Ideas graph draws each name: pure, so it is tested without WebGL.
export interface LabelSpot { id: string; x: number; y: number; r: number; w: number; rank: number; forced: boolean }
/** Each name to the side of its dot where it stays inside [0, width], off the obstacles (other dots, the zoom buttons)
 * and clear of the names placed before it (highest rank first, toward the middle by preference); null when neither side
 * has room, unless the name is forced. Boxes are [left, top, right, bottom]. */
export function placeLabels(items: LabelSpot[], width: number, height: number, obstacles: number[][] = []): Map<string, "left" | "right" | null> {
  const boxes: number[][] = [...obstacles], out = new Map<string, "left" | "right" | null>();
  const free = (b: number[]) => b[0] >= 0 && b[2] <= width && !boxes.some(o => b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3]);
  for (const it of [...items].sort((p, q) => q.rank - p.rank)) {
    const right = [it.x + it.r, it.y - height / 2, it.x + it.r + it.w, it.y + height / 2], left = [it.x - it.r - it.w, it.y - height / 2, it.x - it.r, it.y + height / 2];
    const [first, second] = it.x > width * 0.55 ? [left, right] : [right, left];
    const box = free(first) ? first : free(second) ? second : it.forced ? first : null;
    if (box) boxes.push(box);
    out.set(it.id, box === null ? null : box === left ? "left" : "right");
  }
  return out;
}
