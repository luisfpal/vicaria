import { describe, it, expect, beforeEach } from "vitest";
import "fake-indexeddb/auto";
import { resetDb, get, getAll } from "../src/core/idb";
import { allOps } from "../src/core/ops";
import { cleanThought, foldThoughts } from "../src/wiser/data";
import { buildReviewQueue } from "../src/wiser/review";
import {
  CLIP_FULL,
  CLIP_THUMB,
  acquireClipImageUrl,
  batchDeleteClips,
  batchTagClips,
  clipFileName,
  deleteClipImageIfUnused,
  importClipImages,
  releaseClipImageUrl,
  saveTextClip,
  sha256Hex16,
} from "../src/wiser/clips";
import { findSimilarClips, groupClipsBySimilarity } from "../src/wiser/clip-cluster";
import { parseClipAnalyses } from "../src/ai/ties";
import type { Thought } from "../src/wiser/data";

function fakeImgFile(name: string, seed: number): File {
  const bytes = new Uint8Array(64);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (seed * 31 + i * 7) & 0xff;
  return new File([bytes], name, { type: "image/png" });
}

describe("personal captures (clips & bulk gallery import)", () => {
  beforeEach(async () => {
    await resetDb();
    await new Promise<void>(res => {
      const req = indexedDB.deleteDatabase("vicaria");
      req.onsuccess = () => res();
      req.onerror = () => res();
      req.onblocked = () => res();
    });
  });

  it("accepts image-only clips in cleanThought while still rejecting blank textless non-image records", () => {
    expect(cleanThought({ id: "c1", text: "" })).toBeNull();
    const imgOnly = cleanThought({ id: "c2", text: "", img: "abcdef0123456789", imgW: 800, imgH: 600, kind: "image", ocr: "none", src: "mine", day: "2026-12-20", made: 100 });
    expect(imgOnly).not.toBeNull();
    expect(imgOnly!.img).toBe("abcdef0123456789");
    expect(imgOnly!.imgW).toBe(800);
    expect(imgOnly!.kind).toBe("image");
  });

  it("saves text phrases with author, Me, or blank attribution and feeds spaced repetition", async () => {
    const a = await saveTextClip({ text: "Invert, always invert.", by: "Charlie Munger", tags: ["mental-models"] });
    const b = await saveTextClip({ text: "Simple systems survive scale.", by: "Me" });
    const c = await saveTextClip({ text: "A stray insight with no author." });

    const folded = foldThoughts(await allOps());
    expect(folded.map(x => x.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(folded.find(x => x.id === a.id)?.by).toBe("Charlie Munger");
    expect(folded.find(x => x.id === c.id)?.by).toBeUndefined();
    expect((await getAll("books")).length).toBe(0);
  });

  it("bulk-imports 120 gallery images with SHA-256 deduplication and zero pollution of books or blank review cards", async () => {
    const files: File[] = [];
    for (let i = 0; i < 120; i++) files.push(fakeImgFile(`photo-${i}.png`, i + 1));
    // Add 10 duplicates of earlier images
    for (let i = 0; i < 10; i++) files.push(fakeImgFile(`dup-${i}.png`, i + 1));

    const updates: number[] = [];
    const res = await importClipImages(files, {
      by: "Gallery",
      tags: ["inspiration"],
      existing: [],
      onProgress: p => updates.push(p.done),
    });

    expect(res.added.length).toBe(120);
    expect(res.skipped).toBe(10);
    expect(res.failed).toBe(0);
    expect(updates[updates.length - 1]).toBe(130);

    // Zero books polluted!
    expect((await getAll("books")).length).toBe(0);

    // Image blobs stored in isolated ~clip / ~clip-thumb keys in existing IDB images store
    const sample = res.added[0];
    expect(sample.img).toMatch(/^[0-9a-f]{16}$/);
    expect(await get<Blob>("images", [CLIP_FULL, sample.img!])).toBeTruthy();
    expect(await get<Blob>("images", [CLIP_THUMB, sample.img!])).toBeTruthy();

    // Blank image-only clips never create blank cards in Daily Review
    const review = buildReviewQueue(null, res.added, {}, Date.now(), 20);
    expect(review.length).toBe(0);

    // Re-importing the same batch deduplicates 100%
    const again = await importClipImages(files.slice(0, 15), { existing: res.added });
    expect(again.added.length).toBe(0);
    expect(again.skipped).toBe(15);

    // Deleting an image clip frees its IDB blobs when unused
    await deleteClipImageIfUnused(sample.img!, res.added.slice(1));
    expect(await get<Blob>("images", [CLIP_FULL, sample.img!])).toBeUndefined();
    expect(await get<Blob>("images", [CLIP_THUMB, sample.img!])).toBeUndefined();
  });

  it("hashes identical bytes deterministically", async () => {
    const h1 = await sha256Hex16(new Uint8Array([1, 2, 3, 4]));
    const h2 = await sha256Hex16(new Uint8Array([1, 2, 3, 4]));
    const h3 = await sha256Hex16(new Uint8Array([1, 2, 3, 5]));
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(h1).toHaveLength(16);
  });

  it("batch-tags and batch-deletes selected clips cleanly and frees unused image blobs", async () => {
    const files = [fakeImgFile("a.png", 10), fakeImgFile("b.png", 20), fakeImgFile("c.png", 30)];
    const imp = await importClipImages(files, { existing: [] });
    expect(imp.added.length).toBe(3);

    const tagged = await batchTagClips(imp.added.slice(0, 2), "#investing");
    expect(tagged.length).toBe(2);
    expect(tagged.every(x => x.tags?.includes("investing"))).toBe(true);

    const foldedAfterTag = foldThoughts(await allOps());
    expect(foldedAfterTag.filter(x => x.tags?.includes("investing")).length).toBe(2);

    await batchDeleteClips(tagged, foldedAfterTag);
    const remaining = foldThoughts(await allOps());
    expect(remaining.length).toBe(1);
    expect(await get<Blob>("images", [CLIP_FULL, imp.added[0].img!])).toBeUndefined();
    expect(await get<Blob>("images", [CLIP_FULL, imp.added[2].img!])).toBeTruthy();
  });

  it("clusters 1,000 clips offline by tags, authors, lexical similarity, and unlabeled photos quickly", () => {
    const sample: Thought[] = [
      { id: "t1", text: "Invert, always invert when solving hard strategy problems.", by: "Charlie Munger", tags: ["strategy"], src: "mine", day: "2026-12-20", made: 1 },
      { id: "t2", text: "Strategy is choosing what not to do under uncertainty.", by: "Michael Porter", tags: ["strategy"], src: "mine", day: "2026-12-20", made: 2 },
      { id: "t3", text: "Hard strategy problems reward inversion and clear constraints.", src: "mine", day: "2026-12-20", made: 3 },
      { id: "t4", text: "The obstacle is the way.", by: "Marcus Aurelius", src: "mine", day: "2026-12-20", made: 4 },
      { id: "t5", text: "Waste no more time arguing what a good man should be. Be one.", by: "Marcus Aurelius", src: "mine", day: "2026-12-20", made: 5 },
      { id: "t6", text: "Compounding knowledge beats short bursts of brilliance.", src: "mine", day: "2026-12-20", made: 6 },
      { id: "t7", text: "Daily compounding habits create unstoppable momentum.", src: "mine", day: "2026-12-20", made: 7 },
      { id: "img1", text: "", img: "1111111111111111", kind: "image", ocr: "none", src: "mine", day: "2026-12-20", made: 8 },
    ];
    for (let i = 0; i < 992; i++) {
      sample.push({
        id: `bulk-${i}`,
        text: i % 3 === 0 ? `Note ${i} on leverage and systems` : "",
        ...(i % 3 !== 0 ? { img: `aa${i.toString(16).padStart(14, "0")}`, kind: "image" as const, ocr: "none" as const } : {}),
        ...(i % 5 === 0 ? { tags: ["systems"] } : {}),
        src: "mine",
        day: "2026-12-20",
        made: 100 + i,
      });
    }

    const t0 = performance.now();
    const groups = groupClipsBySimilarity(sample, { unlabeledImages: "Unlabeled photos", otherNotes: "Other notes" });
    const elapsed = performance.now() - t0;

    expect(elapsed).toBeLessThan(400);
    // t3 (untagged) should auto-fold into #strategy via lexical overlap!
    const strat = groups.find(g => g.id === "tag:strategy");
    expect(strat?.items.map(x => x.id)).toContain("t3");
    // Marcus Aurelius untagged quotes group by shared author
    const marcus = groups.find(g => g.kind === "author" && g.label === "Marcus Aurelius");
    expect(marcus?.items.length).toBe(2);
    // Compounding untagged notes group by salient lexical topic
    const comp = groups.find(g => g.kind === "topic" && g.label.toLowerCase() === "compounding");
    expect(comp?.items.length).toBe(2);
    // Unlabeled photos live cleanly in their own bucket at the end
    expect(groups[groups.length - 1]?.kind).toBe("unlabeled");

    // Similar clips for t1 should surface t2 & t3 first
    const sim = findSimilarClips(sample[0], sample.slice(0, 8), 3);
    expect(sim.length).toBeGreaterThanOrEqual(2);
    expect(sim[0].clip.id === "t2" || sim[0].clip.id === "t3").toBe(true);
  });

  it("parses Vision AI structured clip analyses and generates clean filenames", () => {
    const parsed = parseClipAnalyses(
      '{"items":[{"text":"Play long-term games.","by":"Naval Ravikant","tags":["#Compounding","strategy"]},{"text":"Focus means saying no.","tags":["focus"]}]}',
      2,
    );
    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toEqual({ text: "Play long-term games.", by: "Naval Ravikant", tags: ["compounding", "strategy"] });
    expect(parsed[1]).toEqual({ text: "Focus means saying no.", tags: ["focus"] });

    expect(clipFileName({ id: "clip-1", text: "Invert, always invert!", by: "Charlie Munger" }, "image/webp")).toBe(
      "charlie-munger-invert-always-invert.webp",
    );
    expect(clipFileName({ id: "clip-99", text: "", by: undefined }, "image/png")).toBe("clip-99.png");
  });

  it("ref-counts active thumbnail URLs so mounted images are never revoked under load", async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const revoked = new Set<string>();
    let seq = 0;
    URL.createObjectURL = () => `blob:test-${++seq}`;
    URL.revokeObjectURL = (u: string) => { revoked.add(u); };
    try {
      const files = [fakeImgFile("pinned.png", 1), fakeImgFile("other.png", 2)];
      const imp = await importClipImages(files, { existing: [] });
      const u1 = await acquireClipImageUrl(imp.added[0].img!, "thumb");
      expect(u1).toBeTruthy();
      expect(revoked.has(u1!)).toBe(false);
      releaseClipImageUrl(imp.added[0].img!, "thumb");
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
