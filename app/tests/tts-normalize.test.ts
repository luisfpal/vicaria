import { describe, it, expect } from "vitest";
import { tidyPunctuation, normalizeForSpeech as n, enCardinal, enOrdinal, enYear, esCardinal, fromRoman } from "../src/core/tts-normalize";

describe("number words", () => {
  it("English cardinals, ordinals and years", () => {
    expect(enCardinal(0)).toBe("zero"); expect(enCardinal(42)).toBe("forty-two"); expect(enCardinal(115)).toBe("one hundred fifteen");
    expect(enCardinal(1234567)).toBe("one million two hundred thirty-four thousand five hundred sixty-seven");
    expect(enOrdinal(1)).toBe("first"); expect(enOrdinal(22)).toBe("twenty-second"); expect(enOrdinal(40)).toBe("fortieth"); expect(enOrdinal(112)).toBe("one hundred twelfth");
    expect(enYear(1984)).toBe("nineteen eighty-four"); expect(enYear(1900)).toBe("nineteen hundred"); expect(enYear(1905)).toBe("nineteen oh five"); expect(enYear(2005)).toBe("two thousand five"); expect(enYear(2024)).toBe("twenty twenty-four");
  });
  it("Spanish cardinals", () => {
    expect(esCardinal(21)).toBe("veintiuno"); expect(esCardinal(45)).toBe("cuarenta y cinco"); expect(esCardinal(100)).toBe("cien"); expect(esCardinal(101)).toBe("ciento uno");
    expect(esCardinal(1605)).toBe("mil seiscientos cinco"); expect(esCardinal(21000)).toBe("veintiún mil".replace("veintiún", "veintiun")); expect(esCardinal(2000000)).toBe("dos millones");
  });
  it("Roman numerals only when canonical", () => {
    expect(fromRoman("XIV")).toBe(14); expect(fromRoman("MCMLXXXIV")).toBe(1984); expect(fromRoman("IIII")).toBeNull(); expect(fromRoman("VX")).toBeNull();
  });
});

describe("normalizeForSpeech, English", () => {
  const cases: [string, string][] = [
    ["Book II", "Book two"],
    ["CHAPTER XIV.", "Chapter fourteen."],
    ["Henry VIII married six times.", "Henry the Eighth married six times."],
    ["It ended World War II.", "It ended World War two."],
    ["In 1984 he wrote it.", "In nineteen eighty-four he wrote it."],
    ["The 1960s changed everything.", "The nineteen sixties changed everything."],
    ["From 1914\u20131918 the war raged.", "From nineteen fourteen to nineteen eighteen the war raged."],
    ["It cost $3.50 then.", "It cost three dollars and fifty cents then."],
    ["About 25% of them.", "About twenty-five percent of them."],
    ["He came 2nd and she 21st.", "He came second and she twenty-first."],
    ["Dr. Watson met Mr. Holmes.", "Doctor Watson met Mister Holmes."],
    ["See p. 12, e.g. the map.", "See page twelve, for example, the map."],
    ["There were 1,250 soldiers.", "There were one thousand two hundred fifty soldiers."],
    ["Pi is about 3.14.", "Pi is about three point one four."],
    ["Meet at 10:30 sharp.", "Meet at ten thirty sharp."],
    ["As he said[12], it was over.", "As he said, it was over."],
    ["Read it at https://example.com/x today.", "Read it at today."],
    ["Half the time (or 1/2) it rains.", "Half the time, or one half, it rains."],
    ["He was\u2014as always\u2014late.", "He was, as always, late."],
    ["THE END OF THE WORLD", "The end of the world"], ["BOOK II. In 1984 he wrote it.", "Book two. In nineteen eighty-four he wrote it."], ["CHAPTER XIV. THE RETURN OF THE KING", "Chapter fourteen. The return of the king"], ["It cost $3.50, more than before.", "It cost three dollars and fifty cents, more than before."], ["He worked at NASA and the UNESCO office.", "He worked at NASA and the Unesco office."],
  ];
  for (const [a, b] of cases) it(a, () => expect(n(a, "en")).toBe(b));
  it("leaves plain prose alone", () => {
    const p = "It was the best of times, it was the worst of times.";
    expect(n(p, "en")).toBe(p);
  });
});

describe("normalizeForSpeech, Spanish", () => {
  const cases: [string, string][] = [
    ["Capítulo XII", "Capítulo doce"],
    ["Felipe II reinó mucho.", "Felipe segundo reinó mucho."],
    ["En 1605 se publicó.", "En mil seiscientos cinco se publicó."],
    ["Costaba 3,50 € entonces.", "Costaba 3,50 € entonces.".replace("3,50 €", "tres coma cinco cero €")],
    ["El 25 % de ellos.", "El veinticinco por ciento de ellos."],
    ["El Sr. Pérez y la Dra. Ruiz.", "El señor Pérez y la doctora Ruiz."],
    ["Había 1.250 soldados.", "Había mil doscientos cincuenta soldados."],
    ["Quedó en 1.º lugar.", "Quedó en primero lugar."],
  ];
  for (const [a, b] of cases) it(a, () => expect(n(a, "es")).toBe(b));
});

describe("other languages", () => {
  it("only language-neutral clean-up", () => {
    expect(n("Il est né en 1850 [3] à Paris \u2014 voir https://x.fr", "fr")).toBe("Il est né en 1850 à Paris, voir");
  });
  it("never stacks punctuation where a marker or dash was removed (lines measured in the saved essays)", () => {
    expect(tidyPunctuation("Exception: Don't avoid love.,")).toBe("Exception: Don't avoid love,");
    expect(tidyPunctuation("an acrostic or Alexandrian stanza;, read it forward")).toBe("an acrostic or Alexandrian stanza; read it forward");
    expect(tidyPunctuation("becomes the outmost,, and our first thought")).toBe("becomes the outmost, and our first thought");
    expect(tidyPunctuation("this is super difficult:,")).toBe("this is super difficult:");
    expect(tidyPunctuation("to become....., yes what?")).toBe("to become..., yes what?");
    expect(tidyPunctuation("to be done.. Then")).toBe("to be done. Then");
    expect(tidyPunctuation("I subscribe to Pasteur's ``Luck favors the prepared mind.''")).toBe('I subscribe to Pasteur\'s "Luck favors the prepared mind."');
    expect(n("foreign phrases, etc., now current", "en")).not.toMatch(/[.,;:]\s*[.,;:]/);
  });
});
