// Offline similarity & smart clustering engine for Clips (works with 0 API keys and scales smoothly to 1,000+ clips).
// Combines tags, authors, and TF-IDF weighted lexical cosine similarity (EN + ES stop-word aware) so related
// screenshots, quotes, and phrases naturally group together without manual folder management.
import type { Thought } from "./data";
import { tagKey } from "../core/tags";

const STOP = new Set([
  // English
  "the", "and", "for", "that", "this", "with", "from", "have", "your", "you", "are", "was", "were", "will",
  "can", "not", "but", "all", "one", "out", "about", "what", "when", "who", "how", "why", "into", "more",
  "than", "then", "them", "they", "their", "there", "here", "been", "being", "some", "such", "only", "just",
  "very", "most", "make", "made", "does", "did", "doing", "has", "had", "his", "her", "its", "our", "also",
  "over", "much", "many", "even", "ever", "each", "other", "because", "would", "could", "should", "always",
  "never", "thing", "things", "people", "person", "think", "know", "really", "actually",
  // Spanish
  "que", "los", "las", "una", "uno", "unos", "unas", "para", "por", "con", "sin", "como", "pero", "mas",
  "este", "esta", "estos", "estas", "ese", "esa", "esos", "esas", "del", "donde", "cuando", "quien", "todo",
  "toda", "todos", "todas", "sobre", "entre", "desde", "hasta", "porque", "aunque", "solo", "muy", "bien",
  "hay", "son", "ser", "fue", "era", "tiene", "tienen", "hacer", "puede", "pueden", "sus", "nos", "eso",
  "esto", "aqui", "alli", "siempre", "nunca", "cosa", "cosas", "algo", "nada", "cada", "otros", "otras",
]);

export function clipTagsOf(c: Thought): string[] {
  if (c.tags && c.tags.length) return c.tags;
  return c.domain ? [c.domain] : [];
}

