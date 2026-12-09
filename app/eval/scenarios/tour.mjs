// Every top-level screen and the Settings sub-pages: a screenshot each (inspect them), the words on screen, the
// page height, and horizontal overflow. Run it at --phone and --desktop, --dark and light.
const SCREENS = [["library", "/"], ["ideas", "/ideas"], ["places", "/places"], ["discover", "/discover"], ["settings", "/settings"],
  ["settings-models", "/settings#models"], ["wiser", "/wiser"], ["wiser-thoughts", "/wiser/thoughts"], ["wiser-lessons", "/wiser/lessons"], ["privacy", "/privacy"]];
const rows = [];
export default async ({ page, base, shot, words, note }) => {
  for (const [name, path] of SCREENS) {
    await page.goto(base + path); await page.waitForTimeout(1500);
    await shot(name);
    const m = await page.evaluate(() => ({ height: document.documentElement.scrollHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1 }));
    rows.push({ name, words: await words(), ...m });
  }
  note("tour", rows);
  for (const r of rows) console.log(`${r.name.padEnd(16)} ${String(r.words).padStart(4)} words, ${r.height} px tall${r.overflow ? ", OVERFLOWS sideways" : ""}`);
};
export const checks = [["no screen scrolls sideways", () => !rows.some(r => r.overflow) || rows.filter(r => r.overflow).map(r => r.name).join(", ")]];
