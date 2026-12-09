// Every provider in Settings, against mocks of their APIs: the key check goes to the right address with the right
// headers and body, the model is chosen from the provider's own list, the reader can switch provider, use a server of
// their own, and sign in with OpenRouter.
import { chromium } from "playwright";
const BASE = process.argv[2] || "http://127.0.0.1:47812/vicaria/next";
const b = await chromium.launch();
let failed = 0; const fail = m => { failed++; console.error("FAIL", m); };
for (const [label, viewport] of [["desktop", { width: 1280, height: 860 }], ["phone", { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  const calls = [];
  const sse = t => `data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\ndata: [DONE]\n\n`;
  const asc = `data: ${JSON.stringify({ type: "content_block_delta", delta: { type: "text_delta", text: "OK" } })}\n\n`;
  await ctx.route(/api\.(openai|deepseek|x)\.(com|ai)|openrouter\.ai\/api|generativelanguage|api\.anthropic/, route => {
    const r = route.request(), u = new URL(r.url()), body = r.method() === "POST" ? JSON.parse(r.postData() || "{}") : null;
    calls.push({ host: u.host, path: u.pathname, auth: r.headers()["authorization"], xkey: r.headers()["x-api-key"], body });
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (u.pathname.endsWith("/models") && u.host.includes("generativelanguage")) return route.fulfill({ status: 500, headers: cors, body: "" }); // a list that cannot be had
    if (u.pathname.endsWith("/models")) return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ data: u.host.includes("openai") ? [{ id: "gpt-9-nano" }, { id: "gpt-9" }, { id: "gpt-image-9" }]
      : u.host.includes("deepseek") ? [{ id: "deepseek-flash", name: "DeepSeek-V4.1-Flash", input_modalities: ["text", "image"] }, { id: "deepseek-v4-pro", name: "DeepSeek-V4-Pro", input_modalities: ["text"] }, { id: "deepseek-embed-2", name: "DeepSeek Embed" }]
      : [{ id: "x" }] }) });
    if (u.pathname.endsWith("/auth/keys")) return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ key: "sk-or-minted" }) });
    return route.fulfill({ status: 200, headers: cors, contentType: "text/event-stream", body: u.host.includes("anthropic") ? asc : sse("OK") });
  });
  await p.route(/openrouter\.ai\/auth\?/, route => route.fulfill({ status: 200, contentType: "text/html", body: "<title>sign in</title>" }));
  await p.goto(BASE + "/settings#ai"); await p.locator("#ai").waitFor();
  const select = p.getByLabel("Provider");
  const options = await select.locator("option").allTextContents();
  for (const n of ["OpenRouter", "DeepSeek", "OpenAI", "Anthropic", "Google Gemini", "xAI"]) if (!options.some(o => o.includes(n))) fail(`${label}: provider ${n} not offered`);

  // OpenAI: the output limit has the newer name, the model is replaced by a current small one from the list
  await select.selectOption({ label: "OpenAI" });
  await p.getByLabel("OpenAI API key").fill("sk-test-openai"); await p.getByRole("button", { name: "Add key" }).click();
  await p.getByText("OpenAI accepted the key.").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: OpenAI key not accepted`));
  const oa = calls.find(c => c.path === "/v1/chat/completions" && c.host === "api.openai.com");
  if (!oa || oa.auth !== "Bearer sk-test-openai") fail(`${label}: OpenAI call or auth wrong ${JSON.stringify(oa)}`);
  else if (oa.body.max_completion_tokens !== 16 || oa.body.max_tokens !== undefined) fail(`${label}: OpenAI output limit wrong ${JSON.stringify(oa.body)}`);
  await p.waitForFunction(() => localStorage.getItem("vic:aimodel:openai") === "gpt-9-nano", null, { timeout: 5000 }).catch(async () => fail(`${label}: model not chosen from the list (${await p.evaluate(() => localStorage.getItem("vic:aimodel:openai"))})`));
  if (await p.evaluate(() => localStorage.getItem("vic:ai:active")) !== "openai") fail(`${label}: OpenAI not in use after adding`);

  // Anthropic: its own header, system apart
  await select.selectOption({ label: "Anthropic" });
  await p.getByLabel("Anthropic API key").fill("sk-ant-test"); await p.getByRole("button", { name: "Add key" }).click();
  await p.getByText("Anthropic accepted the key.").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: Anthropic key not accepted`));
  const an = calls.find(c => c.host === "api.anthropic.com" && c.path === "/v1/messages");
  if (!an || an.xkey !== "sk-ant-test") fail(`${label}: Anthropic call wrong ${JSON.stringify(an)}`);

  // switching: both keys kept, the chosen one is in use
  await select.selectOption({ label: "✓ OpenAI" });
  await p.getByRole("button", { name: "Use this one" }).click();
  if (await p.evaluate(() => localStorage.getItem("vic:ai:active")) !== "openai") fail(`${label}: switch to OpenAI did not stick`);
  await p.reload(); await p.locator("#ai").waitFor();
  if (!(await select.inputValue()) || await select.inputValue() !== "openai") fail(`${label}: the provider in use is not shown after a reload (${await select.inputValue()})`);

  // OpenRouter sign in: the redirect carries a challenge, coming back with a code stores the minted key
  await select.selectOption({ label: "OpenRouter" });
  const nav = p.waitForRequest(r => /openrouter\.ai\/auth\?/.test(r.url()), { timeout: 5000 }).catch(() => null);
  await p.getByRole("button", { name: "Sign in with OpenRouter" }).click();
  const rq = await nav; if (!rq) fail(`${label}: no redirect to OpenRouter`);
  else { const q = new URL(rq.url()).searchParams; if (q.get("code_challenge_method") !== "S256" || !q.get("code_challenge") || !/\/settings$/.test(q.get("callback_url") || "")) fail(`${label}: sign in address wrong ${rq.url()}`); }
  await p.goto(BASE + "/settings?code=abc#ai", { waitUntil: "commit" }).catch(() => {});
  await p.evaluate(() => sessionStorage.setItem("vic:or:verifier", "v".repeat(60))).catch(() => {});
  await p.goto(BASE + "/settings?code=abc#ai"); await p.locator("#ai").waitFor();
  await p.waitForFunction(() => localStorage.getItem("vic:aikey:openrouter") === "sk-or-minted", null, { timeout: 5000 }).catch(() => fail(`${label}: minted key not stored`));
  if (calls.find(c => c.path.endsWith("/auth/keys"))?.body?.code_verifier?.length !== 60) fail(`${label}: code exchange sent the wrong verifier`);

  // DeepSeek: the model is picked from the provider's own list, by name, never typed; the list is there on the next visit
  // without asking; a text-only model is known not to read pictures
  await select.selectOption({ label: "DeepSeek" });
  await p.getByLabel("DeepSeek API key").fill("sk-test-ds"); await p.getByRole("button", { name: "Add key" }).click();
  await p.getByText("DeepSeek accepted the key.").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: DeepSeek key not accepted`));
  const picker = p.getByLabel("Model", { exact: true });
  await p.waitForFunction(() => document.querySelector("select#aimodel")?.options.length > 1, null, { timeout: 5000 }).catch(() => fail(`${label}: no model menu after adding the key`));
  if (await picker.evaluate(e => e.tagName).catch(() => "") !== "SELECT") fail(`${label}: the model is a text box, not a menu`);
  const names = await picker.locator("option").allTextContents();
  if (!names.some(n => n.includes("DeepSeek-V4.1-Flash")) || !names.some(n => n.includes("DeepSeek-V4-Pro"))) fail(`${label}: model names not shown (${names.join(" | ")})`);
  if (names.some(n => /Embed/i.test(n))) fail(`${label}: a non-chat model is offered (${names.join(" | ")})`);
  await p.reload(); await p.locator("#ai").waitFor();
  await p.waitForFunction(() => document.querySelector("select#aimodel")?.options.length > 1, null, { timeout: 5000 }).catch(() => fail(`${label}: the model menu is empty on the next visit`));
  await p.getByLabel("Model", { exact: true }).selectOption({ label: "DeepSeek-V4-Pro · text only" }).catch(() => fail(`${label}: text-only model not labelled`));
  if (await p.evaluate(() => localStorage.getItem("vic:aimodel:deepseek")) !== "deepseek-v4-pro") fail(`${label}: picking a model did not stick`);
  if (await p.evaluate(() => JSON.parse(localStorage.getItem("vic:aimodels:deepseek") || "{}").list?.find(m => m.id === "deepseek-v4-pro")?.vision) !== false) fail(`${label}: text-only model not known as text only`);

  // a provider whose list cannot be had: still a menu, with the model in use and a way to try again; never a text box
  await select.selectOption({ label: "Google Gemini" });
  await p.getByLabel("Google Gemini API key").fill("AIzaSyTestGeminiKey0000000000"); await p.getByRole("button", { name: "Add key" }).click();
  await p.getByText("Google Gemini accepted the key.").waitFor({ timeout: 5000 }).catch(() => fail(`${label}: Gemini key not accepted`));
  await p.getByRole("button", { name: /Could not get the list of models/ }).waitFor({ timeout: 5000 }).catch(() => fail(`${label}: no way to try the model list again`));
  if (await p.locator("input#aimodel").count()) fail(`${label}: a model must never be typed`);
  if (await p.locator("select#aimodel").count() !== 1) fail(`${label}: no model menu when the list cannot be had`);

  // the key never appears on the page text or in a synced store
  if (/sk-test-openai|sk-ant-test|sk-or-minted|sk-test-ds/.test(await p.locator("body").innerText())) fail(`${label}: a key is visible on the page`);
  if (errors.length) fail(`${label}: page errors ${errors.join("; ")}`);
  console.log(`${label}: ${calls.length} mocked calls ok`);
  await ctx.close();
}
// The reader's own plan on the desktop app (the Tauri bridge mocked): the models are the ones its client lists, a
// model the plan lacks is never offered, a fast one is chosen until the reader picks, and a client that cannot list
// offers to try again. The real clients' lists are checked by the live Rust test (VIC_AI_CLI_LIVE=1).
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.addInitScript(() => {
    let asked = 0;
    window.__invoked = [];
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
      transformCallback: () => 0,
      invoke: async (cmd, args) => {
        window.__invoked.push(cmd);
        if (cmd === "native_ai_detect") return [{ id: "local-claude", name: "Claude", detail: "Your Claude plan, through Claude Code", model: null }];
        if (cmd === "native_ai_models") {
          if (++asked === 1) throw "Sign in to claude on this computer first (open it once in a terminal).";
          return args.tool === "local-claude" ? [{ id: "opus", name: "Opus 5.5" }, { id: "sonnet", name: "Sonnet 5.5" }, { id: "haiku", name: "Haiku 5.5" }] : [];
        }
        return null;
      },
    };
  });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", e => errors.push(String(e)));
  await p.goto(BASE + "/settings#ai"); await p.locator("#ai").waitFor();
  await p.getByRole("button", { name: "Use my Claude plan" }).click().catch(() => fail("plan: no button to use the Claude plan"));
  await p.getByRole("button", { name: /Could not get the list of models/ }).waitFor({ timeout: 5000 }).catch(() => fail("plan: a client that cannot list gives no way to try again"));
  const menu = p.locator("select#planmodel");
  if (await menu.count() !== 1) fail("plan: no model menu for the plan");
  if (!(await menu.locator("option").allTextContents()).join().includes("Its usual model")) fail("plan: before the list, the menu should name the client's usual model");
  await p.getByRole("button", { name: /Could not get the list of models/ }).click();
  await p.waitForFunction(() => document.querySelector("select#planmodel")?.options.length === 3, null, { timeout: 5000 }).catch(() => fail("plan: the plan's models never came"));
  const names = await menu.locator("option").allTextContents();
  if (names.join("|") !== "Opus 5.5|Sonnet 5.5|Haiku 5.5") fail(`plan: menu is not the plan's own list (${names.join(" | ")})`);
  if (await menu.inputValue() !== "haiku") fail(`plan: the fast model is not chosen by default (${await menu.inputValue()})`);
  await menu.selectOption({ label: "Sonnet 5.5" });
  if (await p.evaluate(() => localStorage.getItem("vic:aimodel:local-claude")) !== "sonnet") fail("plan: picking a model did not stick");
  if (await p.locator("input#planmodel, input#aimodel").count()) fail("plan: a model must never be typed");
  await p.reload(); await p.locator("#ai").waitFor();
  await p.waitForFunction(() => document.querySelector("select#planmodel")?.value === "sonnet", null, { timeout: 5000 }).catch(() => fail("plan: the choice and the list are not there on the next visit"));
  if (errors.length) fail(`plan: page errors ${errors.join("; ")}`);
  console.log("plan: model menu ok");
  await ctx.close();
}
await b.close();
if (failed) { console.error(`failures (${failed})`); process.exit(1); }
console.log("providers e2e passed");
