// A formula in MathML, finished where a browser or a voice falls short: Chromium gives bold, script and blackboard letters
// no shape of their own, and a voice handed the bare letters says "x two" for a square and "a b" for a fraction.
import type { AnyNode, Element } from "domhandler";

// Where an alphabet starts among Unicode's mathematical letters: capitals, small letters, digits, Greek capitals, Greek
// small letters. Sans-serif and typewriter letters stay plain: the font that comes with the app has none.
const ALPHABETS: Record<string, number[]> = {
  bold: [0x1d400, 0x1d41a, 0x1d7ce, 0x1d6a8, 0x1d6c2], italic: [0x1d434, 0x1d44e, 0, 0x1d6e2, 0x1d6fc], "bold-italic": [0x1d468, 0x1d482, 0, 0x1d71c, 0x1d736],
  script: [0x1d49c, 0x1d4b6], "bold-script": [0x1d4d0, 0x1d4ea], fraktur: [0x1d504, 0x1d51e], "bold-fraktur": [0x1d56c, 0x1d586], "double-struck": [0x1d538, 0x1d552, 0x1d7d8],
};
// letters that Unicode had before it had the alphabets: each plain letter, then the one that takes its place
const OLDER: Record<string, string> = { italic: "hℎ", script: "BℬEℰFℱHℋIℐLℒMℳRℛeℯgℊoℴ", fraktur: "CℭHℌIℑRℜZℨ", "double-struck": "CℂHℍNℕPℙQℚRℝZℤ" };

export const hasAlphabet = (variant: string) => variant in ALPHABETS;
export function letters(text: string, variant: string): string {
  const [upper, lower, digit, greekUpper, greekLower] = ALPHABETS[variant] ?? [], older = OLDER[variant] ?? "";
  const shift = (c: string, from: number, to: number, start?: number) => { const n = c.codePointAt(0)!; return start && n >= from && n <= to ? String.fromCodePoint(start + n - from) : ""; };
  return [...text].map(c => {
    const own = older.indexOf(c), late = "∂ϵϑϰϕϱϖ".indexOf(c);
    if (own >= 0) return [...older][own + 1];
    if (late >= 0 && greekLower) return String.fromCodePoint(greekLower + 25 + late);
    return shift(c, 65, 90, upper) || shift(c, 97, 122, lower) || shift(c, 48, 57, digit) || shift(c, 0x391, 0x3a9, greekUpper) || shift(c, 0x3b1, 0x3c9, greekLower) || c;
  }).join("");
}

// ---- in words ----
// Only how the parts stand to each other is said here; signs and Greek letters stay signs, which the voices know
// (core/tts-normalize.ts gives the Studio voice their words). A language without words here hears the letters in a row.
interface Words { over: string; squared: string; cubed: string; power: string; root: string; from: string; to: string; along: string; of: string; given: string; norm: string; size: string; prime: string; transpose: string; star: string; formula: string; accents: string[] }
const WORDS: Record<string, Words> = {
  en: { over: "over", squared: "squared", cubed: "cubed", power: "to the", root: "the square root of", from: "from", to: "to", along: "over", of: "of", given: "given", norm: "the norm of", size: "the size of", prime: "prime", transpose: "transpose", star: "star", formula: "formula", accents: ["hat", "tilde", "bar", "vector", "dot"] },
  es: { over: "entre", squared: "al cuadrado", cubed: "al cubo", power: "elevado a", root: "la raíz cuadrada de", from: "desde", to: "hasta", along: "sobre", of: "de", given: "dado", norm: "la norma de", size: "el módulo de", prime: "prima", transpose: "traspuesta", star: "estrella", formula: "fórmula", accents: ["gorro", "tilde", "barra", "vector", "punto"] },
};
const NONE: Words = { over: "", squared: "2", cubed: "3", power: "", root: "", from: "", to: "", along: "", of: "", given: "", norm: "", size: "", prime: "", transpose: "", star: "", formula: "", accents: [] };
const ACCENTS = ["^ˆ\u0302", "~˜∼\u0303", "¯ˉ‾_\u0304", "→⃗", "˙.\u0307"], BRACE = /^[⏞⏟︷︸]$/;
const OPEN = /^[([{⟨⌊⌈]$/, CLOSE = /^[)\]}⟩⌋⌉]$/, BAR = /^[|∣‖∥]$/, DOUBLE = /^[‖∥]$/;
const BIG = /^(?:[∏-∑∫-∳⋀-⋃⨀-⨆]|lim|max|min|sup|inf|arg ?max|arg ?min)$/;
const TOO_LONG = 40; // words: some 15 seconds of signs, and nobody can follow them by ear

const isEl = (n: AnyNode): n is Element => n.type === "tag";
const textOf = (n: AnyNode): string => (n.type === "text" ? n.data : isEl(n) ? n.children.map(textOf).join("") : "");

// names: a letter or a function, so what stands in brackets after it is what it is a function of
interface Part { say: string; names?: boolean }

