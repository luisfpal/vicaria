import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseEpubSync } from "../src/core/epub";
import { START_HERE } from "../src/ui/start-here-list";

// The stories a first launch offers are real books the app reads well: they parse, carry their title, author and
// language, open with the title and the author's name (so the voice says "Title. By Author."), and are as short as
// the card says.
describe("Start here", () => {
  for (const [lang, picks] of Object.entries(START_HERE)) for (const s of picks) {
    it(`${lang}: ${s.title}`, () => {
      const bytes = new Uint8Array(readFileSync(new URL(`../public/classics/${s.file}`, import.meta.url)));
      const { doc } = parseEpubSync(bytes, "ab".repeat(32), 1);
      expect(doc.meta.title).toBe(s.title); expect(doc.meta.author).toBe(s.author); expect(doc.meta.language).toBe(lang);
      const blocks = doc.sections.flatMap(x => x.blocks);
      expect(blocks[0]).toBe(s.title); expect(blocks[1]).toBe(s.author);
      expect(Math.round(doc.stats.words / 230)).toBeLessThanOrEqual(s.minutes + 1);
      expect(Math.round(doc.stats.words / 230)).toBeGreaterThanOrEqual(s.minutes - 1);
    });
  }
});
