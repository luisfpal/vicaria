// The Ideas tree: disciplines (the trunk), mental models (the branches) and the reader's own passages (the leaves).
// Learn the trunk and big branches first, or the leaves have nothing to hang on. A passage is tied to a model by the
// reader, or suggested by the AI from the passage itself, never from a title; a suggestion stays a suggestion until
// the reader keeps or rejects it. Ties are a document of the op log (docs.ts "ties"), so they sync and are in backups.
export type Lang = "en" | "es";
type Two = [name: string, line: string];

export const DISCIPLINES: [id: string, en: string, es: string][] = [
  ["math", "Mathematics", "Matemáticas"], ["physics", "Physics", "Física"], ["biology", "Biology", "Biología"],
  ["psychology", "Psychology", "Psicología"], ["economics", "Economics", "Economía"], ["philosophy", "Philosophy", "Filosofía"],
  ["history", "History", "Historia"], ["engineering", "Engineering", "Ingeniería"], ["systems", "Systems", "Sistemas"],
  ["literature", "Literature", "Literatura"],
];

// [id, discipline, English name and line, Spanish name and line]
export const MODELS: [id: string, d: string, en: Two, es: Two][] = [
  ["compounding", "math", ["Compounding", "Small gains on gains grow exponentially; time is the multiplier."], ["Interés compuesto", "Pequeñas ganancias sobre ganancias crecen exponencialmente; el tiempo multiplica."]],
  ["base-rates", "math", ["Base rates", "Start from how often something happens in general, then adjust."], ["Tasas base", "Parte de cuán a menudo ocurre algo en general y luego ajusta."]],
  ["expected-value", "math", ["Expected value", "Weigh each outcome by its chance; judge a bet by the sum, not the story."], ["Valor esperado", "Pondera cada resultado por su probabilidad; juzga la apuesta por la suma, no por el relato."]],
  ["regression", "math", ["Regression to the mean", "Extreme results tend to be followed by ordinary ones."], ["Regresión a la media", "A los resultados extremos suelen seguirles resultados corrientes."]],
  ["power-laws", "math", ["Power laws", "A few causes produce most of the effects; averages mislead."], ["Leyes de potencia", "Pocas causas producen la mayoría de los efectos; los promedios engañan."]],
  ["bayes", "math", ["Bayesian updating", "Hold beliefs as odds and move them as evidence arrives."], ["Actualización bayesiana", "Sostén creencias como probabilidades y muévelas cuando llega evidencia."]],
  ["small-samples", "math", ["Small samples", "Few observations swing wildly; patterns in them are often noise."], ["Muestras pequeñas", "Pocas observaciones oscilan mucho; sus patrones suelen ser ruido."]],
  ["inversion", "math", ["Inversion", "Solve it backwards: ask what would guarantee failure, then avoid that."], ["Inversión", "Resuelve al revés: pregunta qué garantizaría el fracaso y evítalo."]],
  ["first-principles", "physics", ["First principles", "Reduce a problem to what cannot be argued with, then reason up."], ["Primeros principios", "Reduce el problema a lo indiscutible y razona desde ahí."]],
  ["leverage", "physics", ["Leverage", "A small force at the right point moves a large weight."], ["Palanca", "Una fuerza pequeña en el punto justo mueve un gran peso."]],
  ["inertia", "physics", ["Inertia", "Things keep doing what they were doing until something acts on them."], ["Inercia", "Las cosas siguen como iban hasta que algo actúa sobre ellas."]],
  ["friction", "physics", ["Friction", "Every motion meets resistance; remove it before adding force."], ["Fricción", "Todo movimiento encuentra resistencia; quítala antes de añadir fuerza."]],
  ["equilibrium", "physics", ["Equilibrium", "Opposing forces settle into a balance that resists change."], ["Equilibrio", "Fuerzas opuestas se asientan en un balance que resiste el cambio."]],
  ["entropy", "physics", ["Entropy", "Left alone, order decays; keeping it costs energy."], ["Entropía", "Sin cuidado, el orden decae; mantenerlo cuesta energía."]],
  ["critical-mass", "physics", ["Critical mass", "Below a threshold nothing happens; above it, a chain reaction."], ["Masa crítica", "Bajo un umbral no pasa nada; por encima, una reacción en cadena."]],
  ["activation-energy", "physics", ["Activation energy", "Starting takes more effort than continuing."], ["Energía de activación", "Empezar cuesta más que continuar."]],
  ["natural-selection", "biology", ["Natural selection", "What survives and copies itself spreads; the rest disappears."], ["Selección natural", "Lo que sobrevive y se copia se extiende; lo demás desaparece."]],
  ["adaptation", "biology", ["Adaptation", "A creature fits the world that shaped it, not the one that comes next."], ["Adaptación", "Un ser encaja en el mundo que lo formó, no en el que viene."]],
  ["red-queen", "biology", ["The Red Queen", "Racing against rivals, you must keep running to stay in place."], ["La Reina Roja", "En una carrera contra rivales hay que correr para seguir en el mismo sitio."]],
  ["niches", "biology", ["Niches", "Thrive where competition is weakest and your fit is best."], ["Nichos", "Prospera donde la competencia es más débil y tu encaje es mejor."]],
  ["symbiosis", "biology", ["Symbiosis", "Different creatures gain more together than apart."], ["Simbiosis", "Seres distintos ganan más juntos que separados."]],
  ["homeostasis", "biology", ["Homeostasis", "Living systems push back to keep themselves steady."], ["Homeostasis", "Los sistemas vivos se resisten para mantenerse estables."]],
  ["hormesis", "biology", ["Hormesis", "A small dose of stress makes a system stronger."], ["Hormesis", "Una dosis pequeña de estrés fortalece al sistema."]],
  ["ecosystems", "biology", ["Ecosystems", "Everything depends on everything else; remove one part and others shift."], ["Ecosistemas", "Todo depende de todo; quita una parte y las demás se mueven."]],
  ["confirmation-bias", "psychology", ["Confirmation bias", "We seek and remember what agrees with us."], ["Sesgo de confirmación", "Buscamos y recordamos lo que nos da la razón."]],
  ["loss-aversion", "psychology", ["Loss aversion", "A loss hurts more than an equal gain pleases."], ["Aversión a la pérdida", "Una pérdida duele más de lo que alegra una ganancia igual."]],
  ["social-proof", "psychology", ["Social proof", "When unsure, we copy what others do."], ["Prueba social", "Cuando dudamos, copiamos lo que hacen los demás."]],
  ["anchoring", "psychology", ["Anchoring", "The first number we hear bends every estimate after it."], ["Anclaje", "La primera cifra que oímos tuerce cada estimación posterior."]],
  ["availability", "psychology", ["Availability", "What comes easily to mind seems more common than it is."], ["Disponibilidad", "Lo que recordamos con facilidad parece más frecuente de lo que es."]],
  ["sunk-cost", "psychology", ["Sunk cost", "What is already spent should not decide the next move, yet it does."], ["Costo hundido", "Lo ya gastado no debería decidir el próximo paso, y sin embargo lo hace."]],
  ["habit", "psychology", ["Habit loops", "Cue, routine, reward: rewarded behavior repeats itself."], ["Ciclo del hábito", "Señal, rutina, recompensa: la conducta recompensada se repite."]],
  ["dissonance", "psychology", ["Cognitive dissonance", "We change our beliefs to match what we have already done."], ["Disonancia cognitiva", "Cambiamos creencias para que encajen con lo que ya hicimos."]],
  ["incentives", "economics", ["Incentives", "People do what they are rewarded for, not what they are told."], ["Incentivos", "La gente hace aquello por lo que se la recompensa, no lo que se le pide."]],
  ["opportunity-cost", "economics", ["Opportunity cost", "The true price of a choice is the best thing you gave up."], ["Costo de oportunidad", "El verdadero precio de una elección es lo mejor a lo que renunciaste."]],
  ["comparative-advantage", "economics", ["Comparative advantage", "Do what you are relatively best at and trade for the rest."], ["Ventaja comparativa", "Haz aquello en lo que eres relativamente mejor e intercambia el resto."]],
  ["supply-demand", "economics", ["Supply and demand", "Prices move until what is offered meets what is wanted."], ["Oferta y demanda", "Los precios se mueven hasta que lo ofrecido iguala lo deseado."]],
  ["margin-of-safety", "economics", ["Margin of safety", "Leave room for being wrong."], ["Margen de seguridad", "Deja espacio para equivocarte."]],
  ["moats", "economics", ["Moats", "Lasting advantage comes from what rivals cannot easily copy."], ["Fosos defensivos", "La ventaja duradera viene de lo que los rivales no copian con facilidad."]],
  ["commons", "economics", ["Tragedy of the commons", "Shared resources are overused when no one bears the cost."], ["Tragedia de los comunes", "Los recursos compartidos se agotan cuando nadie paga su costo."]],
  ["diminishing-returns", "economics", ["Diminishing returns", "Each extra unit of effort yields less than the one before."], ["Rendimientos decrecientes", "Cada unidad extra de esfuerzo rinde menos que la anterior."]],
  ["occam", "philosophy", ["Occam's razor", "Prefer the simplest explanation that fits the facts."], ["Navaja de Ockham", "Prefiere la explicación más simple que encaje con los hechos."]],
  ["map-territory", "philosophy", ["The map is not the territory", "Models simplify reality; mistake one for the other and you get lost."], ["El mapa no es el territorio", "Los modelos simplifican la realidad; confundir uno con otra te pierde."]],
  ["circle-of-competence", "philosophy", ["Circle of competence", "Know the edge of what you understand and stay inside it."], ["Círculo de competencia", "Conoce el límite de lo que entiendes y quédate dentro."]],
  ["falsifiability", "philosophy", ["Falsifiability", "A claim worth holding says what would prove it wrong."], ["Falsabilidad", "Una afirmación valiosa dice qué la probaría falsa."]],
  ["control", "philosophy", ["What is in our control", "Separate what you can change from what you cannot; act on the first."], ["Lo que depende de nosotros", "Separa lo que puedes cambiar de lo que no; actúa sobre lo primero."]],
  ["socratic", "philosophy", ["Socratic questioning", "Ask until the assumption under the answer shows itself."], ["Mayéutica", "Pregunta hasta que aparezca el supuesto bajo la respuesta."]],
  ["hanlon", "philosophy", ["Hanlon's razor", "Do not assume malice where a mistake explains enough."], ["Navaja de Hanlon", "No supongas malicia donde basta un error."]],
  ["golden-mean", "philosophy", ["The golden mean", "Virtue sits between two excesses."], ["El justo medio", "La virtud está entre dos excesos."]],
  ["impermanence", "philosophy", ["Impermanence", "Everything changes and passes; hold things knowing they will go."], ["Impermanencia", "Todo cambia y pasa; sostén las cosas sabiendo que se irán."]],
  ["path-dependence", "history", ["Path dependence", "Early accidents lock in what comes after."], ["Dependencia de la trayectoria", "Accidentes tempranos fijan lo que viene después."]],
  ["lindy", "history", ["The Lindy effect", "The longer something has lasted, the longer it is likely to last."], ["Efecto Lindy", "Cuanto más ha durado algo, más probable es que dure."]],
  ["unintended", "history", ["Unintended consequences", "Every action ripples beyond its purpose."], ["Consecuencias no deseadas", "Toda acción se propaga más allá de su propósito."]],
  ["contingency", "history", ["Contingency", "History turns on chance events that could have gone otherwise."], ["Contingencia", "La historia gira en azares que pudieron ser de otro modo."]],
  ["cycles", "history", ["Cycles", "Booms, busts and generations repeat in rough rhythms."], ["Ciclos", "Auges, caídas y generaciones se repiten en ritmos aproximados."]],
  ["complexity", "history", ["Collapse of complexity", "Societies fail when their complexity costs more than it returns."], ["Colapso por complejidad", "Las sociedades caen cuando su complejidad cuesta más de lo que rinde."]],
  ["institutions", "history", ["Institutions", "Rules and customs outlast the people who made them and shape what follows."], ["Instituciones", "Reglas y costumbres sobreviven a quienes las hicieron y moldean lo que sigue."]],
  ["survivorship", "history", ["Survivorship bias", "We study the winners and forget the many who failed the same way."], ["Sesgo de supervivencia", "Estudiamos a los ganadores y olvidamos a los muchos que fallaron igual."]],
  ["redundancy", "engineering", ["Redundancy", "Critical systems carry backups, so one failure is not the end."], ["Redundancia", "Los sistemas críticos llevan respaldos, para que un fallo no sea el final."]],
  ["bottlenecks", "engineering", ["Bottlenecks", "The slowest step sets the pace of the whole."], ["Cuellos de botella", "El paso más lento marca el ritmo del todo."]],
  ["iteration", "engineering", ["Iteration", "Build, test against reality, learn, repeat."], ["Iteración", "Construye, prueba contra la realidad, aprende, repite."]],
  ["trade-offs", "engineering", ["Trade-offs", "Every design gains something by giving something up."], ["Compromisos", "Todo diseño gana algo renunciando a algo."]],
  ["modularity", "engineering", ["Modularity", "Parts with clean edges can be changed one at a time."], ["Modularidad", "Las piezas con bordes limpios se cambian una a una."]],
  ["failure-modes", "engineering", ["Failure modes", "Imagine how it breaks before it breaks."], ["Modos de fallo", "Imagina cómo se rompe antes de que se rompa."]],
  ["simplicity", "engineering", ["Simplicity", "The best part is no part; delete before you optimize."], ["Simplicidad", "La mejor pieza es la que no existe; elimina antes de optimizar."]],
  ["scale", "engineering", ["Scale", "What works small can break large, and the reverse."], ["Escala", "Lo que funciona en pequeño puede romperse en grande, y al revés."]],
  ["feedback-loops", "systems", ["Feedback loops", "Outputs come back as inputs, amplifying or damping change."], ["Bucles de retroalimentación", "Las salidas vuelven como entradas y amplifican o frenan el cambio."]],
  ["second-order", "systems", ["Second-order thinking", "Ask \"and then what?\" past the first consequence."], ["Pensamiento de segundo orden", "Pregunta «¿y después qué?» más allá de la primera consecuencia."]],
  ["emergence", "systems", ["Emergence", "Wholes show behavior that no single part has."], ["Emergencia", "El todo muestra conductas que ninguna parte tiene."]],
  ["stocks-flows", "systems", ["Stocks and flows", "Levels change only through what flows in and out."], ["Existencias y flujos", "Los niveles cambian solo por lo que entra y sale."]],
  ["network-effects", "systems", ["Network effects", "Each new member makes the network worth more to all."], ["Efectos de red", "Cada nuevo miembro hace que la red valga más para todos."]],
  ["leverage-points", "systems", ["Leverage points", "Small changes in the right place shift the whole system."], ["Puntos de apalancamiento", "Cambios pequeños en el lugar justo mueven todo el sistema."]],
  ["delays", "systems", ["Delays", "Effects arrive late, so we overcorrect."], ["Retrasos", "Los efectos llegan tarde, por eso corregimos de más."]],
  ["antifragility", "systems", ["Antifragility", "Some things gain from disorder and shocks."], ["Antifragilidad", "Algunas cosas ganan con el desorden y los golpes."]],
  ["hubris", "literature", ["Hubris", "Pride blinds the hero to the fall it brings."], ["Hibris", "El orgullo ciega al héroe ante la caída que provoca."]],
  ["heros-journey", "literature", ["The hero's journey", "Leave home, face the ordeal, return changed."], ["El viaje del héroe", "Dejar el hogar, afrontar la prueba, volver cambiado."]],
  ["irony", "literature", ["Irony", "What is said or meant differs from what happens."], ["Ironía", "Lo que se dice o se busca difiere de lo que ocurre."]],
  ["character-arc", "literature", ["Character arc", "A person is revealed by how they change under pressure."], ["Arco del personaje", "Una persona se revela en cómo cambia bajo presión."]],
  ["point-of-view", "literature", ["Point of view", "Who tells the story decides what we can know."], ["Punto de vista", "Quién narra decide lo que podemos saber."]],
  ["metaphor", "literature", ["Metaphor", "Understanding one thing in terms of another."], ["Metáfora", "Entender una cosa en términos de otra."]],
  ["tragedy", "literature", ["Tragedy", "Good intentions meet a flaw or a fate that cannot be escaped."], ["Tragedia", "Las buenas intenciones chocan con un defecto o un destino ineludible."]],
  ["archetypes", "literature", ["Archetypes", "Recurring figures carry meaning across cultures and ages."], ["Arquetipos", "Figuras recurrentes llevan sentido entre culturas y épocas."]],
];

