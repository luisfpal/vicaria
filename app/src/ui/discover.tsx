import "../core/i18n-more";
import { readSlidesWithProgress } from "./read-slides";
import "../core/i18n-reader";
import { articleProblem } from "./article-problem";
import { useState, useRef, useEffect } from "preact/hooks";
import { Cover } from "./covers";
import { importNativeUrl, importFiles } from "./importer";
import { toast, fold, library, go, use } from "./state";
import { t, lang } from "../core/i18n";

// Standard Ebooks keeps in-app search and download for its Patrons Circle (standardebooks.org/feeds): Vicaria
// links to its site, where the reader downloads as on any web page, and never reads its pages itself.
const SE = "https://standardebooks.org";
const GD = "https://gutendex.com/books/";
const OL = "https://openlibrary.org/search.json";

const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// Project Gutenberg editions (ids checked against its catalog), so a suggestion is one tap in the apps
const pg = (id: number, title: string, author: string): Item => ({ src: "pg", key: String(id), title, author, img: `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg` });
const SUGGESTED_READINGS: Item[] = [
  pg(2680, "Meditations", "Marcus Aurelius"),
  pg(10661, "Discourses (a selection)", "Epictetus"),
  pg(8438, "Nicomachean Ethics", "Aristotle"),
  pg(1232, "The Prince", "Niccolò Machiavelli"),
  pg(3300, "The Wealth of Nations", "Adam Smith"),
  pg(1228, "On the Origin of Species", "Charles Darwin"),
  pg(20203, "The Autobiography of Benjamin Franklin", "Benjamin Franklin"),
  pg(216, "Tao Te Ching", "Laozi"),
  pg(132, "The Art of War", "Sun Tzu"),
  pg(2554, "Crime and Punishment", "Fyodor Dostoevsky"),
  pg(2500, "Siddhartha", "Hermann Hesse"),
  pg(3160, "The Odyssey", "Homer"),
  pg(1342, "Pride and Prejudice", "Jane Austen"),
];
type Item = { src: "pg" | "ol" | "ws"; key: string; title: string; author: string; img: string | null };

const norm = (s: string) => fold(s || "").replace(/[^a-z0-9]+/g, " ").trim();
function relevance(q: string, title: string, author: string) {
  const Q = norm(q), T = norm(title).replace(/^(the|a|an) /, ""), A = norm(author), ws = Q.split(" ").filter(Boolean);
  const tw = new Set(norm(title).split(" ")), aw = new Set(A.split(" "));
  let s = T === Q.replace(/^(the|a|an) /, "") ? 100 : T.startsWith(Q) ? 60 : 0;
  s += 40 * ws.filter(w => tw.has(w)).length / ws.length + 30 * ws.filter(w => aw.has(w)).length / ws.length;
  if (A && (A === Q || A.includes(Q))) s += 50;
  return s;
}
const ranked = (q: string, xs: Item[]) => xs.map((x, i) => [relevance(q, x.title, x.author) - i * 0.01, x] as const).sort((a, b) => b[0] - a[0]).map(x => x[1]);

