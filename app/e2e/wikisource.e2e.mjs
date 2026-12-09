// A Wikisource book in one tap, on the web build too (its API answers browsers): search Discover, add Marianela, and
// read its first chapter. Wikisource is served from pages saved from the real site (tests/fixtures/ws-*.json);
// Gutenberg and Open Library answer nothing, so only Wikisource can bring the book.
import { readFileSync } from "node:fs";
import { chromium } from "./engine.mjs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const fx = n => readFileSync(new URL(`../tests/fixtures/${n}.json`, import.meta.url), "utf8");
const b = await chromium.launch(); let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } }); const p = await ctx.newPage();
const errors = []; p.on("pageerror", e => errors.push(String(e)));
const parsed = [];
await ctx.route(/gutendex\.com|openlibrary\.org|gutenberg\.org/, r => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ results: [], docs: [] }) }));
await ctx.route(/wikisource\.org\/w\/api\.php/, r => {
  const u = new URL(r.request().url()), q = u.searchParams, cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "api-user-agent" };
  if (r.request().method() === "OPTIONS") return r.fulfill({ status: 200, headers: cors }); // as Wikimedia answers (checked 2026-12-08)
  if (!r.request().headers()["api-user-agent"]?.startsWith("Vicaria")) return r.fulfill({ status: 429, headers: { ...cors, "retry-after": "1" }, body: "say who you are" });
  if (q.get("origin") !== "*") return r.fulfill({ status: 400, body: "no origin" });
  if (q.get("list") === "search") {
    const hits = u.host.startsWith("es.") ? [{ title: "Marianela" }, { title: "Marianela/XXII" }] : [];
    return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ query: { search: hits } }) });
  }
  const page = q.get("page"); parsed.push(page);
  return r.fulfill({ status: 200, headers: cors, contentType: "application/json", body: page === "Marianela" ? fx("ws-marianela") : fx("ws-marianela-i") });
});
await p.goto(BASE + "/discover");
await p.getByLabel("Search books").fill("Marianela"); await p.keyboard.press("Enter");
const card = p.locator(".dcard", { hasText: "Wikisource · es" }).first();
await card.waitFor({ timeout: 10000 }).catch(() => fail("no Wikisource result for Marianela"));
if (await p.locator(".dcard b", { hasText: "Marianela/XXII" }).count()) fail("a chapter was offered as a book");
await card.getByRole("button", { name: "Add" }).click();
await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }).catch(() => fail("the book did not open after Add"));
await p.locator(".prose").getByText("Se puso el sol", { exact: false }).first().waitFor({ timeout: 15000 }).catch(() => fail("the first chapter's text is not on the page"));
if (parsed.length !== 23) fail(`expected the work and its 22 chapters to be fetched, got ${parsed.length}`);
const prose = await p.locator(".prose").innerText().catch(() => "");
if (/multimedia|La Guirnalda/.test(prose)) fail("Wikisource's header box reached the book");
await p.goto(BASE + "/");
if (!await p.locator(".book-card .t", { hasText: "Marianela" }).count()) fail("Marianela is not in the library");
if (!await p.locator(".book-card .a", { hasText: "Benito Pérez Galdós" }).count()) fail("the author is not Benito Pérez Galdós");
if (errors.length) fail(`page errors: ${errors.join("; ")}`);
await b.close();
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log(`wikisource e2e passed (${parsed.length} pages fetched)`);
