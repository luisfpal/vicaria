// The video id in any YouTube link a person pastes or shares: watch pages (www, m, music, with or without the
// scheme), youtu.be, shorts, live, embed (also the no-cookie host) and the old /v/ form.
export function youtubeIdFromUrl(url: string): string | null {
  try {
    const u = new URL(/^[a-z]+:\/\//i.test(url.trim()) ? url.trim() : `https://${url.trim()}`);
    const id = (s: string | null | undefined) => (s && /^[A-Za-z0-9_-]{11}$/.test(s) ? s : null);
    if (/^((www|m|music)\.)?youtube(-nocookie)?\.com$/i.test(u.hostname)) {
      if (u.pathname === "/watch") return id(u.searchParams.get("v"));
      return id(u.pathname.match(/^\/(?:shorts|live|embed|v)\/([^/?#]+)/)?.[1]);
    }
    if (/^youtu\.be$/i.test(u.hostname)) return id(u.pathname.split("/")[1]);
  } catch { /* not a link */ }
  return null;
}
