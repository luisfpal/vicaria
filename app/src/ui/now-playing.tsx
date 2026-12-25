// The one player, for every sound the app makes, always at the bottom, always in the same shape. On the page of what
// sounds (or of an episode or a video that could) it is whole: the line of the item, drawn from its own words, and
// five controls. Everywhere else, and while reading down a page, it is a slim bar with the cover, the title and pause.
// The speed is set in place: the line itself becomes the ruler, and back and forward become minus and plus.
import { render } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { FunctionComponent } from "preact";
import "./now-playing.css";
import { covered, go, library, route, setLength, setProgress, store, use } from "./state";
import { Cover } from "./covers";
import { artOf } from "./art";
import { Icon, ICON } from "./icons";
import { Row, Sheet } from "./sheet";
import { t } from "../core/i18n";
import "../core/i18n-more";
import { formatTimestamp } from "../core/timestamp";
import { clampRate, clock, extras, fmtRate, lines, ready, shapeOf, skip, SKIP, sound, type Sound } from "../core/sound";
import { setArt, startCard } from "../core/media-card";

const BARS = 61, FLAT: number[] = new Array(BARS).fill(0.22);
const PLAY = "M7.5 4.7a1 1 0 0 1 1.5-.87l10.4 7.3a1 1 0 0 1 0 1.74L9 20.17a1 1 0 0 1-1.5-.87z";
const PAUSE = "M6.5 4.5h3.2a.8.8 0 0 1 .8.8v13.4a.8.8 0 0 1-.8.8H6.5a.8.8 0 0 1-.8-.8V5.3a.8.8 0 0 1 .8-.8zM14.3 4.5h3.2a.8.8 0 0 1 .8.8v13.4a.8.8 0 0 1-.8.8h-3.2a.8.8 0 0 1-.8-.8V5.3a.8.8 0 0 1 .8-.8z";
// On a phone, reading down a page both bars step back, and the way up, the top and the end bring them back
// (html.down also moves the reader's own bar). Only the reader's hand counts, not a page that follows a voice.
const down = store(false);
{
  let last = 0, turn = 0, by = false, rest = 0;
  const set = (v: boolean) => { if (v === down.get()) return; down.set(v); document.documentElement.classList.toggle("down", v); };
  const still = () => { clearTimeout(rest); rest = window.setTimeout(() => { by = false; }, 200); }; // a tap that wobbles scrolls nothing and must not count later
  for (const e of ["wheel", "touchmove", "keydown"]) addEventListener(e, () => { by = true; still(); }, { passive: true });
  addEventListener("scroll", () => {
    const y = scrollY; still();
    if (innerWidth >= 720 || y < 60 || y + innerHeight > document.documentElement.scrollHeight - 120) { set(false); last = turn = y; return; }
    if (!by) { last = turn = y; return; }
    if ((y > last) !== (last > turn)) turn = last;
    last = y; if (y - turn > 90) set(true); else if (turn - y > 40) set(false);
  }, { passive: true });
  route.sub(() => { by = false; set(false); });
}
const clamp = (x: number) => Math.min(1, Math.max(0, x));

const SkipIcon = ({ back }: { back?: boolean }) => (
  <svg width="30" height="30" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
    <g transform={back ? undefined : "matrix(-1 0 0 1 24 0)"}><path d="M4.3 12.6a7.7 7.7 0 1 0 2.6-5.8" /><path d="M6.9 3.3v3.7h3.7" /></g>
    <text x="12" y="15.5" text-anchor="middle" font-size="7.6" font-weight="650" fill="currentColor" stroke="none">{SKIP}</text>
  </svg>
);

// 61 bars, drawn twice: all of them quiet, and over them the part already heard (or, on the ruler, the distance from
// normal speed). Only a clip moves while it plays, so a second costs nothing.
function Bars({ heights, from, to }: { heights: number[]; from: number; to: number }) {
  const bars = useMemo(() => heights.map((h, k) => <i key={k} style={{ transform: `scaleY(${(0.18 + 0.82 * h).toFixed(3)})` }} />), [heights]);
  const lit = useMemo(() => heights.map((h, k) => <i key={k} style={{ transform: `scaleY(${(0.18 + 0.82 * h).toFixed(3)})` }} />), [heights]);
  return <div class="pl-bars" aria-hidden="true"><span>{bars}</span><span class="lit" style={{ clipPath: `inset(0 ${(100 - to * 100).toFixed(2)}% 0 ${(from * 100).toFixed(2)}%)` }}>{lit}</span></div>;
}

