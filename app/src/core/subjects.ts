// Scaled Thinker vs. Author vs. Pure-Idea Disambiguation Engine (1,000+ books, videos, X posts, Substack, podcasts).
// Separates three fundamentally different media relationships without external APIs or dependencies:
//   1) "subject-first": biographies (Steve Jobs by Walter Isaacson), compilations (Almanack of Naval by Eric Jorgenson),
//      deep-dive podcasts (Founders by David Senra), or YouTube profiles (El arte de ver... | Schopenhauer by La Mente y el Mundo).
//   2) "author-and-ideas": original thinkers & essayists (Paul Graham, Marcus Aurelius, Richard Feynman, Shane Parrish).
//   3) "ideas-only": random X handles, faceless YouTube explainer channels (Veritasium, Kurzgesagt, TED-Ed),
//      or institutional/brand publications (Farnam Street, Stanford, MIT) where ideas matter, not the uploader.
import { GIVEN } from "./given-names";

export type SourceFocus = "ideas-only" | "subject-first" | "author-and-ideas";
export type CreatorRole = "original" | "biographer" | "curator" | "channel" | "handle";

export interface SourceAnalysis {
  focus: SourceFocus;
  subjects: string[];
  creatorPerson: string | null;
  creatorRole: CreatorRole;
  /** Thinkers worth surfacing in "People to learn from" and linking in the Lattice (empty for pure-ideas media). */
  mentors: string[];
}


const norm = (s: string) =>
  s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

// Non-person words that commonly appear in book/video titles or brand names
const NON_PERSON = new Set([
  "the", "a", "an", "of", "and", "or", "in", "on", "to", "for", "with", "from", "by", "at", "as",
  "el", "la", "los", "las", "un", "una", "unos", "unas", "y", "o", "en", "para", "por", "con", "sin",
  "art", "war", "book", "essay", "guide", "manual", "history", "principles", "meditations", "dialogues",
  "republic", "ethics", "politics", "poetics", "letters", "essays", "notes", "thinking", "systems",
  "great", "work", "deep", "focus", "atomic", "habits", "zero", "one", "antifragile", "fooled",
  "black", "swan", "sapiens", "homo", "deus", "dune", "foundation", "wealth", "nations", "origin",
  "species", "prince", "leviathan", "utopia", "candide", "faust", "hamlet", "odyssey", "iliad",
  "video", "youtube", "podcast", "episode", "summary", "review", "lesson", "lessons", "part", "chapter",
  "how", "why", "what", "when", "where", "who", "best", "top", "new", "modern", "complete", "full",
  "arte", "vida", "mente", "mundo", "historia", "filosofia", "ciencia", "poder", "dinero", "libro",
  "resumen", "lecciones", "ideas", "reglas", "secretos", "guia", "manual", "ver", "otros", "ven",
  "startup", "startups", "business", "strategy", "investing", "money", "life", "mind", "time", "future",
  "school", "university", "college", "institute", "academy", "channel", "media", "studio", "studios",
  "labs", "press", "journal", "magazine", "daily", "weekly", "news", "times", "post", "network",
  "official", "clips", "talks", "show", "club", "project", "collective", "insights", "explained",
  "archive", "library", "world", "street", "capital", "ventures", "partners", "research", "group",
  "stanford", "harvard", "oxford", "yale", "cambridge", "mit", "berkeley", "princeton", "ted", "tedx",
]);

const CHANNEL_BRAND_RE = /\b(?:youtube|channel|media|studio|studios|labs|press|journal|magazine|daily|weekly|academy|university|institute|foundation|official|clips|talks|podcast|network|collective|project|explained|summaries|summary|insights|school of|farnam street|veritasium|kurzgesagt|3blue1brown|fireship|ted-?ed|tedx?|bbc|economist|stanford|harvard|mit|oxford|yale|mente|mundo|filosofia|historia|ciencia|resumen|resumenes|libros)\b/i;

const KNOWN_BIOGRAPHERS = new Set([
  "walter isaacson", "ron chernow", "robert caro", "robert a. caro", "ashlee vance",
  "david mccullough", "doris kearns goodwin", "andrew roberts", "stacy schiff", "kai bird",
]);

