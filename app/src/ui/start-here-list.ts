// What a first launch offers, in the reader's language, in this order: an essay on doing great work, then two books
// to live by. The books are in the public domain and ship with the app (built by scripts/make-start-here.mjs into
// public/classics/); the essay is the author's, so it is fetched from his site when chosen, as Discover saves articles.
export interface StartPick { file?: string; url?: string; title: string; author: string; minutes: number; line: string }
const GREAT_WORK = { url: "https://paulgraham.com/greatwork.html", title: "How to Do Great Work", author: "Paul Graham", minutes: 45 };
export const START_HERE: Record<"en" | "es", StartPick[]> = {
  en: [
    { ...GREAT_WORK, line: "How to find the work that is yours, and do it well." },
    { file: "meditations-en.epub", title: "Meditations", author: "Marcus Aurelius", minutes: 197, line: "A Roman emperor's notes to himself on how to live." },
    { file: "shortness-of-life.epub", title: "On the Shortness of Life", author: "Seneca", minutes: 46, line: "Life is long enough, if you know how to use it." },
  ],
  es: [
    { ...GREAT_WORK, line: "En inglés: cómo encontrar el trabajo que es tuyo, y hacerlo bien." },
    { file: "meditaciones.epub", title: "Meditaciones", author: "Marco Aurelio", minutes: 222, line: "Las notas de un emperador romano para sí mismo sobre cómo vivir." },
    { file: "brevedad-de-la-vida.epub", title: "De la brevedad de la vida", author: "Séneca", minutes: 39, line: "La vida es larga si se sabe usar." },
  ],
};
// "45 min", or "3 h" for a book
export const readingTime = (minutes: number) => minutes < 90 ? { key: "library.minutes" as const, n: minutes } : { key: "library.hours" as const, n: Math.round(minutes / 60) };