// hold to repeat, a click for one step (a finger, a mouse, a keyboard and a screen reader all press the same button)
function Step({ d, onStep, off }: { d: 1 | -1; onStep: (d: number) => void; off: boolean }) {
  const timer = useRef(0), held = useRef(false), step = useRef(onStep); step.current = onStep;
  const end = () => { clearInterval(timer.current); timer.current = 0; };
  useEffect(() => end, []);
  return (
    <button type="button" class={`pl-key ${d < 0 ? "pl-back" : "pl-fwd"}`} aria-label={t(d < 0 ? "sound.slower" : "sound.faster")} disabled={off}
      onPointerDown={() => { held.current = false; end(); timer.current = window.setTimeout(() => { held.current = true; timer.current = window.setInterval(() => step.current(d), 90); }, 380); }}
      onPointerUp={end} onPointerLeave={end} onPointerCancel={end} onContextMenu={e => e.preventDefault()}
      onClick={() => { if (!held.current) onStep(d); held.current = false; }}>
      <Icon d={d < 0 ? "M6 12h12" : "M12 6v12M6 12h12"} size={26} w={2} />
    </button>
  );
}

function Full({ s, at, len, more }: { s: Sound; at: number; len: number; more: ReturnType<typeof extras.get> }) {
  const [tune, setTune] = useState(false), [hold, setHold] = useState<number | null>(null), [down, setDown] = useState(false), [sheet, setSheet] = useState(false), [body, setBody] = useState<{ C: FunctionComponent<{ close(): void }>; title: string } | null>(null);
  const root = useRef<HTMLDivElement>(null), moreBtn = useRef<HTMLButtonElement>(null), drag = useRef<{ x: number; y: number; f: number; w: number; rate: number } | null>(null);
  const item = use(lines)[s.id], shape = useMemo(() => item ? shapeOf(item.parts, len, BARS) : [], [item, len]);
  const lo = tune ? s.min : 0, hi = tune ? s.max : Math.max(1, len), value = tune ? s.rate : hold ?? at;
  const live = tune || len > 0, f = live ? clamp((value - lo) / (hi - lo)) : 0; // a length not known yet is not a whole line heard
  // the ruler: short marks, a taller one at every half
  const major = (k: number) => { const v = s.min + k / (BARS - 1) * (s.max - s.min); return Math.abs(v - Math.round(v * 2) / 2) < (s.max - s.min) / (BARS - 1) / 2; };
  const ruler = useMemo(() => Array.from({ length: BARS }, (_, k) => major(k) ? 0.62 : 0.12), [s.min, s.max]);
  const marks = useMemo(() => Array.from({ length: BARS }, (_, k) => k).filter(major).map(k => ({ left: k / (BARS - 1) * 100, v: Math.round((s.min + k / (BARS - 1) * (s.max - s.min)) * 2) / 2 })), [s.min, s.max]);

  // the ruler goes away by itself, on a tap elsewhere and on Escape
  useEffect(() => {
    if (!tune) return;
    const id = setTimeout(() => { if (!drag.current) setTune(false); }, 4000);
    return () => clearTimeout(id);
  }, [tune, s.rate, down]);
  useEffect(() => {
    if (!tune) return;
    const away = (e: Event) => { if (!root.current?.contains(e.target as Node)) setTune(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); setTune(false); } };
    addEventListener("pointerdown", away, true); addEventListener("keydown", key, true);
    return () => { removeEventListener("pointerdown", away, true); removeEventListener("keydown", key, true); };
  }, [tune]);
  useEffect(() => { setTune(false); setHold(null); }, [s.id]);

  const setRate = (r: number) => { const v = clampRate(r, s.min, s.max); if (v !== s.rate) s.act.rate(v); };
  const slide = (g: number) => {
    const v = lo + clamp(g) * (hi - lo);
    if (!tune) setHold(v); else setRate(Math.abs(v - 1) < 0.07 ? 1 : v); // normal speed is easy to land on
  };
  const onDown = (e: PointerEvent) => {
    if (e.button || !live) return;
    const box = (e.currentTarget as HTMLElement).getBoundingClientRect();
    try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* a pointer that is already gone */ }
    drag.current = { x: e.clientX, y: e.clientY, f: clamp((e.clientX - box.left) / box.width), w: box.width, rate: s.rate };
    setDown(true); slide(drag.current.f);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current; if (!d) return;
    // the further the finger strays from the line, the finer it moves: a single second is in reach of a long episode
    const far = Math.max(0, Math.abs(e.clientY - d.y) - 40);
    d.f = clamp(d.f + (e.clientX - d.x) / d.w / (1 + far / 40)); d.x = e.clientX;
    slide(d.f);
  };
  const letGo = (keep: boolean) => { const d = drag.current; if (!d) return; drag.current = null; setDown(false); setHold(null); if (!tune) { if (keep) s.act.seek(d.f * hi); } else if (!keep) setRate(d.rate); }; // not kept: the finger was scrolling the page

  const chapter = hold !== null ? item?.marks.filter(m => m.at <= hold + 0.5).at(-1)?.title : undefined;
  const one = clamp((1 - s.min) / (s.max - s.min));
  return (
    <div class={`pl-full${tune ? " tuning" : ""}${down ? " held" : ""}${live ? "" : " nolen"}`} ref={root}>
      {s.note && <p class="pl-note" role="status">{s.note.text}{s.note.label && <> <button type="button" class="link small" onClick={s.note.run}>{s.note.label}</button></>}</p>}
      <div class="pl-line" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={() => letGo(true)} onPointerCancel={() => letGo(false)}>
        <Bars heights={tune ? ruler : shape.length ? shape : FLAT} from={tune ? Math.min(one, f) : 0} to={tune ? Math.max(one, f) : f} />
        {live && <b class="pl-thumb" style={{ left: `${(f * 100).toFixed(2)}%` }} aria-hidden="true" />}
        <div class="pl-under" aria-hidden="true">{tune ? marks.map(m => <span key={m.v} style={{ left: `${m.left}%` }} class={m.v === 1 ? "one" : ""}>{m.v}</span>) : chapter}</div>
        <input class="pl-seek" type="range" min={lo} max={tune ? hi : Math.max(1, Math.floor(hi))} step={tune ? 0.05 : 1} value={tune ? s.rate : Math.floor(value)} disabled={!live}
          aria-label={tune ? t("listen.speed") : t("sound.position")} aria-valuetext={tune ? `${fmtRate(s.rate)}×` : formatTimestamp(value)}
          onInput={e => { const v = Number((e.currentTarget as HTMLInputElement).value); if (tune) setRate(v); else s.act.seek(v); }} />
      </div>
      <div class="pl-times"><span class="pl-at">{formatTimestamp(tune ? at : value)}</span><span class="pl-left">{len > 0 ? `-${formatTimestamp(Math.max(0, len - (tune ? at : value)))}` : ""}</span></div>
      <div class="pl-keys">
        <button type="button" class="pl-key pl-rate" aria-expanded={tune} aria-label={`${t("listen.speed")} ${fmtRate(s.rate)}×`} onClick={() => setTune(!tune)}>{fmtRate(s.rate)}×</button>
        {tune ? <Step d={-1} onStep={d => setRate(s.rate + d * 0.05)} off={s.rate <= s.min} />
          : <button type="button" class="pl-key pl-back" aria-label={t("sound.back")} onClick={() => skip(s, -SKIP)}><SkipIcon back /></button>}
        <PlayButton s={s} />
        {tune ? <Step d={1} onStep={d => setRate(s.rate + d * 0.05)} off={s.rate >= s.max} />
          : <button type="button" class="pl-key pl-fwd" aria-label={t("sound.forward")} onClick={() => skip(s, SKIP)}><SkipIcon /></button>}
        {more.length > 0 ? <button type="button" class="pl-key pl-more" ref={moreBtn} aria-label={t("sound.more")} aria-haspopup="dialog" aria-expanded={sheet} onClick={() => { setBody(null); setSheet(true); }}><Icon d={ICON.more} size={26} w={2.6} /></button> : <span class="pl-key pl-more" />}
      </div>
      {sheet && <Sheet title={body?.title ?? t("sound.more")} from={moreBtn.current} onClose={() => setSheet(false)}>{close => body ? <body.C close={() => close()} />
        : <>{more.map(x => <Row key={x.label} icon={x.icon} label={x.label} value={x.value} on={x.on} onClick={() => { if (x.body) setBody({ C: x.body as FunctionComponent<{ close(): void }>, title: x.label }); else close(x.run); }} />)}</>}</Sheet>}
    </div>
  );
}

