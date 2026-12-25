// A podcast's picture is square and a video's is wide: cut to a book's shape they lose their name ("ounder"). Such a
// picture is shown whole. A square one goes on above and below in the colours of its own edges; a wide one lies on a
// soft, darker copy of itself, made from a few of its points, so no blur is computed while the shelf
// scrolls. Its own file: the first script of a library of books does not carry it (covers.tsx loads it).
export function whole(img: HTMLImageElement) {
  const w = img.naturalWidth, h = img.naturalHeight, wide = w > h * 1.3;
  const draw = (cw: number, ch: number, paint: (g: CanvasRenderingContext2D) => void) => { const c = document.createElement("canvas"); c.width = cw; c.height = ch; const g = c.getContext("2d"); if (g) { g.imageSmoothingQuality = "high"; paint(g); } return c; };
  const row = Math.max(1, Math.round(h / 40)), across = Math.min(w, h * 2 / 3);
  const few = wide ? draw(4, 6, g => g.drawImage(img, (w - across) / 2, 0, across, h, 0, 0, 4, 6))
    : draw(1, 6, g => { g.drawImage(img, 0, 0, w, row, 0, 0, 1, 3); g.drawImage(img, 0, h - row, w, row, 0, 3, 1, 3); });
  const back = wide ? draw(48, 72, g => { g.drawImage(few, 0, 0, 48, 72); g.fillStyle = "rgb(0 0 0 / .3)"; g.fillRect(0, 0, 48, 72); }) : few;
  img.style.background = `url(${back.toDataURL()}) center / 100% 100%`; img.classList.add("art");
}
