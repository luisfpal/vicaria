// The short stories a first launch offers, in the reader's language (built by scripts/make-start-here.mjs into
// public/classics/, all in the public domain). Short, gripping or warm, and readable offline: someone who has not
// finished a book in years gets a whole story in ten minutes, read or heard. One per language is for all ages, so a
// parent can hand the app to a child (the others are a murder and a slow death).
export interface StartPick { file: string; title: string; author: string; minutes: number; line: string; allAges?: true }
export const START_HERE: Record<"en" | "es", StartPick[]> = {
  en: [
    { file: "gift-of-the-magi.epub", title: "The Gift of the Magi", author: "O. Henry", minutes: 9, line: "One dollar and eighty-seven cents, and Christmas tomorrow." },
    { file: "how-the-whale-got-his-throat.epub", title: "How the Whale Got His Throat", author: "Rudyard Kipling", minutes: 5, line: "Why the biggest whale eats only the smallest fish.", allAges: true },
    { file: "tell-tale-heart.epub", title: "The Tell-Tale Heart", author: "Edgar Allan Poe", minutes: 9, line: "A murderer swears he is not mad." },
  ],
  es: [
    { file: "la-tortuga-gigante.epub", title: "La tortuga gigante", author: "Horacio Quiroga", minutes: 7, line: "Una tortuga lleva a un cazador enfermo hasta Buenos Aires.", allAges: true },
    { file: "almohadon-de-pluma.epub", title: "El almohadón de pluma", author: "Horacio Quiroga", minutes: 5, line: "Una recién casada se apaga y nadie sabe por qué." },
    { file: "rayo-de-luna.epub", title: "El rayo de luna", author: "Gustavo Adolfo Bécquer", minutes: 15, line: "Un poeta persigue a una mujer que solo él ha visto." },
  ],
};
