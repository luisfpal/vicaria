// Any speed the listener wants, not a fixed cycle: the chip shows the speed, and a tap opens a slider in 0.05 steps,
// a minus and a plus for the last nudge, and the speeds most people pick. Every player (an episode, Listen, a video)
// uses this one, each with the range its engine can play.
import { useEffect, useRef, useState } from "preact/hooks";
import { t } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";

const PRESETS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
export const fmtRate = (r: number) => String(Math.round(r * 100) / 100);
export const clampRate = (r: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(r * 20) / 20));

export function SpeedPicker({ rate, onRate, min = 0.5, max = 3, class: cls = "chip small" }: {
  rate: number;
  onRate: (r: number) => void;
  min?: number;
  max?: number;
  class?: string;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const set = (r: number) => onRate(clampRate(r, min, max));
  return (
    <span class="speed-wrap" ref={box}>
      <button type="button" class={cls} aria-haspopup="dialog" aria-expanded={open} aria-label={`${t("listen.speed")} ${fmtRate(rate)}×`} onClick={() => setOpen(!open)}>{fmtRate(rate)}×</button>
      {open && (
        <div class="speed-pop" role="dialog" aria-label={t("listen.speed")}>
          <div class="speed-row">
            <button type="button" class="icon" aria-label="−0.05" onClick={() => set(rate - 0.05)} disabled={rate <= min}>−</button>
            <b aria-live="polite">{fmtRate(rate)}×</b>
            <button type="button" class="icon" aria-label="+0.05" onClick={() => set(rate + 0.05)} disabled={rate >= max}>+</button>
          </div>
          <input type="range" min={min} max={max} step={0.05} value={rate} aria-label={t("listen.speed")} aria-valuetext={`${fmtRate(rate)}×`}
            onInput={e => set(Number((e.currentTarget as HTMLInputElement).value))} />
          <div class="speed-presets">
            {PRESETS.filter(p => p >= min && p <= max).map(p => (
              <button type="button" key={p} class={Math.abs(p - rate) < 0.001 ? "on" : ""} aria-pressed={Math.abs(p - rate) < 0.001} onClick={() => set(p)}>{fmtRate(p)}×</button>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
