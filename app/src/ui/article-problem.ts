// A saved link that failed, said in the reader's language: core/article.ts throws codes, not sentences.
import "../core/i18n-more";
import { t, type Key } from "../core/i18n";
import { ArticleError } from "../core/article";

// What asking again does not change: the site is closed to other apps, has no such page, or it is too large to take
export function refused(e: unknown): "closed" | "gone" | "large" | null {
  const said = String((e as Error)?.message ?? e), no = /^HTTP (?:(40[123]|451)|404|410)\b/.exec(said);
  return no ? no[1] ? "closed" : "gone" : /^File is too large/.test(said) ? "large" : null;
}

export function articleProblem(e: unknown): string {
  const no = e instanceof ArticleError ? e.problem : refused(e);
  return no ? t(`article.${no}` as Key) : e instanceof Error && !/^HTTP \d/.test(e.message) && e.message || t("article.failed");
}
