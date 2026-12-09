// Can a reader move a node in the Ideas graph? Finds a node by its colour in a screenshot, drags it 120 px with the
// mouse (desktop) or a finger (phone: real touch events through CDP), and compares the pixels before and after.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
const r = {};
// centre of the largest blob of node colour (the gold hubs, (156, 108, 29) in light mode; the first version looked for a
// beige no node has, matched two stray pixels and dragged empty stage, which pans the view), inside the graph box
const FIND = `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB"); W, H = im.size; px = im.load()
x0, y0, x1, y1 = map(int, sys.argv[2:6])
pts = [(x, y) for y in range(max(0,y0), min(H,y1), 2) for x in range(max(0,x0), min(W,x1), 2) if abs(px[x, y][0] - 156) < 24 and abs(px[x, y][1] - 108) < 24 and px[x, y][2] < 70]
if not pts: print("none"); sys.exit()
cx = sorted(p[0] for p in pts)[len(pts)//2]; cy = sorted(p[1] for p in pts)[len(pts)//2]
best = min(pts, key=lambda p: (p[0]-cx)**2 + (p[1]-cy)**2)
near = lambda q: sum(1 for p in pts if abs(p[0]-q[0]) < 10 and abs(p[1]-q[1]) < 10)
# a second node far from the first: it must stay where it is, or the finger panned the view instead of dragging
far = sorted((p for p in pts[::7] if near(p) >= 20), key=lambda p: -((p[0]-best[0])**2 + (p[1]-best[1])**2))
ref = far[0] if far else best
print(best[0], best[1], near(best), len(pts), ref[0], ref[1])
`;
const find = (png, box) => execFileSync("python3", ["-c", FIND, png, ...[box.x, box.y, box.x + box.width, box.y + box.height].map(Math.round).map(String)]).toString().trim().split(" ");
const count = (png, x, y) => Number(execFileSync("python3", ["-c", `
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert("RGB"); px = im.load(); x, y = int(sys.argv[2]), int(sys.argv[3])
print(sum(1 for i in range(x-9, x+10) for j in range(y-9, y+10) if abs(px[i, j][0] - 156) < 24 and abs(px[i, j][1] - 108) < 24 and px[i, j][2] < 70))
`, png, String(x), String(y)]).toString());
export default async ({ page, base, shot, form, out }) => {
  await page.goto(base + "/ideas"); await page.waitForTimeout(1200);
  await page.getByRole("tab", { name: "Graph" }).click();
  await page.waitForTimeout(4000);
  const canvas = page.locator(".graphbox canvas").last(); await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  const box = await canvas.boundingBox();
  const before = await shot("graph-before");
  const [x, y, here, , rx, ry] = find(before, box).map(Number);
  if (!x || here < 20) { r.error = `no node found (a blob of ${here || 0} pixels is not a node)`; return; }
  const to = { x: x + 120, y: y + 60 };
  if (form === "desktop") {
    await page.mouse.move(x, y); await page.mouse.down(); for (let i = 1; i <= 12; i++) await page.mouse.move(x + 10 * i, y + 5 * i); await page.mouse.up();
  } else {
    const cdp = await page.context().newCDPSession(page);
    const touch = (type, p) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: p ? [{ x: p.x, y: p.y }] : [] });
    await touch("touchStart", { x, y }); for (let i = 1; i <= 12; i++) { await touch("touchMove", { x: x + 10 * i, y: y + 5 * i }); await page.waitForTimeout(16); } await touch("touchEnd");
  }
  await page.waitForTimeout(1200);
  const after = await shot("graph-after");
  Object.assign(r, { from: { x, y }, to, atStartBefore: here, atStartAfter: count(after, x, y), atEndAfter: count(after, to.x, to.y), atEndBefore: count(before, to.x, to.y), other: { x: rx, y: ry }, otherBefore: count(before, rx, ry), otherAfter: count(after, rx, ry) });
  console.log(JSON.stringify(r));
};
export const checks = [
  ["a dragged node moves to where it was dropped", () => r.error ? r.error : (r.atEndAfter > r.atEndBefore + 20 && r.atStartAfter < r.atStartBefore) || JSON.stringify(r)],
  // a pan also puts the node under the finger; only a drag leaves the rest of the graph where it was
  ["the rest of the graph stays put (a drag, not a pan)", () => r.error ? r.error : r.otherAfter >= r.otherBefore * 0.6 || JSON.stringify(r)],
];
