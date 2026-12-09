// Every screen counts and names items through core/kinds.ts: a library of books and articles is never "45 books".
import { describe, it, expect } from "vitest";
import { howMany, kindCounts, kindName, kindNames, kindOf } from "../src/core/kinds";
import { format } from "../src/core/i18n";
import "../src/core/i18n-more";
import "../src/core/i18n-reader";
import { es } from "../src/i18n/es";

const B = (kind?: string, format?: string) => ({ ...(kind ? { kind } : {}), ...(format ? { format } : {}) }) as { kind?: never; format?: string };
const lib = (n: Record<string, number>) => Object.entries(n).flatMap(([k, c]) => Array.from({ length: c }, () => B(k)));

describe("what an item is", () => {
  it("is a book unless it says otherwise; a PDF file is a PDF", () => {
    expect(kindOf({})).toBe("book");
    expect(kindOf({ format: "pdf" })).toBe("pdf");
    expect(kindOf({ kind: "video" })).toBe("video");
  });
  it("counts each kind, most first", () => {
    expect(kindCounts(lib({ article: 2, book: 5, video: 2 }))).toEqual([["book", 5], ["article", 2], ["video", 2]]);
  });
  it("says how many, naming one or two kinds and counting more as items", () => {
    expect(howMany(lib({ book: 45 }))).toBe("45 books");
    expect(howMany(lib({ book: 1 }))).toBe("1 book");
    expect(howMany(lib({ article: 1 }))).toBe("1 article");
    expect(howMany(lib({ book: 40, article: 5 }))).toBe("40 books and 5 articles");
    expect(howMany(lib({ book: 40, article: 5, podcast: 2 }))).toBe("47 items");
    expect(howMany(lib({ podcast: 3 }))).toBe("3 episodes");
    expect(howMany([])).toBe("0 books");
  });
  it("names kinds in the interface language", () => {
    expect(kindName("podcast")).toBe("Podcast");
    expect(kindNames("post")).toBe("Posts");
    expect(format("es", es["kind.many"], { k: "post" })).toBe("Publicaciones");
    expect(format("es", es["reader.endOfBook"], { k: "post" })).toBe("Fin de la publicación");
    expect(format("es", es["reader.askAbout"], { k: "article" })).toBe("Preguntar sobre este artículo");
  });
});