const byId = new Map(MODELS.map(m => [m[0], m]));
// The reader's own models and disciplines (documents of the op log, docs.ts "mymodels" and "mydisciplines"):
// the starter catalog is only the seed; readers can add new disciplines and new models under any discipline.
export const YOURS = "yours";
export type OwnModels = Record<string, { name: string; line?: string; d?: string }>;
export type OwnDisciplines = Record<string, { name: string }>;
let own: OwnModels = {};
let ownDiscs: OwnDisciplines = {};
export const setOwnModels = (m: unknown) => { own = m && typeof m === "object" && !Array.isArray(m) ? m as OwnModels : {}; };
export const ownModels = () => own;
export const setOwnDisciplines = (d: unknown) => { ownDiscs = d && typeof d === "object" && !Array.isArray(d) ? d as OwnDisciplines : {}; };
export const ownDisciplines = () => ownDiscs;
const slug = (name: string, fallback: string) => name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || fallback;
export const ownId = (name: string) => "u-" + slug(name, "model") + "-" + Math.random().toString(36).slice(2, 6);
export const ownDisciplineId = (name: string) => "d-" + slug(name, "discipline") + "-" + Math.random().toString(36).slice(2, 6);
const isModel = (id: string) => byId.has(id) || !!own[id]?.name;
const disciplineOfModel = (id: string): string => {
  const m = byId.get(id); if (m) return m[1];
  const o = own[id];
  if (!o?.d) return YOURS;
  if (DISCIPLINES.some(x => x[0] === o.d) || ownDiscs[o.d]?.name) return o.d;
  return YOURS;
};
export const modelInfo = (id: string, lang: Lang) => {
  const m = byId.get(id); if (m) return { id, d: m[1], name: m[lang === "es" ? 3 : 2][0], line: m[lang === "es" ? 3 : 2][1] };
  const o = own[id]; return o?.name ? { id, d: disciplineOfModel(id), name: o.name, line: o.line ?? "" } : null;
};
// The expanded card (how it works, one real case, the question to ask), fetched once per language on first open.
export type ModelNote = [more: string, example: string, ask: string];
const notes: Partial<Record<Lang, Promise<Record<string, ModelNote>>>> = {};
export const modelNote = (id: string, lang: Lang): Promise<ModelNote | null> =>
  (notes[lang] ??= (lang === "es" ? import("./model-notes/es") : import("./model-notes/en")).then(m => m.default)).then(n => n[id] ?? null);
