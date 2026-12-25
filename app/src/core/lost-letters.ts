// A letter that was lost when a page was read in the wrong alphabet (U+FFFD): only what can be one thing is put back, a dash
// between spaces and the apostrophe of "don't" and "it's" ("naive" and "cafes" lose their accents the same way). One letter
// for one letter, so every place and highlight holds.
export const mendLost = (s: string) => s.includes("\uFFFD")
  ? s.replace(/(?<=n)\uFFFD(?=t(?!\p{L}))|(?<=(?<!\p{L})(?:i|you|we|they|he|she|it|that|there|here|what|who|let))\uFFFD(?=(?:s|re|ve|ll|d|m)(?!\p{L}))/giu, "\u2019")
    .replace(/(?<=[\s>])\uFFFD(?=[\s<])/g, "\u2014") : s;
