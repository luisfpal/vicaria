// A PDF with no title inside is named after its file. The update of 1.4 reads every PDF again from its bytes alone,
// so that name was lost: a shelf of scans would have come back as "Untitled PDF", every one.
import "fake-indexeddb/auto";
import { it, expect, vi } from "vitest";
import { importBytes, listBooks, reparseIfStale, readOriginal } from "../src/core/library";
import { trashBook, restoreBook } from "../src/core/shelf";
import { writeBackup, readBackup } from "../src/core/backup";
import { put } from "../src/core/idb";
import { pdfOf } from "./pdf-of";

vi.mock("../src/core/pdf", async original => {
  const m = await original<typeof import("../src/core/pdf")>();
  return { ...m, parsePdf: async (b: Uint8Array, hash: string, at: number, name?: string) => m.parsePdf(b, hash, at, name, await import("pdfjs-dist/legacy/build/pdf.mjs") as never) };
});

it("a PDF named after its file keeps that name through an update, the bin and a backup", async () => {
  const a = await importBytes(pdfOf([[]]), { name: "Lab_notes 1987.pdf" });
  expect(a.title).toBe("Lab notes 1987");
  await put("books", { ...a, v: 0 });
  const fresh = await reparseIfStale((await listBooks())[0]);
  expect(fresh.title).toBe("Lab notes 1987");
  await trashBook(fresh);
  expect((await restoreBook(a.id, importBytes))?.title).toBe("Lab notes 1987");
  const file = await writeBackup(await listBooks(), readOriginal, []), names: (string | undefined)[] = [];
  await readBackup(file, { book: async (_bytes: Uint8Array, name?: string) => { names.push(name); }, ops: async () => 0 });
  expect(names).toEqual(["Lab notes 1987"]);
}, 30000);
