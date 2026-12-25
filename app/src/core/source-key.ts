// What names an item, however it was shared: the address it came from, and for an episode the publisher's sound file.
const TRACKING = /^(utm_\w+|si|s|t|ref|ref_src|ref_url|igshid|fbclid|gclid|mc_\w+|feature|pp|context|igsh|share)$/i;

// The address that names an item, the same for every way it is shared: x.com and twitter.com, youtu.be and
// watch?v=, Spotify's ?si=, a trailing slash, www. and m. A podcast's show has none: its link means its newest
// episode, another one every week.
export function sourceKey(url?: string): string {
  if (!url) return "";
  let u: URL;
  try { const s = url.trim(); u = new URL(/^[a-z]+:\/\//i.test(s) ? s : `https://${s}`); } catch { return ""; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, "");
  const x = /^(x|twitter|fxtwitter|vxtwitter|fixupx|fixvx)\.com$/.test(host) && u.pathname.match(/\/(?:status(?:es)?|article)\/(\d+)/);
  if (x) return `x:${x[1]}`;
  const yt = host === "youtu.be" ? u.pathname.slice(1).split("/")[0]
    : /^(music\.)?youtube(-nocookie)?\.com$/.test(host) ? (u.searchParams.get("v") || u.pathname.match(/\/(?:shorts|live|embed)\/([\w-]{11})/)?.[1]) : null;
  if (yt) return `yt:${yt}`;
  const sp = /spotify\.com$/.test(host) && u.pathname.match(/\/episode\/([A-Za-z0-9]+)/);
  if (sp) return `sp:${sp[1]}`;
  const ap = /^(podcasts|itunes)\.apple\.com$/.test(host) && u.searchParams.get("i");
  if (ap) return `ap:${ap}`;
  if (/spotify\.com$/.test(host) ? u.pathname.includes("/show/") : /^(podcasts|itunes)\.apple\.com$/.test(host)) return "";
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  const q = u.searchParams.toString();
  return `${host}${u.pathname.replace(/\/+$/, "")}${q ? `?${q}` : ""}`;
}

// The file a publisher serves, whatever its counters add behind the "?"; it names the episode wherever it was shared from
export const fileKey = (audioUrl?: string) => (audioUrl || "").replace(/^https?:\/\//i, "").replace(/(\.(?:mp3|m4a|aac|ogg|opus))\?.*$/i, "$1");