const KNOWN_CURATORS = new Set([
  "eric jorgenson", "peter kaufman", "peter d. kaufman", "david senra",
  "lex fridman", "tim ferriss", "patrick o'shaughnessy", "ben gilbert", "david rosenthal",
  "ryan holiday", "shane parrish",
]);

// Well-known single-name / shorthand title subjects -> canonical thinker name when unmistakable
const CANON_SUBJECT: Record<string, string> = {
  elon: "Elon Musk",
  "poor charlie": "Charlie Munger",
  charlie: "Charlie Munger",
  schopenhauer: "Arthur Schopenhauer",
  nietzsche: "Friedrich Nietzsche",
  seneca: "Seneca",
  epictetus: "Epictetus",
  epicteto: "Epictetus",
  aristotle: "Aristotle",
  aristoteles: "Aristotle",
  plato: "Plato",
  platon: "Plato",
  socrates: "Socrates",
  feynman: "Richard Feynman",
  munger: "Charlie Munger",
  buffett: "Warren Buffett",
  einstein: "Albert Einstein",
  newton: "Isaac Newton",
  darwin: "Charles Darwin",
  spinoza: "Baruch Spinoza",
  kant: "Immanuel Kant",
  pascal: "Blaise Pascal",
  naval: "Naval Ravikant",
  jobs: "Steve Jobs",
  machiavelli: "Niccolò Machiavelli",
  maquiavelo: "Niccolò Machiavelli",
  taleb: "Nassim Nicholas Taleb",
  bezos: "Jeff Bezos",
  franklin: "Benjamin Franklin",
  tesla: "Nikola Tesla",
  davinci: "Leonardo da Vinci",
  "da vinci": "Leonardo da Vinci",
  aurelius: "Marcus Aurelius",
  "marco aurelio": "Marcus Aurelius",
  "sun tzu": "Sun Tzu",
  montaigne: "Michel de Montaigne",
  voltaire: "Voltaire",
  descartes: "René Descartes",
  hume: "David Hume",
  locke: "John Locke",
  smith: "Adam Smith",
  keynes: "John Maynard Keynes",
  hayek: "Friedrich Hayek",
  shannon: "Claude Shannon",
  turing: "Alan Turing",
  "von neumann": "John von Neumann",
  galileo: "Galileo Galilei",
  kahneman: "Daniel Kahneman",
  thiel: "Peter Thiel",
  altman: "Sam Altman",
  walton: "Sam Walton",
  rockefeller: "John D. Rockefeller",
  carnegie: "Andrew Carnegie",
  disney: "Walt Disney",
  ford: "Henry Ford",
  napoleon: "Napoleon Bonaparte",
};

function expandCanon(name: string): string {
  const k = norm(name);
  return CANON_SUBJECT[k] ?? name;
}

export function looksLikeHandle(raw: string): boolean {
  const s = (raw || "").trim();
  if (!s) return false;
  if (s.startsWith("@")) return true;
  if (!s.includes(" ") && (/[_\d]/.test(s) || /^[a-z0-9.-]+$/.test(s))) return true;
  if (/\.com$|\.org$|\.net$|\.io$|\.ai$|\.substack\.com$/i.test(s)) return true;
  return false;
}

export function isChannelOrBrand(raw: string): boolean {
  const s = (raw || "").trim();
  if (!s) return true;
  if (looksLikeHandle(s)) return true;
  if (CHANNEL_BRAND_RE.test(norm(s))) return true;
  const words = s.split(/\s+/);
  if (words.length > 4) return true;
  if (words.length === 1 && !CANON_SUBJECT[norm(s)]) return true;
  // Reject phrases with multiple non-person words (e.g. "La Mente y el Mundo", "The Startup Daily")
  let nonPersonHits = 0;
  for (const w of words) {
    if (NON_PERSON.has(norm(w))) nonPersonHits++;
  }
  if (nonPersonHits >= 2 || (words.length <= 2 && nonPersonHits >= 1 && !/^(?:da|de|del|van|von|al|ibn|le|la|du|di)$/i.test(words[0]))) {
    return true;
  }
  return false;
}

const KNOWN = new Set([...KNOWN_BIOGRAPHERS, ...KNOWN_CURATORS, ...Object.values(CANON_SUBJECT).map(norm)]);

