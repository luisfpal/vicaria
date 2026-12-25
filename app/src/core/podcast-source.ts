// A podcast episode from a link: Spotify and Apple Podcasts only name the episode; the show's public RSS feed
// (found through Apple's free directory) carries what every podcast app plays: the publisher's audio file, the notes
// and, for some shows, a transcript. Spotify's own player plays a 60 s preview without a login, so the audio always
// comes from the feed.
import { parseDocument, DomUtils } from "htmlparser2";
import type { Element } from "domhandler";
import { fileKey } from "./source-key";

export interface EpisodeHint {
  title: string;
  show: string;
  durationSec?: number;
  date?: number;          // ms since 1970
  notes?: string;
  image?: string;
  showId?: string;        // Apple's id for the show
  episodeId?: string;     // Apple's id for the episode
  audioUrl?: string;      // Apple's directory already knows the file
  feedUrl?: string;
}

export interface TranscriptLink { url: string; type: string; lang?: string }

export interface FeedItem {
  title: string;
  audioUrl: string;
  durationSec?: number;
  date?: number;
  notesHtml: string;
  transcripts: TranscriptLink[];
  image?: string;
}

export interface Episode extends FeedItem { show: string; sourceUrl: string; feedUrl?: string }

// one line of a transcript: when it starts (seconds, when known), who speaks (when known), what is said, and whether
// it opens a paragraph (a pause in a transcript written on the device, where speakers are not known)
export interface Cue { at?: number; speaker?: string; text: string; para?: boolean }

const isEl = (n: unknown): n is Element => !!n && typeof n === "object" && (n as Element).type === "tag";
const decode = (s: string) => DomUtils.textContent(parseDocument(s, { decodeEntities: true })).trim();

export function parseDuration(raw: string | undefined): number | undefined {
  const s = (raw || "").trim();
  if (!s) return undefined;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(+s);
  const p = s.split(":").map(Number);
  if (p.some(n => !Number.isFinite(n)) || p.length > 3) return undefined;
  return p.reduce((a, n) => a * 60 + n, 0);
}

// "episode/<id>" or "show/<id>"
export const spotifyPath = (url: string) => {
  try {
    const u = new URL(url);
    return /(^|\.)spotify\.com$/i.test(u.hostname) ? u.pathname.match(/\/((?:episode|show)\/[A-Za-z0-9]+)/)?.[1] ?? null : null;
  } catch { return null; }
};

export function appleIds(url: string): { showId: string; episodeId?: string } | null {
  try {
    const u = new URL(url);
    if (!/^(podcasts|itunes)\.apple\.com$/i.test(u.hostname)) return null;
    const showId = u.pathname.match(/\/id(\d{4,})/)?.[1];
    if (!showId) return null;
    const ep = u.searchParams.get("i");
    return { showId, ...(ep && /^\d+$/.test(ep) ? { episodeId: ep } : {}) };
  } catch { return null; }
}

// Spotify's share sheet gives a short link (spotify.link/6tpneu0iVIb) that leads to the episode's page
const isSpotifyShort = (url: string) => { try { return /^spotify\.(app\.)?link$/i.test(new URL(url).hostname); } catch { return false; } };

// a link the podcast route takes: an episode of Spotify or Apple Podcasts, or a show, which means its newest episode
export const isPodcastUrl = (url: string) => !!spotifyPath(url) || !!appleIds(url) || isSpotifyShort(url);

interface SpotifyEntity {
  type?: string; id?: string; title?: string; subtitle?: string; duration?: number; releaseDate?: { isoString?: string };
  visualIdentity?: { image?: { url: string; maxWidth?: number }[] };
}

// Spotify's small player page, the one other sites embed, names the episode, its show, length, date and cover; a show's
// names its newest episode. A browser may read it too, through the page reader (web-fetch.ts).
export function spotifyHint(html: string): (EpisodeHint & { id: string }) | null {
  let e: SpotifyEntity;
  try { e = JSON.parse(html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/)![1]).props.pageProps.state.data.entity; } catch { return null; }
  if (e?.type !== "episode" || !e.id || !e.title || !e.subtitle) return null;
  const date = Date.parse(e.releaseDate?.isoString || "");
  const image = [...(e.visualIdentity?.image ?? [])].sort((a, b) => (b.maxWidth ?? 0) - (a.maxWidth ?? 0))[0]?.url;
  return {
    id: e.id, title: e.title.trim(), show: e.subtitle.trim(),
    ...(e.duration ? { durationSec: Math.round(e.duration / 1000) } : {}),
    ...(Number.isFinite(date) ? { date } : {}),
    ...(image ? { image } : {}),
  };
}

