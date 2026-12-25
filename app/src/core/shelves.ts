// Shelves: names, and for each item the names it stands under. The item stays one; a shelf only points at it.
export interface Shelves { names: string[]; map: Record<string, string[]> }

// The shelves after one is saved under a name (new, or in place of `old`) with these items on it
export function putShelf(s: Shelves, old: string | null, name: string, on: Set<string>): Shelves {
  const map: Record<string, string[]> = {};
  for (const id of new Set([...Object.keys(s.map), ...on])) {
    const rest = (s.map[id] ?? []).filter(x => x !== old && x !== name);
    map[id] = on.has(id) ? [...rest, name] : rest;
  }
  return { names: old ? [...new Set(s.names.map(x => (x === old ? name : x)))] : [...s.names.filter(x => x !== name), name], map };
}
export const dropShelf = (s: Shelves, name: string): Shelves => ({
  names: s.names.filter(x => x !== name), map: Object.fromEntries(Object.entries(s.map).map(([id, l]) => [id, l.filter(x => x !== name)])),
});
