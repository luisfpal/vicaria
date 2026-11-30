import { describe, it, expect } from "vitest";
import { parseDistilled, distillMessages } from "../src/ai/ask";

describe("distill lasting lesson", () => {
  it("parses structured JSON including markdown-fenced JSON", () => {
    const raw = '```json\n{"title":"Control judgment first","lesson":"External events only harm you through the judgment you attach to them. Pause before reacting.","summary":"Harm comes from judgment, not the event."}\n```';
    const d = parseDistilled(raw, "Meditations");
    expect(d.title).toBe("Control judgment first");
    expect(d.lesson).toContain("External events only harm you");
    expect(d.summary).toBe("Harm comes from judgment, not the event.");
  });

  it("falls back cleanly when a model replies in plain prose", () => {
    const d = parseDistilled("Focus on what you control. Ignore the noise.", "Meditations");
    expect(d.title).toBe("Meditations");
    expect(d.lesson).toBe("Focus on what you control. Ignore the noise.");
    expect(d.summary).toBe("Focus on what you control");
  });

  it("builds distill messages including highlighted quote and recent turns", () => {
    const msgs = distillMessages(
      { id: "b1", title: "Meditations", author: "Marcus Aurelius" },
      [
        { role: "user", text: "What did he mean here?", at: 1 },
        { role: "assistant", text: "He means opinion creates injury.", at: 2 },
      ],
      "Remove the judgment and the harm is removed.",
    );
    expect(msgs.length).toBe(2);
    expect(String(msgs[1].content)).toContain("Remove the judgment");
    expect(String(msgs[1].content)).toContain("opinion creates injury");
  });
});