export const disciplineName = (id: string, lang: Lang) => {
  if (id === YOURS) return lang === "es" ? "Tus modelos" : "Your models";
  const built = DISCIPLINES.find(d => d[0] === id);
  if (built) return built[lang === "es" ? 2 : 1];
  return ownDiscs[id]?.name ?? id;
};
export function allDisciplines(lang: Lang): { id: string; name: string; custom?: boolean }[] {
  const out: { id: string; name: string; custom?: boolean }[] = DISCIPLINES.map(d => ({ id: d[0], name: lang === "es" ? d[2] : d[1] }));
  for (const [id, v] of Object.entries(ownDiscs)) if (v?.name) out.push({ id, name: v.name, custom: true });
  return out;
}
export function allModels(lang: Lang): { id: string; d: string; name: string; line: string; custom?: boolean }[] {
  const out: { id: string; d: string; name: string; line: string; custom?: boolean }[] = MODELS.map(m => ({
    id: m[0], d: m[1], name: m[lang === "es" ? 3 : 2][0], line: m[lang === "es" ? 3 : 2][1],
  }));
  for (const [id, o] of Object.entries(own)) if (o?.name) out.push({ id, d: disciplineOfModel(id), name: o.name, line: o.line ?? "", custom: true });
  return out;
}

// ---- ties: one entry per (passage, model), keyed "<mark>~<model>" ----
export type TieState = "kept" | "suggested" | "rejected";
export interface Tie { s: TieState; by: "reader" | "ai"; why?: string }
export type Ties = Record<string, Tie>;
export const tieKey = (mark: string, model: string) => `${mark}~${model}`;
export const splitKey = (k: string) => { const i = k.lastIndexOf("~"); return { mark: k.slice(0, i), model: k.slice(i + 1) }; };
export const asTies = (doc: unknown): Ties => (doc && typeof doc === "object" && !Array.isArray(doc) ? doc as Ties : {});
// the models a passage is tied to (kept), and the ones the AI suggests for it
export function tiesOf(ties: Ties, mark: string): { kept: string[]; suggested: string[] } {
  const kept: string[] = [], suggested: string[] = [];
  for (const [k, v] of Object.entries(ties)) { const { mark: m, model } = splitKey(k); if (m !== mark || !isModel(model)) continue; if (v.s === "kept") kept.push(model); else if (v.s === "suggested") suggested.push(model); }
  return { kept, suggested };
}

