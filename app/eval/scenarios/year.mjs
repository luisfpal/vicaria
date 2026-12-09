// A year of use, compressed: a fresh library grows 3 -> 30 -> 150 -> 400 books, with highlights that keep adding
// tags (up to about 120 distinct ones) the way a heavy reader's do. At each stage: library, search, Ideas (list and
// graph), Places and Wiser on a phone; load times, words, page height, screenshots. Synthetic books (no text) are
// written straight to storage, as e2e/synth-library.mjs does, so only the size of the library is under test.
const STAGES = [3, 30, 150, 400];
const rows = [];
async function grow(page, from, to) {
  await page.evaluate(([from, to]) => new Promise((ok, bad) => {
    const words = "river night garden letters winter stone empire silent house glass ocean memory light iron road".split(" ");
    const names = "Austen Tolstoy Woolf Borges Seneca Homer Dickens Eliot Melville Cervantes Kafka Rilke Plato Kant Hume Sappho Ovid Dante Montaigne Franklin".split(" ");
    const vocab = "stoicism grief love war memory travel science faith politics craft childhood exile time death habit money power fear anger friendship attention work leisure solitude courage justice virtue pride luck nature cities empire language truth beauty desire duty family marriage education wealth poverty religion art music history progress technology medicine madness ambition envy loyalty betrayal revenge forgiveness hope despair joy boredom curiosity silence speech writing reading memory2 dreams sleep food body sport health aging youth risk strategy leadership teams startups markets negotiation persuasion decisions uncertainty probability systems feedback incentives evolution genes cells brain consciousness ethics law rights freedom slavery revolution democracy tyranny war2 peace diplomacy trade colonies migration home exile2 identity class gender race honour shame grace mercy".split(" ");
    const r = indexedDB.open("vicaria"); r.onerror = () => bad(r.error);
    r.onsuccess = () => {
      const t = r.result.transaction(["books", "ops"], "readwrite"), bs = t.objectStore("books"), os = t.objectStore("ops"), now = Date.now();
      let k = from * 100;
      const op = (kind, v, book, when) => os.put({ id: "yr." + (++k), dev: "yr", t: when, c: 0, k: kind, v, bk: book });
      for (let i = from; i < to; i++) {
        const id = "6a" + String(i).padStart(14, "0"), when = now - (to - i) * 86400e3 / 1.2; // about one book every day
        bs.put({ id, sha256: id, title: `The ${words[i % 15]} of ${words[(i * 7) % 15]} ${i}`, author: `${names[i % 20]} ${Math.floor(i / 20) + 1}`, lang: "en", cover: null, addedAt: when, start: 0, dir: "ltr", vertical: false, fixedLayout: false, v: 1, words: 60000, sections: 1, storage: "idb", size: 1000 });
        const marks = 2 + (i % 6), reach = Math.min(vocab.length, 12 + Math.floor(i / 3.5)); // the vocabulary grows with the library
        for (let m = 0; m < marks; m++) {
          const mid = `ym${i}_${m}`;
          op("mark", { id: mid, book: id, set: { at: { section: 0, block: m, offset: 0, exact: "a passage the reader kept", prefix: "", suffix: "" }, color: ["yellow", "green", "blue", "pink"][m % 4], made: when }, ...(m % 3 === 0 ? { note: "Why this matters to me.", base: null } : {}) }, id, when);
          op("mark", { id: mid, book: id, tag: vocab[(i * 5 + m * 11) % reach] }, id, when + 1);
          if (m % 4 === 1) op("mark", { id: mid, book: id, set: { loved: true } }, id, when + 2);
        }
      }
      t.oncomplete = ok; t.onerror = () => bad(t.error);
    };
  }), [from, to]);
}
export default async ({ page, base, shot, words, note }) => {
  await page.goto(base + "/"); await page.waitForTimeout(1500);
  let have = 0;
  for (const n of STAGES) {
    await grow(page, have, n); have = n;
    const row = { books: n };
    for (const [name, path] of [["library", "/"], ["ideas", "/ideas"], ["places", "/places"], ["wiser", "/wiser"]]) {
      const t0 = Date.now(); await page.goto(base + path);
      await page.waitForFunction(() => (document.querySelector("main")?.innerText.length || 0) > 40, null, { timeout: 30000 }).catch(() => {});
      row[name + "Ms"] = Date.now() - t0; await page.waitForTimeout(900);
      row[name + "Words"] = await words(); row[name + "Px"] = await page.evaluate(() => document.documentElement.scrollHeight);
      await shot(`${n}-${name}`);
    }
    await page.goto(base + "/"); await page.waitForTimeout(800);
    const box = page.getByPlaceholder(/Search/).first();
    if (await box.count()) { const s0 = Date.now(); await box.fill("Seneca 3"); await page.waitForTimeout(50); row.searchMs = Date.now() - s0; row.searchHits = await page.locator("a.book-card").count(); }
    else row.search = "no search box";
    await page.goto(base + "/ideas"); await page.waitForTimeout(800);
    const g0 = Date.now(); await page.getByRole("tab", { name: "Graph" }).click(); await page.locator(".graphbox canvas").first().waitFor({ timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(1500); row.graphMs = Date.now() - g0; await shot(`${n}-graph`);
    row.heapMB = Math.round(await page.evaluate(() => performance.memory?.usedJSHeapSize / 1e6 || 0));
    rows.push(row); console.log(JSON.stringify(row));
  }
  note("year", rows);
};
