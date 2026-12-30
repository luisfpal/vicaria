// Modular, editable, deletable AI Skills for Ask and highlight discussions,
// plus a conversational Skill Creator that turns a reader's plain-language goal into a reusable skill.
// Once saved (even as an empty list), defaults never overwrite the reader's choices.
import { stream, type Route } from "./providers";
import { saveDoc, onDoc } from "../core/docs";

export interface Skill {
  id: string;
  name: string;
  prompt: string;
  think?: boolean; // starts Ask in "Think it through": the reader tries first
}
// the reader rebuilds the argument, finds the weak point and picks where to use an idea before the model does
// (saved lists from before this flag keep the behaviour by id)
export const thinks = (sk: Skill) => sk.think ?? ["argument", "weak", "use"].includes(sk.id);
// What a quick prompt says in Think it through. The full-answer wording ("Rebuild the author's argument...") overrode
// the mode and the model did the work (think-through scenario, 2026-12-07): these ask to be started off instead.
const THINK_PROMPTS: Record<string, { en: string; es: string }> = {
  argument: {
    en: "I want to rebuild the author's argument in this part myself. Start me off: point me to the passage where the main claim is and ask me what I think it is. Then help me find the steps one at a time.",
    es: "Quiero reconstruir yo mismo el argumento del autor en esta parte. Ponme en marcha: señálame el pasaje donde está la tesis y pregúntame cuál creo que es. Luego ayúdame a encontrar los pasos uno a uno.",
  },
  weak: {
    en: "I want to find for myself where the author's argument is weakest. Point me to the step that carries the most weight and ask me what it takes for granted.",
    es: "Quiero encontrar yo mismo dónde es más débil el argumento del autor. Señálame el paso que carga más peso y pregúntame qué da por supuesto.",
  },
  use: {
    en: "I want to turn the main idea of this part into one thing I will do this week. First ask me where in my own life it applies; then help me shape one concrete action and how I will know it worked.",
    es: "Quiero convertir la idea principal de esta parte en algo que haré esta semana. Primero pregúntame dónde se aplica en mi vida; luego ayúdame a darle forma a una acción concreta y a saber si funcionó.",
  },
};
export function promptFor(sk: Skill, think: boolean, lang = "en"): string {
  const own = think ? THINK_PROMPTS[sk.id] : undefined;
  return own && !sk.think ? (lang.toLowerCase().startsWith("es") ? own.es : own.en) : sk.prompt;
}

const KEY = "vic:skills:v1";
const subs = new Set<() => void>();
const emit = () => { for (const s of subs) s(); };
export function onSkills(f: () => void) { subs.add(f); return () => subs.delete(f); }
onDoc(k => { if (k === "skills") emit(); }); // changed on another device

export function exampleSkills(lang = "en"): Skill[] {
  if (lang.toLowerCase().startsWith("es")) {
    return [
      { id: "simple", name: "Explícamelo simple", prompt: "Explica la idea central de esta parte a alguien listo que no ha leído el texto: primero la idea en una frase, luego por qué es cierta (el mecanismo, paso a paso, con palabras de todos los días) y un ejemplo concreto del propio texto. Presenta a cada persona y término la primera vez que aparezca. Menos de 200 palabras." },
      { id: "argument", name: "El argumento", prompt: "Reconstruye el argumento del autor en esta parte: la tesis en una frase, luego las premisas y los pasos en orden, cada uno con la cita del pasaje que lo sostiene. Señala qué es afirmación del autor y qué es tu interpretación. Menos de 250 palabras." },
      { id: "weak", name: "¿Dónde falla?", prompt: "Expón la versión más fuerte del argumento del autor y luego su punto más débil: el supuesto oculto, la prueba que falta o el contraejemplo más claro. Sé justo y concreto; cita los pasajes. Menos de 250 palabras." },
      { id: "use", name: "Úsalo hoy", prompt: "Convierte la idea principal de esta parte en una sola acción concreta que pueda hacer hoy o esta semana: qué hacer, cuándo, cómo sabré si funcionó, y la frase del texto que la justifica. Menos de 150 palabras." },
    ];
  }
  return [
    { id: "simple", name: "Explain it simply", prompt: "Explain the central idea of this part to a smart person who has not read the text: the idea in one sentence first, then why it holds (the mechanism, step by step, in everyday words) and one concrete example from the text itself. Introduce every person and term the first time. Under 200 words." },
    { id: "argument", name: "The argument", prompt: "Rebuild the author's argument in this part: the claim in one sentence, then the premises and steps in order, each with the citation of the passage it rests on. Say what is the author's claim and what is your reading. Under 250 words." },
    { id: "weak", name: "Where is it weak?", prompt: "State the strongest version of the author's argument, then its weakest point: the hidden assumption, the missing evidence or the clearest counterexample. Be fair and concrete; cite the passages. Under 250 words." },
    { id: "use", name: "Use it today", prompt: "Turn the main idea of this part into one concrete action I can take today or this week: what to do, when, how I will know it worked, and the line of the text that backs it. Under 150 words." },
  ];
}

