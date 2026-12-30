// A video in the reader: its picture, and nothing else. The controls are the app's one player (now-playing.tsx), the
// YouTube player itself is one iframe laid over this place (video-host.ts), and it plays on when the reader leaves.
import { useBackCloses } from "./sheet";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { t } from "../core/i18n";
import "../core/i18n-reader";
import "../core/i18n-more";
import { extras, sound } from "../core/sound";
import { use } from "./state";
import { captions, hide, leave, playAt, setCaptions, show } from "./video-host";
import { canWatchHere, openYouTube, watchHere } from "./watch-here";
import { ICON } from "./icons";

export function VideoPlayer({ videoId, title, author = "YouTube", seekTo, bookId = "" }: {
  bookId?: string;
  videoId: string;
  title: string;
  author?: string;
  seekTo: { sec: number; seq: number } | null;
}) {
  const slot = useRef<HTMLDivElement>(null), vid = { videoId, book: bookId, title, author };
  const [cinema, setCinema] = useState(false), s = use(sound), playing = s?.id === `yt:${videoId}` && s.playing;
  const [cc, setCc] = useState(captions);
  // The player's own error (YouTube codes): 101/150 the owner allows it only on YouTube, 100 removed or private,
  // anything else the embedded player could not start. The transcript, Ask and Listen keep working either way.
  const [blocked, setBlocked] = useState<number | null>(null);

  useLayoutEffect(() => {
    const el = slot.current; if (!el) return;
    setBlocked(null);
    show(el, vid, setBlocked);
    return () => leave(el);
  }, [videoId, bookId]);
  useEffect(() => hide(blocked !== null), [blocked]);
  // a time tapped in the transcript plays from there, wherever this video can play
  useEffect(() => {
    if (!seekTo || blocked === 100) return;
    if (blocked === null) playAt(seekTo.sec); else if (canWatchHere()) watchHere(vid, seekTo.sec); else openYouTube(videoId, seekTo.sec);
  }, [seekTo?.seq]);
  useEffect(() => {
    if (blocked !== null) return;
    extras.set([
      { icon: ICON.full, label: t("video.cinema"), run: () => setCinema(true) },
      { icon: ICON.captions, label: t("video.captions"), on: cc, run: () => { setCaptions(!cc); setCc(!cc); } },
    ]);
    return () => extras.set([]);
  }, [blocked, cc]);

  return (
    <section class={`yt-dock${cinema ? " cinema" : ""}${playing ? " playing" : ""}`} dir="ltr" aria-label={t("video.playerLabel")}>
      <div class="yt-frame" ref={slot}>
        {blocked !== null && (
          // YouTube's own page plays what the embed refuses: where Vicaria can open it, the card is just the picture and
          // a play button; words only when the video is gone or can play only in the browser
          <div class="yt-blocked" role="status" style={{ backgroundImage: `url(https://i.ytimg.com/vi/${videoId}/hqdefault.jpg)` }}>
            {blocked === 100 ? <p>{t("video.gone")}</p> : canWatchHere() ? (
              <button type="button" class="yt-bigplay" aria-label={t("video.play")} onClick={() => watchHere(vid)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></button>
            ) : <>
              <p>{t("video.onlyOnYouTube")}</p>
              <button type="button" class="btn small" onClick={() => openYouTube(videoId)}>{t("video.openYouTube")}</button>
            </>}
          </div>
        )}
      </div>
      {cinema && <Exit gone={() => setCinema(false)} />}
    </section>
  );
}

// Back and Escape leave the full screen, and only that
function Exit({ gone }: { gone: () => void }) {
  const box = useRef<HTMLButtonElement>(null), close = useBackCloses(gone, box);
  return <button ref={box} type="button" class="yt-exit" onClick={() => close()} aria-label={t("video.exitCinema")}><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><path d={ICON.close} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg></button>;
}
