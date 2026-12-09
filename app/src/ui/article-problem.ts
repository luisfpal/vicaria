// A saved link that failed, said in the reader's language: core/article.ts throws codes, not sentences.
import "../core/i18n-more";
import { t, type Key } from "../core/i18n";
import { ArticleError } from "../core/article";

export function articleProblem(e: unknown): string {
  if (e instanceof ArticleError) return t(`article.${e.problem}` as Key);
  const m = e instanceof Error ? e.message : "";
  return m || t("article.failed");
}
