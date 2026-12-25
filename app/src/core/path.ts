// Where the app is: its address without the folder it is served from.
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");
export function path() { const p = location.pathname; return (p.startsWith(BASE) ? p.slice(BASE.length) : p) || "/"; }
