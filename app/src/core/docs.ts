// What the reader makes outside books and marks: shelves, the review schedule, accepted links between ideas, their
// own Ask skills, Wiser's topics, what each colour means and the passages tied to mental models. Each is a document kept in the op log as "doc" ops
// { key, id, val }: the newest op per (key, id) wins and val null removes the entry, so documents sync, go into the
// backup and merge like everything else. A document is a set of entries so two devices that change different
// entries (two review cards, two books' shelves) both keep their change; small documents are one entry ("").
// localStorage keeps a copy of each document, in the shape its feature has always read, under its old key: the
// first paint reads it synchronously, and the log rewrites it whenever the document changes here or elsewhere.
import { addOps, unfiledOps, newer, onOp } from "./ops";
import type { Op } from "./types";

type Entries = Record<string, unknown>;
interface Codec { mirror: string; split: (doc: unknown) => Entries; join: (e: Entries) => unknown }
const whole = (mirror: string): Codec => ({ mirror, split: d => ({ "": d }), join: e => e[""] });
const byId = (mirror: string): Codec => ({
  mirror,
  split: d => Object.fromEntries((Array.isArray(d) ? d : []).filter(x => x && typeof x.id === "string").map(x => [x.id, x])),
  join: e => Object.values(e),
});
const asMap = (mirror: string): Codec => ({ mirror, split: d => (d && typeof d === "object" && !Array.isArray(d) ? d as Entries : {}), join: e => e });

const NAMES = "~names";
export const DOCS = {
  shelves: {
    mirror: "vic:shelves:v1",
    split: d => { const s = d as { names?: unknown; map?: Record<string, unknown> } | null; return { [NAMES]: Array.isArray(s?.names) ? s!.names : [], ...(s?.map && typeof s.map === "object" ? s.map : {}) }; },
    join: e => { const { [NAMES]: names, ...map } = e; return { names: Array.isArray(names) ? names : [], map }; },
  },
  review: asMap("vic:review:v1"),
  links: byId("vic:lattice:links:v1"),
  skills: whole("vic:skills:v1"),
  domains: whole("vic:domains:v1"),
  labels: whole("vic:labels"),
  // the Ideas tree: one entry per passage tied to a mental model, "<mark>~<model>" (core/tree.ts)
  ties: asMap("vic:ties:v1"),
  mymodels: asMap("vic:mymodels:v1"),
  mydisciplines: asMap("vic:mydisciplines:v1"),
  tocfix: asMap("vic:tocfix:v1"),
  // links the web app asked a paired phone or computer to save (ui/errands.ts)
  errands: asMap("vic:errands:v1"),
} satisfies Record<string, Codec>;
export type DocKey = keyof typeof DOCS;
const KEYS = Object.keys(DOCS) as DocKey[];

// Every localStorage key the app uses that is not a document above: preferences of this device, caches and one-day
// markers, none of which a reader would miss on a new device. A key used in src/ and listed in neither place fails
// tests/docs.test.ts, so new reader data cannot slip past the log again.
export const DEVICE_KEYS = [
  "vic:trlang:", "vic:wiser:off", "vic:pod:prefs", "vic:prefs", "vic:places", "vic:ideas", "vic:close:off", "vic:classic",
  "vic:aimodel:", "vic:wiser:seen", "vic:wiser:notify", "vic:syncSeen", "vic:sort", "vic:relaysOnly", "vic:q:", "vic:progress", "vic:len",
  "vic:pos:", "vic:opened", "vic:reread", "vic:lastColor", "vic:smallprint", "vic:ideasby", "vic:book", "vic:bg",
  "vic:ask:web", "vic:ask:way", "vic:ask:speak", "vic:ai:local", "vic:ai:active", "vic:close:", "vic:aimodels:", "vic:aikey:",
  "vic:wiser:spend", "vic:wiser:notified", "vic:translate:lang", "vic:shell", "vic:sec", "vic:pod:pending", "vic:paint0",
  "vic:or:verifier", "vic:ops", "vic:note", "vic:mf:", "vic:marks", "vic:library", "vic:lib1", "vic:lang", "vic:head",
  "vic:graph", "vic:gmode", "vic:fold", "vic:libview", "vic:classic-id", "vic:ai:chatgpt", "vic:chatgpt:welcomed", "vicaria.sys.voice",
  "vic:voice:engine", "vic:voice:openai", "vic:voice:gemini", "vic:libchat:speak", "vic:yt:rate", "vic:yt:pos:", "vic:yt:cc", "vic:pod:rate", "vic:review:recall", "vic:away", "vic:spoken:", "vic:incoming:", "vic:switch",
];