export function loadSkills(lang = "en"): Skill[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return exampleSkills(lang);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return exampleSkills(lang);
    return parsed.filter((x): x is Skill => !!x && typeof x.id === "string" && typeof x.name === "string" && typeof x.prompt === "string");
  } catch {
    return exampleSkills(lang);
  }
}

// a document of the op log (core/docs.ts): synced and in the backup
export function saveSkills(skills: Skill[]): void {
  saveDoc("skills", skills).catch(e => console.error("skills not saved", e));
  emit();
}

export function addSkill(name: string, prompt: string, lang = "en"): Skill[] {
  const n = name.trim().slice(0, 48), pr = prompt.trim().slice(0, 1200);
  if (!n || !pr) return loadSkills(lang);
  const next = [...loadSkills(lang), { id: `sk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`, name: n, prompt: pr }];
  saveSkills(next);
  return next;
}

export function updateSkill(id: string, patch: Partial<Pick<Skill, "name" | "prompt">>, lang = "en"): Skill[] {
  const next = loadSkills(lang).map(s => s.id === id ? {
    ...s,
    name: patch.name !== undefined ? patch.name.trim().slice(0, 48) || s.name : s.name,
    prompt: patch.prompt !== undefined ? patch.prompt.trim().slice(0, 1200) || s.prompt : s.prompt,
  } : s);
  saveSkills(next);
  return next;
}

export function deleteSkill(id: string, lang = "en"): Skill[] {
  const next = loadSkills(lang).filter(s => s.id !== id);
  saveSkills(next);
  return next;
}

// back where it was, among the skills there are now
export function restoreSkill(sk: Skill, at: number, lang = "en"): Skill[] {
  const now = loadSkills(lang).filter(s => s.id !== sk.id), next = [...now.slice(0, at), sk, ...now.slice(at)];
  saveSkills(next);
  return next;
}

export function resetExampleSkills(lang = "en"): Skill[] {
  const ex = exampleSkills(lang);
  saveSkills(ex);
  return ex;
}

export function parseDraftedSkill(raw: string): { name: string; prompt: string } | null {
  const cleaned = raw.trim().replace(/^```(?:json|skill)?\s*/i, "").replace(/\s*```$/, "");
  const m = /\{[\s\S]*\}/.exec(cleaned);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]) as { name?: unknown; prompt?: unknown };
    const name = typeof j.name === "string" ? j.name.trim().slice(0, 48) : "";
    const prompt = typeof j.prompt === "string" ? j.prompt.trim().slice(0, 1200) : "";
    return name && prompt ? { name, prompt } : null;
  } catch {
    return null;
  }
}

export function extractInlineSkill(md: string): { name: string; prompt: string } | null {
  const m = /```skill\s*([\s\S]*?)```/i.exec(md);
  return m ? parseDraftedSkill(m[1]) : null;
}

export async function draftSkillFromIdea(
  route: Route,
  key: string,
  idea: string,
  lang = "en",
  o: { signal?: AbortSignal; fetch?: typeof fetch } = {},
): Promise<{ name: string; prompt: string }> {
  const sys = [
    "You design sharp, reusable reading skills for an e-book companion app called Vicaria.",
    "A skill is a saved instruction the reader taps while reading. The app sends it to an AI together with the current chapter's passages (or the passage the reader highlighted), so the prompt must work on any chapter of any book, without naming one.",
    "Write the prompt as direct instructions to that AI: what to produce, in what shape (a short paragraph, numbered steps, a table, a question list), how long, and what to avoid. Keep it grounded: the AI must cite the passages it uses and must not invent facts about the book.",
    'Return ONLY JSON: {"name":"2 to 4 crisp words naming what the reader gets","prompt":"the instruction, 1 to 4 sentences, under 600 characters"}.',
    "If visual structure helps, the prompt may ask for a ```diagram JSON block (cause, process, cycle, map, compare, timeline, or plot).",
    `Match the reader's language (${lang.toLowerCase().startsWith("es") ? "Spanish" : "English"}) in both fields. Plain words, no filler, no em dashes.`,
  ].join("\n");
  const res = await stream(route, key, [
    { role: "system", content: sys },
    { role: "user", content: `Reader's goal: ${idea.trim().slice(0, 600)}` },
  ], { ...o, maxTokens: 400, json: true });
  const parsed = parseDraftedSkill(res.text);
  if (!parsed) throw new Error("Could not build a skill from that description. Try again.");
  return parsed;
}
