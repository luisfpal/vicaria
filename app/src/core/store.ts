// A value that screens and engines watch.
export function store<T>(initial: T) {
  let v = initial; const subs = new Set<(v: T) => void>();
  return {
    get: () => v,
    set(n: T) { v = n; subs.forEach(f => f(v)); },
    sub(f: (v: T) => void) { subs.add(f); return () => { subs.delete(f); }; },
  };
}
export type Store<T> = ReturnType<typeof store<T>>;
