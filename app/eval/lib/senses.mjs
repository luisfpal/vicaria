// The senses the agent uses the app with: a mouth (a fake microphone that plays recorded speech), a tap on what
// the voice is asked to say, the native app's network (no CORS limit), and local model files instead of downloads.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

// ---- mouth: navigator.mediaDevices.getUserMedia returns a stream that plays the next clip of the queue, then
// silence. Each recording the app starts (dictation, one voice-chat turn) takes one clip. window.__mic.t holds a
// timeline: [ms, event, detail] for mic start/clip end, every phase change of voice chat, what it heard, the first
// words of each reply, and every audio start.
export async function mouth(ctx, clipDir, clips) {
  await ctx.route(/^https:\/\/mic\.test\//, r => r.fulfill({ body: readFileSync(join(clipDir, decodeURIComponent(r.request().url().split("/").pop()))), headers: { "content-type": "audio/wav", "access-control-allow-origin": "*" } }));
  await ctx.addInitScript(queue => {
    const t = [], T = (k, v = "") => t.push([Math.round(performance.now()), k, v]);
    window.__mic = { queue: queue.slice(), t, T };
    navigator.mediaDevices.getUserMedia = async () => {
      const ac = new AudioContext({ sampleRate: 48000 }); await ac.resume();
      const dest = ac.createMediaStreamDestination(), name = window.__mic.queue.shift();
      if (name) {
        const buf = await ac.decodeAudioData(await (await fetch(`https://mic.test/${encodeURIComponent(name)}`)).arrayBuffer());
        const src = ac.createBufferSource(); src.buffer = buf; src.connect(dest); src.start();
        T("mic-start", name); setTimeout(() => T("mic-clip-end", name), buf.duration * 1000);
      } else T("mic-start", "(silence)");
      return dest.stream;
    };
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () { T("audio-play", (this.currentSrc || this.src || "").slice(0, 30)); return play.call(this); };
    new MutationObserver(() => {
      const q = s => document.querySelector(s)?.textContent || "";
      const ph = q(".vchat-phase"), heard = q(".vchat-heard"), reply = q(".vchat-reply"), m = window.__mic;
      if (ph && ph !== m.ph) { m.ph = ph; T("phase", ph); }
      if (heard && heard !== m.heard) { m.heard = heard; T("heard", heard); }
      if (reply && !m.replying) { m.replying = true; T("reply-start", reply.slice(0, 60)); }
      if (!reply) m.replying = false;
      if (reply) m.reply = reply;
    }).observe(document, { subtree: true, childList: true, characterData: true });
  }, clips);
}

// ---- voice tap: every sentence the reader would hear, as text, in order (window.__said). The neural voice worker is
// replaced by one that records the text it is handed (already through normalizeForSpeech) and answers at once with a
// short silent clip; the system voice records too. Reading runs at full speed, so a whole essay takes seconds.
// voiceTap(ctx, { paceMs }) reads at a human pace instead: every sentence takes paceMs, the pauses stay as designed
// (to see the listen bar, its progress and its timing as a listener does).
export async function voiceTap(ctx, { paceMs = 0 } = {}) {
  await ctx.addInitScript(paceMs => {
    window.__said = [];
    const voices = [{ name: "Samantha (Enhanced)", lang: "en-US", localService: true, default: true, voiceURI: "s" }];
    const s = { getVoices: () => voices, speaking: false, pending: false, paused: false,
      speak(u) { window.__said.push("SYSTEM: " + u.text); setTimeout(() => u.onstart?.({}), Math.min(30, paceMs || 1)); s.t = setTimeout(() => { u.onend?.({}); }, paceMs || 1); },
      cancel() { clearTimeout(s.t); }, pause() {}, resume() {}, addEventListener() {}, removeEventListener() {} };
    Object.defineProperty(window, "speechSynthesis", { value: s, configurable: true });
    window.SpeechSynthesisUtterance = class { constructor(x) { this.text = x; this.rate = 1; } };
    const Real = window.Worker;
    window.Worker = function (url, opts) {
      if (!String(url).includes("voice")) return new Real(url, opts);
      const fake = { onmessage: null, onerror: null, terminate() {}, addEventListener() {}, removeEventListener() {},
        postMessage(m) { if (m.fn === "speak") window.__said.push(m.args[1]);
          const n = paceMs ? Math.round(paceMs / 1000 * 22050) : 441;
          setTimeout(() => fake.onmessage?.({ data: { id: m.id, ok: true, value: m.fn === "speak" ? { pcm: new Float32Array(n), sampleRate: 22050 } : null } }), 1); } };
      return fake;
    };
    if (paceMs) return;
    try { localStorage.setItem("vicaria.rate", "1.5"); } catch { /* a blank tab has no storage */ }
    // only the text matters here: the player's pauses between sentences (80 ms to 1 s) run at once
    const st = window.setTimeout.bind(window);
    window.setTimeout = (f, ms, ...a) => st(f, ms >= 80 && ms <= 1000 ? 0 : ms, ...a);
  }, paceMs);
}

// ---- native network: the installed apps fetch pages with no CORS limit (native_fetch_text); in the browser a page
// on another site answers without CORS headers. These hosts are fetched by Node and served with CORS, so Discover's
// article saving behaves as on the phone.
export async function nativeNetwork(ctx, hosts) {
  const re = new RegExp(`^https://(${hosts.map(h => h.replace(/\./g, "\\.")).join("|")})/`);
  await ctx.route(re, async route => {
    try {
      const r = await fetch(route.request().url(), { headers: { "user-agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15" } });
      await route.fulfill({ status: r.status, body: Buffer.from(await r.arrayBuffer()), headers: { "content-type": r.headers.get("content-type") || "text/html", "access-control-allow-origin": "*" } });
    } catch (e) { await route.fulfill({ status: 599, body: String(e) }); }
  });
}

// ---- local models: the model downloads are served from VIC_MODELS (folders supertonic3/ and whisper/, same file names as
// the download), so a run neither waits for nor depends on Hugging Face.
export async function localModels(ctx, dir = process.env.VIC_MODELS) {
  if (!dir) return false;
  await ctx.route(/huggingface\.co\/(onnx-community\/whisper-base|askurios8\/supertonic-3-int8)\/resolve\//, r => {
    const url = r.request().url(), f = url.split("/").pop(), sub = url.includes("whisper") ? "whisper" : "supertonic3";
    const rel = url.includes("whisper") ? url.split(/\/resolve\/[0-9a-f]+\//)[1] : f;
    const p = join(dir, sub, rel);
    return existsSync(p) ? r.fulfill({ body: readFileSync(p), headers: { "access-control-allow-origin": "*", "content-type": "application/octet-stream" } }) : r.continue();
  });
  return true;
}

// ---- an AI key for live runs, read from the file named by VIC_AI_KEY_FILE; it goes only into this run's profile
export async function aiKey(ctx, provider = "deepseek") {
  const f = process.env.VIC_AI_KEY_FILE; if (!f) return false;
  const key = readFileSync(f, "utf8").trim();
  await ctx.addInitScript(([p, k]) => { try { localStorage.setItem(`vic:aikey:${p}`, k); localStorage.setItem("vic:ai:active", p); } catch { /* a blank tab has no storage */ } }, [provider, key]);
  return true;
}

// ---- the seeded library: a book's id by the start of its title (essays get new ids each time the seed runs)
export function seededBook(title) {
  const lib = JSON.parse(readFileSync(new URL("../out/profiles/seeded.json", import.meta.url), "utf8")).library;
  const hit = lib.find(b => b.text.toLowerCase().startsWith(title.toLowerCase()));
  if (!hit) throw new Error(`no "${title}" in the seeded library`);
  return hit.id;
}
