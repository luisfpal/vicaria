// End to end: read a book aloud. Listening starts at once with the device voice (a stand-in that records what it is
// asked to say), highlights the sentence and keeps it on screen; the clearer voice downloads in the background,
// survives a reload in the middle of the download (resumes from where it stopped), then takes over and keeps working
// offline. At the end of a section reading carries on into the next; leaving the book it reads on, and the bar brings it back. Lock screen controls are set. Desktop and phone.
// The Studio voice's files are served from VIC_STUDIO (default: where the Mac app keeps them) through a local route.
// Usage: node e2e/listen.e2e.mjs [baseUrl] [shotsDir]
import { chromium, option } from "./engine.mjs";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const SHOTS = process.argv[3] || ""; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const MODELS = process.env.VIC_STUDIO || `${process.env.HOME}/Library/Application Support/io.github.luisfpal.vicaria/models/supertonic3`;
const failures = [];
const fail = m => { console.error("FAIL " + m); failures.push(m); process.exitCode = 1; };
process.on("exit", () => { if (failures.length) console.error(`failures (${failures.length}): ${failures.join(" || ")}`); });
if (!existsSync(`${MODELS}/vector_estimator.onnx`)) { console.error(`no model files in ${MODELS}`); process.exit(1); }

// model files, with Range requests; the first response for the voice is cut at 30%, as a dropped connection would.
// The largest file takes 4 s, so the download is long enough to be seen and interrupted (locally it took 1 s).
const ranges = []; let cut = true, slow = true, run = 0;
async function serveModel(route) {
  const name = decodeURIComponent(route.request().url().split("/").pop()), file = `${MODELS}/${name}`;
  const mine = run;
  if (slow && name === "vector_estimator.onnx") await new Promise(r => setTimeout(r, 4000));
  if (mine !== run) return route.abort().catch(() => {}); // asked by the window before this one: it must not use up this one's cut
  if (!existsSync(file)) return route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
  const all = readFileSync(file), m = /bytes=(\d+)-/.exec(route.request().headers().range || ""), from = m ? +m[1] : 0;
  ranges.push(`${name}:${from}`);
  const headers = { "access-control-allow-origin": "*", "content-type": "application/octet-stream" };
  if (cut && name.endsWith(".onnx")) { cut = false; return route.fulfill({ status: 200, headers: { ...headers, "content-length": String(all.length) }, body: all.subarray(0, Math.floor(all.length * 0.3)) }); }
  return route.fulfill({ status: m ? 206 : 200, headers: { ...headers, ...(m ? { "content-range": `bytes ${from}-${all.length - 1}/${all.length}` } : {}) }, body: all.subarray(from) });
}

// the device voice: speaks each sentence for a moment and records it
const fakeSpeech = () => {
  window.__said = [];
  const voices = [{ name: "Daniel", lang: "en-GB", localService: true, default: true }, { name: "Samantha (Enhanced)", lang: "en-US", localService: true }];
  let cur = null, timer = 0;
  const s = {
    getVoices: () => voices, speaking: false, pending: false, paused: false,
    speak(u) { if (!u.text) return; /* the empty sentence that lets Safari speak (core/wake.ts) */ cur = u; window.__said.push({ text: u.text, voice: u.voice?.name, rate: u.rate }); setTimeout(() => u.onstart?.({}), 10); timer = setTimeout(() => { cur = null; u.onend?.({}); }, 120); },
    cancel() { clearTimeout(timer); const u = cur; cur = null; u?.onerror?.({ error: "interrupted" }); }, pause() {}, resume() {},
    addEventListener() {}, removeEventListener() {},
  };
  Object.defineProperty(window, "speechSynthesis", { value: s, configurable: true });
  window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.rate = 1; } };
};

