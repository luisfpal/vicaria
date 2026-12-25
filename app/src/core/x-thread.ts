// The thread a post on X belongs to: all that its author wrote in a row, from the first post to the last, whichever of
// them was shared. The service (FxTwitter) answers with some thirty posts and does not say that there are more, so it is
// asked again from either end until there are none.
import type { XArticleBlock } from "./article";

export interface XPost {
  id?: string;
  url?: string;
  text?: string;
  author?: { name?: string; screen_name?: string };
  replying_to?: { screen_name?: string; status?: string } | null;
  article?: {
    title?: string;
    preview_text?: string;
    cover_media?: { media_info?: { original_img_url?: string } };
    content?: { blocks?: XArticleBlock[]; entityMap?: unknown };
    media_entities?: { media_id?: string; media_info?: { original_img_url?: string } }[];
  };
  quote?: XPost;
  lang?: string;
  media?: { all?: { type?: string; url?: string; altText?: string; thumbnail_url?: string; duration?: number }[]; photos?: { url?: string; altText?: string }[] };
}
export interface XThread { posts: XPost[]; answers?: XPost } // answers: somebody else's post that the first one replies to

const API = "https://api.fxtwitter.com";

export async function xThread(user: string, id: string, fetchText: (url: string) => Promise<string>): Promise<XThread | null> {
  const all = new Map<string, XPost>(), asked = new Set<string>();
  const ask = async (at: string) => {
    if (asked.has(at)) return false;
    asked.add(at);
    const { status, thread } = JSON.parse(await fetchText(`${API}/2/thread/${at}`)) as { status?: XPost; thread?: XPost[] | null };
    for (const p of [...(thread ?? []), status]) if (p?.id && p.author) all.set(p.id, p); // a deleted post has neither
    return true;
  };
  // the author's posts on both sides of the shared one, without a break; ids grow with time
  const row = () => {
    const posts = [...all.values()].sort((a, b) => a.id!.length - b.id!.length || (a.id! < b.id! ? -1 : 1));
    const at = posts.findIndex(p => p.id === id), his = (p?: XPost) => p?.author?.screen_name === posts[at].author!.screen_name;
    let from = at, to = at + 1;
    while (his(posts[from - 1])) from--;
    while (his(posts[to])) to++;
    return posts.slice(from, to);
  };

  try { await ask(id); } catch (e) { if (!/\b404\b/.test(String(e))) throw e; }
  if (!all.has(id)) { // the address of a single post, which is older and has no thread
    const { tweet } = JSON.parse(await fetchText(`${API}/${user}/status/${id}`)) as { tweet?: XPost };
    return tweet ? { posts: [tweet] } : null;
  }
  let posts = row();
  while (posts.length > 1 && await ask(posts[posts.length - 1].id!)) posts = row();
  const goesOn = (p: XPost) => p.replying_to?.screen_name === p.author!.screen_name;
  while (goesOn(posts[0]) && await ask(posts[0].id!)) posts = row();
  return { posts, answers: goesOn(posts[0]) ? undefined : all.get(posts[0].replying_to?.status ?? "") };
}