// ---- pure: fold the log into documents ----
const KEY_OK = (k: unknown): k is DocKey => typeof k === "string" && (KEYS as string[]).includes(k);
export function foldDocs(ops: Op[]): Map<DocKey, Map<string, Op>> {
  const out = new Map<DocKey, Map<string, Op>>();
  for (const o of ops) apply(out, o);
  return out;
}
function apply(into: Map<DocKey, Map<string, Op>>, o: Op): DocKey | null {
  if (o.k !== "doc" || !KEY_OK(o.v.key) || typeof o.v.id !== "string" || o.v.id.length > 200) return null;
  let m = into.get(o.v.key); if (!m) into.set(o.v.key, m = new Map());
  const cur = m.get(o.v.id);
  if (cur && !newer(o, cur)) return null;
  m.set(o.v.id, o);
  return o.v.key;
}
export function docOf(key: DocKey, entries: Map<string, Op> | undefined): unknown {
  const e: Entries = {};
  for (const [id, o] of [...(entries ?? new Map<string, Op>())].sort((a, b) => (newer(b[1], a[1]) ? -1 : 1))) if (o.v.val !== null && o.v.val !== undefined) e[id] = o.v.val;
  return (DOCS[key] as Codec).join(e);
}
// The entries that differ between two versions of a document: changed or new ones with their value, removed ones
// with null.
export function changed(key: DocKey, before: unknown, after: unknown): Entries {
  const c = DOCS[key] as Codec, a = c.split(before), b = c.split(after), out: Entries = {};
  for (const [id, v] of Object.entries(b)) if (JSON.stringify(a[id]) !== JSON.stringify(v)) out[id] = v;
  for (const id of Object.keys(a)) if (!(id in b)) out[id] = null;
  return out;
}

// ---- the copy in localStorage ----
const readMirror = (key: DocKey): unknown => { try { const s = localStorage.getItem(DOCS[key].mirror); return s === null ? undefined : JSON.parse(s); } catch { return undefined; } };
const writeMirror = (key: DocKey, v: unknown) => {
  try { if (v === undefined) localStorage.removeItem(DOCS[key].mirror); else localStorage.setItem(DOCS[key].mirror, JSON.stringify(v)); }
  catch { /* storage full or private mode: the log still has it */ }
};

const subs = new Set<(key: DocKey) => void>();
export const onDoc = (f: (key: DocKey) => void) => { subs.add(f); return () => { subs.delete(f); }; };
const state = new Map<DocKey, Map<string, Op>>();

// Save what the reader changed: the difference between the version the caller started from (prev) and the one it
// made (next). Only those entries are written, onto the current copy and into the log, so a screen holding a version
// from before a sync never undoes another device's change to other entries. The copy is updated first, so the next
// synchronous read sees it. Rejects when the log refuses the change (an entry too large); the caller tells the reader.
export async function saveDoc(key: DocKey, next: unknown, prev: unknown = readMirror(key)): Promise<void> {
  const c = DOCS[key] as Codec, diff = changed(key, prev, next), e = { ...c.split(readMirror(key)) };
  if (!Object.keys(diff).length) return;
  for (const [id, v] of Object.entries(diff)) if (v === null) delete e[id]; else e[id] = v;
  writeMirror(key, c.join(e));
  await addOps("doc", Object.entries(diff).map(([id, val]) => ({ key, id, val })));
}
export const readDoc = readMirror;

// Started once per page: reads the log, rewrites any copy that differs (another device's change synced while this
// one was closed, a restored backup), moves documents that exist only as a copy into the log (devices that had them
// before this version), then follows every doc op as it arrives. No copy is rewritten before the whole log has been
// read: a document built from half the log would drop the other half's entries.
let started: Promise<void> | null = null, ready = false;
export function startDocs(): Promise<void> {
  return started ??= (async () => {
    const off = onOp(o => { const k = apply(state, o); if (k && ready) refresh(k); });
    try {
      for (const o of await unfiledOps()) apply(state, o);
      ready = true;
      for (const k of KEYS) {
        if (state.get(k)?.size) { refresh(k); continue; }
        const copy = readMirror(k);
        if (copy !== undefined) await addOps("doc", Object.entries((DOCS[k] as Codec).split(copy)).map(([id, val]) => ({ key: k, id, val })));
      }
    } catch (e) { off(); started = null; ready = false; throw e; }
  })();
}
function refresh(key: DocKey) {
  const doc = docOf(key, state.get(key));
  if (JSON.stringify(doc) === JSON.stringify(readMirror(key))) return;
  writeMirror(key, doc);
  subs.forEach(f => f(key));
}
