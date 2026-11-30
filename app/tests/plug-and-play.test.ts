import { describe, it, expect, beforeEach } from "vitest";
import { detectRouteFromKey, activeRoute, setLocalEnabled, setKey } from "../src/ai/providers";

const mem = new Map<string, string>();
(globalThis as unknown as { localStorage: Storage }).localStorage = {
  get length() { return mem.size; },
  clear() { mem.clear(); },
  getItem(k: string) { return mem.has(k) ? mem.get(k)! : null; },
  key(i: number) { return [...mem.keys()][i] ?? null; },
  removeItem(k: string) { mem.delete(k); },
  setItem(k: string, v: string) { mem.set(k, v); },
};

describe("plug-and-play AI detection", () => {
  beforeEach(() => mem.clear());

  it("identifies provider cleanly from API key prefix", () => {
    expect(detectRouteFromKey("sk-or-v1-testfakekey")).toBe("openrouter");
    expect(detectRouteFromKey("sk-ant-api03-testfakekey")).toBe("anthropic");
    expect(detectRouteFromKey("AIzaSyFakeTestKey123")).toBe("gemini");
    expect(detectRouteFromKey("xai-testfakekey")).toBe("xai");
    expect(detectRouteFromKey("sk-proj-testfakekey")).toBe("openai");
    expect(detectRouteFromKey("custom-token")).toBeNull();
  });

  it("activates a local desktop CLI route with zero API key", () => {
    expect(activeRoute()).toBeNull();
    setLocalEnabled("local-claude");
    const a = activeRoute();
    expect(a?.route.id).toBe("local-claude");
    expect(a?.route.kind).toBe("cli");
    expect(a?.key).toBe("local");

    setLocalEnabled("");
    expect(activeRoute()).toBeNull();
    setKey("deepseek", "fake-key");
    expect(activeRoute()?.route.id).toBe("deepseek");
  });
});
