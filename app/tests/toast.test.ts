// The messages at the foot of the screen: whoever tidies a library is not walled in by them, and nothing said is lost.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
vi.stubGlobal("location", { search: "", pathname: "/" }); vi.stubGlobal("addEventListener", () => {});
const { books, dismiss, toast, toasts } = await import("../src/ui/state");
const shown = () => toasts.get().map(x => x.text), undo = { action: { label: "Undo", run: () => {} } };
beforeEach(() => { for (const x of toasts.get()) dismiss(x.id); });

describe("messages", () => {
  it("of one kind take each other's place: nine removals in a row lay over the whole library", () => {
    for (let i = 1; i <= 9; i++) toast(`Removed ${i}`, undo);
    expect(shown()).toEqual(["Removed 9"]);
    toast("Copied."); toast("Saved.");
    expect(shown()).toEqual(["Removed 9", "Saved."]); // the way back stays beside plain news
  });
  it("that report on work in progress stay until it ends, and take nobody's place", () => {
    toast("one.txt is not an EPUB or PDF file."); const id = toast("Adding 1 of 3", { sticky: true });
    toast("Copied."); expect(shown()).toEqual(["Adding 1 of 3", "Copied."]);
    toast("Update ready", { sticky: true }); expect(shown()).toEqual(["Adding 1 of 3", "Copied.", "Update ready"]);
    dismiss(id); expect(shown()).toEqual(["Copied.", "Update ready"]);
  });
  it("about several files that cannot be added come as one, a line for each", async () => {
    const { importFiles } = await import("../src/ui/importer");
    vi.spyOn(books, "call").mockRejectedValue(new Error("this file could not be read."));
    await importFiles([new File(["x"], "list.txt"), new File([], "empty.epub"), new File(["x"], "broken.pdf"), new File(["x"], "torn.epub")]);
    expect(shown()).toEqual(["list.txt is not an EPUB or PDF file.\nempty is empty.\nCould not add broken.pdf: this file could not be read.\nCould not add torn.epub: this file could not be read."]);
  });
});
