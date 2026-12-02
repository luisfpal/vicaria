import { useState, useRef, useEffect } from "preact/hooks";
import { Cover } from "./covers";
import { importUrl, importNativeUrl, importFiles } from "./importer";
import { toast, fold } from "./state";
import { t } from "../core/i18n";

const SE = "https://standardebooks.org";
const GD = "https://gutendex.com/books/";
const OL = "https://openlibrary.org/search.json";

const isNative = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

const SUGGESTED_READINGS: Item[] = [
  { src: "se", key: "marcus-aurelius/meditations/george-long", title: "Meditations", author: "Marcus Aurelius", img: `${SE}/ebooks/marcus-aurelius/meditations/george-long/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "seneca/moral-letters-to-lucilius/richard-m-gummere", title: "Moral Letters to Lucilius", author: "Seneca", img: `${SE}/ebooks/seneca/moral-letters-to-lucilius/richard-m-gummere/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "epictetus/discourses/george-long", title: "Discourses", author: "Epictetus", img: `${SE}/ebooks/epictetus/discourses/george-long/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "aristotle/nicomachean-ethics/f-h-peters", title: "Nicomachean Ethics", author: "Aristotle", img: `${SE}/ebooks/aristotle/nicomachean-ethics/f-h-peters/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "niccolo-machiavelli/the-prince/w-k-marriott", title: "The Prince", author: "Niccolò Machiavelli", img: `${SE}/ebooks/niccolo-machiavelli/the-prince/w-k-marriott/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "adam-smith/the-wealth-of-nations", title: "The Wealth of Nations", author: "Adam Smith", img: `${SE}/ebooks/adam-smith/the-wealth-of-nations/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "charles-darwin/the-origin-of-species", title: "On the Origin of Species", author: "Charles Darwin", img: `${SE}/ebooks/charles-darwin/the-origin-of-species/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "benjamin-franklin/the-autobiography-of-benjamin-franklin", title: "The Autobiography of Benjamin Franklin", author: "Benjamin Franklin", img: `${SE}/ebooks/benjamin-franklin/the-autobiography-of-benjamin-franklin/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "laozi/tao-te-ching/james-legge", title: "Tao Te Ching", author: "Laozi", img: `${SE}/ebooks/laozi/tao-te-ching/james-legge/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "sun-tzu/the-art-of-war/lionel-giles", title: "The Art of War", author: "Sun Tzu", img: `${SE}/ebooks/sun-tzu/the-art-of-war/lionel-giles/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "fyodor-dostoevsky/crime-and-punishment/constance-garnett", title: "Crime and Punishment", author: "Fyodor Dostoevsky", img: `${SE}/ebooks/fyodor-dostoevsky/crime-and-punishment/constance-garnett/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "hermann-hesse/siddhartha/various-translators", title: "Siddhartha", author: "Hermann Hesse", img: `${SE}/ebooks/hermann-hesse/siddhartha/various-translators/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "homer/the-odyssey/william-cullen-bryant", title: "The Odyssey", author: "Homer", img: `${SE}/ebooks/homer/the-odyssey/william-cullen-bryant/downloads/cover-thumbnail.jpg` },
  { src: "se", key: "jane-austen/pride-and-prejudice", title: "Pride and Prejudice", author: "Jane Austen", img: `${SE}/ebooks/jane-austen/pride-and-prejudice/downloads/cover-thumbnail.jpg` },
];
type Item = { src: "se" | "pg" | "ol"; key: string; title: string; author: string; img: string | null };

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

