// What the Wiser screens share: where the model's material comes from (the books worker), the bundled text in the
// reader's language, and today's thought, asked for once however many screens want it.
import { books, go } from "./state";
import { activeRoute } from "../ai/providers";
import { todayThought, type Today } from "../wiser/today";
import { readAll, memoryFor, type BundledThought, type BundledLesson, type Thought } from "../wiser/data";
import type { Cand, Say, Source } from "../wiser/pick";
import { section } from "../core/read";
import { lang, t } from "../core/i18n";

export const loadSource = () => books.call("wiserSource");

// Merge saved personal phrases/quotes from Clips into the daily thought candidate pool so what you
// save in Clips naturally resurfaces alongside book highlights in Today's thought.
function withPersonalClips(src: Source, thoughts: Thought[]): Source {
  const clipCands: Cand[] = thoughts
    .filter(th => !th.gone && th.src === "mine" && th.text.trim().length >= 12)
    .slice(0, 60)
    .map(th => ({
      id: `clip:${th.id}`,
      book: "~clips",
      title: th.from || t("clips.tab"),
      author: th.by || "",
      text: th.text.trim().slice(0, 400),
      note: (th.act || "").trim().slice(0, 300),
      tags: th.tags ?? (th.domain ? [th.domain] : []),
      made: th.made,
    }));
  if (!clipCands.length) return src;
  return { ...src, items: [...src.items, ...clipCands] };
}

export const loadBundled = async (): Promise<{ thoughts: BundledThought[]; lessons: BundledLesson[] }> => lang === "es" ? import("../wiser/bundled-es") : import("../wiser/bundled-en");
// turning the daily thought off in Settings also keeps it from asking a model: it then comes from the reader's own marks or the bundled lines
const dailyOff = () => { try { return localStorage.getItem("vic:wiser:off") === "1"; } catch { return false; } };
const say: Say = (k, a) => t(k, a);
const paragraph = async (c: Cand) => c.at && (await section(c.book, c.at.s))?.blocks[c.at.b];
let pending: Promise<Today> | null = null;
export function getToday(): Promise<Today> {
  return pending ??= readAll().then(({ thoughts, lessons, prefs }) => todayThought({
    load: async () => withPersonalClips(await loadSource(), thoughts),
    bundled: async () => (await loadBundled()).thoughts,
    say,
    lang,
    paragraph,
    ai: dailyOff() ? null : activeRoute(),
    prefs,
    memory: memoryFor(lessons),
    recent: thoughts.slice(0, 12).map(x => x.text),
  })).finally(() => { pending = null; });
}
export function getAnotherThought(recentText?: string): Promise<Today> {
  return readAll().then(({ thoughts, lessons, prefs }) => todayThought({
    load: async () => withPersonalClips(await loadSource(), thoughts),
    bundled: async () => (await loadBundled()).thoughts,
    say,
    lang,
    paragraph,
    ai: dailyOff() ? null : activeRoute(),
    prefs,
    memory: memoryFor(lessons),
    recent: [recentText, ...thoughts.slice(0, 12).map(x => x.text)].filter((x): x is string => !!x),
    fresh: true,
  }));
}
export const openLessons = () => go("/wiser/lessons");
export const openReview = () => go("/wiser/today?review=1");