interface AppleResult {
  wrapperType?: string; kind?: string; collectionId?: number; collectionName?: string; feedUrl?: string;
  trackId?: number; trackName?: string; episodeUrl?: string; trackTimeMillis?: number; releaseDate?: string;
  description?: string; artworkUrl600?: string; trackViewUrl?: string;
}

const results = (json: string): AppleResult[] => { try { return (JSON.parse(json) as { results?: AppleResult[] }).results ?? []; } catch { return []; } };

// a show's newest episode in Apple's directory: its own address, so the same show shared next week brings the next one
export function newestEpisode(json: string): { episodeId: string; url: string } | null {
  const at = (r: AppleResult) => Date.parse(r.releaseDate || "") || 0;
  const ep = results(json).filter(r => r.wrapperType === "podcastEpisode" && r.trackId).sort((a, b) => at(b) - at(a))[0];
  return ep ? { episodeId: String(ep.trackId), url: (ep.trackViewUrl || `https://podcasts.apple.com/podcast/id${ep.collectionId}?i=${ep.trackId}`).replace(/&uo=\d+/, "") } : null;
}

// Apple's directory (itunes.apple.com/lookup?id=<show>&entity=podcastEpisode): the show's feed and its latest episodes
export function appleHint(json: string, ids: { showId: string; episodeId?: string }): EpisodeHint | null {
  const rs = results(json);
  const show = rs.find(r => r.kind === "podcast" || (r.wrapperType === "track" && r.feedUrl));
  const ep = rs.find(r => r.wrapperType === "podcastEpisode" && String(r.trackId) === ids.episodeId);
  if (!show && !ep) return null;
  const date = Date.parse(ep?.releaseDate || "");
  return {
    title: ep?.trackName?.trim() || "",
    show: (show?.collectionName || ep?.collectionName || "").trim(),
    showId: ids.showId,
    ...(ids.episodeId ? { episodeId: ids.episodeId } : {}),
    ...(ep?.trackTimeMillis ? { durationSec: Math.round(ep.trackTimeMillis / 1000) } : {}),
    ...(Number.isFinite(date) ? { date } : {}),
    ...(ep?.description ? { notes: ep.description } : {}),
    ...(ep?.episodeUrl && /^https:\/\//i.test(ep.episodeUrl) ? { audioUrl: ep.episodeUrl } : {}),
    ...(show?.feedUrl ? { feedUrl: show.feedUrl } : {}),
    ...(ep?.artworkUrl600 || show?.artworkUrl600 ? { image: ep?.artworkUrl600 || show?.artworkUrl600 } : {}),
  };
}

// Apple's directory search: the feeds of the shows with this name, the exact name first
export function feedsFromSearch(json: string, show: string): string[] {
  const want = norm(show);
  return results(json).filter(r => r.feedUrl && /^https?:\/\//i.test(r.feedUrl))
    .sort((a, b) => Number(norm(b.collectionName || "") === want) - Number(norm(a.collectionName || "") === want))
    .map(r => r.feedUrl!.replace(/^http:/i, "https:"));
}

// Apple's episode search: the episodes of this show alone, with the file the directory lists for each
export function episodesFromSearch(json: string, show: string): FeedItem[] {
  return results(json).filter(r => r.wrapperType === "podcastEpisode" && /^https:\/\//i.test(r.episodeUrl || "") && norm(r.collectionName || "") === norm(show)).map(r => {
    const date = Date.parse(r.releaseDate || "");
    return {
      title: r.trackName?.trim() || "", audioUrl: r.episodeUrl!, notesHtml: escH(r.description || ""), transcripts: [],
      ...(r.trackTimeMillis ? { durationSec: Math.round(r.trackTimeMillis / 1000) } : {}),
      ...(Number.isFinite(date) ? { date } : {}),
      ...(r.artworkUrl600 ? { image: r.artworkUrl600 } : {}),
    };
  });
}

const inner = (item: string, tag: string) => {
  const m = item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1").trim() : "";
};
const attr = (tagSrc: string, name: string) => tagSrc.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1];