async function fromSE(q: string): Promise<Item[]> {
  const html = await (await fetch(`${SE}/ebooks?query=${encodeURIComponent(q)}&per-page=24`)).text();
  const doc = new DOMParser().parseFromString(html, "text/html");
  return [...doc.querySelectorAll('li[typeof="schema:Book"]')].filter(li => li.querySelector("img")).map(li => ({
    src: "se" as const, key: (li.getAttribute("about") || "").replace(/^\/ebooks\//, ""), title: li.querySelector('[property="schema:name"]')?.textContent?.trim() || "",
    author: li.querySelector(".author [property='schema:name']")?.textContent?.trim() || "", img: SE + li.querySelector("img")!.getAttribute("src") })).filter(x => x.key && x.title);
}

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

async function fromGutenberg(q: string): Promise<Item[]> {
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

const seUrl = (path: string) => `${SE}/ebooks/${path}/downloads/${path.replace(/\//g, "_")}.epub?source=download`;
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

function Card({ x }: { x: Item }) {
  const [state, setState] = useState<"idle" | "busy" | "gstep">("idle");
  const pick = useRef<HTMLInputElement>(null);
  const add = async () => {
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
    setState("busy");
    try { await importUrl(seUrl(x.key), x.title); } catch (e) { setState("idle"); toast(t("discover.couldNotAdd", { title: x.title, error: (e as Error).message })); }
  };
  return (
    <div class="dcard">
      <Cover title={x.title} author={x.author} />
      {x.img && <img class="dimg" src={x.img} alt="" loading="lazy" referrerpolicy="no-referrer" onLoad={e => (e.target as HTMLImageElement).classList.add("ok")} onError={e => (e.target as HTMLImageElement).remove()} />}
      <b>{x.title}</b><span>{x.author}</span>
      {state === "gstep" ? (
        <div class="gstep"><small>{t("discover.gutenbergDownloading")}</small><button class="btn" onClick={() => pick.current?.click()}>{t("discover.addDownloaded")}</button>
          <input ref={pick} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" hidden onChange={e => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) importFiles([f]); }} /></div>
      ) : <button class="btn" disabled={state === "busy"} onClick={add}>{state === "busy" ? t("discover.adding") : t("discover.add")}</button>}
    </div>
  );
}

function LocalBookCard() {
  const pick = useRef<HTMLInputElement>(null);
  return (
    <aside class="aacard">
      <div class="row" style="justify-content:space-between">
        <b>{t("discover.localTitle")}</b>
      </div>
      <p class="muted small">{t("discover.localBody")}</p>
      <div class="row">
        <button type="button" class="btn" onClick={() => pick.current?.click()}>{t("discover.localPick")}</button>
        <input ref={pick} type="file" accept=".epub,application/epub+zip,.pdf,application/pdf" multiple hidden onChange={e => { const fs = [...((e.target as HTMLInputElement).files || [])]; if (fs.length) importFiles(fs); (e.target as HTMLInputElement).value = ""; }} />
      </div>
    </aside>
  );
}

export const ESSAY_PICKS: [string, string, string][] = [
  ["https://paulgraham.com/greatwork.html", "How to Do Great Work", "Paul Graham"],
  ["https://blog.samaltman.com/how-to-be-successful", "How To Be Successful", "Sam Altman"],
  ["https://fs.blog/mental-models/", "Mental Models", "Shane Parrish"],
  ["https://www.cs.virginia.edu/~robins/YouAndYourResearch.html", "You and Your Research", "Richard Hamming"],
  ["https://nav.al/rich", "How to Get Rich", "Naval Ravikant"],
  ["https://andymatuschak.org/books/", "Why Books Don't Work", "Andy Matuschak"],
  ["https://emersoncentral.com/texts/essays-first-series/self-reliance/", "Self-Reliance", "Ralph Waldo Emerson"],
  ["https://paulgraham.com/love.html", "How to Do What You Love", "Paul Graham"],
  ["https://waitbutwhy.com/2015/12/the-tail-end.html", "The Tail End", "Tim Urban"],
  ["https://fs.blog/great-talks/psychology-human-misjudgment/", "Psychology of Human Misjudgment", "Charlie Munger"],
  ["https://paulgraham.com/wealth.html", "How to Make Wealth", "Paul Graham"],
  ["https://kk.org/thetechnium/1000-true-fans/", "1,000 True Fans", "Kevin Kelly"],
  ["https://calteches.library.caltech.edu/51/2/CargoCult.htm", "Cargo Cult Science", "Richard Feynman"],
  ["https://www.w3.org/History/1945/vbush/vbush-all.shtml", "As We May Think", "Vannevar Bush"],
  ["https://www.cs.utexas.edu/~EWD/transcriptions/EWD03xx/EWD340.html", "The Humble Programmer", "Edsger Dijkstra"],
  ["https://www.orwellfoundation.com/the-orwell-foundation/orwell/essays-and-other-works/politics-and-the-english-language/", "Politics and the English Language", "George Orwell"],
];

function ArticleCard() {
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pTitle, setPTitle] = useState("");
  const [pAuthor, setPAuthor] = useState("");
  const [pText, setPText] = useState("");

  async function importArticleBytes(title: string, epubBytes: Uint8Array) {
    const safeName = `${title.replace(/[^a-z0-9._ -]+/gi, "_").slice(0, 80) || "article"}.epub`;
    const file = new File([epubBytes as BlobPart], safeName, { type: "application/epub+zip" });
    await importFiles([file], true);
  }

  async function fetchText(targetUrl: string): Promise<string> {
    if (isNative()) {
      const { invoke } = await import("@tauri-apps/api/core");
      return await invoke<string>("native_fetch_text", { url: targetUrl });
    }
    const r = await fetch(targetUrl, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  }

  async function saveUrl(overrideUrl?: string) {
    const clean = (overrideUrl ?? url).trim();
    if (!clean || busy) return;
    if (!/^https:\/\//i.test(clean)) {
      toast("Only HTTPS links are supported.");
      return;
    }
    setBusy(true);
    try {
      const mod = await import("../core/article");
      // 1) General import is text-first: video and podcast links are not articles
      if (mod.isMediaUrl(clean)) { toast(mod.TEXT_ONLY_MESSAGE, { ms: 7000 }); return; }
      // 2) X / Twitter post or article via public FxTwitter API
      const xPost = mod.xStatusFromUrl(clean);
      if (xPost) {
        const raw = await fetchText(`https://api.fxtwitter.com/${xPost.user}/status/${xPost.id}`);
        const data = JSON.parse(raw) as { tweet?: { text?: string; author?: { name?: string; screen_name?: string }; article?: { title?: string; preview_text?: string } } };
        const tw = data.tweet;
        const body = tw?.article?.preview_text || tw?.text;
        if (!body) throw new Error("Could not read this X post.");
        const title = tw?.article?.title || `Post by @${tw?.author?.screen_name || xPost.user}`;
        const author = tw?.author?.name || `@${xPost.user}`;
        const art = mod.articleFromText(title, body, author, clean);
        await importArticleBytes(art.title, mod.buildArticleEpub(art));
        if (!overrideUrl) setUrl("");
        return;
      }
      // 3) Substack, newsletters, or any public essay
      const html = await fetchText(clean);
      const art = mod.extractArticle(html, clean);
      await importArticleBytes(art.title, mod.buildArticleEpub(art));
      if (!overrideUrl) setUrl("");
    } catch (e) {
      const msg = (e as Error)?.message || "";
      if (!isNative() && /failed to fetch|cors|network|load failed/i.test(msg)) {
        setPasteMode(true);
        toast(t("discover.artCorsHint"), { ms: 7000 });
      } else {
        toast(t("discover.couldNotAdd", { title: clean, error: msg || "fetch failed" }), { ms: 7000 });
      }
    } finally { setBusy(false); }
  }

  async function savePasted() {
    if (!pText.trim() || busy) return;
    setBusy(true);
    try {
      const { articleFromText, buildArticleEpub } = await import("../core/article");
      const art = articleFromText(pTitle || "Saved article", pText, pAuthor || undefined, url.trim() || undefined);
      await importArticleBytes(art.title, buildArticleEpub(art));
      setPTitle(""); setPAuthor(""); setPText(""); setPasteMode(false);
    } catch (e) {
      toast(t("discover.couldNotAdd", { title: pTitle || "article", error: (e as Error).message }));
    } finally { setBusy(false); }
  }

  return (
    <aside class="aacard artcard">
      <div class="row" style="justify-content:space-between">
        <b>Save essays and articles offline</b>
        <button type="button" class="link small" onClick={() => setPasteMode(!pasteMode)}>{t("discover.artPasteToggle")}</button>
      </div>
      <p class="muted small">Save essays, Substack posts, and written web pages to read offline. You can also share a link to Vicaria from your device, or add EPUB and PDF files from your Library.</p>
      <form class="row" onSubmit={e => { e.preventDefault(); void saveUrl(); }}>
        <input type="url" class="grow" placeholder="Paste a link to an article or essay" aria-label="Article link" value={url} onInput={e => setUrl((e.target as HTMLInputElement).value)} disabled={busy} />
        <button class="btn" disabled={busy || !url.trim()}>{busy ? t("discover.artSaving") : t("discover.artSave")}</button>
      </form>
      <div class="row" style="margin-top:4px">
        <span class="muted small">{t("discover.essayPicks")}</span>
        {ESSAY_PICKS.map(([href, title]) => (
          <button key={href} type="button" class="chip small" disabled={busy} onClick={() => void saveUrl(href)}>{title}</button>
        ))}
      </div>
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
  const [se, setSe] = useState<Item[] | "loading" | "error" | null>(null);
  const [ol, setOl] = useState<Item[] | "loading" | "error" | null>(null);
  const [pg, setPg] = useState<Item[] | "loading" | "error" | null>(null);
  const no = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);
  const run = async (query: string) => {
    const n = ++no.current; setSe("loading"); setOl("loading"); setPg("loading");
    const have = new Set<string>();
    const key = (x: Item) => norm(x.title) + "|" + norm(x.author).split(" ").pop();
    const seP = fromSE(query).then(l => {
      if (n !== no.current) return;
      const r = ranked(query, l); r.forEach(x => have.add(key(x))); setSe(r);
    }).catch(() => n === no.current && setSe("error"));
    const olP = fromOpenLibrary(query).then(async l => {
      await seP;
      if (n !== no.current) return;
      const r = ranked(query, l).filter(x => !have.has(key(x))).slice(0, 12);
      r.forEach(x => have.add(key(x)));
      setOl(r);
    }).catch(() => n === no.current && setOl("error"));
    try {
      const l = await fromGutenberg(query); await Promise.all([seP, olP]);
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
      <LocalBookCard />
      <ArticleCard />
      {se === null ? (
        <>
          <h3 class="src">{t("discover.suggestedReadings")}</h3>
          <div class="dgrid">{SUGGESTED_READINGS.map(item => <Card key={`${item.src}:${item.key}`} x={item} />)}</div>
        </>
      ) : (
        <>
          {se === "loading" ? <p class="muted">{t("discover.searchingSE")}</p> : se === "error" ? <p class="muted">{t("discover.seError")}</p> : se.length ? <><h3 class="src">{t("discover.sourceSE")}</h3><div class="dgrid">{se.map(x => <Card key={x.key} x={x} />)}</div></> : <p class="muted">{t("discover.noneSE")}</p>}
          <h3 class="src">{t("discover.sourceOL")}</h3>
          {ol === "loading" ? <p class="muted">{t("discover.searchingOL")}</p> : ol === "error" ? <p class="muted">{t("discover.olError")}</p> : ol && ol.length ? <div class="dgrid">{ol.map(x => <Card key={x.key} x={x} />)}</div> : <p class="muted">{t("discover.noneOL")}</p>}
          <h3 class="src">{t("discover.sourcePG")}</h3>
          {pg === "loading" ? <p class="muted">{t("discover.searchingPG")}</p> : pg === "error" ? <p class="muted">{t("discover.pgError")} <button class="btn ghost" onClick={() => run(q.trim())}>{t("discover.tryAgain")}</button></p> : pg && pg.length ? <div class="dgrid">{pg.map(x => <Card key={x.key} x={x} />)}</div> : <p class="muted">{t("discover.nonePG")}</p>}
        </>
      )}
    </section>
  );
}