const PlayButton = ({ s }: { s: Sound }) => (
  <button type="button" class={`pl-play${s.busy ? " busy" : ""}`} aria-label={s.playing ? t("listen.pause") : t("listen.play")} aria-busy={!!s.busy} onClick={() => (s.playing ? s.act.pause() : s.act.play())}>
    <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden="true"><path d={s.playing ? PAUSE : PLAY} fill="currentColor" /></svg>
  </button>
);

export function Player() {
  const s = use(sound), r = use(ready), c = use(clock), path = use(route), more = use(extras), books = use(library), panel = use(covered);
  // the open page's own item, unless something else is sounding
  const own = !!s && path.startsWith(s.to), offered = !own && !!r && path.startsWith(r.to) && !s?.playing;
  const shown = offered ? r : s;
  // the open episode or video while something else sounds: one tap changes over to it
  const instead = !own && !offered && !!s?.playing && !!r && path.startsWith(r.to) ? r : null;
  // folded while reading down, a tap opens it; an answer read aloud stays folded until it is tapped or has something to say
  const folded = use(down), [tapped, setTapped] = useState(false);
  useEffect(() => setTapped(false), [folded, path, shown?.id]);
  const book = shown?.book ? books.find(b => b.id === shown.book) : undefined;
  const [tint, setTint] = useState("");
  // its cover, on the lock screen and, as a breath of colour, behind the controls
  useEffect(() => {
    let live = true; setTint("");
    if (shown) void artOf(book).then(a => { if (!live) return; setTint(a.tint); if (!offered) setArt(shown.id, a.jpeg); });
    return () => { live = false; };
  }, [shown?.id, book?.id, book?.cover, offered]);
  // how far an episode or a video was heard is how far the reader is in it, whether or not its words were opened
  const now = offered ? r! : c, heard = book && shown?.kind !== "listen" && shown?.kind !== "speech" && now.at > 1 && now.len > 0 ? Math.round(now.at / now.len * 200) / 200 : 0;
  useEffect(() => { if (heard) setProgress(book!.id, heard); }, [heard, book?.id]);
  const len = book && (shown?.kind === "video" || shown?.kind === "podcast") ? now.len : 0;
  useEffect(() => { if (len > 0) setLength(book!.id, len); }, [len, book?.id]);
  const here = own || offered, full = here && !panel && (tapped || (shown!.kind === "speech" ? !!shown!.note : !folded));
  // from one shape to the other: the box grows or shrinks, what is in it fades in
  const box = useRef<HTMLElement>(null), tall = useRef(0), growing = useRef<Animation | null>(null);
  useLayoutEffect(() => {
    growing.current?.cancel(); // half grown, it would be measured half grown
    const el = box.current, was = tall.current, now = tall.current = el?.offsetHeight ?? 0;
    if (now) document.body.style.setProperty("--player", `${now}px`); // the page keeps this much free (styles.css, --dock)
    if (was && now && was !== now && !matchMedia("(prefers-reduced-motion: reduce)").matches) growing.current = el!.animate([{ height: `${was}px` }, { height: `${now}px` }], { duration: 280, easing: "cubic-bezier(.2,.8,.2,1)" });
  }, [full, shown?.id, shown?.note, !!instead]);
  if (!shown) return null;
  const cl = offered ? r! : c;
  return (
    <section class={`player ${full ? "full" : "mini"}${shown.playing ? " playing" : ""}`} dir="ltr" aria-label={t("now.label")} data-kind={shown.kind} data-voice={shown.voice} style={tint ? { "--tint": tint } : undefined} ref={box}>
      {full ? <Full s={shown} at={cl.at} len={cl.len} more={shown.kind === "speech" ? [] : more} /> : (<>
        {instead && <button type="button" class="pl-this" onClick={() => instead.act.play()}><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d={PLAY} fill="currentColor" /></svg>{t("sound.instead")}</button>}
        <div class="pl-mini">
          <button type="button" class="pl-what" aria-label={here ? t("sound.controls") : `${t("now.back")}: ${shown.title}`} onClick={() => (here ? setTapped(true) : go(shown.to))}>
            {book?.cover ? <Cover id={book.id} cover={book.cover} title={book.title} author={book.author} /> : <span class="pl-wave" aria-hidden="true"><i /><i /><i /></span>}
            <span class="pl-words"><b class="pl-title">{shown.title}</b>{shown.author && shown.author !== shown.title && <small>{shown.author}</small>}</span>
          </button>
          <PlayButton s={shown} />
          {!shown.playing && !offered && <button type="button" class="pl-key pl-x" aria-label={t("sound.stop")} onClick={() => shown.act.stop()}><Icon d={ICON.close} size={20} w={2} /></button>}
          <i class="pl-thin" aria-hidden="true" style={{ transform: `scaleX(${cl.len > 0 ? clamp(cl.at / cl.len).toFixed(4) : 0})` }} />
        </div>
      </>)}
    </section>
  );
}

startCard(s => go(s.to));
const host = document.createElement("div");
document.body.append(host);
render(<Player />, host);
