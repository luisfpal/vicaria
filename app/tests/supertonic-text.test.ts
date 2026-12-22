import { describe, expect, it } from "vitest";
import { cleanForVoice, splitForVoice, startNoise, studioLang, trimAndFade, voiceIds } from "../src/models/supertonic-text";

describe("what the Studio voice is given", () => {
  it("speaks 31 languages by their base code, and says when it cannot", () => {
    expect(studioLang("en-US")).toBe("en");
    expect(studioLang("es_MX")).toBe("es");
    expect(studioLang("pt-BR")).toBe("pt");
    expect(studioLang("zh")).toBeNull();
  });

  it("drops addresses, turns dashes into commas, and closes a sentence that has no stop", () => {
    expect(cleanForVoice("See https://example.com/x the rest \u2014 later")).toBe("See the rest , later.");
    expect(cleanForVoice("a clause,")).toBe("a clause,");
    expect(cleanForVoice("\u201cQuoted\u201d \u2026 ok?")).toBe("\"Quoted\" ... ok?");
  });

  it("cuts a long sentence at its clauses, never above 240 characters, losing nothing", () => {
    const s = Array.from({ length: 9 }, (_, i) => `clause number ${i} carries a thought that runs on for a while`).join(", ") + "; and then it ends.";
    const parts = splitForVoice(s);
    expect(parts.length).toBeGreaterThan(1);
    for (const p of parts) expect([...p].length).toBeLessThanOrEqual(240);
    expect(parts.join(" ").replace(/\s+/g, " ")).toBe(s);
    expect(parts.slice(0, -1).every(p => /[,;]$/.test(p))).toBe(true);
    expect(splitForVoice("short.")).toEqual(["short."]);
  });

  it("wraps the text in its language and reads an unknown character as a space", () => {
    const indexer = Array(200).fill(-1);
    "<>/enhi .".split("").forEach((c, i) => { indexer[c.charCodeAt(0)] = i + 3; });
    indexer[32] = 7;
    const ids = voiceIds("hi~", "en", indexer);
    expect(ids.length).toBe("<en>hi~</en>".length);
    expect(ids[6]).toBe(7);
  });

  it("starts from the same noise as the native engine (Rust's wrapping arithmetic)", () => {
    const x = startNoise(4);
    let seed = 12345n;
    const rnd = () => { seed = (seed * 1103515245n + 12345n) % 4294967296n; return Number(seed) / 4294967296; };
    for (let i = 0; i < 4; i++) {
      const u = Math.max(rnd(), 1e-4), w = rnd();
      expect(x[i]).toBeCloseTo(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * w), 5);
    }
  });
});

describe("what the Studio voice gives back", () => {
  it("keeps the voice with a short margin, and fades both ends to silence", () => {
    const sr = 1000, wav = new Float32Array(2500);
    for (let i = 1000; i < 1500; i++) wav[i] = 0.5 * Math.sin(i);
    const out = trimAndFade(wav, sr);
    expect(out.length).toBeGreaterThan(500);
    expect(out.length).toBeLessThan(500 + 40 + 65 + 20);
    expect(out[0]).toBe(0);
    expect(Math.abs(out[out.length - 1])).toBeLessThan(1e-6);
  });
});
