// Screens other than the library, and the reading background, are their own files, so the first script stays small;
// they are fetched when the browser is idle after start-up (and cached by the service worker), so a tab opens at once.
import { useEffect, useState } from "preact/hooks";
import type { FunctionComponent } from "preact";
import { ErrorScreen } from "./errors";
import { t } from "../core/i18n";

export function screen<P extends object = object>(load: () => Promise<FunctionComponent<P>>, whole = true) {
  let C: FunctionComponent<P> | null = null, p: Promise<void> | null = null;
  const get = () => p ??= load().then(c => { C = c; }, e => { p = null; throw e; });
  // a file that cannot be fetched (offline before it was ever cached, or a new version replaced it) shows the error
  // screen with Reload instead of an empty page
  const S = (props: P) => {
    const [st, set] = useState(0);
    useEffect(() => { if (!C) get().then(() => set(1), () => set(2)); }, []);
    if (C) return <C {...props} />;
    return st === 2 && whole ? <ErrorScreen title={t("errors.title")} body={t("errors.body")} problem="screen file not loaded" reload /> : null;
  };
  return Object.assign(S, { preload: () => get().catch(() => {}) });
}
export const Background = screen<{ textShown: boolean; appWideOnly?: boolean }>(() => import("./background").then(m => m.BgLayer), false);
