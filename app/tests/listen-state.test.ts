import { describe, it, expect } from "vitest";
import { encodeWavBytes } from "../src/core/wav";
import { computeSmartRewind, computeVideoResume, rewindOnResume, skipBySeconds, estimateSeconds } from "../src/core/listen-state";

describe("wav encoder", () => {
  it("writes a valid 16-bit mono RIFF WAVE header and clamps PCM", () => {
    const pcm = new Float32Array([0, 0.5, -0.5, 1.5, -1.5]);
    const bytes = encodeWavBytes(pcm, 44100);
    expect(bytes.length).toBe(44 + pcm.length * 2);
    const str = (a: number, b: number) => String.fromCharCode(...bytes.slice(a, b));
    expect(str(0, 4)).toBe("RIFF");
    expect(str(8, 12)).toBe("WAVE");
    expect(str(12, 16)).toBe("fmt ");
    expect(str(36, 40)).toBe("data");
    const v = new DataView(bytes.buffer);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(1);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint16(34, true)).toBe(16);
    expect(v.getInt16(44, true)).toBe(0);
    expect(v.getInt16(44 + 6, true)).toBe(32767);
    expect(v.getInt16(44 + 8, true)).toBe(-32768);
  });
});

describe("audiobook smart rewind and skip", () => {
  const sample = Array.from({ length: 10 }, (_, k) => ({
    text: `Sentence ${k} has about twelve plain English words to estimate reading time accurately.`,
  }));

  it("estimates sentence duration scaling inversely with rate", () => {
    const t1 = estimateSeconds(sample[0].text, 1);
    const t2 = estimateSeconds(sample[0].text, 2);
    expect(t1).toBeGreaterThan(3);
    expect(t2).toBeLessThan(t1);
  });

  it("rewinds about 10 seconds when returning after a pause", () => {
    const r = computeSmartRewind(sample, 6, 1, 60_000, 10);
    expect(r.rewound).toBe(true);
    expect(r.index).toBeLessThan(6);
    expect(r.index).toBeGreaterThanOrEqual(3);
  });

  it("rewinds about 10 seconds on every pause-resume so context reloads immediately", () => {
    const r = computeSmartRewind(sample, 6, 1, 5_000, 10);
    expect(r.rewound).toBe(true);
    expect(r.index).toBeLessThan(6);
  });

  it("counts from the moment of the pause, also in the middle of a long sentence", () => {
    const long = Array.from({ length: 9 }, () => ({ text: "word ".repeat(50) })), one = estimateSeconds(long[0].text, 1); expect(one).toBeGreaterThan(15);
    expect(computeSmartRewind(long, 4, 1, 60_000, 10, 12).index).toBe(4); // 12 s heard: its beginning is already 12 s back
    expect(computeSmartRewind(sample, 6, 1, 60_000, 10, 4).index).toBeGreaterThanOrEqual(computeSmartRewind(sample, 6, 1, 60_000, 10).index);
    expect(skipBySeconds(long, 4, 1, -15, 14)).toBe(4); expect(skipBySeconds(long, 4, 1, 15, one - 1)).toBe(6); expect(skipBySeconds(long, 4, 1, -15, 1)).toBe(3);
  });

  it("rewinds audio and video by 10 seconds on pause or reopen and clamps to zero", () => {
    expect(rewindOnResume(45)).toEqual({ sec: 35, rewound: true });
    expect(rewindOnResume(6)).toEqual({ sec: 0, rewound: true });
    expect(rewindOnResume(0)).toEqual({ sec: 0, rewound: false });
    expect(computeVideoResume({ sec: 120, updatedAt: Date.now() - 1000 })).toEqual({ sec: 110, rewound: true });
    expect(computeVideoResume({ sec: 5, updatedAt: Date.now() - 1000 })).toEqual({ sec: 0, rewound: true });
    expect(computeVideoResume(null)).toEqual({ sec: 0, rewound: false });
  });

  it("skips backward 10s and forward 15s clamping to sentence bounds", () => {
    expect(skipBySeconds(sample, 5, 1, -10)).toBeLessThan(5);
    expect(skipBySeconds(sample, 0, 1, -10)).toBe(0);
    expect(skipBySeconds(sample, 2, 1, 15)).toBeGreaterThan(2);
    expect(skipBySeconds(sample, 9, 1, 15)).toBe(9);
  });
});