async function fromOpenLibrary(q: string): Promise<Item[]> {
  const r = await fetch(`${OL}?q=${encodeURIComponent(q)}&fields=title,author_name,ia,cover_i,ebook_access&limit=20`, { signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error(String(r.status));
  const j = await r.json();
  return (j.docs || [])
    .filter((d: { ebook_access?: string; ia?: string[]; title?: string }) => d.ebook_access === "public" && d.ia?.length && d.title)
    .slice(0, 12)
    .map((d: { ia: string[]; title: string; author_name?: string[]; cover_i?: number }) => ({
      src: "ol" as const,
      key: d.ia[0],
      title: d.title,
      author: (d.author_name || []).slice(0, 2).join(", "),
      img: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
    }));
}

// Project Gutenberg's own OPDS search is made for reading apps and answers in about half a second (Gutendex took 16
// to 86 s, measured 2026-12-08); it sends no CORS header, so only the native apps can read it. The web keeps Gutendex.
const XML_ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const xmlText = (x = "") => x.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : +e.slice(1)) : XML_ENT[e] ?? m).trim();
const tag = (x: string, n: string) => xmlText(new RegExp(`<${n}\\b[^>]*>([\\s\\S]*?)</${n}>`).exec(x)?.[1]);
// book entries only (their id is /ebooks/<number>.opds); the feed's first entries lead to subjects and authors
export function parseGutenbergOpds(xml: string): Item[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, e]) => {
    const id = /\/ebooks\/(\d+)\.opds$/.exec(tag(e, "id"))?.[1], title = tag(e, "title").split(/[:;]/)[0].trim();
    return id && title ? [{ src: "pg" as const, key: id, title, author: tag(e, "content"), img: `https://www.gutenberg.org/cache/epub/${id}/pg${id}.cover.medium.jpg` }] : [];
  });
}
async function fromGutenberg(q: string): Promise<Item[]> {
  if (isNative()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return parseGutenbergOpds(await invoke<string>("native_fetch_text", { url: `https://www.gutenberg.org/ebooks/search.opds/?query=${encodeURIComponent(q)}` }));
  }
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(`${GD}?search=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(75000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      return (j.results || []).filter((b: { copyright: boolean; formats: Record<string, string> }) => !b.copyright && Object.keys(b.formats || {}).some(k => k.includes("epub"))).map((b: { id: number; title: string; authors: { name: string }[]; formats: Record<string, string> }) => ({
        src: "pg" as const, key: String(b.id), title: (b.title || "").split(/[:;]/)[0].trim(), author: (b.authors || []).map(a => a.name.split(", ").reverse().join(" ")).join(", "), img: b.formats["image/jpeg"] || null }));
    } catch (e) { if (i >= 1) throw e; }
  }
}

const pgUrl = (id: string) => `https://www.gutenberg.org/ebooks/${id}.epub3.images`;
const iaEpub = (ia: string) => `https://archive.org/download/${encodeURIComponent(ia)}/${encodeURIComponent(ia)}.epub`;
const iaPdf = (ia: string) => `https://archive.org/download/${encodeURIComponent(ia)}/${encodeURIComponent(ia)}.pdf`;

// Look up the cleanest real EPUB (or PDF fallback) inside an Internet Archive item so downloads succeed reliably.
async function resolveIaBookUrl(ia: string): Promise<{ url: string; ext: "epub" | "pdf" }> {
  try {
    const r = await fetch(`https://archive.org/metadata/${encodeURIComponent(ia)}/files`, { signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const j = await r.json() as { result?: { name?: string; size?: string }[] };
      const files = (j.result || []).filter(f => typeof f.name === "string");
      const epub = files.find(f => /\.epub$/i.test(f.name!));
      if (epub?.name) return { url: `https://archive.org/download/${encodeURIComponent(ia)}/${encodeURIComponent(epub.name)}`, ext: "epub" };
      const pdf = files.find(f => /\.pdf$/i.test(f.name!) && !/_bw\.pdf$/i.test(f.name!));
      if (pdf?.name) return { url: `https://archive.org/download/${encodeURIComponent(ia)}/${encodeURIComponent(pdf.name)}`, ext: "pdf" };
    }
  } catch { /* fall back to standard filename */ }
  return { url: iaEpub(ia), ext: "epub" };
}

// Wikisource answers a browser (its API allows any origin), so its books come in with one tap on the web too: the
// reader's own language first, then the other
async function fromWikisource(q: string): Promise<Item[]> {
  const ws = await import("../core/wikisource");
  const langs: ("en" | "es")[] = lang === "es" ? ["es", "en"] : ["en", "es"];
  const found = await Promise.all(langs.map(l => ws.searchWikisource(q, l).catch(() => [])));
  return found.flat().map(h => ({ src: "ws" as const, key: `${h.lang}:${h.title}`, title: h.title, author: `Wikisource · ${h.lang}`, img: null }));
}

function Card({ x }: { x: Item }) {
  const [state, setState] = useState<"idle" | "busy" | "gstep">("idle");
  const [step, setStep] = useState<[number, number] | null>(null);
  const img = x.img;
  const pick = useRef<HTMLInputElement>(null);
  const add = async () => {
    if (x.src === "ws") {
      setState("busy");
      try {
        const ws = await import("../core/wikisource"), [l, ...rest] = x.key.split(":");
        // Wikisource may ask a busy network to wait: the card says so instead of looking stuck
        const get = ws.pacedGet(s => toast(t("discover.wsWait", { s }), { ms: s * 1000 }));
        const book = await ws.wikisourceBook({ title: rest.join(":"), lang: l as "en" | "es" }, (n, of) => setStep([n, of]), get);
        await importFiles([new File([ws.bookEpub(book) as BlobPart], `${book.title}.epub`, { type: "application/epub+zip" })]);
      } catch (e) { toast(t("discover.couldNotAdd", { title: x.title, error: (e as Error).message })); }
      setState("idle"); setStep(null);
      return;
    }
    if (x.src === "pg") {
      if (isNative()) {
        setState("busy");
        try { await importNativeUrl(pgUrl(x.key), `${x.title}.epub`, x.title); }
        catch (e) { setState("idle"); toast(t("discover.couldNotAdd", { title: x.title, error: (e as Error).message })); }
        return;
      }
      const a = document.createElement("a"); a.href = pgUrl(x.key); a.target = "_blank"; a.rel = "noopener"; a.click();
      setState("gstep"); return;
    }
    if (x.src === "ol") {
      if (isNative()) {
        setState("busy");
        try {
          const picked = await resolveIaBookUrl(x.key);
          await importNativeUrl(picked.url, `${x.title}.${picked.ext}`, x.title);
        } catch {
          try { await importNativeUrl(iaPdf(x.key), `${x.title}.pdf`, x.title); }
          catch (e) { setState("idle"); toast(t("discover.couldNotAdd", { title: x.title, error: (e as Error).message })); }
        }
        return;
      }
      const a = document.createElement("a"); a.href = `https://archive.org/details/${encodeURIComponent(x.key)}`; a.target = "_blank"; a.rel = "noopener"; a.click();
      setState("gstep"); return;
    }
  };
  return (
    <div class="dcard">
      <Cover title={x.title} author={x.author} />
      {img && <img class="dimg" src={img} alt="" loading="lazy" referrerpolicy="no-referrer" onLoad={e => (e.target as HTMLImageElement).classList.add("ok")} onError={e => (e.target as HTMLImageElement).remove()} />}
      <b>{x.title}</b><span>{x.author}</span>
      {state === "gstep" ? (
        <div class="gstep"><small>{t("discover.gutenbergDownloading")}</small><button class="btn" onClick={() => pick.current?.click()}>{t("discover.addDownloaded")}</button>
          <input ref={pick} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" hidden onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importFiles([f]); }} /></div>
      ) : <button class="btn" disabled={state === "busy"} onClick={add}>{state === "busy" ? (step ? t("discover.building", { n: step[0], of: step[1] }) : t("discover.adding")) : t("discover.add")}</button>}
    </div>
  );
}

function LocalBookCard() {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <aside class="aacard localcard">
      <div class="row localcard-row">
        <b>{t("discover.localTitle")}</b>
        <button type="button" class="btn" onClick={() => pick.current?.click()}>{t("discover.localPick")}</button>
        <input ref={pick} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" multiple hidden onChange={e => { const fs = [...((e.target as HTMLInputElement).files || [])]; if (fs.length) importFiles(fs); (e.target as HTMLInputElement).value = ""; }} />
      </div>
    </aside>
  );
}

// A hundred essays read as a calm list by writer, not a cloud of chips: a filter, each writer's titles under the
// name, and a check on the ones already in the library
function EssayList(p: { busy: boolean; save: (href: string, title: string, author: string) => void }) {
  const [q, setQ] = useState("");
  const have = new Set(use(library).map(b => b.sourceUrl).filter(Boolean));
  const f = fold(q.trim());
  const byAuthor = new Map<string, [string, string][]>();
  for (const [href, title, author] of ESSAY_PICKS) {
    if (f && !fold(`${title} ${author}`).includes(f)) continue;
    byAuthor.set(author, [...(byAuthor.get(author) || []), [href, title]]);
  }
  return (
    <div class="essay-list">
      <input type="search" placeholder={t("discover.essayFilter")} aria-label={t("discover.essayFilter")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      {[...byAuthor].map(([author, items]) => (
        <section key={author}>
          <h3>{author}</h3>
          {items.map(([href, title]) => (
            <button key={href} type="button" class="essay" disabled={p.busy} onClick={() => p.save(href, title, author)}>
              <span>{title}</span>{have.has(href) && <span class="have" aria-label={t("discover.essaySaved")}>✓</span>}
            </button>
          ))}
        </section>
      ))}
    </div>
  );
}

// Essays almost anyone can read and gain from, by people with a record behind them (Bezos's letters, Munger's talks,
// Jorgenson, Housel, Graham): no programming, machine learning or other specialist pieces (Karpathy, Gwern and Dijkstra
// were taken out for that). Each one was imported through extractArticle before it went in.
// the first look shows one essay from each of six writers (in list order, the list put five Bezos letters first)
export const firstPicks = (picks: [string, string, string][]) => { const seen = new Set<string>(); return picks.filter(([, , a]) => !seen.has(a) && !!seen.add(a)).slice(0, 6); };
export const ESSAY_PICKS: [string, string, string][] = [
  ["https://www.aboutamazon.com/news/company-news/amazons-original-1997-letter-to-shareholders", "1997 Letter to Shareholders", "Jeff Bezos"],
  ["https://www.aboutamazon.com/news/company-news/2016-letter-to-shareholders", "2016 Letter to Shareholders", "Jeff Bezos"],
  ["https://www.aboutamazon.com/news/company-news/2017-letter-to-shareholders", "2017 Letter to Shareholders", "Jeff Bezos"],
  ["https://www.aboutamazon.com/news/company-news/2018-letter-to-shareholders", "2018 Letter to Shareholders", "Jeff Bezos"],
  ["https://www.aboutamazon.com/news/company-news/2020-letter-to-shareholders", "2020 Letter to Shareholders", "Jeff Bezos"],
  ["https://jamesclear.com/great-speeches/2005-stanford-commencement-address-by-steve-jobs", "Stanford Commencement Address", "Steve Jobs"],
  ["https://www.codusoperandi.com/posts/increasing-your-luck-surface-area", "Increasing Your Luck Surface Area", "Jason Roberts"],
  ["https://www.navalmanack.com/almanack-of-naval-ravikant/how-to-get-lucky", "How to Get Lucky", "Naval Ravikant"],
  ["https://www.ejorgenson.com/blog/who-do-you-have-to-become-to-win", "Who Do You Have to Become to Win?", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/power-law-mantras", "Three Mantras for a Power Law Life", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/seven-legends-of-leverage", "Seven Legends of Leverage", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/preferential-attachment", "Why Winners Keep Winning", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/average-is-awful", "Average Is Awful", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/you-are-five-layers", "You Are Five Layers", "Eric Jorgenson"],
  ["https://www.ejorgenson.com/blog/doing-elegant-work", "Doing Elegant Work", "Eric Jorgenson"],
  ["https://www.berkshirehathaway.com/letters/1987.html", "1987 Chairman's Letter (Mr. Market)", "Warren Buffett"],
  ["https://fs.blog/great-talks/a-lesson-on-worldly-wisdom/", "A Lesson on Elementary Worldly Wisdom", "Charlie Munger"],
  ["https://jamesclear.com/great-speeches/2007-usc-law-school-commencement-address-by-charlie-munger", "2007 USC Law Commencement Address", "Charlie Munger"],
  ["https://jamesclear.com/great-speeches/this-is-water-by-david-foster-wallace", "This Is Water", "David Foster Wallace"],
  ["https://en.wikisource.org/wiki/Moral_letters_to_Lucilius/Letter_1", "On Saving Time", "Seneca"],
  ["https://paulgraham.com/vb.html", "Life is Short", "Paul Graham"],
  ["https://paulgraham.com/procrastination.html", "Good and Bad Procrastination", "Paul Graham"],
  ["https://paulgraham.com/top.html", "The Top Idea in Your Mind", "Paul Graham"],
  ["https://collabfund.com/blog/ideas-that-changed-my-life/", "Ideas That Changed My Life", "Morgan Housel"],
  ["https://collabfund.com/blog/the-three-sides-of-risk/", "The Three Sides of Risk", "Morgan Housel"],
  ["https://collabfund.com/blog/little-ways-the-world-works/", "Little Ways the World Works", "Morgan Housel"],
  ["https://jamesclear.com/continuous-improvement", "Continuous Improvement", "James Clear"],
  ["https://fs.blog/first-principles/", "First Principles", "Shane Parrish"],
  ["https://waitbutwhy.com/2018/04/picking-career.html", "How to Pick a Career", "Tim Urban"],
  ["https://pmarchive.com/guide_to_personal_productivity.html", "Guide to Personal Productivity", "Marc Andreessen"],
  ["https://sive.rs/obvious", "Obvious to You. Amazing to Others.", "Derek Sivers"],
  ["https://paulgraham.com/greatwork.html", "How to Do Great Work", "Paul Graham"],
  ["https://blog.samaltman.com/how-to-be-successful", "How To Be Successful", "Sam Altman"],
  ["https://fs.blog/mental-models/", "Mental Models", "Shane Parrish"],
  ["https://www.cs.virginia.edu/~robins/YouAndYourResearch.html", "You and Your Research", "Richard Hamming"],
  ["https://nav.al/rich", "How to Get Rich", "Naval Ravikant"],
  ["https://en.wikisource.org/wiki/Essays:_First_Series/Self-Reliance", "Self-Reliance", "Ralph Waldo Emerson"],
  ["https://paulgraham.com/love.html", "How to Do What You Love", "Paul Graham"],
  ["https://waitbutwhy.com/2015/12/the-tail-end.html", "The Tail End", "Tim Urban"],
  ["https://fs.blog/great-talks/psychology-human-misjudgment/", "Psychology of Human Misjudgment", "Charlie Munger"],
  ["https://paulgraham.com/wealth.html", "How to Make Wealth", "Paul Graham"],
  ["https://kk.org/thetechnium/1000-true-fans/", "1,000 True Fans", "Kevin Kelly"],
  ["https://calteches.library.caltech.edu/51/2/CargoCult.htm", "Cargo Cult Science", "Richard Feynman"],
  ["https://www.w3.org/History/1945/vbush/vbush-all.shtml", "As We May Think", "Vannevar Bush"],
  ["https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/politics-and-the-english-language/", "Politics and the English Language", "George Orwell"],
  ["https://paulgraham.com/ds.html", "Do Things that Don't Scale", "Paul Graham"],
  ["https://paulgraham.com/makersschedule.html", "Maker's Schedule, Manager's Schedule", "Paul Graham"],
  ["https://paulgraham.com/disagree.html", "How to Disagree", "Paul Graham"],
  ["https://paulgraham.com/identity.html", "Keep Your Identity Small", "Paul Graham"],
  ["https://paulgraham.com/read.html", "The Need to Read", "Paul Graham"],
  ["https://paulgraham.com/think.html", "How to Think for Yourself", "Paul Graham"],
  ["https://paulgraham.com/taste.html", "Taste for Makers", "Paul Graham"],
  ["https://paulgraham.com/startupideas.html", "How to Get Startup Ideas", "Paul Graham"],
  ["https://paulgraham.com/superlinear.html", "Superlinear Returns", "Paul Graham"],
  ["https://paulgraham.com/foundermode.html", "Founder Mode", "Paul Graham"],
  ["https://paulgraham.com/nerds.html", "Why Nerds are Unpopular", "Paul Graham"],
  ["https://paulgraham.com/cities.html", "Cities and Ambition", "Paul Graham"],
  ["https://paulgraham.com/mean.html", "Mean People Fail", "Paul Graham"],
  ["https://paulgraham.com/useful.html", "How to Write Usefully", "Paul Graham"],
  ["https://blog.samaltman.com/the-days-are-long-but-the-decades-are-short", "The Days Are Long But The Decades Are Short", "Sam Altman"],
  ["https://blog.samaltman.com/productivity", "Productivity", "Sam Altman"],
  ["https://blog.samaltman.com/idea-generation", "Idea Generation", "Sam Altman"],
  ["https://darioamodei.com/machines-of-loving-grace", "Machines of Loving Grace", "Dario Amodei"],
  ["https://nav.al/seek-wealth", "Seek Wealth, Not Money or Status", "Naval Ravikant"],
  ["https://nav.al/specific-knowledge", "Arm Yourself With Specific Knowledge", "Naval Ravikant"],
  ["https://collabfund.com/blog/the-psychology-of-money/", "The Psychology of Money", "Morgan Housel"],
  ["https://collabfund.com/blog/how-this-all-happened/", "How This All Happened", "Morgan Housel"],
  ["https://collabfund.com/blog/getting-wealthy-vs-staying-wealthy/", "Getting Wealthy vs. Staying Wealthy", "Morgan Housel"],
  ["https://collabfund.com/blog/tails-you-win/", "Tails, You Win", "Morgan Housel"],
  ["https://waitbutwhy.com/2015/01/artificial-intelligence-revolution-1.html", "The AI Revolution: The Road to Superintelligence", "Tim Urban"],
  ["https://waitbutwhy.com/2013/10/why-procrastinators-procrastinate.html", "Why Procrastinators Procrastinate", "Tim Urban"],
  ["https://waitbutwhy.com/2015/11/the-cook-and-the-chef-musks-secret-sauce.html", "The Cook and the Chef: Musk's Secret Sauce", "Tim Urban"],
  ["https://waitbutwhy.com/2014/05/fermi-paradox.html", "The Fermi Paradox", "Tim Urban"],
  ["https://waitbutwhy.com/2014/02/pick-life-partner.html", "How to Pick Your Life Partner", "Tim Urban"],
  ["https://patrickcollison.com/fast", "Fast", "Patrick Collison"],
  ["https://patrickcollison.com/advice", "Advice", "Patrick Collison"],
  ["https://kk.org/thetechnium/scenius-or-comm/", "Scenius, or Communal Genius", "Kevin Kelly"],
  ["https://www.notboring.co/p/the-great-online-game", "The Great Online Game", "Packy McCormick"],
  ["https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/why-i-write/", "Why I Write", "George Orwell"],
  ["https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/shooting-an-elephant/", "Shooting an Elephant", "George Orwell"],
  ["https://www.kalzumeus.com/2012/01/23/salary-negotiation/", "Salary Negotiation: Make More Money, Be More Valued", "Patrick McKenzie"],
  ["https://meltingasphalt.com/crony-beliefs/", "Crony Beliefs", "Kevin Simler"],
  ["https://meltingasphalt.com/ads-dont-work-that-way/", "Ads Don't Work That Way", "Kevin Simler"],
  ["https://www.benkuhn.net/hard/", "Impact, agency, and taste", "Ben Kuhn"],
  ["https://blog.rootsofprogress.org/why-did-we-wait-so-long-for-the-bicycle", "Why Did We Wait So Long for the Bicycle?", "Jason Crawford"],
  ["https://sive.rs/hellyeah", "No Yes. Either HELL YEAH! or No.", "Derek Sivers"],
  ["https://sive.rs/ff", "The First Follower", "Derek Sivers"],
  ["https://guzey.com/personal/what-should-you-do-with-your-life/", "What Should You Do with Your Life?", "Alexey Guzey"],
  ["https://fs.blog/chestertons-fence/", "Chesterton's Fence: A Lesson in Second-Order Thinking", "Shane Parrish"],
  ["https://fs.blog/inversion/", "Inversion: The Crucial Thinking Skill Nobody Ever Taught You", "Shane Parrish"],
  ["https://www.berkshirehathaway.com/letters/1983.html", "1983 Chairman's Letter (Owner's Manual)", "Warren Buffett"],
  ["https://moores.samaltman.com/", "Moore's Law for Everything", "Sam Altman"],
  ["https://danwang.co/definite-optimism-as-human-capital/", "Definite Optimism as Human Capital", "Dan Wang"],
  ["https://nabeelqu.co/understanding", "How to Understand Things", "Nabeel Qureshi"],
];
const FIRST_PICKS = firstPicks(ESSAY_PICKS);

function ArticleCard() {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [showAllEssays, setShowAllEssays] = useState(false);
  const [pTitle, setPTitle] = useState("");
  const [pAuthor, setPAuthor] = useState("");
  const [pText, setPText] = useState("");

  async function importArticleBytes(title: string, epubBytes: Uint8Array) {
    const safeName = `${title.replace(/[^a-z0-9._ -]+/gi, "_").slice(0, 80) || "article"}.epub`;
    const file = new File([epubBytes as BlobPart], safeName, { type: "application/epub+zip" });
    await importFiles([file], true, false, true);
  }

  async function errandOr(link: string) {
    if (!(await (await import("./errands")).sendErrand(link))) toast(t("errands.pairFirst"), { ms: 9000 });
  }

  async function fetchText(targetUrl: string): Promise<string> {
    if (isNative()) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<string>("native_fetch_text", { url: targetUrl });
    }
    return (await import("../core/web-fetch")).webFetchText(targetUrl);
  }

  async function saveUrl(overrideUrl?: string, known?: { title: string; author: string }) {
    const clean = (overrideUrl ?? url).trim();
    if (!clean || busy) return;
    if (!/^https:\/\//i.test(clean)) {
      toast(t("discover.httpsOnly"));
      return;
    }
    setBusy(true);
    try {
      const mod = await import("../core/article");
      // 1) YouTube videos: 4-tier zero-API-key pipeline (InnerTube captions -> local Whisper audio -> Gemini -> Watch-first)
      if (mod.isMediaUrl(clean)) {
        const yt = !!mod.youtubeIdFromUrl(clean);
        // a podcast episode: its audio, notes and transcript come from the show's feed, which only the apps can read
        // a podcast's feed and audio, and a video's words, are what a paired phone or computer fetches for the web app
        if (!yt && !isNative()) { await errandOr(clean); if (!overrideUrl) setUrl(""); return; }
        const r = yt ? await (await import("./video-import")).fetchVideoEpub(clean) : await (await import("./podcast-import")).fetchPodcastEpub(clean);
        await importArticleBytes(r.title, r.bytes);
        if (r.watchOnly && !isNative()) void (await import("./errands")).sendErrand(clean);
        if (!overrideUrl) setUrl("");
        return;
      }
      // 2) X / Twitter post, X Article, quote post, or photo carousel (with Vision slide transcription when configured)
      const xPost = mod.xStatusFromUrl(clean);
      if (xPost) {
        const r = await mod.fetchArticleEpub(clean, fetchText, {
          describeImages: (imgs, ctx, l) => readSlidesWithProgress(imgs, ctx, l),
        });
        await importArticleBytes(r.title, r.bytes);
        if (!overrideUrl) setUrl("");
        return;
      }
      // 3) Substack, newsletters, or any public essay
      const html = await fetchText(clean);
      const art = mod.extractArticle(html, clean);
      // the built-in list knows each essay's real title and author better than any page's metadata
      if (known) { art.title = known.title; art.author = known.author; }
      // saved before: open that one instead of keeping two
      const norm = (x: string) => fold(x || "").replace(/[^a-z0-9]+/g, " ").trim();
      const twin = library.get().find(b => norm(b.title) === norm(art.title) && norm(b.author) === norm(art.author));
      if (twin) { toast(t("discover.alreadySaved")); go(`/book/${twin.id}`); return; }
      await importArticleBytes(art.title, mod.buildArticleEpub(art));
      if (!overrideUrl) setUrl("");
    } catch (e) {
      const msg = articleProblem(e);
      if (!isNative() && /failed to fetch|cors|network|load failed|HTTP 4|HTTP 5/i.test(msg)) {
        if (!(await (await import("./errands")).sendErrand(clean))) { setPasteMode(true); toast(t("discover.artCorsHint"), { ms: 7000 }); }
      } else {
        toast(t("discover.couldNotAdd", { title: clean, error: msg }), { ms: 7000 });
      }
    } finally { setBusy(false); }
  }

  async function savePasted() {
    if (!pText.trim() || busy) return;
    setBusy(true);
    try {
      const { articleFromText, buildArticleEpub } = await import("../core/article");
      const art = articleFromText(pTitle || t("article.untitled"), pText, pAuthor || undefined, url.trim() || undefined);
      await importArticleBytes(art.title, buildArticleEpub(art));
      setPTitle(""); setPAuthor(""); setPText(""); setPasteMode(false);
    } catch (e) {
      toast(t("discover.couldNotAdd", { title: pTitle || t("article.untitled"), error: articleProblem(e) }));
    } finally { setBusy(false); }
  }

  return (
    <aside class="aacard artcard">
      <div class="row" style="justify-content:space-between">
        <b>{t(isNative() ? "discover.artCardTitleApp" : "discover.artCardTitle")}</b>
        <button type="button" class="link small" onClick={() => setPasteMode(!pasteMode)}>{t("discover.artPasteToggle")}</button>
      </div>
      <form class="row" onSubmit={e => { e.preventDefault(); void saveUrl(); }}>
        <input type="url" class="grow" placeholder={t("discover.artLinkPlaceholder")} aria-label={t("discover.artLinkLabel")} value={url} onInput={e => setUrl((e.target as HTMLInputElement).value)} disabled={busy} />
        <button class="btn" disabled={busy || !url.trim()}>{busy ? t("discover.artSaving") : t("discover.artSaveLink")}</button>
      </form>
      <div class="row essay-picks">
        <span class="muted small">{t("discover.essayPicks")}</span>
        {!showAllEssays && FIRST_PICKS.map(([href, title, author]) => (
          <button key={href} type="button" class="chip small" disabled={busy} onClick={() => void saveUrl(href, { title, author })}>{title}</button>
        ))}
        <button type="button" class="link small" aria-expanded={showAllEssays} onClick={() => setShowAllEssays(v => !v)}>
          {showAllEssays ? t("tags.fewer") : `+${ESSAY_PICKS.length - 6}`}
        </button>
      </div>
      {showAllEssays && <EssayList busy={busy} save={(href, title, author) => void saveUrl(href, { title, author })} />}
      {pasteMode && (
        <form class="artpaste" onSubmit={e => { e.preventDefault(); void savePasted(); }}>
          <div style="display:flex;flex-direction:column;gap:8px">
            <input type="text" style="width:100%" placeholder={t("discover.artPasteTitle")} aria-label={t("discover.artPasteTitle")} value={pTitle} onInput={e => setPTitle((e.target as HTMLInputElement).value)} disabled={busy} />
            <input type="text" style="width:100%" placeholder={t("discover.artPasteAuthor")} aria-label={t("discover.artPasteAuthor")} value={pAuthor} onInput={e => setPAuthor((e.target as HTMLInputElement).value)} disabled={busy} />
          </div>
          <textarea rows={5} placeholder={t("discover.artPasteBody")} aria-label={t("discover.artPasteBody")} value={pText} onInput={e => setPText((e.target as HTMLTextAreaElement).value)} disabled={busy} />
          <div class="row">
            <span class="grow" />
            <button class="btn small" disabled={busy || !pText.trim()}>{busy ? t("discover.artSaving") : t("discover.artSave")}</button>
          </div>
        </form>
      )}
    </aside>
  );
}

export function Discover() {
  const [q, setQ] = useState("");
  const [ol, setOl] = useState<Item[] | "loading" | "error" | null>(null);
  const [pg, setPg] = useState<Item[] | "loading" | "error" | null>(null);
  const [ws, setWs] = useState<Item[] | "loading" | "error" | null>(null);
  const no = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  // ready to type with a keyboard; on a touch screen focusing would raise the keyboard over half the page on every visit
  useEffect(() => { if (matchMedia("(pointer: fine)").matches) input.current?.focus(); }, []);
  const run = async (query: string) => {
    const n = ++no.current; setOl("loading"); setPg("loading"); setWs("loading");
    fromWikisource(query).then(l => n === no.current && setWs(ranked(query, l).slice(0, 8))).catch(() => n === no.current && setWs("error"));
    const have = new Set<string>();
    const key = (x: Item) => norm(x.title) + "|" + norm(x.author).split(" ").pop();
    const olP = fromOpenLibrary(query).then(async l => {
      if (n !== no.current) return;
      const r = ranked(query, l).filter(x => !have.has(key(x))).slice(0, 12);
      r.forEach(x => have.add(key(x)));
      setOl(r);
    }).catch(() => n === no.current && setOl("error"));
    try {
      const l = await fromGutenberg(query); await olP;
      if (n === no.current) setPg(ranked(query, l).filter(x => !have.has(key(x))).slice(0, 12));
    } catch { if (n === no.current) setPg("error"); }
  };
  return (
    <section class="page discover">
      <h1>{t("discover.title")}</h1>
      <p class="muted">{t("discover.intro")}</p>
      <form onSubmit={e => { e.preventDefault(); if (q.trim()) run(q.trim()); }}>
        <input ref={input} type="search" enterkeyhint="search" placeholder={t("discover.searchPlaceholder")} aria-label={t("discover.searchLabel")} value={q} onInput={e => setQ((e.target as HTMLInputElement).value)} />
      </form>
      {/* searching: the results come first; the file and essay cards wait below them */}
      {pg === null && <><LocalBookCard /><ArticleCard /></>}
      {pg === null ? (
        <>
          <h3 class="src">{t("discover.suggestedReadings")}</h3>
          <div class="dgrid">{SUGGESTED_READINGS.map(item => <Card key={`${item.src}:${item.key}`} x={item} />)}</div>
          <p class="muted">{t("discover.seMore")} <a href={`${SE}/ebooks`} target="_blank" rel="noopener">standardebooks.org</a></p>
        </>
      ) : (
        <>
          <h3 class="src">{t("discover.sourceOL")}</h3>
          {ol === "loading" ? <p class="muted">{t("discover.searchingOL")}</p> : ol === "error" ? <p class="muted">{t("discover.olError")}</p> : ol && ol.length ? <div class="dgrid">{ol.map(x => <Card key={x.key} x={x} />)}</div> : <p class="muted">{t("discover.noneOL")}</p>}
          <h3 class="src">{t("discover.sourcePG")}</h3>
          {pg === "loading" ? <p class="muted">{t("discover.searchingPG")}</p> : pg === "error" ? <p class="muted">{t("discover.pgError")} <button class="btn ghost" onClick={() => run(q.trim())}>{t("discover.tryAgain")}</button></p> : pg && pg.length ? <div class="dgrid">{pg.map(x => <Card key={x.key} x={x} />)}</div> : <p class="muted">{t("discover.nonePG")}</p>}
          <h3 class="src">{t("discover.sourceWS")}</h3>
          {ws === "loading" ? <p class="muted">{t("discover.searchingWS")}</p> : ws === "error" ? <p class="muted">{t("discover.wsError")}</p> : ws && ws.length ? <div class="dgrid">{ws.map(x => <Card key={x.key} x={x} />)}</div> : <p class="muted">{t("discover.noneWS")}</p>}
          <p class="muted"><a href={`${SE}/ebooks?query=${encodeURIComponent(q.trim())}`} target="_blank" rel="noopener">{t("discover.seSearch", { q: q.trim() })}</a></p>
          <LocalBookCard />
          <ArticleCard />
        </>
      )}
    </section>
  );
}
