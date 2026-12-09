import { describe, it, expect } from "vitest";
import { scheduleReview, buildReviewQueue, nextIntervalDays, DEFAULT_DOMAINS, type ReviewState, recallCue } from "../src/wiser/review";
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
