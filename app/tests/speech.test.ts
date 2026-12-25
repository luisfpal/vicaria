import { describe, it, expect } from "vitest";
import { sentences, rankVoices, detectTextLang, speechLang } from "../src/core/speech";

describe("sentences", () => {
  it("marks every piece of a long sentence but the last as continuing, so the voice pauses as for a comma", () => {
    const long = "The best way to do great work is to find something you are genuinely interested in, and then work on it steadily over many years, and along the way you will notice surprising connections between fields that nobody else had noticed yet, connections that lead, more often than you would expect, to ideas that are both new and noticed yet. Short one.";
    const s = sentences(long);
    const pieces = s.filter(x => !x.text.startsWith("Short"));
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces.slice(0, -1).every(x => x.cont)).toBe(true);
    expect(s.find(x => /both new and noticed yet\./.test(x.text))?.cont).toBeFalsy();
    expect(s.find(x => x.text.startsWith("Short"))?.cont).toBeFalsy();
  });
  it("splits on sentence ends and keeps offsets into the text", () => {
    const t = "Begin the morning by saying to thyself this. I shall meet with the busybody! Is that so?";
    const s = sentences(t);
    expect(s.map(x => x.text.trim())).toEqual(["Begin the morning by saying to thyself this.", "I shall meet with the busybody!", "Is that so?"]);
    for (const x of s) expect(t.slice(x.start, x.end)).toBe(x.text);
  });
  it("joins a very short piece to the next sentence", () => {
    const s = sentences("I. From my grandfather Verus I learned good morals and the government of my temper.");
    expect(s).toHaveLength(1);
  });
  it("does not stop after a title, an initial or an abbreviation, and still stops when one ends the sentence", () => {
    const said = (t: string, lang = "en") => { const s = sentences(t, lang); for (const x of s) expect(t.slice(x.start, x.end)).toBe(x.text); return s.map(x => x.text.trim()); };
    for (const t of ["Yesterday evening they met Mr. Bennet at home.", "It was signed by Dr. Livesey and Mrs. Hall.", "The house of J. R. R. Tolkien stood there.", "He was born in the U.S. Army hospital in 1918.", "It follows the work of Yao et al. 2023).", 'Use simple prompts, e.g. "Write a story outline." for this.'])
      expect(said(t)).toEqual([t]);
    for (const t of ["Yesterday evening they met Mr. A. Smith at home.", "The book by E. A. Poe is famous.", "They spoke with Mr. Al Gore at noon.", "The train leaves at 5 p.m. EST from here."]) expect(said(t)).toEqual([t]);
    for (const t of ["She got an A. Nobody was surprised.", "They left at 5 p.m. Everyone went home.", "It was for want of vitamin C. Scurvy went away."]) expect(said(t)).toHaveLength(2);
    for (const t of ["El libro de J. A. Pérez es muy largo.", "Vive en la casa del Sr. García desde ayer.", "Ayer conocieron a J. Pérez en su casa."]) expect(said(t, "es")).toHaveLength(1);
    for (const t of ["Llegó a las 3 p.m. ¿El tren ya salió?", "Vivió en los E.U. ¡Qué bien lo pasó!"]) expect(said(t, "es")).toHaveLength(2);
    expect(said("Proposed by Wei et al. The model is large.")).toHaveLength(2);
    expect(said("They came at 5 p.m. The door was shut.")).toHaveLength(2);
    expect(said("He lived for years in the U.S. He was happy there.")).toHaveLength(2);
  });
  it("works in Spanish and drops pieces with no words", () => {
    const s = sentences("¿Qué quiere decir el autor? Resume el argumento sobre la ira. …", "es");
    expect(s.map(x => x.text.trim())).toEqual(["¿Qué quiere decir el autor?", "Resume el argumento sobre la ira."]);
  });
  it("splits very long sentences at clause boundaries while keeping exact offsets", () => {
    // the limit is 300 characters since 1.5 (180 cut sentences the voices read whole; audit N2)
    const t = "Begin the morning by saying to thyself, I shall meet with the busybody, the ungrateful, arrogant, deceitful, envious, unsocial; all these things happen to them by reason of their ignorance of what is good and evil, and I who have seen the nature of the good that it is beautiful, and of the bad that it is ugly, yet none of them can injure my mind.";
    const s = sentences(t);
    expect(s.length).toBeGreaterThanOrEqual(2);
    expect(s.every(x => x.text.length <= 305)).toBe(true);
    for (const x of s) expect(t.slice(x.start, x.end)).toBe(x.text);
  });
});
describe("rankVoices", () => {
  const v = (name: string, lang: string, localService = true, d = false) => ({ name, lang, localService, default: d });
  it("prefers the book's language variant and high quality names, never another language", () => {
    const voices = [v("eSpeak English", "en-US"), v("Samantha (Enhanced)", "en-US"), v("Google UK English Female", "en-GB", false), v("Paulina", "es-MX"), v("Daniel", "en-GB", true, true)];
    expect(rankVoices(voices, "en-US").map(x => x.name)[0]).toBe("Samantha (Enhanced)");
    expect(rankVoices(voices, "en-GB").map(x => x.name)[0]).toBe("Google UK English Female");
    expect(rankVoices(voices, "es").map(x => x.name)).toEqual(["Paulina"]);
    expect(rankVoices(voices, "en").at(-1)!.name).toBe("eSpeak English");
  });
  it("returns only neutral dubbed-movie Spanish voices (es-419, es-US, es-MX) whenever any are installed", () => {
    const voices = [
      v("Mónica (Enhanced)", "es-ES", true, true),
      v("Google español de España", "es-ES", false, false),
      v("Elena (Enhanced)", "es-AR", true, false),
      v("Paulina", "es-MX", true, false),
      v("Google español de Estados Unidos", "es-US", false, false),
      v("Soledad", "es-CO", true, false),
    ];
    for (const req of ["es", "es-ES", "es-MX"]) {
      const ranked = rankVoices(voices, req);
      expect(ranked.length).toBe(2);
      expect(ranked.every(x => /^es-(419|US|MX)$/i.test(x.lang))).toBe(true);
    }
    expect(speechLang("es")).toBe("es-MX");
    expect(speechLang("es-ES")).toBe("es-MX");
  });
});

describe("detectTextLang", () => {
  it("detects Spanish text even when the UI fallback is English, and switches back to English cleanly", () => {
    expect(detectTextLang("Caso concreto: Tienes 20.000 euros y una idea de negocio. La regla falla cuando la oportunidad tambien es unica.", "en")).toBe("es");
    expect(detectTextLang("The best way to do great work is to find something you are genuinely interested in and work on it steadily.", "es")).toBe("en");
    expect(detectTextLang("Dans la vie, les grandes decouvertes viennent avec la curiosite et pour cette raison nous continuons.", "en")).toBe("fr");
    expect(detectTextLang("Short", "en")).toBe("en");
  });
});

describe("a long sentence with no comma", () => {
  it("is split before a conjunction, where a narrator breathes, not at any space", () => {
    const text = "Replace such owners by salaried employees of the state and you will normally get a substantial reduction in overall efficiency as each employee who replaces an owner is subject to incentive-caused bias as he determines what service he will give in exchange for his salary and how much he will yield to peer pressure from many fellow employees who do not want his output to be much larger than their own.";
    const ps = sentences(text, "en");
    expect(ps.length).toBeGreaterThan(1);
    for (const piece of ps.slice(1)) expect(piece.text).toMatch(/^(and|but|or|as|which|who|because|while|when|where|that|to|than|so|if)\b/);
    expect(ps.map(x => x.text).join("")).toBe(text);
  });
});