// Fresh installs start with no books (since 1.2.4): the test imports the bundled classic as a reader would.
const importClassic = async p => { await p.goto(BASE + "/"); await p.locator('.lib-tools input[type="file"]').setInputFiles("public/classics/meditations.epub"); await p.waitForURL(/\/book\/[0-9a-f]{16}/, { timeout: 30000 }); const id = p.url().match(/\/book\/([0-9a-f]{16})/)[1]; await p.goto(BASE + "/"); await p.waitForSelector(".library"); return id; };
const b = await chromium.launch({ args: ["--autoplay-policy=no-user-gesture-required"] });
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: label === "phone" ? 3 : 1, hasTouch: label === "phone" });
  await ctx.addInitScript(fakeSpeech);
  await ctx.route(/huggingface\.co/, serveModel); cut = true; ranges.length = 0; run++;
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  const fetched = []; p.on("request", r => fetched.push(r.url()));
  const id = await importClassic(p);
  await p.goto(`${BASE}/book/${id}?s=3&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  if (fetched.some(u => /voice\.worker|ort-wasm|huggingface/.test(u))) fail(`${label}: voice code or models fetched before Listen`);

  // Listen with a word still selected, as a long press leaves it: its tools go, or on a phone they hide the player and its pause
  const pick = () => p.evaluate(() => { const b = [...document.querySelectorAll(".prose [data-b]")].find(x => { const r = x.getBoundingClientRect(); return r.top > 90 && r.top < innerHeight / 2 && x.textContent.length > 20; }), w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); let n = w.nextNode(); while (n.data.trim().length < 6) n = w.nextNode(); getSelection().setBaseAndExtent(n, 0, n, 5); document.dispatchEvent(new Event("selectionchange")); });
  await pick(); await p.locator(".seltools").waitFor();

  // first listen: device voice at once, best voice for the book's language, sentence highlighted
  const t0 = Date.now();
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  await p.locator(".player.full").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: no player`));
  await p.waitForFunction(() => window.__said.length > 0, null, { timeout: 5000 }).catch(() => fail(`${label}: nothing was read`));
  if (await p.locator(".seltools").count() || await p.locator(".player").evaluate(e => getComputedStyle(e).visibility) !== "visible") fail(`${label}: the tools of a selection hide the player that Listen opened`);
  const firstMs = Date.now() - t0;
  const said = await p.evaluate(() => window.__said.slice(0, 3));
  const topText = await p.evaluate(() => { for (const x of document.querySelectorAll(".prose [data-b]")) if (x.getBoundingClientRect().bottom > 80 && x.textContent.trim()) return x.textContent.replace(/\s+/g, " ").trim().slice(0, 30); });
  if (!said[0] || !topText?.startsWith(said[0].text.trim().slice(0, 12))) fail(`${label}: reading did not start where the reader is ("${said[0]?.text.slice(0, 40)}" vs "${topText}")`);
  // the book is British English: a high quality US voice beats the plain British default
  if (said[0]?.voice !== "Samantha (Enhanced)") fail(`${label}: not the best device voice (${said[0]?.voice})`);
  const [hl, saidNow] = await p.evaluate(() => [CSS.highlights?.has("vic-speaking") && [...CSS.highlights.get("vic-speaking")][0].toString().replace(/\s+/g, " "), window.__said]);
  if (!hl || !saidNow.slice(-2).some(s => s.text.trim().startsWith(hl.trim().slice(0, 15)))) fail(`${label}: the sentence read is not highlighted (${String(hl).slice(0, 40)})`);
  const status = () => p.evaluate(() => { const b = document.querySelector(".player"); return `${b?.dataset.voice ?? "no bar"}: ${b?.querySelector(".pl-note")?.textContent ?? "(no message)"}`; });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/listen_${label}_device.png` });

  // controls: pause stops the voice, play goes on from the same sentence, speed changes the rate
  await p.getByRole("button", { name: "Pause", exact: true }).click(); const n0 = await p.evaluate(() => window.__said.length);
  await p.waitForTimeout(500); if (await p.evaluate(() => window.__said.length) !== n0) fail(`${label}: pause did not stop reading`);
  // a word looked up while a voice is on: the card and the player stand apart, neither peeks out from under the other
  await pick();
  await p.locator(".seltools button", { hasText: "Look up" }).click(); const card = p.locator(".lookup-sheet"); await card.waitFor({ timeout: 5000 }); await p.waitForTimeout(200);
  const lap = await p.evaluate(() => { const a = document.querySelector(".lookup-sheet").getBoundingClientRect(), b = document.querySelector(".player").getBoundingClientRect(); return Math.round(Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)); });
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/listen_${label}_lookup.png` });
  if (lap > 0) fail(`${label}: the look-up covers ${lap} px of the player`); await card.getByRole("button", { name: "Close" }).click(); await p.waitForTimeout(300);
  // on a phone the tools of a selection and a highlight's card stand where the player is: it steps aside, and comes back
  const seen = what => p.evaluate(w => { const a = document.querySelector(w).getBoundingClientRect(), e = document.querySelector(".player"), b = e.getBoundingClientRect(); return getComputedStyle(e).visibility === "visible" ? Math.round(Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)) : 0; }, what);
  await pick(); await p.locator(".seltools").waitFor(); if (label === "phone" && await seen(".seltools") > 0) fail(`${label}: the tools of a selection lie over the player`);
  await p.locator(".seltools button", { hasText: "Note" }).click(); await p.locator(".popover.sheet").waitFor(); await p.evaluate(() => document.activeElement.blur()); await p.waitForTimeout(150);
  if (label === "phone" && await seen(".popover.sheet") > 0) fail(`${label}: a card lies over the player`);
  // Cancel with the field still focused, as on an iPhone, where a tapped button takes no focus: the field is gone, so is the typing
  await p.evaluate(() => { document.querySelector(".popover.sheet textarea").focus(); [...document.querySelectorAll(".popover.sheet button")].find(b => b.textContent === "Cancel").click(); }); await p.waitForTimeout(800);
  if (await p.evaluate(() => getComputedStyle(document.querySelector(".player")).visibility) !== "visible") fail(`${label}: the player did not come back`);
  // any speed: the line turns into a ruler, and back and forward into minus and plus
  await p.getByRole("button", { name: /^Speed / }).click();
  for (let k = 0; k < 7; k++) await p.getByRole("button", { name: "Faster", exact: true }).click();
  await p.keyboard.press("Escape");
  await p.getByRole("button", { name: "Play", exact: true }).click();
  await p.waitForTimeout(400);
  await p.waitForFunction(n => window.__said.length > n, n0, { timeout: 3000 }).catch(() => fail(`${label}: play did not go on`));
  const resumed = await p.evaluate(() => window.__said.at(-1));
  if (Math.abs((resumed?.rate ?? 0) - 1.35) > 0.001) fail(`${label}: speed not applied (${resumed?.rate})`);

  // leaving the book keeps reading aloud, as an audiobook app does: into the library and back by the bar
  const bookUrl = p.url().split("?")[0];
  await p.locator(`a.icon[href$="/"]`).first().click();
  await p.waitForSelector(".library");
  const nAway = await p.evaluate(() => window.__said.length);
  await p.waitForFunction(n => window.__said.length > n + 2, nAway, { timeout: 5000 }).catch(() => fail(`${label}: reading aloud stopped when the reader left the book`));
  const nb = p.locator(".player.mini");
  await nb.waitFor({ timeout: 3000 }).catch(() => fail(`${label}: no player in the library while reading aloud`));
  if (!/Meditations/i.test(await nb.locator(".pl-title").textContent().catch(() => ""))) fail(`${label}: the player does not name the book`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/listen_${label}_away.png` });
  await nb.locator(".pl-what").click();
  await p.waitForURL(u => String(u).startsWith(bookUrl), { timeout: 5000 }).catch(() => fail(`${label}: the bar did not bring the reader back`));
  await p.locator(".player.full").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: back in the book, the player is gone`));
  // the page takes the voice over: the sentence being heard is highlighted on it, and reading goes on
  await p.waitForFunction(() => { const h = [...(CSS.highlights?.get("vic-speaking") || [])][0]?.toString().replace(/\s+/g, " ").trim().slice(0, 15); return h && window.__said.slice(-2).some(s => s.text.replace(/\s+/g, " ").trim().startsWith(h)); }, null, { timeout: 3000 })
    .catch(() => fail(`${label}: back in the book, the sentence read is not the one highlighted`));
  const nBack = await p.evaluate(() => window.__said.length);
  await p.waitForFunction(n => window.__said.length > n, nBack, { timeout: 3000 }).catch(() => fail(`${label}: back in the book, reading aloud did not go on`));
  const ms = await p.evaluate(() => navigator.mediaSession.metadata && { title: navigator.mediaSession.metadata.title, under: navigator.mediaSession.metadata.artist });
  if (!ms || !/Meditations/i.test(ms.title) || !ms.under) fail(`${label}: lock screen controls not set (${JSON.stringify(ms)})`);

  // the clearer voice downloads by itself after the first listen. The connection drops at 30%: the download goes on
  // from there (a range request), not from zero. A reload while it downloads resumes it too.
  await p.waitForFunction(() => /downloading/.test(document.querySelector(".pl-note")?.textContent || ""), null, { timeout: 20000 }).catch(async () => fail(`${label}: the voice download did not start (${await status()})`));
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/listen_${label}_downloading.png` });
  const pct = Number((/(\d+)%/.exec(await status()) || [])[1] ?? 100);
  const before = ranges.length;
  await p.reload(); await p.locator(".prose [data-b]").first().waitFor();
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  for (let k = 0; k < 100 && ranges.length === before; k++) await p.waitForTimeout(100); // it goes on a moment after the press
  // wait for the download to finish (the bar says which voice reads)
  const tDl = Date.now();
  await p.waitForFunction(() => { const s = document.querySelector(".pl-note")?.textContent || ""; return !/downloading|waits|Clearer/.test(s); }, null, { timeout: 120000 }).catch(async () => fail(`${label}: the voice did not finish downloading (${await status()})`));
  if (/\.onnx:0$/.test(ranges[before - 1])) ranges.splice(before - 1, 1); // just begun when the page was reloaded: under 4 MB of it, nothing is kept yet
  const onnx = ranges.filter(r => r.includes(".onnx:")), whole = onnx.filter(r => r.endsWith(":0"));
  if (whole.length === onnx.length || new Set(whole).size < whole.length) fail(`${label}: the voice was downloaded again from the start (${ranges.join(" ")}; reloaded after ${before} at ${pct}%)`);
  const afterReload = ranges.slice(before).filter(r => r.includes(".onnx:"));
  console.log(`${label}: voice file requests ${onnx.map(r => r.split(":")[1]).join(", ")} (bytes from); reloaded at ${pct}%, ${afterReload.length ? `resumed at ${afterReload[0].split(":")[1]}` : "voice file already complete"}`);
  ranges.length = 0;
  // the neural voice takes over at a following sentence
  await p.waitForFunction(() => document.querySelector(".player")?.dataset.voice === "vicaria" && !document.querySelector(".pl-note"), null, { timeout: 30000 }).catch(async () => fail(`${label}: the neural voice did not take over (${await status()})`));
  const hl1 = await p.evaluate(() => [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString());
  // a sentence of 180 characters took 26 to 29 s in WebKit on a Ryzen 5700U with other work running: its sound, and making the next one
  await p.waitForFunction(h => { const x = [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString(); return x && x !== h; }, hl1, { timeout: 60000 }).catch(() => fail(`${label}: the neural voice does not move through the text`));
  // "Save that" highlights the sentence just heard: a colour mark whose text is a sentence the voice read
  const heard = await p.evaluate(() => [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString() || "");
  await option(p, "Highlight the sentence you just heard");
  await p.locator(".toast", { hasText: "Saved the sentence you just heard" }).waitFor({ timeout: 4000 }).catch(() => fail(`${label}: Save that gave no confirmation`));
  const saved = await p.evaluate(() => new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const q = r.result.transaction("ops").objectStore("ops").getAll(); q.onsuccess = () => { ok(q.result.filter(o => o.v?.set?.color && o.v?.set?.at?.exact).map(o => o.v.set.at.exact)); r.result.close(); }; }; }));
  if (!saved.length) fail(`${label}: Save that wrote no highlight`);
  else if (heard && !saved.some(x => heard.includes(x.slice(0, 30)) || x.includes(heard.slice(0, 30)))) console.log(`${label}: saved "${saved.at(-1).slice(0, 60)}" while reading "${heard.slice(0, 60)}" (the sentence before, as designed when it had just begun)`);
  console.log(`${label}: first sound after ${firstMs} ms with the device voice; the clearer voice ready ${Math.round((Date.now() - tDl) / 1000)} s after the reload`);
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/listen_${label}_neural.png` });

  // offline: reload with no network, the neural voice still reads
  await option(p, "Stop reading aloud");
  if (!process.env.VIC_NOSW) await ctx.setOffline(true); // with the service worker off (WebKit here) nothing could serve the page
  await p.reload(); await p.locator(".prose [data-b]").first().waitFor({ timeout: 15000 });
  // a cold voice takes a moment to write its first sentence: the play button turns until the voice is heard (it used to
  // show a pause button and about 3 s of nothing)
  await p.evaluate(() => { window.__states = []; new MutationObserver(() => { const b = document.querySelector(".player"); if (!b) return; const s = b.querySelector(".pl-play")?.getAttribute("aria-busy") === "true" ? "waiting" : `${b.dataset.voice}${b.classList.contains("playing") ? "" : ", paused"}`; if (s !== window.__states.at(-1)) window.__states.push(s); }).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true }); });
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  await p.waitForFunction(() => { const s = window.__states, k = s.indexOf("waiting"); return k >= 0 && s.slice(k + 1).includes("vicaria"); }, null, { timeout: 30000 })
    .catch(async () => fail(`${label}: offline, the cold voice did not show that it was coming and then read (${(await p.evaluate(() => window.__states)).join(" > ")}; now ${await status()})`));
  await option(p, "Stop reading aloud");
  await ctx.setOffline(false);

  // end of a section: starting at its last block, reading carries on into the next section (device voice)
  await p.evaluate(async () => { const r = await navigator.storage.getDirectory(); await r.removeEntry("models", { recursive: true }).catch(() => {}); localStorage.removeItem("vicaria.models.wanted"); });
  await p.goto(`${BASE}/book/${id}?s=3&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  const last = await p.evaluate(() => { const bs = [...document.querySelectorAll(".prose [data-b]")].filter(x => x.textContent.trim()); const l = bs.at(-1); const pad = document.createElement("div"); pad.style.height = "200vh"; document.body.append(pad); /* a short section (fonts differ by machine) must still be scrollable to its last block */ l.scrollIntoView({ block: "start" }); scrollBy(0, -60); return +l.dataset.b; });
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  await p.waitForURL(/[?&]s=4/, { timeout: 30000 }).catch(() => fail(`${label}: reading did not carry on into the next section`));
  await p.waitForFunction(() => window.__said.length > 2, null, { timeout: 5000 }).catch(() => {});
  const lastSaid = await p.evaluate(() => window.__said.at(-1)?.text.trim().slice(0, 25)); const secText = await p.evaluate(() => document.querySelector(".prose").textContent.replace(/\s+/g, " "));
  if (!lastSaid || !secText.includes(lastSaid.replace(/\s+/g, " "))) fail(`${label}: after the section ended, the next section is not what is read ("${lastSaid}")`);
  await option(p, "Stop reading aloud");
  void last;

  // the same, away from the book: the chapter ends while the reader is in the library, the next one is read on, the
  // place follows the voice, and the bar opens the book where the voice is
  const sec4 = secText;
  await p.goto(`${BASE}/book/${id}?s=3&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  await p.evaluate(() => { const bs = [...document.querySelectorAll(".prose [data-b]")].filter(x => x.textContent.trim()); const pad = document.createElement("div"); pad.style.height = "200vh"; document.body.append(pad); bs.at(-1).scrollIntoView({ block: "start" }); scrollBy(0, -60); });
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  await p.waitForFunction(() => window.__said.length > 0, null, { timeout: 5000 }).catch(() => {});
  await p.locator(`a.icon[href$="/"]`).first().click(); await p.waitForSelector(".library");
  await p.waitForFunction(t => window.__said.slice(-3).some(s => s.text.trim().length > 20 && t.includes(s.text.replace(/\s+/g, " ").trim().slice(0, 25))), sec4, { timeout: 30000 })
    .catch(async () => fail(`${label}: away from the book, the next chapter was not read on ("${await p.evaluate(() => window.__said.at(-1)?.text.slice(0, 40))}")`));
  const posAway = await p.evaluate(i => JSON.parse(localStorage.getItem("vic:pos:" + i) || "null"), id);
  // up to 1.3.1 the place went on and the bar did not: an essay heard to its end said 21%
  const [barAway, should] = await p.evaluate(async i => { const h = await new Promise(ok => { const r = indexedDB.open("vicaria"); r.onsuccess = () => { const g = r.result.transaction("heads").objectStore("heads").get(i); g.onsuccess = () => ok(g.result); }; }), at = JSON.parse(localStorage.getItem("vic:pos:" + i)), n = h.sectionInfo.map(s => s.blocks); return [JSON.parse(localStorage.getItem("vic:progress"))[i], (n.slice(0, at.section).reduce((a, b) => a + b, 0) + at.block) / n.reduce((a, b) => a + b, 0)]; }, id);
  if (!(Math.abs(barAway - should) < 0.01)) fail(`${label}: away, the bar stayed behind the voice (${barAway}, not ${should})`);
  if (posAway?.section !== 4) fail(`${label}: away, the place did not follow the voice into the next chapter (${JSON.stringify(posAway)})`);
  await p.locator(".player.mini .pl-what").click();
  await p.waitForURL(/[?&]s=4/, { timeout: 5000 }).catch(() => fail(`${label}: the bar did not open the book at the chapter being read`));
  await p.locator(".player.full").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: back in the book after a chapter change, the player is gone`));
  await option(p, "Stop reading aloud").catch(() => {});
  if (errors.length) fail(`${label}: page errors: ${errors.join(" | ").slice(0, 300)}`);
  await ctx.close();
}
// The Studio voice arrives while the device voice reads (at a real pace, 65 ms a character): the device voice ends its
// sentence and the Studio voice goes on from the next, with no pause. Cutting in mid-sentence went silent for 2.4 s
// with threads and 4.8 s without, while the first sentence was written.
{
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addInitScript(() => {
    const voices = [{ name: "Samantha (Enhanced)", lang: "en-US", localService: true, default: true }];
    let cur = null, timer = 0;
    const s = { getVoices: () => voices, speaking: false, pending: false, paused: false,
      speak(u) { if (!u.text) return; /* the empty sentence that lets Safari speak (core/wake.ts) */ cur = u; setTimeout(() => u.onstart?.({}), 10); timer = setTimeout(() => { cur = null; u.onend?.({}); }, 65 * u.text.length); },
      cancel() { clearTimeout(timer); const u = cur; cur = null; u?.onerror?.({ error: "interrupted" }); }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, "speechSynthesis", { value: s, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; this.rate = 1; } };
  });
  await ctx.route(/huggingface\.co/, serveModel); cut = false; slow = false;
  const p = await ctx.newPage(); const errors = []; p.on("pageerror", e => errors.push(String(e)));
  const id = await importClassic(p);
  await p.goto(`${BASE}/book/${id}?s=3&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  await p.evaluate(() => { window.__statuses = []; new MutationObserver(() => { const b = document.querySelector(".player"); const s = `${b?.dataset.voice}: ${b?.querySelector(".pl-note")?.textContent ?? ""}`; if (s !== window.__statuses.at(-1)) window.__statuses.push(s); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); });
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  await p.waitForFunction(() => document.querySelector(".player")?.dataset.voice === "vicaria", null, { timeout: 60000 }).catch(() => fail("takeover: the Studio voice never took over"));
  await p.waitForTimeout(15000);
  const st = await p.evaluate(() => window.__statuses);
  const from = st.findIndex(x => x.startsWith("vicaria"));
  if (st.slice(from).some(x => /Preparing/.test(x))) fail(`takeover: reading paused for the Studio voice (${st.join(" > ")})`);
  else console.log("takeover: the Studio voice went on from the next sentence with no pause");
  if (errors.length) fail(`takeover: page errors: ${errors.join(" | ").slice(0, 300)}`);
  await ctx.close(); slow = true;
}
// a device with no speech engine at all (Android's WebView has no speechSynthesis): one tap on Listen fetches the
// clearer voice, and reading starts by itself once it is on the device, from the sentence the reader is at
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true });
  await ctx.addInitScript(() => { delete window.speechSynthesis; delete window.SpeechSynthesisUtterance; const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { window.__voice = this; return play.call(this); }; });
  await ctx.route(/huggingface\.co/, serveModel); cut = false;
  const p = await ctx.newPage(); const errors = []; p.on("pageerror", e => errors.push(String(e)));
  const id = await importClassic(p);
  await p.goto(`${BASE}/book/${id}?s=3&b=0`); await p.locator(".prose [data-b]").first().waitFor();
  if (await p.evaluate(() => "speechSynthesis" in window)) fail("no-engine: the stand-in still has speechSynthesis");
  await p.getByRole("button", { name: "Listen", exact: true }).click();
  const st = () => p.evaluate(() => { const b = document.querySelector(".player"); return `${b?.dataset.voice ?? "no bar"}: ${b?.querySelector(".pl-note")?.textContent ?? "(no message)"}`; });
  await p.waitForFunction(() => document.querySelector(".player")?.dataset.voice === "vicaria" && !document.querySelector(".pl-note") && document.querySelector(".pl-play")?.getAttribute("aria-label") === "Pause", null, { timeout: 120000 }).catch(async () => fail(`no-engine: reading did not start by itself with the clearer voice (${await st()})`));
  const h0 = await p.evaluate(() => [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString());
  await p.waitForFunction(h => { const x = [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString(); return x && x !== h; }, h0, { timeout: 25000 }).catch(() => fail("no-engine: the clearer voice does not move through the text"));
  // stopped in the middle of a sentence, it goes on there: after a pause, and after the app was closed
  const said = () => p.evaluate(() => ({ at: window.__voice?.currentTime ?? 0, words: [...(CSS.highlights.get("vic-speaking") || [])][0]?.toString() })), key = p.locator(".pl-play");
  const mid = async () => { for (let k = 0; k < 200; k++) { const x = await said(); if (x.at > 1.5 && await p.evaluate(() => window.__voice.duration - window.__voice.currentTime > 1.5)) return; await p.waitForTimeout(100); } fail("no-engine: no sentence long enough to stop in"); };
  const goesOn = (a, b, what) => { if (b.words !== a.words || b.at < a.at - 0.3 || b.at > a.at + 2) fail(`no-engine: ${what}, the voice went from second ${a.at.toFixed(1)} of a sentence to ${b.at.toFixed(1)}${b.words === a.words ? "" : " of another"}`); };
  await mid(); await key.click(); const paused = await said(), clock = () => p.evaluate(() => +document.querySelector(".pl-seek").value), was = await clock(); await p.waitForTimeout(700);
  await p.evaluate(() => { const s = document.querySelector(".pl-seek"); window.__line = []; new MutationObserver(() => window.__line.push(+s.value)).observe(s, { attributes: true, attributeFilter: ["aria-valuetext"] }); });
  await key.click(); await p.waitForFunction(() => window.__voice && !window.__voice.paused); await p.waitForTimeout(150); goesOn(paused, await said(), "after a pause");
  const low = Math.min(was, ...await p.evaluate(() => window.__line)); if (low < was - 1) fail(`no-engine: after a pause the line fell from ${was} to ${low}`);
  await mid(); await key.click(); const left = await said(), stood = await p.evaluate(() => +document.querySelector(".pl-seek").value); await p.reload(); await p.locator(".prose [data-b]").first().waitFor(); await p.waitForTimeout(600);
  await p.getByRole("button", { name: "Listen", exact: true }).click(); await p.waitForFunction(() => window.__voice && !window.__voice.paused && window.__voice.duration > 1, null, { timeout: 60000 }); await p.waitForTimeout(150); goesOn(left, await said(), "after a reload");
  const back = await p.evaluate(() => +document.querySelector(".pl-seek").value); if (back < stood - 1) fail(`no-engine: after a reload the line fell from ${stood} to ${back}`);
  if (errors.length) fail(`no-engine: page errors: ${errors.join(" | ").slice(0, 300)}`);
  console.log("no speech engine: one tap on Listen, the clearer voice downloaded and read on by itself");
  await ctx.close();
}
await b.close();
console.log(process.exitCode ? "listen e2e FAILED" : "listen e2e passed");
