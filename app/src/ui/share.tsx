// Lazy-loaded 1-tap Share Card dialog: museum-grade PNG quote card + copy + X / WhatsApp / Telegram.
// Loaded only when the user clicks Share, so initial JS stays untouched.
import "../core/i18n-more";
import { Icon, ICON } from "./icons";
import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { cleanShareText, formatAttribution, formatShareText, shareUrls, wrapCardLines, type CardTheme, type SharePayload } from "../core/share-card";
import { toast } from "./state";
import { t } from "../core/i18n";

const PALETTES: Record<CardTheme, { bg1: string; bg2: string; ink: string; muted: string; accent: string; ember: string; line: string }> = {
  obsidian: { bg1: "#141822", bg2: "#080a10", ink: "#f3f5f8", muted: "#94a3b8", accent: "#cbd5e1", ember: "#38bdf8", line: "rgba(255,255,255,0.12)" },
  paper: { bg1: "#f9f5ec", bg2: "#efe7d6", ink: "#1c1915", muted: "#6b6358", accent: "#334155", ember: "#0284c7", line: "rgba(28,25,21,0.12)" },
  ink: { bg1: "#ffffff", bg2: "#f5f7fa", ink: "#111318", muted: "#5c6270", accent: "#334155", ember: "#0ea5e9", line: "rgba(17,19,24,0.10)" },
};

