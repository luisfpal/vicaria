import { describe, it, expect } from "vitest";
import { scheduleReview, snoozeReview, buildReviewQueue, nextIntervalDays, DEFAULT_DOMAINS, type ReviewState, recallCue } from "../src/wiser/review";
import { cleanThought, type Thought } from "../src/wiser/data";
import type { Source } from "../src/wiser/pick";

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 1, 10, 0);

describe("spaced repetition review and domain archive", () => {
  it("schedules Keep with growing SM-2 intervals, Soon to 1 day, and Mastered out of queue", () => {
    const r1 = scheduleReview(undefined, "keep", NOW);
    expect(r1.interval).toBe(1);
    expect(r1.due).toBe(NOW + DAY);

    const r2 = scheduleReview(r1, "keep", NOW + DAY);
    expect(r2.interval).toBe(3);

    const r3 = scheduleReview(r2, "keep", NOW + 4 * DAY);
    expect(r3.interval).toBeGreaterThanOrEqual(7);

    const soon = scheduleReview(r3, "soon", NOW + 12 * DAY);
    expect(soon.interval).toBe(1);
    expect(soon.ease).toBeLessThan(r3.ease);

    const mastered = scheduleReview(r2, "mastered", NOW + 4 * DAY);
    expect(mastered.mastered).toBe(true);
    expect(nextIntervalDays(undefined, "keep")).toBe(1);
  });

  it("builds a varied due queue across highlights and domain nuggets, hiding mastered and future items", () => {
    const src: Source = {
      books: [{ id: "b1", title: "Meditations", author: "Marcus", tags: ["Wisdom"], marks: 2, cluster: 0 }],
      items: [
        { id: "m1", book: "b1", title: "Meditations", author: "Marcus", text: "You have power over your mind.", note: "core", tags: ["Wisdom"], made: NOW - 10 * DAY },
        { id: "m2", book: "b1", title: "Meditations", author: "Marcus", text: "The obstacle is the way.", note: "", tags: ["Wisdom"], made: NOW - 5 * DAY },
      ],
    };
    const thoughts: Thought[] = [
      { id: "n1", text: "Invert, always invert.", by: "Charlie Munger", domain: "Investing", kind: "note", src: "mine", day: "2026-11-30", made: NOW - 2 * DAY },
      { id: "n2", text: "Move fast with quality.", by: "Brad Jacobs", domain: "Business", kind: "note", src: "mine", day: "2026-11-30", made: NOW - DAY },
    ];
    const state: ReviewState = {
      "h:m2": scheduleReview(undefined, "mastered", NOW - DAY),
      "t:n2": scheduleReview(undefined, "keep", NOW), // due tomorrow, not today
    };

    const q = buildReviewQueue(src, thoughts, state, NOW, 10);
    expect(q.map(x => x.id)).toEqual(["h:m1", "t:n1"]);

    // Domain filter narrows cleanly
    const inv = buildReviewQueue(src, thoughts, {}, NOW, 10, "Investing");
    expect(inv.map(x => x.id)).toEqual(["t:n1"]);
    expect(DEFAULT_DOMAINS).toContain("Wisdom");
    expect(DEFAULT_DOMAINS).toContain("Investing");
  });

  it("cleanThought preserves optional domain and kind without breaking older ops", () => {
    const modern = cleanThought({ id: "x1", text: "Hello", domain: "Psychology", kind: "article", src: "mine", day: "2026-11-30" }, 100);
    expect(modern?.domain).toBe("Psychology");
    expect(modern?.kind).toBe("article");

    const legacy = cleanThought({ id: "x2", text: "Old", src: "mine", day: "2026-11-01" }, 100);
    expect(legacy?.domain).toBeUndefined();
    expect(legacy?.kind).toBeUndefined();
  });
});

describe("review as recall", () => {
  it("shows the first few words of a passage as the cue, and nothing of a short one", () => {
    expect(recallCue("Begin the morning by saying to thyself, I shall meet with the busybody, the ungrateful, arrogant.")).toBe("Begin the morning by");
    expect(recallCue("It is not that we have a short time to live, but that we waste a lot of it.")).toBe("It is not that we have");
    expect(recallCue("Know thyself.")).toBe("");
  });
});

