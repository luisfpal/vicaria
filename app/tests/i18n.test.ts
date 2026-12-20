import { describe, it, expect } from "vitest";
import { pickLang, format } from "../src/core/i18n";
import { en as first } from "../src/i18n/en";
import { enMore } from "../src/i18n/en-more";
import { enReader } from "../src/i18n/en-reader";
import { es } from "../src/i18n/es";
const en = { ...first, ...enReader, ...enMore };

// the slots a message fills, as format() reads them, and for a select the values its arms answer to
const slots = (s: string) => [...s.matchAll(/\{(\w+)(?:,\s*(plural|select),\s*((?:[^{}]|\{[^{}]*\})*))?\}/g)]
  .map(m => m[2] === "select" ? `${m[1]}:${[...m[3].matchAll(/(\w+)\s*\{/g)].map(x => x[1]).sort().join("|")}` : m[1]).sort().join(",");

describe("interface language", () => {
  it("takes the saved choice, then the browser's list, then English", () => {
    expect(pickLang("es", ["en-US"])).toBe("es");
    expect(pickLang(null, ["fr-FR", "es-EC", "en"])).toBe("es");
    expect(pickLang("de", ["pt-BR"])).toBe("en");
    expect(pickLang(null, [])).toBe("en");
  });
  it("fills slots and picks plural forms per language", () => {
    expect(format("en", "Hello {name}", { name: "Ana" })).toBe("Hello Ana");
    const m = "{n, plural, =0 {No books} one {# book} other {# books}}";
    expect(format("en", m, { n: 0 })).toBe("No books");
    expect(format("en", m, { n: 1 })).toBe("1 book");
    expect(format("en", m, { n: 1000 })).toBe("1,000 books");
    expect(format("es", "{n, plural, one {# libro} other {# libros}}", { n: 2 })).toBe("2 libros");
    expect(format("en", "keep {missing}", {})).toBe("keep {missing}");
    expect(format("en", "You have {n, plural, one {# book} other {# books}} in {where}", { n: 2, where: "Quito" })).toBe("You have 2 books in Quito");
  });
  it("picks a select arm by value, else other", () => {
    const m = "Ask about {k, select, book {this book} article {this article} other {this}}";
    expect(format("en", m, { k: "article" })).toBe("Ask about this article");
    expect(format("en", m, { k: "pdf" })).toBe("Ask about this");
    expect(format("en", "{k, select, book {el libro} other {lo}} {n, plural, one {# vez} other {# veces}}", { k: "book", n: 2 })).toBe("el libro 2 veces");
  });
  it("English is three files with no key in two", () => {
    expect(Object.keys(en).length).toBe(Object.keys(first).length + Object.keys(enReader).length + Object.keys(enMore).length);
  });
  it("Spanish has exactly the keys and slots of English, none empty, none left in English by accident", () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const k of Object.keys(en) as (keyof typeof en & keyof typeof es)[]) {
      expect(es[k].trim(), k).not.toBe("");
      expect(slots(es[k]), k).toBe(slots(en[k]));
      expect(es[k].includes("\u2014") || en[k].includes("\u2014"), `${k} has an em dash`).toBe(false);
    }
  });
  it("every English and Spanish message formats cleanly with no leftover braces (catches nested ICU plurals)", () => {
    const namesOf = (s: string) => {
      const names = new Set<string>();
      for (const m of s.matchAll(/\{(\w+)(?:,\s*(?:plural|select),|\})/g)) names.add(m[1]);
      return [...names];
    };
    for (const k of Object.keys(en) as (keyof typeof en & keyof typeof es)[]) {
      const args: Record<string, string | number> = {};
      for (const name of namesOf(en[k])) args[name] = name === "k" ? "book" : 2;
      for (const [lang, msg] of [["en", en[k]], ["es", es[k]]] as const) {
        const out = format(lang, msg, args);
        expect(out.includes("{") || out.includes("}"), `${lang}:${k} formatted with leftover brace: ${out}`).toBe(false);
      }
    }
  });
});

import { tparts } from "../src/core/i18n";
import "../src/core/i18n-more";
describe("a message around a link", () => {
  it("splits at the slot", () => {
    expect(tparts("privacy.code", "link")).toEqual(["The code is open. You can read exactly what the app does at ", "."]);
  });
});
