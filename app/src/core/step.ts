// A drawer or a sheet takes one step in the history, so the system's Back closes it and nothing else. Closed by its own
// button, the app takes that step back itself, and the browser delivers it a moment later (later still on a slow phone).
// Whatever adds to the history meanwhile waits its turn here, or the late step would undo it: a chapter tapped at once
// was opened and then forgotten, and a sheet opened at once closed again.
let due = false, after: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;
const queue: (() => void)[] = [];
const arrived = () => {
  clearTimeout(timer); due = false;
  const f = after; after = undefined; f?.();
  while (queue.length && !due) queue.shift()!();
};
export const inTurn = (f: () => void) => { if (due) queue.push(f); else f(); };
export const stepBack = (then?: () => void) => inTurn(() => { due = true; after = then; timer = setTimeout(arrived, 1500); history.back(); });
if (typeof addEventListener === "function") addEventListener("popstate", e => { if (due) { e.stopImmediatePropagation(); arrived(); } }, true);
