// The cover of what sounds, as the lock screen wants it (a small JPEG), and its colour for the player. Made once each.
import { hue, imageUrl } from "./covers";
import type { LibraryBook } from "../core/read";

export interface Art { jpeg: string; tint: string }
const made = new Map<string, Promise<Art>>();
export function artOf(b?: LibraryBook): Promise<Art> {
  if (!b) return Promise.resolve({ jpeg: "", tint: "" });
  const k = `${b.id}|${b.cover ?? ""}`, plain = { jpeg: "", tint: `hsl(${hue(b.title + b.author)} 28% 32%)` };
  if (!made.has(k)) made.set(k, b.cover ? make(b.id, b.cover).catch(() => plain) : Promise.resolve(plain));
  return made.get(k)!;
}

async function make(id: string, path: string): Promise<Art> {
  const url = await imageUrl(id, path); if (!url) throw new Error("no cover");
  const img = new Image(); img.src = url; await img.decode();
  const k = Math.min(1, 512 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(img, 0, 0, c.width, c.height);
  const jpeg = c.toDataURL("image/jpeg", 0.84);
  // its colour: the average of its pixels, the vivid ones counting most, so a white margin does not wash it out
  g.drawImage(c, 0, 0, c.width, c.height, 0, 0, 16, 16);
  const px = g.getImageData(0, 0, 16, 16).data, sum = [0, 0, 0]; let all = 0;
  for (let i = 0; i < px.length; i += 4) { const [r, gr, b] = [px[i], px[i + 1], px[i + 2]], w = 1 + (Math.max(r, gr, b) - Math.min(r, gr, b)) / 8; sum[0] += r * w; sum[1] += gr * w; sum[2] += b * w; all += w; }
  return { jpeg, tint: `rgb(${sum.map(x => Math.round(x / all)).join(" ")})` };
}