describe("visual resurfacing, photo budget, snooze & serendipity jitter", () => {
  it("snoozes a card without reducing its SM-2 ease factor", () => {
    const prev = scheduleReview(scheduleReview(undefined, "keep", NOW), "keep", NOW + DAY);
    const snoozed = snoozeReview(prev, 3, NOW + 4 * DAY);
    expect(snoozed.ease).toBe(prev.ease);
    expect(snoozed.due).toBe(NOW + 7 * DAY);
  });

  it("includes visual photo clips with photo budget, interleaving, and date-seeded rotation while keeping overdue first", () => {
    const src: Source = {
      books: [{ id: "b1", title: "Meditations", author: "Marcus", tags: ["Wisdom"], marks: 3, cluster: 0 }],
      items: [
        { id: "h1", book: "b1", title: "Meditations", author: "Marcus", text: "Overdue highlight.", note: "", tags: ["Wisdom"], made: NOW - 10 * DAY },
        { id: "h2", book: "b1", title: "Meditations", author: "Marcus", text: "Unseen highlight.", note: "", tags: ["Wisdom"], made: NOW - 5 * DAY },
      ],
    };
    const thoughts: Thought[] = [
      { id: "p1", text: "Repetition is persuasive.", by: "David Senra", kind: "quote", src: "mine", day: "2026-12-01", made: NOW - 3 * DAY },
      { id: "img1", text: "", img: "aaaaaaaaaaaaaaaa", imgW: 400, imgH: 300, kind: "image", ocr: "none", src: "mine", day: "2026-12-01", made: NOW - 2 * DAY },
      { id: "img2", text: "Captioned photo keeps its image ref.", img: "bbbbbbbbbbbbbbbb", imgW: 400, imgH: 300, kind: "image", ocr: "done", src: "mine", day: "2026-12-01", made: NOW - DAY },
      { id: "img3", text: "", img: "cccccccccccccccc", imgW: 400, imgH: 300, kind: "image", ocr: "none", src: "mine", day: "2026-12-01", made: NOW },
    ];
    const state: ReviewState = {
      "h:h1": { reps: 1, interval: 1, ease: 2.3, due: NOW - 2 * DAY, last: NOW - 3 * DAY },
    };
    const q = buildReviewQueue(src, thoughts, state, NOW, 5, undefined, [
      { id: "inv", name: "Inversion", discipline: "Math", line: "Avoid stupidity first.", examples: [] },
    ], { includeImages: true, seed: "2026-12-20", interleaveKinds: true });

    expect(q.length).toBe(5);
    // Overdue card always surfaces in the session
    expect(q.some(x => x.id === "h:h1")).toBe(true);
    // Photo budget keeps mixed 5-card session to at most 1 photo when plenty of non-photos exist (note: 4 non-photos + 1 photo = 5)
    const photos = q.filter(x => !!x.img);
    expect(photos.length).toBe(1);
    expect(photos[0].kind).toBe("visual");
    expect(photos[0].thoughtId).toBeTruthy();

    // Captioned photo preserves its img key
    const imgOnly = buildReviewQueue(null, thoughts.filter(x => x.id === "img2"), {}, NOW, 5, undefined, [], { includeImages: true });
    expect(imgOnly[0]).toMatchObject({ id: "t:img2", kind: "visual", img: "bbbbbbbbbbbbbbbb", text: "Captioned photo keeps its image ref." });

    // Date-seeded jitter is deterministic for the same day and varies across different days
    const many: Thought[] = Array.from({ length: 40 }, (_, i) => ({
      id: `n-${i}`, text: `Insight number ${i} worth remembering.`, src: "mine" as const, day: "2026-12-01", made: NOW - i * 1000,
    }));
    const d1a = buildReviewQueue(null, many, {}, NOW, 5, undefined, [], { seed: "2026-12-20" }).map(x => x.id);
    const d1b = buildReviewQueue(null, many, {}, NOW, 5, undefined, [], { seed: "2026-12-20" }).map(x => x.id);
    const d2 = buildReviewQueue(null, many, {}, NOW, 5, undefined, [], { seed: "2026-12-21" }).map(x => x.id);
    expect(d1a).toEqual(d1b);
    expect(d1a).not.toEqual(d2);
  });
});