function looksLikePersonName(raw: string): boolean {
  if (/\w[,;:!?]\s+(?!Jr|Sr)\w/.test(raw)) return false; // "Tails, You Win": a name has no comma in it
  const s = raw.replace(/[.,;:!?()[\]"'«»]+/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s.length < 3 || s.length > 44) return false;
  if (looksLikeHandle(s) || CHANNEL_BRAND_RE.test(norm(s))) return false;
  const words = s.split(" ");
  if (words.length < 1 || words.length > 4) return false;
  // Single-word thinker names are accepted only when in CANON_SUBJECT (avoids false positives on random 1-word titles/topics)
  if (words.length === 1) {
    return Boolean(CANON_SUBJECT[norm(words[0])]);
  }
  let capCount = 0, sure = false; // a given name, an initial ("J. Robert") or a particle ("von") says it is a person
  for (const w of words) {
    if (/^(?:da|de|del|van|von|al|ibn|le|la|du|di)$/i.test(w)) { sure ||= capCount > 0; continue; }
    if (/^[A-ZÁÉÍÓÚÑÜ]\.?$/.test(w)) { capCount++; sure = true; continue; } // middle initial (e.g. "D.", "H.")
    if (!/^[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'-]+(?:[A-Z][a-z]+)?$/.test(w)) return false; // "McClintock", "O'Neill"
    if (NON_PERSON.has(norm(w))) return false;
    if (!capCount && GIVEN.has(norm(w))) sure = true;
    capCount++;
  }
  return capCount >= 2 && (sure || KNOWN.has(norm(s)));
}

function cleanCandidate(raw: string): string {
  return raw
    .replace(/^(?:the\s+)?(?:life|biography|autobiography|mind|philosophy|ideas|wisdom|lessons|teachings|story)\s+(?:of|from)\s+/i, "")
    .replace(/^(?:#\d+|ep\.?\s*\d+|episode\s*\d+)\s*[:\-\u2013\u2014]?\s*/i, "")
    .replace(/\s*[:\-\u2013\u2014(].*$/, "")
    .replace(/['’]s$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

const NAME_PAT = "([A-ZÁÉÍÓÚÑÜ][A-Za-zÁÉÍÓÚÑÜáéíóúñü.'-]+(?:\\s+(?:da|de|del|van|von|[A-ZÁÉÍÓÚÑÜ][A-Za-zÁÉÍÓÚÑÜáéíóúñü.'-]*)){0,3})";

/**
 * Extract all distinct thinkers/subjects a title is ABOUT (excluding the credited author).
 */
export function inferSubjects(title: string, author = ""): string[] {
  const t = (title || "").replace(/\s+/g, " ").trim();
  const a = (author || "").replace(/\s+/g, " ").trim();
  if (!t) return [];
  const na = norm(a);
  const found: string[] = [];
  const seen = new Set<string>();

  const tryAdd = (raw: string): boolean => {
    // Support paired subjects like "Elon Musk & Steve Jobs" or "Seneca and Marcus Aurelius"
    const pieces = raw.split(/\s+(?:&|and|y|vs\.?|versus)\s+/i);
    if (pieces.length > 1 && pieces.length <= 3) {
      let any = false;
      for (const p of pieces) if (tryAdd(p)) any = true;
      return any;
    }
    const cleaned = cleanCandidate(raw);
    const c = expandCanon(cleaned);
    if (!c || !looksLikePersonName(c)) return false;
    const nc = norm(c);
    if (na && (na === nc || na.includes(nc) || nc.includes(na))) return false;
    if (seen.has(nc)) return true;
    seen.add(nc);
    found.push(c);
    return true;
  };

  // 1. "Poor Charlie's Almanack"
  if (/poor\s+charlie['’]s\s+almanack/i.test(t)) tryAdd("Charlie Munger");

  // 2. "The Almanack of X", "The Book of X", "Autobiography of X", "Biography of X", "Lessons from X", "La filosofia de X"
  const ofRe = new RegExp(
    `\\b(?:[Aa]lmanack|[Aa]lmanac|[Bb]ook|[Aa]utobiography|[Bb]iography|[Bb]iograf[ií]a|[Mm]emoirs?|[Ll]essons|[Ll]ecciones|[Tt]eachings|[Ww]isdom|[Mm]ind|[Pp]hilosophy|[Ff]ilosof[ií]a|[Ll]ife|[Vv]ida|[Ee]ssays|[Ll]etters|[Cc]artas)\\s+(?:of|from|by|de)\\s+${NAME_PAT}`,
    "g",
  );
  for (const m of t.matchAll(ofRe)) tryAdd(m[1]);

  // 3. Pipe-delimited video/talk titles: "El arte de ver lo que otros no ven | Schopenhauer", "Talk | Richard Feynman"
  if (t.includes("|")) {
    const parts = t.split("|").map(x => x.trim()).filter(Boolean);
    for (let i = parts.length - 1; i >= 0; i--) tryAdd(parts[i]);
  }

  // 4. Podcast / interview / episode formats: "Founders #312: Sam Walton", "Lex Fridman #400: Elon Musk",
  //    "The Knowledge Project: Richard Rumelt on Strategy", "Tim Ferriss with Naval Ravikant"
  const epMatch = t.match(new RegExp(`(?:#\\d+|ep\\.?\\s*\\d+|episode\\s*\\d+)\\s*[:\\-\\u2013\\u2014]\\s*${NAME_PAT}`, "i"));
  if (epMatch) tryAdd(epMatch[1]);
  const withRe = new RegExp(`\\b(?:with|ft\\.?|feat\\.?|featuring|interviews?|on)\\s+${NAME_PAT}`, "gi");
  for (const m of t.matchAll(withRe)) {
    // Require full 2+ word person name or canonical surname after "with/on"
    if (m[1].includes(" ") || CANON_SUBJECT[norm(m[1])]) tryAdd(m[1]);
  }

  // 5. Colon biography/profile: "Steve Jobs: A Biography", "Benjamin Franklin: An American Life", "Elon Musk: Tesla, SpaceX..."
  //    or interview-with-biographer: "Walter Isaacson: Elon Musk & Steve Jobs" (tail names the actual subjects, head is biographer)
  const colonIdx = t.indexOf(":");
  if (colonIdx > 2) {
    const head = t.slice(0, colonIdx).trim();
    const tail = t.slice(colonIdx + 1).trim();
    const headIsCurator = KNOWN_BIOGRAPHERS.has(norm(head)) || KNOWN_CURATORS.has(norm(head));
    const tailHead = tail.split(/[,.;]|(?:\s+(?:on|about|discusses|explains|talks)\s+)/i)[0]?.trim();
    let tailAdded = false;
    if (tailHead && (tailHead.split(/\s+/).length <= 3 || /&|\band\b/i.test(tailHead))) {
      tailAdded = tryAdd(tailHead);
    }
    if (!(headIsCurator && tailAdded) && (/\b(?:biography|life|memoir|story|lessons|philosophy|mind|almanack|tesla|apple|spacex|inventor|philosopher|strategy|investing|founder|amazon|berkshire)\b/i.test(tail) || head.split(/\s+/).length === 2)) {
      tryAdd(head);
    }
  }

  // 6. Possessive in title: "Schopenhauer's 10 lessons", "Steve Jobs' 2005 Stanford Commencement Address", "Feynman's Tips"
  const possRe = /\b([A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'-]+(?:\s+[A-ZÁÉÍÓÚÑÜ][a-záéíóúñü'-]+)?)[’']s?\s+(?:\S+\s+){0,2}(?:lessons|rules|laws|principles|tips|guide|philosophy|method|way|letters|commencement|speech|lecture|talk|address|advice|mental|playbook)/gi;
  for (const m of t.matchAll(possRe)) tryAdd(m[1]);

  // 7. Action verbs naming a thinker: "How Steve Jobs Built Apple", "Why Richard Feynman Hated...", "What Charlie Munger Taught..."
  const howRe = new RegExp(`\\b(?:How|Why|What|C[oó]mo|Por qu[eé]|Lo que)\\s+${NAME_PAT}\\s+(?:built|made|thought|thinks|created|won|used|saw|saw|taught|solved|invested|wrote|reads|learned|hated|loved|changed|led|managed|decided|pensaba|ve[ií]a|cre[oó]|ense[nñ][oó])\\b`, "i");
  const howM = t.match(howRe);
  if (howM) tryAdd(howM[1]);

  // 8. Plain person-name biography title when author is a different person (e.g., "Steve Jobs" by "Walter Isaacson")
  if (!found.length && a && t.split(/\s+/).length >= 2 && t.split(/\s+/).length <= 3) {
    tryAdd(t);
  }

  return found;
}

/**
 * Infer the primary thinker / subject a book, biography, compilation, or YouTube video is ABOUT,
 * when distinct from the credited author/uploader. Returns null if none is inferred.
 */
export function inferSubject(title: string, author = ""): string | null {
  return inferSubjects(title, author)[0] ?? null;
}

/**
 * Full 3-way analysis: distinguishes pure-ideas media (X posts / faceless YouTube channels / brand blogs),
 * subject-first media (biographies, compilations, podcasts, video profiles), and author+ideas works (Paul Graham, Marcus Aurelius).
 */
export function analyzeSource(item: {
  title: string;
  author?: string;
  kind?: string;
  sourceUrl?: string;
}): SourceAnalysis {
  const title = (item.title || "").trim();
  const author = (item.author || "").trim();
  const kind = (item.kind || "book").toLowerCase();
  const url = (item.sourceUrl || "").toLowerCase();
  const na = norm(author);

  const isX = kind === "post" || /(?:x\.com|twitter\.com)\//i.test(url);
  const isYt = kind === "video" || /(?:youtube\.com|youtu\.be)\//i.test(url);
  const isPod = kind === "podcast" || /spotify\.com\/episode/i.test(url);

  const subjects = inferSubjects(title, author);
  const handle = looksLikeHandle(author);
  const channel = !handle && isChannelOrBrand(author);
  const creatorPerson = !handle && !channel && looksLikePersonName(author) ? expandCanon(author) : null;

  let creatorRole: CreatorRole = handle
    ? "handle"
    : channel
      ? "channel"
      : KNOWN_BIOGRAPHERS.has(na)
        ? "biographer"
        : KNOWN_CURATORS.has(na)
          ? "curator"
          : "original";

  // Case 1: Clear subject(s) distinct from the author (biography, compilation, video/podcast profile)
  if (subjects.length > 0) {
    if (creatorRole === "original") {
      creatorRole = (isYt || isPod) ? "curator" : /\b(?:biography|life|almanack|almanac|book of)\b/i.test(title) ? "biographer" : "curator";
    }
    return {
      focus: "subject-first",
      subjects,
      creatorPerson,
      creatorRole,
      mentors: subjects,
    };
  }

  // Case 2: X posts: ideas-first unless the poster is clearly a real full name (not a handle/brand)
  if (isX) {
    if (handle || channel || !creatorPerson) {
      return { focus: "ideas-only", subjects: [], creatorPerson: null, creatorRole: handle ? "handle" : "channel", mentors: [] };
    }
    return { focus: "ideas-only", subjects: [], creatorPerson, creatorRole: "original", mentors: [] };
  }

  // Case 3: YouTube / Podcast with no named subject: if creator is a channel/brand, it is pure ideas
  if ((isYt || isPod) && !creatorPerson) {
    return { focus: "ideas-only", subjects: [], creatorPerson: null, creatorRole: handle ? "handle" : "channel", mentors: [] };
  }

  // Case 4: Faceless brand/publication article or book with no person author
  if (!creatorPerson) {
    return { focus: "ideas-only", subjects: [], creatorPerson: null, creatorRole: handle ? "handle" : "channel", mentors: [] };
  }

  // Case 5: Original thinker writing their own work (Paul Graham, Marcus Aurelius, Richard Feynman, Shane Parrish)
  return {
    focus: "author-and-ideas",
    subjects: [],
    creatorPerson,
    creatorRole,
    mentors: [creatorPerson],
  };
}

/** Returns the primary thinker to learn from: inferred subject for biographies/compilations/videos, else real person author (empty string for pure-ideas channels/handles). */
export function thinkerOf(title: string, author = "", kind?: string, sourceUrl?: string): string {
  const a = analyzeSource({ title, author, kind, sourceUrl });
  return a.mentors[0] || "";
}
