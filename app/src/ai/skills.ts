// Modular, editable, deletable AI Skills for Ask and highlight discussions,
// plus a conversational Skill Creator that turns a reader's plain-language goal into a reusable skill.
// Once saved (even as an empty list), defaults never overwrite the reader's choices.
import { stream, type Route } from "./providers";

export interface Skill {
  id: string;
  name: string;
  prompt: string;
}

const KEY = "vic:skills:v1";
const subs = new Set<() => void>();
const emit = () => { for (const s of subs) s(); };
export function onSkills(f: () => void) { subs.add(f); return () => subs.delete(f); }

export function exampleSkills(lang = "en"): Skill[] {
  if (lang.toLowerCase().startsWith("es")) {
    return [
      { id: "tldr", name: "TL;DR primeros principios", prompt: "Dame el resumen directo y sin relleno desde primeros principios, en un relato claro y conciso. Quita jerga innecesaria y explica el mecanismo real." },
      { id: "feynman", name: "Explicar simple (Feynman)", prompt: "Explica la idea más compleja de aquí desde primeros principios, con palabras simples y una analogía cotidiana concreta." },
      { id: "compare", name: "Comparar capítulos", prompt: "Compara esta parte con los capítulos anteriores del libro: qué idea continúa, qué cambia y qué se contradice o profundiza." },
      { id: "diagram", name: "Diagrama visual", prompt: "Dibuja un diagrama semántico en bloque ```diagram JSON que capture la estructura lógica, causal o de proceso de esta parte. Usa etiquetas claras y concisas." },
      { id: "critique", name: "Puntos ciegos", prompt: "Resume la versión más fuerte del argumento del autor y señala su mayor supuesto oculto o punto ciego." },
      { id: "apply", name: "Aplicar hoy", prompt: "Convierte la idea principal de esta parte en una acción concreta que pueda probar hoy." },
    ];
  }
  return [
    { id: "tldr", name: "First-principles TL;DR", prompt: "Give me the no-BS summary from first principles in a crisp, clear narrative. Strip out jargon and fluff and explain the real underlying mechanism." },
    { id: "feynman", name: "Feynman explain", prompt: "Explain the hardest idea here from first principles in plain language with one concrete everyday analogy." },
    { id: "compare", name: "Compare chapters", prompt: "Compare this section with earlier chapters of the book: what builds on prior ideas, what shifts, and what contrasts?" },
    { id: "diagram", name: "Visual diagram", prompt: "Draw a clean semantic ```diagram JSON block that captures the causal, process, cycle, or conceptual structure here. Keep labels short and concrete." },
    { id: "critique", name: "Steelman & critique", prompt: "State the strongest version of the author's argument, then identify its biggest hidden assumption or blind spot." },
    { id: "apply", name: "Apply today", prompt: "Turn the main idea here into one concrete experiment or action I can try today." },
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

export function saveSkills(skills: Skill[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(skills)); } catch { /* ignore */ }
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
