// A web page may read another site only when that site allows it, and most article sites do not. The web build (the
// iPad and iPhone Home Screen app) then reads the page through Jina Reader (r.jina.ai): the same HTML, sent with the
// header that lets a page read it. The apps never use it; they fetch through their own network stack.
export const READER = "https://r.jina.ai/";

export async function webFetchText(url: string, ms = 15000): Promise<string> {
  let r: Response;
  try {
    r = await fetch(url, { signal: AbortSignal.timeout(ms) });
  } catch (e) {
    // a refused read is a TypeError ("Load failed" in Safari, "Failed to fetch" in Chrome); a timeout is not one
    if (!(e instanceof TypeError)) throw e;
    r = await fetch(READER + url, { headers: { "X-Return-Format": "html" }, signal: AbortSignal.timeout(30000) });
  }
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}