export function drawQuoteCard(canvas: HTMLCanvasElement, payload: SharePayload, theme: CardTheme) {
  const W = 1080, H = 1080;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const p = PALETTES[theme];
  // Subtle editorial gradient surface
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, p.bg1);
  grad.addColorStop(1, p.bg2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Hairline editorial frame
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, W - 96, H - 96);

  // Top accent rule & optional domain pill
  const padX = 108;
  ctx.fillStyle = p.accent;
  ctx.fillRect(padX, 114, 56, 5);
  if (payload.domain) {
    ctx.font = "600 22px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    ctx.fillStyle = p.accent;
    ctx.fillText(payload.domain.toUpperCase(), padX + 76, 124);
  }

  // Quote body sized gracefully to length
  const quote = cleanShareText(payload.text, 460);
  const big = quote.length < 150;
  const fontSize = big ? 48 : quote.length < 280 ? 38 : 32;
  const lineH = Math.round(fontSize * 1.42);
  const maxChars = big ? 32 : quote.length < 280 ? 40 : 48;
  const lines = wrapCardLines(quote, maxChars, 11);

  ctx.fillStyle = p.ink;
  ctx.font = `400 ${fontSize}px Georgia, 'Iowan Old Style', 'Palatino Linotype', serif`;
  const blockH = lines.length * lineH;
  const startY = Math.max(210, Math.round((H - 220 - blockH) / 2) + 60);
  lines.forEach((line, idx) => {
    ctx.fillText(line, padX, startY + idx * lineH);
  });

  // Optional personal takeaway/note
  let cursorY = startY + lines.length * lineH + 28;
  if (payload.note?.trim()) {
    const noteLines = wrapCardLines(payload.note.trim(), 54, 3);
    ctx.fillStyle = p.muted;
    ctx.font = "italic 26px Georgia, serif";
    noteLines.forEach((line, idx) => {
      ctx.fillText(line, padX, cursorY + idx * 36);
    });
    cursorY += noteLines.length * 36 + 16;
  }

  // Attribution
  const attr = formatAttribution(payload);
  if (attr) {
    ctx.fillStyle = p.muted;
    ctx.font = "500 26px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
    const attrLines = wrapCardLines(attr, 52, 2);
    attrLines.forEach((line, idx) => {
      ctx.fillText(line, padX, Math.min(H - 170, cursorY + 18) + idx * 34);
    });
  }

  // Bottom bar: subtle geometric V-graph mark + Vicaria wordmark
  const gy = H - 102;
  ctx.strokeStyle = p.line;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(padX, gy - 36);
  ctx.lineTo(W - padX, gy - 36);
  ctx.stroke();

  // Mini 5-dot V-lattice icon (consistent with app icon)
  const gx = padX, gm = gy + 4;
  const pts: [number, number][] = [
    [gx + 2, gm - 16],
    [gx + 10, gm - 2],
    [gx + 18, gm + 12],
    [gx + 26, gm - 2],
    [gx + 34, gm - 16],
  ];
  ctx.strokeStyle = p.accent;
  ctx.lineWidth = 2.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.moveTo(pts[1][0], pts[1][1]);
  ctx.lineTo(pts[3][0], pts[3][1]);
  ctx.stroke();
  pts.forEach(([x, y], i) => {
    ctx.fillStyle = i === 2 ? p.ember : p.accent;
    ctx.beginPath();
    ctx.arc(x, y, i === 2 ? 4.4 : 3.6, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.fillStyle = p.muted;
  ctx.font = "600 24px -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";
  ctx.fillText("Vicaria", gx + 48, gm + 8);
}

function ShareDialog({ payload, onClose }: { payload: SharePayload; onClose: () => void }) {
  const [theme, setTheme] = useState<CardTheme>(() => document.documentElement.dataset.theme === "dark" ? "obsidian" : "paper");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const urls = shareUrls(payload);

  useEffect(() => {
    if (canvasRef.current) drawQuoteCard(canvasRef.current, payload, theme);
  }, [payload, theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function copyText() {
    try {
      await navigator.clipboard.writeText(formatShareText(payload));
      toast(t("share.copied"));
    } catch { toast(t("share.copyFailed")); }
  }

  async function saveOrSharePng() {
    const c = canvasRef.current;
    if (!c) return;
    const blob = await new Promise<Blob | null>(ok => c.toBlob(ok, "image/png"));
    if (!blob) return;
    const file = new File([blob], "vicaria-quote.png", { type: "image/png" });
    const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
    if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], text: formatShareText(payload) });
        return;
      } catch { /* user cancelled or desktop fallback -> download */ }
    }
    const u = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = u;
    a.download = "vicaria-quote.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
    toast(t("share.downloaded"));
  }

  return (
    <div class="share-backdrop" role="dialog" aria-modal="true" aria-label={t("share.title")} onClick={onClose}>
      <div class="share-modal" onClick={e => e.stopPropagation()}>
        <div class="row share-head">
          <b>{t("share.title")}</b>
          <button type="button" class="icon" aria-label={t("wiser.close")} onClick={onClose}><Icon d={ICON.close} size={20} /></button>
        </div>
        <canvas ref={canvasRef} class="share-preview" aria-label={t("share.cardPreview")} />
        <div class="row share-themes">
          <div class="seg" role="group" aria-label={t("share.style")}>
            {(["obsidian", "paper", "ink"] as CardTheme[]).map(k => (
              <button key={k} type="button" class={`chip small ${theme === k ? "on" : ""}`} aria-pressed={theme === k} onClick={() => setTheme(k)}>
                {t(`share.theme.${k}`)}
              </button>
            ))}
          </div>
        </div>
        <div class="row share-actions">
          <button type="button" class="btn" onClick={() => void saveOrSharePng()}>{t("share.savePng")}</button>
          <button type="button" class="btn ghost" onClick={() => void copyText()}>{t("share.copyText")}</button>
        </div>
        <div class="row share-social">
          <a class="chip small" href={urls.x} target="_blank" rel="noopener noreferrer">X</a>
          <a class="chip small" href={urls.whatsapp} target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a class="chip small" href={urls.telegram} target="_blank" rel="noopener noreferrer">Telegram</a>
        </div>
      </div>
    </div>
  );
}

let activeHost: HTMLElement | null = null;
export function openShare(payload: SharePayload) {
  if (activeHost) {
    render(null, activeHost);
    activeHost.remove();
    activeHost = null;
  }
  const host = document.createElement("div");
  document.body.appendChild(host);
  activeHost = host;
  const close = () => {
    if (activeHost === host) activeHost = null;
    render(null, host);
    host.remove();
  };
  render(<ShareDialog payload={payload} onClose={close} />, host);
}