// The feed's episodes, newest first as published. A partial feed (the first megabytes of a long show) still parses.
export function feedItems(xml: string): FeedItem[] {
  const out: FeedItem[] = [];
  for (const raw of xml.split(/<item[\s>]/i).slice(1)) {
    const item = raw.split(/<\/item>/i)[0];
    const enc = item.match(/<enclosure\b[^>]*>/i)?.[0] || "";
    const audioUrl = decode(attr(enc, "url") || "");
    if (!/^https?:\/\//i.test(audioUrl)) continue;
    const date = Date.parse(inner(item, "pubDate"));
    const transcripts = (item.match(/<podcast:transcript\b[^>]*>/gi) || [])
      .map(tg => ({ url: decode(attr(tg, "url") || ""), type: (attr(tg, "type") || "").toLowerCase(), lang: attr(tg, "language") }))
      .filter(t => /^https:\/\//i.test(t.url));
    const img = attr(item.match(/<itunes:image\b[^>]*>/i)?.[0] || "", "href");
    out.push({
      title: decode(inner(item, "title")),
      audioUrl: audioUrl.replace(/^http:/i, "https:"),
      durationSec: parseDuration(decode(inner(item, "itunes:duration"))),
      ...(Number.isFinite(date) ? { date } : {}),
      notesHtml: inner(item, "content:encoded") || inner(item, "description") || inner(item, "itunes:summary"),
      transcripts,
      ...(img ? { image: decode(img) } : {}),
    });
  }
  return out;
}

export const feedTitle = (xml: string) => decode(inner(xml.split(/<item[\s>]/i)[0], "title"));

const norm = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/&amp;/g, "&").replace(/[^a-z0-9]+/g, " ").trim();

// How sure we are that a feed item is the episode the link named: the title decides, the date and length confirm
// (Megaphone shows add ads, so a length within 3% or 90 s still counts).
export function matchEpisode(hint: EpisodeHint, items: FeedItem[]): FeedItem | null {
  if (hint.audioUrl) {
    const byUrl = items.find(i => fileKey(i.audioUrl) === fileKey(hint.audioUrl));
    if (byUrl) return byUrl;
  }
  const want = norm(hint.title), wantWords = new Set(want.split(" ").filter(w => w.length > 1));
  let best: FeedItem | null = null, bestScore = 0;
  for (const it of items) {
    const got = norm(it.title);
    const words = got.split(" ").filter(w => w.length > 1);
    const shared = words.filter(w => wantWords.has(w)).length;
    const sim = got === want ? 1 : (got.length >= 12 && want.length >= 12 && (got.includes(want) || want.includes(got))) ? 0.95
      : shared / Math.max(1, Math.max(words.length, wantWords.size));
    const dateOk = hint.date != null && it.date != null && Math.abs(hint.date - it.date) <= 3 * 86400e3;
    const durOk = !!hint.durationSec && !!it.durationSec && Math.abs(hint.durationSec - it.durationSec) <= Math.max(90, hint.durationSec * 0.03);
    const score = sim + (dateOk ? 0.3 : 0) + (durOk ? 0.3 : 0);
    const ok = sim >= 0.95 || (sim >= 0.6 && (dateOk || durOk)) || (sim >= 0.3 && dateOk && durOk);
    if (ok && score > bestScore) { best = it; bestScore = score; }
  }
  return best;
}

const ts = (h: string | undefined, m: string, s: string, ms?: string) => (+(h || 0)) * 3600 + (+m) * 60 + (+s) + (ms ? +`0.${ms}` : 0);
const GENERIC_SPEAKER = /^(speaker|spk|s)[ _-]?\d+$/i;

// A publisher's transcript (VTT, SRT, Podcasting 2.0 JSON, or plain text with speaker lines) as cues.
export function parseTranscript(raw: string, type = ""): Cue[] {
  const body = raw.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/json/.test(type) || /^\s*\{/.test(body)) {
    try {
      const segs = (JSON.parse(body) as { segments?: { startTime?: number; speaker?: string; body?: string }[] }).segments ?? [];
      return segs.filter(s => s.body?.trim()).map(s => ({ ...(Number.isFinite(s.startTime) ? { at: s.startTime } : {}), ...(s.speaker ? { speaker: s.speaker } : {}), text: s.body!.trim() }));
    } catch { return []; }
  }
  const TIME = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})\s*-->/;
  if (/^WEBVTT/.test(body) || /-->/.test(body.slice(0, 2000))) {
    const out: Cue[] = [];
    for (const block of body.split(/\n{2,}/)) {
      const lines = block.split("\n").map(l => l.trim()).filter(Boolean);
      const at = lines.findIndex(l => TIME.test(l));
      if (at < 0) continue;
      const m = lines[at].match(TIME)!;
      let speaker: string | undefined;
      const text = lines.slice(at + 1).map(l => {
        const v = l.match(/^<v\s+([^>]+)>/i);
        if (v) speaker = v[1].trim();
        return l.replace(/<[^>]+>/g, "");
      }).join(" ").replace(/\s+/g, " ").trim();
      if (text) out.push({ at: ts(m[1], m[2], m[3], m[4]), ...(speaker ? { speaker } : {}), text: decode(text) });
    }
    return out;
  }
  // plain text or HTML: "Name\nwords" blocks (Transistor), "Name (00:01:02):" or "[00:01:02] Name:" lines
  const text = /<\w+[^>]*>/.test(body) ? DomUtils.textContent(parseDocument(body.replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n\n"))) : body;
  const out: Cue[] = [];
  for (const block of text.split(/\n{2,}/).map(b => b.trim()).filter(Boolean)) {
    const lines = block.split("\n");
    const head = lines[0].trim();
    const a = head.match(/^[[(]?(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[\])]?\s*(?:([A-Z][^:.?!]{1,39}):)?\s*(.*)$/); // [00:01:02] Name: words
    const b = head.match(/^([A-Z][^:()]{1,39}?)\s*\((?:(\d{1,2}):)?(\d{1,2}):(\d{2})\)\s*:?\s*(.*)$/);      // Name (00:01:02): words
    const timed = a ? { h: a[1], m: a[2], s: a[3], who: a[4], rest: a[5] } : b ? { h: b[2], m: b[3], s: b[4], who: b[1], rest: b[5] } : null;
    if (timed) {
      const rest = [timed.rest || "", ...lines.slice(1)].join(" ").replace(/\s+/g, " ").trim();
      if (rest) out.push({ at: ts(timed.h, timed.m, timed.s), ...(timed.who ? { speaker: timed.who.trim() } : {}), text: rest });
    } else if (lines.length > 1 && head.length <= 40 && !/[.?!,;]$/.test(head)) {
      out.push({ speaker: head, text: lines.slice(1).join(" ").replace(/\s+/g, " ").trim() });
    } else out.push({ text: block.replace(/\s+/g, " ") });
  }
  return out.filter(c => c.text);
}

// Times for a transcript that has none, spread by length over the episode: good enough to seek near a passage.
export function spreadTimes(cues: Cue[], durationSec?: number): Cue[] {
  if (!durationSec || cues.every(c => c.at != null)) return cues;
  const total = cues.reduce((a, c) => a + c.text.length, 0) || 1;
  let acc = 0;
  return cues.map(c => { const at = Math.floor((acc / total) * durationSec); acc += c.text.length; return { ...c, at }; });
}

const escH = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// Cues as paragraphs a reader can follow and a click can seek: a new paragraph when the speaker changes or after
// about 45 s at a sentence end (60 s at most), the name shown once per turn ("SPEAKER_01" is never a name).
export function cuesToHtml(cues: Cue[], chapters: { at: number; title: string }[] = []): string {
  const out: string[] = [];
  let buf: string[] = [], from = -1, who = "", shownWho = "", chap = 0;
  const flush = () => {
    if (!buf.length) return;
    const label = who && who !== shownWho && !GENERIC_SPEAKER.test(who) ? `<b>${escH(who)}:</b> ` : "";
    shownWho = who;
    out.push(`<p id="yt-${Math.max(0, Math.floor(from))}">${label}${escH(buf.join(" "))}</p>`);
    buf = []; from = -1;
  };
  for (const c of cues) {
    const at = c.at ?? (from < 0 ? 0 : from);
    const speaker = c.speaker?.trim() || who;
    while (chap < chapters.length && at >= chapters[chap].at - 1) {
      flush();
      out.push(`<h2 id="yt-${Math.floor(chapters[chap].at)}">${escH(chapters[chap].title)}</h2>`);
      chap++;
    }
    const sentenceEnd = /[.?!…"”]$/.test(buf[buf.length - 1] || "");
    if (buf.length && (speaker !== who || (c.para && at - from >= 8) || (at - from >= 45 && sentenceEnd) || at - from >= 60)) flush();
    if (from < 0) from = at;
    who = speaker;
    buf.push(c.text.replace(/\s+/g, " ").trim());
  }
  flush();
  for (; chap < chapters.length; chap++) out.push(`<h2 id="yt-${Math.floor(chapters[chap].at)}">${escH(chapters[chap].title)}</h2>`);
  return out.join("\n");
}

const PLUG = /\b(my|our) (new|upcoming|latest) (book|course|tour|merch|app|community|program|masterclass)\b|\b(out now|available now|on sale now|(pre-?)?order (it|now|here|yours|today|a copy)|grab (it|yours|a copy|your copy)|get (it|yours|your copy|tickets)|buy (it|now|here|tickets)|tickets? (are )?(on sale|available)|sign up|join (now|here|us|the waitlist)|click here|use code|\d+ ?% off|leave (us )?a (review|rating)|rate and review|follow (me|us) on)\b/i;

// The part of the show notes a person reads: the opening paragraphs, before the sponsors, links and outline.
export function notesSummary(notesHtml: string): string[] {
  const text = DomUtils.textContent(parseDocument(notesHtml.replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n\n"), { decodeEntities: true }));
  const out: string[] = [];
  let label = ""; // "Some favorite quotes:" is said only when the next line is kept: its list may be the outline or ads
  for (const para of text.split(/\n{2,}/).map(p => p.replace(/\s+/g, " ").trim()).filter(Boolean)) {
    if (/^(-{2,}|sponsors?\b|thank you to our sponsors|support (the|this) (show|podcast)|links?\b|episode links|outline|timestamps|chapters|transcript\b|contact|follow|social|podcast links|subscribe|advertising inquiries|learn more about your ad choices|see omnystudio|hosted by|this episode is brought to you)/i.test(para)) break;
    if (/^\(?\d{1,2}:\d{2}/.test(para) || /^https?:\/\//i.test(para)) break;
    // a line with a link, a sponsor or a pointer elsewhere is housekeeping ("Check out our sponsors: https://...")
    const announced = label; label = "";
    if (/https?:\/\/|\bsponsor|^made possible by\b|\bsee below\b|\bpromo code\b|\bdiscount\b|\bpatreon\b|\bnewsletter\b/i.test(para)) continue;
    // and so is a plug: the host's own book, course or tour, and the line that held its link ("Grab it here!")
    if (PLUG.test(para) || (/\b(here|below)\s*[!:.]?$/i.test(para) && para.split(" ").length <= 6)) continue;
    if (/:$/.test(para)) { label = para; continue; }
    if (announced) out.push(announced);
    out.push(para);
    if (out.join(" ").length > 900 || out.length >= 4) break;
  }
  return out;
}

// The notes as lines (for chapter times): HTML block ends and Spotify's run-together "(00:00) - Intro(01:07) - ..."
export function notesLines(notesHtml: string): string {
  return DomUtils.textContent(parseDocument(notesHtml.replace(/<\/(p|div|li|h\d)>|<br\s*\/?>/gi, "\n"), { decodeEntities: true }))
    .replace(/(\S)\s*\((\d{1,2}:\d{2}(?::\d{2})?)\)/g, "$1\n($2)");
}

export type FetchText = (url: string) => Promise<string>;

// From any episode or show link to the episode: the page or directory names it, Apple's search finds the show's feed (each
// candidate feed must contain the episode, so ten shows called "Relentless" cannot be confused), the feed gives the file.
// An episode's own page ("lexfridman.com/jensen-huang"): it plays the show's file and links to the show in Apple's
// directory, or to its feed. The feed must hold that very file; anything else (an essay with a "listen to this" button)
// stays an article.
export async function pageEpisode(html: string, url: string, io: { text: FetchText; feed: FetchText }): Promise<Episode | null> {
  if (!/<audio\b|property=["']og:audio/i.test(html)) return null;
  const all = DomUtils.findAll(isEl, parseDocument(html, { decodeEntities: true }).children) as Element[];
  const sound = (u?: string) => { try { const x = new URL(u || "", url); return /\.(mp3|m4a|aac|ogg|opus)$/i.test(x.pathname) ? x.href : ""; } catch { return ""; } };
  const audioUrl = all.map(e => sound(e.name === "audio" || (e.name === "source" && (e.parent as Element | null)?.name === "audio") ? e.attribs.src
    : e.name === "meta" && /^og:audio/.test(e.attribs.property || "") ? e.attribs.content : "")).find(Boolean);
  if (!audioUrl) return null;
  const hrefs = all.filter(e => (e.name === "a" || e.name === "link") && e.attribs.href);
  const show = hrefs.map(e => appleIds(e.attribs.href)?.showId).find(Boolean);
  const listed = show ? appleHint(await io.text(`https://itunes.apple.com/lookup?id=${show}`).catch(() => ""), { showId: show }) : null;
  const own = hrefs.filter(e => /rss|atom/i.test(e.attribs.type || "") || /\b(feed|rss)\b/i.test(e.attribs.href)).map(e => { try { return new URL(e.attribs.href, url).href.replace(/^http:/i, "https:"); } catch { return ""; } });
  const feeds = [...new Set([listed?.feedUrl, ...own.sort((a, b) => Number(/podcast/i.test(b)) - Number(/podcast/i.test(a)))].filter(Boolean) as string[])].slice(0, 3);
  for (const feedUrl of feeds) {
    const xml = await io.feed(feedUrl).catch(() => ""), item = xml ? feedItems(xml).find(i => fileKey(i.audioUrl) === fileKey(audioUrl)) : undefined;
    if (item) return { ...item, show: listed?.show || feedTitle(xml), sourceUrl: url, feedUrl, image: item.image || listed?.image };
  }
  return null;
}

export async function resolveEpisode(url: string, io: { text: FetchText; feed?: FetchText }): Promise<Episode | null> {
  const feedText = io.feed ?? io.text;
  let hint: EpisodeHint | null = null;
  if (isSpotifyShort(url)) {
    // the page a short link leads to names itself
    const id = (await io.text(url)).match(/(?:open\.spotify\.com|href=")\/episode\/([A-Za-z0-9]{22})/)?.[1];
    if (!id) return null;
    url = `https://open.spotify.com/episode/${id}`;
  }
  const sp = spotifyPath(url);
  let apple = appleIds(url);
  if (sp) {
    const e = spotifyHint(await io.text(`https://open.spotify.com/embed/${sp}`));
    if (e && sp.startsWith("show/")) url = `https://open.spotify.com/episode/${e.id}`; // saved under the episode's own address
    hint = e;
  }
  else if (apple) {
    const listed = await io.text(`https://itunes.apple.com/lookup?id=${apple.showId}&entity=podcastEpisode&limit=300`);
    if (!apple.episodeId) {
      const newest = newestEpisode(listed);
      if (!newest) return null;
      apple = { showId: apple.showId, episodeId: newest.episodeId };
      url = newest.url;
    }
    hint = appleHint(listed, apple);
    if (hint && !hint.title && apple.episodeId) {
      // older than the directory's latest 300: the episode page still names it
      const page = parseDocument(await io.text(url).catch(() => ""), { decodeEntities: true });
      const og = (DomUtils.findAll(n => isEl(n) && n.name === "meta" && n.attribs.property === "og:title", page.children)[0] as Element | undefined)?.attribs.content;
      if (og) hint.title = og.trim();
    }
  }
  if (!hint?.title) return null;
  const feeds = hint.feedUrl ? [hint.feedUrl] : hint.show
    ? feedsFromSearch(await io.text(`https://itunes.apple.com/search?media=podcast&entity=podcast&limit=6&term=${encodeURIComponent(hint.show)}`).catch(() => ""), hint.show).slice(0, 3)
    : [];
  for (const feedUrl of feeds) {
    const xml = await feedText(feedUrl).catch(() => "");
    const item = xml ? matchEpisode(hint, feedItems(xml)) : null;
    if (item) return { ...item, show: hint.show || feedTitle(xml), sourceUrl: url, feedUrl, image: item.image || hint.image };
  }
  // a browser may not read one feed in eight: the directory lists the file too
  if (!hint.audioUrl && hint.show) {
    const listed = await io.text(`https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&limit=25&term=${encodeURIComponent(hint.title)}`).catch(() => "");
    const item = matchEpisode(hint, episodesFromSearch(listed, hint.show));
    if (item) return { ...item, show: hint.show, sourceUrl: url };
  }
  if (hint.audioUrl) return { title: hint.title, audioUrl: hint.audioUrl, durationSec: hint.durationSec, date: hint.date, notesHtml: escH(hint.notes || ""), transcripts: [], show: hint.show, sourceUrl: url, image: hint.image };
  return null;
}

// The transcript the publisher offers, best format first: timed text (VTT, SRT, JSON) before plain text
export function pickTranscript(links: TranscriptLink[], lang?: string): TranscriptLink | null {
  const rank = (t: TranscriptLink) => (/vtt/.test(t.type) ? 0 : /srt|subrip/.test(t.type) ? 1 : /json/.test(t.type) ? 2 : /html/.test(t.type) ? 3 : 4)
    + (lang && t.lang && !t.lang.toLowerCase().startsWith(lang.slice(0, 2)) ? 10 : 0);
  return [...links].sort((a, b) => rank(a) - rank(b))[0] ?? null;
}
