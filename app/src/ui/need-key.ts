// What to say when something needs the AI and there is no key yet, with the way there.
import { t } from "../core/i18n";
import "../core/i18n-more";
import { go, toast } from "./state";
export const needKey = () => toast(t("ideas.aiNeedKey"), { ms: 8000, action: { label: t("chat.openSettings"), run: () => go("/settings#ai") } });
