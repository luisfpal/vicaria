// Persistent multi-thread AI conversations for Mental Models and Library-wide Ask.
// Stored locally in IndexedDB ("kv" store, key "mchats:<scopeId>") so every model can hold multiple
// independent saved threads without cluttering the Ideas tree or requiring a database migration.
import { get, put, del } from "../core/idb";

export interface ModelTurn {
  role: "user" | "assistant";
  content: string;
  at: number;
  error?: string;
  sources?: { id: string; book: string; title: string; kind?: string; section: number; block: number }[]; // what its numbers point at
}

export interface ModelThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: ModelTurn[];
  shelf?: string; // a library chat that reads only this shelf
}

export const LIBRARY_SCOPE = "__library__";
const COUNTS_KEY = "mchats:counts";
const keyOf = (scopeId: string) => `mchats:${scopeId}`;

export function makeThreadTitle(question: string, fallback: string): string {
  const clean = question.replace(/\s+/g, " ").trim();
  if (!clean) return fallback;
  return clean.length > 46 ? clean.slice(0, 45).trimEnd() + "…" : clean;
}

export function newModelThread(title = "", shelf = ""): ModelThread {
  const now = Date.now();
  return {
    id: `mt-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title,
    createdAt: now,
    updatedAt: now,
    turns: [],
    ...(shelf && { shelf }),
  };
}

export async function loadThreadCounts(): Promise<Record<string, number>> {
  const raw = await get<Record<string, number>>("kv", COUNTS_KEY);
  return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
}

async function setCount(scopeId: string, count: number): Promise<void> {
  const counts = await loadThreadCounts();
  if (count > 0) counts[scopeId] = count;
  else delete counts[scopeId];
  await put("kv", counts, COUNTS_KEY);
}

export async function loadModelThreads(scopeId: string): Promise<ModelThread[]> {
  const raw = await get<ModelThread[]>("kv", keyOf(scopeId));
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(x => x && typeof x.id === "string" && Array.isArray(x.turns))
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

export async function saveModelThread(scopeId: string, thread: ModelThread): Promise<ModelThread[]> {
  const prev = await loadModelThreads(scopeId);
  const clipped: ModelThread = {
    ...thread,
    title: (thread.title || "").trim().slice(0, 80),
    updatedAt: thread.updatedAt || Date.now(),
    turns: thread.turns.slice(-500),
  };
  const next = [clipped, ...prev.filter(t => t.id !== clipped.id)].slice(0, 500);
  await put("kv", next, keyOf(scopeId));
  await setCount(scopeId, next.length);
  return next;
}

export async function deleteModelThread(
  scopeId: string,
  threadId: string,
): Promise<{ threads: ModelThread[]; removed: ModelThread | null }> {
  const prev = await loadModelThreads(scopeId);
  const removed = prev.find(t => t.id === threadId) ?? null;
  const next = prev.filter(t => t.id !== threadId);
  if (next.length) await put("kv", next, keyOf(scopeId));
  else await del("kv", keyOf(scopeId));
  await setCount(scopeId, next.length);
  return { threads: next, removed };
}

export async function renameModelThread(
  scopeId: string,
  threadId: string,
  title: string,
): Promise<ModelThread[]> {
  const prev = await loadModelThreads(scopeId);
  const clean = title.replace(/\s+/g, " ").trim().slice(0, 80);
  if (!clean) return prev;
  const next = prev.map(t => (t.id === threadId ? { ...t, title: clean, updatedAt: Date.now() } : t));
  await put("kv", next, keyOf(scopeId));
  return next;
}

// a shelf's chats follow it to its new name
export async function renameShelf(from: string, to: string): Promise<void> {
  const prev = await loadModelThreads(LIBRARY_SCOPE);
  if (prev.some(t => t.shelf === from)) await put("kv", prev.map(t => (t.shelf === from ? { ...t, shelf: to } : t)), keyOf(LIBRARY_SCOPE));
}
