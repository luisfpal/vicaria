import "../core/i18n-more";
import { t, lang as uiLang } from "../core/i18n";
import { dismiss, toast } from "./state";

// The words inside a post's pictures, with a running count while the phone reads them.
export async function readSlidesWithProgress(imgs: { mime: string; bytes: Uint8Array }[], context: string, postLang: string): Promise<string[]> {
  const l = /^es/i.test(postLang) ? "es" : /^en/i.test(postLang) ? "en" : uiLang === "es" ? "es" : "en";
  let id = toast(t("importer.readingPictures", { done: 0, total: imgs.length }), { sticky: true });
  try {
    const { readSlides } = await import("../ai/ties");
    return await readSlides(imgs, context, l, (done, total) => {
      dismiss(id);
      id = toast(t("importer.readingPictures", { done, total }), { sticky: true });
    });
  } finally { dismiss(id); }
}