// ---- the tree: disciplines, then models, then the passages tied to each ----
export interface Passage { id: string; book: string; title: string; text: string; note: string; at?: { s: number; b: number } }
export interface TreeModel { id: string; name: string; line: string; kept: Passage[]; suggested: (Passage & { why?: string })[] }
export interface TreeDiscipline { id: string; name: string; models: TreeModel[]; count: number }
// Only what the reader has: a discipline appears once a passage is tied (or suggested) under it, ordered by how much
// the reader has there; a tie whose passage is gone (removed highlight) is left out.
export function treeOf(ties: Ties, passages: Passage[], lang: Lang): TreeDiscipline[] {
  const byMark = new Map(passages.map(p => [p.id, p]));
  const models = new Map<string, TreeModel>();
  for (const [k, v] of Object.entries(ties)) {
    if (v.s === "rejected") continue;
    const { mark, model } = splitKey(k), p = byMark.get(mark), info = modelInfo(model, lang);
    if (!p || !info) continue;
    let m = models.get(model); if (!m) models.set(model, m = { id: model, name: info.name, line: info.line, kept: [], suggested: [] });
    if (v.s === "kept") m.kept.push(p); else m.suggested.push({ ...p, why: v.why });
  }
  const discIds = [...DISCIPLINES.map(d => d[0]), ...Object.keys(ownDiscs).filter(id => !!ownDiscs[id]?.name), YOURS];
  return discIds.map(id => {
    const ms = [...models.values()].filter(m => disciplineOfModel(m.id) === id).sort((a, b) => b.kept.length - a.kept.length || b.suggested.length - a.suggested.length || a.name.localeCompare(b.name));
    return { id, name: disciplineName(id, lang), models: ms, count: ms.reduce((s, m) => s + m.kept.length, 0) };
  }).filter(d => d.models.length).sort((a, b) => b.count - a.count || b.models.length - a.models.length);
}
// What the reader made stands in their tree also before any passage does: else a model just added is nowhere, and
// one added by mistake cannot be removed.
export function withOwn(tree: TreeDiscipline[], lang: Lang): TreeDiscipline[] {
  const out = tree.map(d => ({ ...d, models: [...d.models] }));
  const at = (id: string) => { let d = out.find(x => x.id === id); if (!d) out.push(d = { id, name: disciplineName(id, lang), models: [], count: 0 }); return d; };
  for (const d of allDisciplines(lang)) if (d.custom) at(d.id);
  for (const m of allModels(lang)) if (m.custom && !at(m.d).models.some(x => x.id === m.id)) at(m.d).models.push({ id: m.id, name: m.name, line: m.line, kept: [], suggested: [] });
  return out;
}
export const withoutModel = (ties: Ties, model: string): Ties => Object.fromEntries(Object.entries(ties).filter(([k]) => splitKey(k).model !== model));
