// What is sounding while the reader is somewhere else (the library, Ideas, another book): one slim bar at the foot of
// every other screen, to pause it, stop it, or go back to it with a tap, the way a podcast app keeps its mini player.
// The players (an episode, Listen, a video) report here; the bar is its own root, loaded the first time one plays.
import { render } from "preact";
import { store, use, route, go } from "./state";
import { t } from "../core/i18n";
import "../core/i18n-more";

export interface NowPlaying {
  kind: "podcast" | "listen" | "video";
  bookId: string;
  title: string;
  playing: boolean;
  toggle(): void;
  stop(): void;
}

export const nowPlaying = store<NowPlaying | null>(null);
let mounted = false;

export function setNowPlaying(np: NowPlaying | null) {
  nowPlaying.set(np);
  if (np && !mounted && typeof document !== "undefined") {
    mounted = true;
    const host = document.createElement("div");
    document.body.append(host);
    render(<Bar />, host);
  }
}

// a change to what is already there (paused, playing, its copy with a transcript took its place)
export function updateNowPlaying(kind: NowPlaying["kind"], p: Partial<NowPlaying>) {
  const c = nowPlaying.get();
  if (c && c.kind === kind) nowPlaying.set({ ...c, ...p });
}

export function clearNowPlaying(kind: NowPlaying["kind"]) {
  if (nowPlaying.get()?.kind === kind) nowPlaying.set(null);
}

const PLAY = "M5 2.5v13L15.5 9z", PAUSE = "M4.5 3h3.2v12H4.5zM10.3 3h3.2v12h-3.2z";

export function Bar() {
  const np = use(nowPlaying), r = use(route);
  if (!np || r.startsWith(`/book/${np.bookId}`)) return null;
  return (
    <div class="now-bar" role="region" aria-label={t("now.label")}>
      <button type="button" class="now-title" onClick={() => go(`/book/${np.bookId}`)} title={t("now.back")}>{np.title}</button>
      <button type="button" class="icon" aria-label={np.playing ? t("listen.pause") : t("listen.play")} onClick={() => np.toggle()}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d={np.playing ? PAUSE : PLAY} fill="currentColor" /></svg>
      </button>
      <button type="button" class="icon" aria-label={t("listen.stop")} onClick={() => { np.stop(); nowPlaying.set(null); }}>×</button>
    </div>
  );
}