function foldWord(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function tokenizeClip(c: Thought): string[] {
  const raw = [c.text, c.by || "", c.from || "", ...clipTagsOf(c)].join(" ");
  const words = foldWord(raw).split(/[^a-z0-9]+/);
  const out: string[] = [];
  for (const w of words) {
    if (w.length < 3 || STOP.has(w) || /^\d+$/.test(w)) continue;
    out.push(w);
  }
  return out;
}

export interface SimilarClip {
  clip: Thought;
  score: number;
  sharedTag?: string;
  sharedAuthor?: string;
}

// Compute TF-IDF vectors + tag/author overlap to find the top related clips for any open clip in the Lightbox.
export function findSimilarClips(target: Thought, all: Thought[], limit = 4): SimilarClip[] {
  const pool = all.filter(c => c.id !== target.id && !c.gone);
  if (!pool.length) return [];

  const targetTags = new Map(clipTagsOf(target).map(tg => [tagKey(tg), tg]));
  const targetBy = target.by ? foldWord(target.by).trim() : "";
  const targetTokens = tokenizeClip(target);
  if (!targetTags.size && !targetBy && !targetTokens.length) return [];

  // Document frequency across the pool + target
  const df = new Map<string, number>();
  const docTokens = new Map<string, string[]>();
  const addDf = (id: string, toks: string[]) => {
    docTokens.set(id, toks);
    const uniq = new Set(toks);
    for (const w of uniq) df.set(w, (df.get(w) ?? 0) + 1);
  };
  addDf(target.id, targetTokens);
  for (const c of pool) addDf(c.id, tokenizeClip(c));

  const N = pool.length + 1;
  const vecOf = (toks: string[]) => {
    const tf = new Map<string, number>();
    for (const w of toks) tf.set(w, (tf.get(w) ?? 0) + 1);
    const vec = new Map<string, number>();
    let normSq = 0;
    for (const [w, f] of tf) {
      const idf = Math.log((N + 1) / ((df.get(w) ?? 1) + 0.5)) + 1;
      const val = (1 + Math.log(f)) * idf;
      vec.set(w, val);
      normSq += val * val;
    }
    return { vec, norm: Math.sqrt(normSq) || 1 };
  };

  const tv = vecOf(targetTokens);
  const scored: SimilarClip[] = [];

  for (const c of pool) {
    const cTags = clipTagsOf(c);
    let sharedTag: string | undefined;
    let tagInter = 0;
    for (const tg of cTags) {
      const k = tagKey(tg);
      if (targetTags.has(k)) {
        tagInter++;
        if (!sharedTag) sharedTag = targetTags.get(k);
      }
    }
    const tagUnion = targetTags.size + cTags.length - tagInter;
    const tagScore = tagUnion > 0 ? tagInter / tagUnion : 0;

    const cBy = c.by ? foldWord(c.by).trim() : "";
    const sameAuthor = !!targetBy && !!cBy && targetBy === cBy && targetBy !== "me" && targetBy !== "yo";
    const authorScore = sameAuthor ? 0.35 : 0;

    let lexScore = 0;
    const cToks = docTokens.get(c.id) || [];
    if (targetTokens.length && cToks.length) {
      const cv = vecOf(cToks);
      let dot = 0;
      for (const [w, val] of tv.vec) {
        const other = cv.vec.get(w);
        if (other) dot += val * other;
      }
      lexScore = dot / (tv.norm * cv.norm);
    }

    const score = tagScore * 0.65 + authorScore + lexScore * 0.75;
    if (score >= 0.14) {
      scored.push({
        clip: c,
        score,
        ...(sharedTag ? { sharedTag } : {}),
        ...(sameAuthor ? { sharedAuthor: c.by } : {}),
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || b.clip.made - a.clip.made)
    .slice(0, limit);
}

export interface ClipCluster {
  id: string;
  label: string;
  kind: "tag" | "author" | "topic" | "unlabeled" | "other";
  items: Thought[];
  queryTag?: string;
}

function titleCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

// Group 1 to 1,000+ clips automatically by tags, shared authors, and offline lexical keyword similarity
// so large collections stay instantly browsable without manual folder maintenance.
export function groupClipsBySimilarity(
  clips: Thought[],
  labels: { unlabeledImages: string; otherNotes: string },
): ClipCluster[] {
  const active = clips.filter(c => !c.gone);
  if (!active.length) return [];

  // Count tag frequencies so multi-tagged clips anchor cleanly to their richest shared theme.
  const tagFreq = new Map<string, { display: string; count: number }>();
  for (const c of active) {
    for (const tg of clipTagsOf(c)) {
      const k = tagKey(tg);
      const cur = tagFreq.get(k);
      if (cur) cur.count++;
      else tagFreq.set(k, { display: tg, count: 1 });
    }
  }

  const byTag = new Map<string, { display: string; items: Thought[]; terms: Map<string, number> }>();
  const untagged: Thought[] = [];

  for (const c of active) {
    const tgs = clipTagsOf(c);
    if (tgs.length) {
      // Pick the primary tag with the highest collection count (ties broken by first tag)
      let best = tgs[0];
      let bestCount = tagFreq.get(tagKey(best))?.count ?? 0;
      for (let i = 1; i < tgs.length; i++) {
        const cnt = tagFreq.get(tagKey(tgs[i]))?.count ?? 0;
        if (cnt > bestCount) { best = tgs[i]; bestCount = cnt; }
      }
      const k = tagKey(best);
      let bucket = byTag.get(k);
      if (!bucket) {
        bucket = { display: tagFreq.get(k)?.display || best, items: [], terms: new Map() };
        byTag.set(k, bucket);
      }
      bucket.items.push(c);
      for (const w of tokenizeClip(c)) bucket.terms.set(w, (bucket.terms.get(w) ?? 0) + 1);
    } else {
      untagged.push(c);
    }
  }

  // Soft-match untagged text clips into an existing tag cluster if they share strong lexical overlap (>= 2 distinct terms)
  const stillUntagged: Thought[] = [];
  for (const c of untagged) {
    const toks = tokenizeClip(c);
    if (!toks.length || byTag.size === 0) {
      stillUntagged.push(c);
      continue;
    }
    const uniq = [...new Set(toks)];
    let bestKey = "";
    let bestHits = 0;
    for (const [k, b] of byTag) {
      let hits = 0;
      if (uniq.includes(foldWord(b.display))) hits += 2;
      for (const w of uniq) if ((b.terms.get(w) ?? 0) >= 1) hits++;
      if (hits > bestHits) { bestHits = hits; bestKey = k; }
    }
    if (bestKey && bestHits >= 2) {
      byTag.get(bestKey)!.items.push(c);
    } else {
      stillUntagged.push(c);
    }
  }

  // Group remaining untagged clips by shared author (>= 2 items, excluding generic "Me"/"Yo")
  const authorBuckets = new Map<string, { display: string; items: Thought[] }>();
  const noAuthorGroup: Thought[] = [];
  for (const c of stillUntagged) {
    const byRaw = (c.by || "").trim();
    const byKey = foldWord(byRaw);
    if (byKey && byKey !== "me" && byKey !== "yo") {
      let b = authorBuckets.get(byKey);
      if (!b) authorBuckets.set(byKey, b = { display: byRaw, items: [] });
      b.items.push(c);
    } else {
      noAuthorGroup.push(c);
    }
  }

  const authorClusters: ClipCluster[] = [];
  const leftovers: Thought[] = [...noAuthorGroup];
  for (const [k, b] of authorBuckets) {
    if (b.items.length >= 2) {
      authorClusters.push({ id: `author:${k}`, label: b.display, kind: "author", items: b.items });
    } else {
      leftovers.push(...b.items);
    }
  }

  // Group remaining untagged text clips by shared salient keyword (>= 2 items sharing a word)
  const textLeftovers = leftovers.filter(c => c.text.trim().length > 0);
  const unlabeledImgs = leftovers.filter(c => c.img && !c.text.trim());
  const wordDocs = new Map<string, Thought[]>();
  for (const c of textLeftovers) {
    for (const w of new Set(tokenizeClip(c))) {
      if (w.length < 4) continue;
      let arr = wordDocs.get(w);
      if (!arr) wordDocs.set(w, arr = []);
      arr.push(c);
    }
  }

  const assigned = new Set<string>();
  const topicClusters: ClipCluster[] = [];
  const sortedWords = [...wordDocs.entries()]
    .filter(([, arr]) => arr.length >= 2 && arr.length <= Math.max(20, Math.ceil(textLeftovers.length * 0.6)))
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  for (const [word, docs] of sortedWords) {
    const free = docs.filter(d => !assigned.has(d.id));
    if (free.length < 2) continue;
    for (const d of free) assigned.add(d.id);
    topicClusters.push({ id: `topic:${word}`, label: titleCase(word), kind: "topic", items: free });
  }

  const otherNotes = textLeftovers.filter(c => !assigned.has(c.id));

  const tagClusters: ClipCluster[] = [...byTag.entries()].map(([k, b]) => ({
    id: `tag:${k}`,
    label: `#${b.display}`,
    kind: "tag",
    items: b.items,
    queryTag: b.display,
  }));

  const primary = [...tagClusters, ...authorClusters, ...topicClusters]
    .sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label));

  if (otherNotes.length) {
    primary.push({ id: "other", label: labels.otherNotes, kind: "other", items: otherNotes });
  }
  if (unlabeledImgs.length) {
    primary.push({ id: "unlabeled", label: labels.unlabeledImages, kind: "unlabeled", items: unlabeledImgs });
  }

  return primary;
}
