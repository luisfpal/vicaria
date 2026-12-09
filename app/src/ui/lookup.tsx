// Lazy-loaded Dictionary & Translator popover for selected words or phrases.
// Never imported in the initial bundle; loaded only when the reader taps Define or Translate.
import "../core/i18n-more";
import "../core/i18n-reader";
import { useEffect, useState } from "preact/hooks";
import { activeRoute, stream, AiError } from "../ai/providers";
import { t, lang as uiLang } from "../core/i18n";

const UI_LANG_NAME = () => (uiLang === "es" ? "Spanish" : "English");

export const TRANSLATE_LANGS = [
  { code: "es", name: "Español" },
  { code: "en", name: "English" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "pt", name: "Português" },
  { code: "it", name: "Italiano" },
  { code: "ja", name: "日本語" },
  { code: "zh", name: "中文" },
  { code: "ko", name: "한국어" },
  { code: "ar", name: "العربية" },
] as const;

const LANG_KEY = "vic:translate:lang";
export function savedTargetLang(): string {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v) return v;
  } catch { /* ignore */ }
  return (navigator.language || "en").toLowerCase().startsWith("es") ? "es" : "en";
}
export function setTargetLang(code: string) {
  try { localStorage.setItem(LANG_KEY, code); } catch { /* ignore */ }
}

interface DictEntry {
  word: string;
  phonetic?: string;
  meanings: { partOfSpeech: string; definitions: { definition: string; example?: string }[] }[];
}

