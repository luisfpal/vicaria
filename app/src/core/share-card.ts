// Pure share-card formatting, social intent URLs, and line wrapping (zero DOM dependency).
export type CardTheme = "obsidian" | "paper" | "ink";

export interface SharePayload {
  text: string;
  note?: string;
  author?: string;
  source?: string;
  domain?: string;
}

export function cleanShareText(s: string, max = 560): string {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t;
}

export function formatAttribution(p: SharePayload): string {
  return [p.author?.trim(), p.source?.trim()].filter(Boolean).join(", ");
}

export function formatShareText(p: SharePayload): string {
  const quote = cleanShareText(p.text, 600);
  const note = p.note?.trim() ? `\n\n${cleanShareText(p.note, 240)}` : "";
  const attr = formatAttribution(p);
  const tail = attr ? `\n\n${attr}` : "";
  return `"${quote}"${note}${tail}`;
}

export function shareUrls(p: SharePayload): { x: string; whatsapp: string; telegram: string } {
  const full = formatShareText(p);
  const shortForX = full.length > 270 ? `"${cleanShareText(p.text, 200)}"${formatAttribution(p) ? `\n\n${formatAttribution(p)}` : ""}` : full;
  return {
    x: `https://x.com/intent/tweet?text=${encodeURIComponent(shortForX)}`,
    whatsapp: `https://wa.me/?text=${encodeURIComponent(full)}`,
    telegram: `https://t.me/share/url?url=${encodeURIComponent("https://github.com/luisfpal/vicaria")}&text=${encodeURIComponent(full)}`,
  };
}

export function wrapCardLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  if (!words.length) return [];
  const lines: string[] = [];
  let cur = "";
  let i = 0;
  for (; i < words.length; i++) {
    const w = words[i];
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += " " + w;
    } else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) {
        i++;
        break;
      }
    }
  }
  if (cur) {
    const remaining = words.slice(i);
    let tail = remaining.length ? `${cur} ${remaining.join(" ")}` : cur;
    if (tail.length > maxChars) tail = tail.slice(0, maxChars - 1).trimEnd() + "…";
    lines.push(tail);
  }
  return lines.slice(0, maxLines);
}
