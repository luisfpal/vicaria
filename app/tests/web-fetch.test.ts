import { afterEach, describe, expect, it, vi } from "vitest";
import { READER, webFetchText } from "../src/core/web-fetch";

afterEach(() => vi.unstubAllGlobals());

describe("webFetchText", () => {
  it("reads a site that allows it directly", async () => {
    const f = vi.fn(async () => new Response("<p>direct</p>"));
    vi.stubGlobal("fetch", f);
    expect(await webFetchText("https://collabfund.com/blog/")).toBe("<p>direct</p>");
    expect(f).toHaveBeenCalledTimes(1);
  });
  it("reads a site that refuses a web page through the reader, asking for its HTML", async () => {
    const f = vi.fn(async (u: string, init?: RequestInit) => {
      if (!u.startsWith(READER)) throw new TypeError("Load failed");
      expect(new Headers(init?.headers).get("X-Return-Format")).toBe("html");
      return new Response("<p>via reader</p>");
    });
    vi.stubGlobal("fetch", f);
    expect(await webFetchText("https://paulgraham.com/greatwork.html")).toBe("<p>via reader</p>");
    expect(f.mock.calls[1][0]).toBe(READER + "https://paulgraham.com/greatwork.html");
  });
  it("does not retry a page that answered with an error", async () => {
    const f = vi.fn(async () => new Response("gone", { status: 404 }));
    vi.stubGlobal("fetch", f);
    await expect(webFetchText("https://example.com/x")).rejects.toThrow("HTTP 404");
    expect(f).toHaveBeenCalledTimes(1);
  });
});
