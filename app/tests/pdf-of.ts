// A PDF written by hand. A line is runs of [size, text, font, rise] drawn one after another, as TeX does.
type Run = [size: number, text: string, font?: "F1" | "F2", rise?: number];
export interface Line { x: number; y: number; runs: Run[]; up?: boolean }
export const line = (x: number, y: number, ...runs: Run[]): Line => ({ x, y, runs });
export function pdfOf(pages: Line[][], outline: [title: string, page: number][] = []): Uint8Array {
  const str = (s: string) => `(${s.replace(/[\\()]/g, "\\$&")})`;
  const objs: string[] = [];
  const add = (s: string) => objs.push(s);
  const pageNo = (i: number) => 5 + i * 2, out0 = 5 + pages.length * 2;
  add(`<< /Type /Catalog /Pages 2 0 R ${outline.length ? `/Outlines ${out0} 0 R` : ""} >>`);
  add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageNo(i)} 0 R`).join(" ")}] >>`);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>");
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>");
  pages.forEach((lines, i) => {
    const body = lines.map(l => `BT ${l.up ? `0 1 -1 0 ${l.x} ${l.y} Tm` : `${l.x} ${l.y} Td`} ${l.runs.map(([s, t, f = "F1", rise = 0]) => `/${f} ${s} Tf ${rise} Ts ${str(t)} Tj`).join(" ")} ET`).join("\n");
    add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageNo(i) + 1} 0 R >>`);
    add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  });
  if (outline.length) {
    add(`<< /Type /Outlines /First ${out0 + 1} 0 R /Last ${out0 + outline.length} 0 R /Count ${outline.length} >>`);
    outline.forEach(([t, p], i) => add(`<< /Title ${str(t)} /Parent ${out0} 0 R /Dest [${pageNo(p)} 0 R /XYZ 0 780 0] ${i ? `/Prev ${out0 + i} 0 R` : ""} ${i < outline.length - 1 ? `/Next ${out0 + i + 2} 0 R` : ""} >>`));
  }
  let s = "%PDF-1.4\n"; const at: number[] = [];
  objs.forEach((o, i) => { at.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map(a => `${String(a).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
