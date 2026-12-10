// Sign in with ChatGPT, the app side (src/ai/chatgpt.ts): the Responses API request shape and OpenAI's plan errors
import { describe, it, expect } from "vitest";
import { responsesInput, toAiError } from "../src/ai/chatgpt";

describe("ChatGPT plan", () => {
  it("sends instructions apart and the conversation as typed items, pictures included", () => {
    const r = responsesInput([
      { role: "system", content: "Be brief." },
      { role: "system", content: "Quote the book." },
      { role: "user", content: [{ type: "text", text: "What is this?" }, { type: "image", mime: "image/png", data: "AAA" }] },
      { role: "assistant", content: "A whale." },
      { role: "user", content: "Why?" },
    ]);
    expect(r.instructions).toBe("Be brief.\n\nQuote the book.");
    expect(r.input).toEqual([
      { role: "user", content: [{ type: "input_text", text: "What is this?" }, { type: "input_image", image_url: "data:image/png;base64,AAA" }] },
      { role: "assistant", content: [{ type: "output_text", text: "A whale." }] },
      { role: "user", content: [{ type: "input_text", text: "Why?" }] },
    ]);
    // explicit system items are refused by plan requests
    expect(JSON.stringify(r.input)).not.toContain('"system"');
  });
  it("names each plan error in words a reader can act on", () => {
    expect(toAiError("chatgpt:limit").kind).toBe("quota");
    expect(toAiError("chatgpt:signin").kind).toBe("key");
    expect(toAiError("chatgpt:eligible").message).toMatch(/Plus, Pro/);
    expect(toAiError("chatgpt:denied").kind).toBe("cancelled");
    expect(toAiError("chatgpt:http:400:Bad model").message).toBe("ChatGPT returned an error: Bad model.");
    expect(toAiError("chatgpt:network:dns").kind).toBe("network");
  });
});