export function formulaInWords(math: Element, lang: string): string {
  const written = math.attribs.alttext?.trim();
  if (written && !/[\\^_{}$]/.test(written) && /\p{L}{2}/u.test(written)) return written;
  const w = WORDS[lang.slice(0, 2)] ?? NONE, kids = (e: Element) => e.children.filter(isEl);
  const say = (e?: Element) => (e ? join(parts(e)) : "");
  const phrase = (e?: Element) => { const ps = e ? parts(e) : []; return join(ps) + (ps.length > 1 ? "," : ""); };

  function parts(e: Element): Part[] {
    const name = e.name.replace(/^[\w-]+:/, "").toLowerCase(), [a, b, c] = kids(e);
    if (/^(?:mi|mn|mo|ms|mtext)$/.test(name)) {
      const s = textOf(e).normalize("NFKC").replace(/[\u2061-\u2064\s]+/g, " ").trim();
      return s ? [{ say: s, names: name !== "mtext" && /^\p{L}/u.test(s) }] : [];
    }
    if (/^(?:mspace|mphantom|annotation|annotation-xml|none|mprescripts)$/.test(name)) return [];
    if (name === "semantics" || name === "maction") return a ? parts(a) : [];
    if (name === "mfrac") return [{ say: `${phrase(a)} ${w.over} ${phrase(b)}` }];
    if (name === "msqrt") { const ps = kids(e).flatMap(parts); return [{ say: `${w.root} ${join(ps)}${ps.length > 1 ? "," : ""}` }]; }
    if (name === "mroot") return [{ say: `${w.root} ${phrase(a)} ${say(b)}` }];
    if (name === "mfenced") return [{ say: e.attribs.open ?? "(" }, ...kids(e).flatMap((k, i) => [...(i ? [{ say: "," }] : []), ...parts(k)]), { say: e.attribs.close ?? ")" }];
    if (name === "mtable") return [{ say: kids(e).map(r => kids(r).map(say).join(" ")).join(", ") }];
    if (/^m(?:sub|sup|subsup|under|over|underover)$/.test(name)) return scripts(name, a, b, c);
    return kids(e).flatMap(parts);
  }

  function scripts(name: string, a?: Element, b?: Element, c?: Element): Part[] {
    const low = /sub|under/.test(name) ? b : undefined, high = /sup|over/.test(name) ? (low ? c : b) : undefined;
    const base = a ? parts(a) : [], first = join(base), names = !!base[base.length - 1]?.names;
    if (BIG.test(first)) return [{ say: high && low ? `${first} ${w.from} ${say(low)} ${w.to} ${say(high)} ${w.of}` : `${first} ${w.along} ${say(low ?? high)} ${w.of}` }];
    if (/under|over/.test(name)) {
      const mark = textOf(low ?? high ?? a!).trim(), accent = ACCENTS.findIndex(x => mark && x.includes(mark));
      if (BRACE.test(mark)) return base;
      if (high && accent >= 0) return [{ say: `${first} ${w.accents[accent] ?? ""}`, names }];
      return [{ say: `${first}, ${[low, high].map(say).filter(Boolean).join(", ")},` }];
    }
    const sign = high ? textOf(high).trim() : "", number = /^[−-]?\d/.test(sign);
    const top = !high ? "" : sign === "2" ? w.squared : sign === "3" ? w.cubed : /^[′'″]+$/.test(sign) ? w.prime : (low ? /^[⊤⊺]$/ : /^[⊤⊺T]$/).test(sign) ? w.transpose : /^[*∗⋆]$/.test(sign) ? w.star
      : /^\(/.test(sign) || (low && !number) ? say(high) : `${w.power} ${say(high)}`;
    const after = `${say(low)} ${top}`;
    // what closes a bracket carries its power: (a + b)², ‖x‖²
    // {(x, y)} with i = 1 below and n above: all of them, from the first to the last
    const all = !!low && !!high && /=/.test(textOf(low)) && !!w.from;
    if (base.length === 1 && (CLOSE.test(base[0].say) || BAR.test(base[0].say))) return [base[0], { say: all ? `${w.from} ${say(low)} ${w.to} ${say(high)}` : after }];
    return [{ say: `${first} ${after}`, names: names && (!high || /^[′'″(*∗⋆]/.test(sign) || (!!low && !number)) }];
  }

  function join(ps: Part[]): string {
    // one bar between brackets is "given", two hold what stands between them
    const stack = [0], bars: number[] = [0], seen: number[] = [];
    const level = ps.map(p => {
      if (OPEN.test(p.say)) stack.push(bars.push(0) - 1);
      const here = stack[stack.length - 1];
      if (CLOSE.test(p.say) && stack.length > 1) stack.pop();
      if (BAR.test(p.say)) bars[here]++;
      return here;
    });
    return ps.map((p, k) => {
      if (OPEN.test(p.say)) return ps[k - 1]?.names ? w.of : ",";
      if (CLOSE.test(p.say)) return ",";
      if (BAR.test(p.say)) {
        if (bars[level[k]] === 1) return DOUBLE.test(p.say) ? "," : w.given;
        return (seen[level[k]] = (seen[level[k]] ?? 0) + 1) % 2 ? (DOUBLE.test(p.say) ? w.norm : w.size) : ",";
      }
      return /^[→⟶]$/.test(p.say) ? w.to : p.say;
    }).join(" ").replace(/\s+/g, " ").replace(/(?:\s*,)+/g, ",").replace(/([=≤≥<>≈∈+×·]),/g, "$1").replace(/^[,\s]+|[,\s]+$/g, "");
  }

  const words = say(math);
  return math.attribs.display === "block" && words.split(" ").length > TOO_LONG ? w.formula || words : words;
}
