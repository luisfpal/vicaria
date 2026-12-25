// A highlight keeps the page's text as it was, footnote markers included ("From my mother,3 piety"): the passage shown
// and sent drops digits glued to punctuation or to the end of a word, before a space. "In 1984", "COVID-19", "B2"
// and "mp3" stay; the highlight's own anchor in the book is not touched.
export const withoutNoteMarks = (s: string) => s.replace(/([a-z]{4,}|[.,;:!?’”"')\]])\d{1,3}(?=\s|$)/g, "$1");
