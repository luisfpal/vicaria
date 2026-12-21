import { describe, expect, it } from "vitest";
import { externalHref } from "../src/ui/external-links";

describe("links to other sites", () => {
  const a = (href: string) => ({ getAttribute: () => href }) as unknown as HTMLAnchorElement;
  it("are recognised so they open outside the app, while the app's own links stay inside", () => {
    expect(externalHref(a("https://ouros.energy/"), "http://tauri.localhost")).toBe("https://ouros.energy/");
    expect(externalHref(a("http://tauri.localhost/book/1"), "http://tauri.localhost")).toBeNull();
    expect(externalHref(a("#note-3"), "http://tauri.localhost")).toBeNull();
    expect(externalHref(a("mailto:x@y.z"), "http://tauri.localhost")).toBeNull();
  });
});