export function LookupPopover(p: {
  mode: "define" | "translate";
  text: string;
  context: string;
  bookTitle: string;
  bookLang?: string;
  onAskAi: (prompt: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"define" | "translate">(p.mode);
  const [target, setTarget] = useState<string>(() => {
    const saved = savedTargetLang();
    // If translating an English book and target is English, default to Spanish (and vice versa).
    if (p.bookLang?.toLowerCase().startsWith("en") && saved === "en") return "es";
    if (p.bookLang?.toLowerCase().startsWith("es") && saved === "es") return "en";
    return saved;
  });
  const [dict, setDict] = useState<DictEntry[] | null>(null);
  const [dictErr, setDictErr] = useState("");
  const [loading, setLoading] = useState(false);
  const [aiOut, setAiOut] = useState("");
  const [aiErr, setAiErr] = useState("");
  const [transOut, setTransOut] = useState("");
  const [transErr, setTransErr] = useState("");

  const cleanWord = p.text.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  const isSingleWord = cleanWord.length > 0 && !/\s/.test(cleanWord);
  const route = activeRoute();

  // Instant dictionary lookup for single English words via Free Dictionary API.
  useEffect(() => {
    if (tab !== "define") return;
    setDict(null); setDictErr(""); setAiOut(""); setAiErr("");
    if (!isSingleWord) return;
    // The free dictionary only knows English: a word from a book in another language goes straight to the AI
    // explanation (or the "no dictionary" note without a key), instead of a misleading "not found".
    if (!(p.bookLang || "en").toLowerCase().startsWith("en")) { if (route) void explainWithAi(); else setDictErr(t("lookup.noDict")); return; }
    let alive = true;
    setLoading(true);
    fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(cleanWord.toLowerCase())}`, { signal: AbortSignal.timeout(7000) })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error("not_found"))))
      .then((data: DictEntry[]) => { if (alive) setDict(data.slice(0, 2)); })
      .catch(() => { if (alive) setDictErr(t("lookup.noDict")); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [tab, cleanWord, isSingleWord]);

  // Translate selected word/phrase into target language (AI first for nuance, MyMemory fallback if no AI key).
  useEffect(() => {
    if (tab !== "translate") return;
    let alive = true;
    setTransOut(""); setTransErr(""); setLoading(true);
    const langName = TRANSLATE_LANGS.find(l => l.code === target)?.name || target;
    const run = async () => {
      if (route) {
        try {
          let acc = "";
          const prompt = [
            `Translate the ${isSingleWord ? "word" : "passage"} the reader selected in "${p.bookTitle}" into ${langName}.`,
            "First line: the natural translation as a native speaker would say it in this context (not a word-for-word gloss). Keep names, numbers and formatting.",
            `Then one short line, written in ${langName}, on any nuance the context changes: a double meaning, an idiom, register, or a word the book uses in its own sense. Skip the line when there is no nuance worth a reader's time.`,
            "No preamble, no quotation marks around the answer, no filler.",
            "",
            `Selected: "${p.text.trim()}"`,
            `Surrounding text: "${p.context.slice(0, 400)}"`,
          ].join("\n");
          await stream(route.route, route.key, [{ role: "user", content: prompt }], {
            maxTokens: 320,
            onText: d => { if (alive) { acc += d; setTransOut(acc); } },
          });
          if (alive) setLoading(false);
          return;
        } catch (e) {
          if (!alive) return;
          setTransErr(e instanceof AiError ? e.message : t("lookup.transFailed"));
        }
      }
      // Fallback when no AI key is set: lightweight public translation API.
      try {
        const src = (p.bookLang || "en").slice(0, 2).toLowerCase();
        const pair = src === target ? `autodetect|${target}` : `${src}|${target}`;
        const r = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(p.text.trim().slice(0, 480))}&langpair=${encodeURIComponent(pair)}`, { signal: AbortSignal.timeout(9000) });
        if (!r.ok) throw new Error(String(r.status));
        const j = await r.json() as { responseData?: { translatedText?: string } };
        if (alive) {
          const out = j.responseData?.translatedText?.trim();
          if (out) setTransOut(out);
          else setTransErr(t("lookup.transFailed"));
        }
      } catch {
        if (alive) setTransErr(t("lookup.transFailed"));
      } finally {
        if (alive) setLoading(false);
      }
    };
    void run();
    return () => { alive = false; };
  }, [tab, target, p.text]);

  const explainWithAi = async () => {
    if (!route) { setAiErr(t("lookup.needKey")); return; }
    setAiOut(""); setAiErr(""); setLoading(true);
    try {
      let acc = "";
      const prompt = [
        `A reader of "${p.bookTitle}" selected "${p.text.trim()}" and wants to understand it as it is used here.`,
        `Answer in ${UI_LANG_NAME()}, even if the book is in another language.`,
        "1. One crisp definition from first principles, in plain words, of what it means in this passage (if the book gives it a special sense, say so and use that sense).",
        "2. One concrete example or analogy that makes it click.",
        "3. Only if useful: one line on why it matters to the passage.",
        "At most 90 words. No preamble, no filler, no em dashes. Do not invent facts about the book.",
        "",
        `Surrounding text: "${p.context.slice(0, 500)}"`,
      ].join("\n");
      await stream(route.route, route.key, [{ role: "user", content: prompt }], {
        maxTokens: 320,
        onText: d => { acc += d; setAiOut(acc); },
      });
    } catch (e) {
      setAiErr(e instanceof AiError ? e.message : t("lookup.aiFailed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div class="lookup-sheet" role="dialog" aria-label={t("lookup.title")}>
      <div class="row" style="justify-content:space-between">
        <div class="row">
          <button type="button" class={`chip small ${tab === "define" ? "on" : ""}`} onClick={() => setTab("define")}>{t("lookup.define")}</button>
          <button type="button" class={`chip small ${tab === "translate" ? "on" : ""}`} onClick={() => setTab("translate")}>{t("lookup.translate")}</button>
        </div>
        <button type="button" class="icon" aria-label={t("reader.close")} onClick={p.onClose}>×</button>
      </div>
      {/* hearing the word: for children, for a word never heard said, for a language being learned */}
      <div class="row lookup-qrow">
        <blockquote class="lookup-q grow">“{p.text.trim().slice(0, 220)}”</blockquote>
        <button type="button" class="icon" aria-label={t("lookup.say")} title={t("lookup.say")} onClick={() => void import("../ai/speak").then(m => m.speakMarkdown(p.text.trim().slice(0, 220), p.bookLang || "en"))}><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" /><path d="M12.5 6.2a4 4 0 0 1 0 5.6M14.6 4.1a7 7 0 0 1 0 9.8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg></button>
      </div>

      {tab === "define" && (
        <div class="lookup-body">
          {loading && !dict && !aiOut && <p class="muted small">{t("lookup.loading")}</p>}
          {dict && dict.map((e, i) => (
            <div key={i} class="dict-entry">
              <b>{e.word}</b> {e.phonetic && <span class="muted small">{e.phonetic}</span>}
              {e.meanings.slice(0, 3).map((m, mi) => (
                <div key={mi} class="dict-m">
                  <em class="muted small">{m.partOfSpeech}</em>
                  <ul>
                    {m.definitions.slice(0, 2).map((d, di) => (
                      <li key={di}>{d.definition}{d.example && <div class="muted small">“{d.example}”</div>}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ))}
          {(!isSingleWord || dictErr) && !aiOut && (
            <p class="muted small">{isSingleWord ? dictErr : t("lookup.phraseHint")}</p>
          )}
          {aiOut && <div class="lookup-ai">{aiOut}</div>}
          {aiErr && <p class="muted small">{aiErr}</p>}
          <div class="row" style="margin-top:8px">
            <button type="button" class="btn ghost small" disabled={loading} onClick={() => void explainWithAi()}>{t("lookup.explainInContext")}</button>
            <button type="button" class="link small" onClick={() => p.onAskAi(t("lookup.askPrompt", { text: p.text.trim().slice(0, 140) }))}>{t("marks.ask")}</button>
          </div>
        </div>
      )}

      {tab === "translate" && (
        <div class="lookup-body">
          <label class="row small">
            <span class="muted">{t("lookup.toLang")}</span>
            <select value={target} onChange={e => { const v = (e.target as HTMLSelectElement).value; setTarget(v); setTargetLang(v); }}>
              {TRANSLATE_LANGS.map(l => <option key={l.code} value={l.code}>{l.name}</option>)}
            </select>
          </label>
          {loading && !transOut && <p class="muted small">{t("lookup.translating")}</p>}
          {transOut && <div class="lookup-ai">{transOut}</div>}
          {transErr && <p class="muted small">{transErr}</p>}
          <div class="row" style="margin-top:8px">
            <button type="button" class="link small" onClick={() => p.onAskAi(t("lookup.askPrompt", { text: p.text.trim().slice(0, 140) }))}>{t("marks.ask")}</button>
          </div>
        </div>
      )}
    </div>
  );
}
