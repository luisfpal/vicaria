// A link that is a file, or a page that only stands for one: the address of that file. A paper's page on arXiv,
// alphaXiv or Hugging Face is the paper, and a free book's page on Project Gutenberg or the Internet Archive is the book.
export function fileLink(url: string): string | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const at = u.hostname.toLowerCase().replace(/^(www|m|export)\./, "") + u.pathname;
  const paper = at.match(/^(?:(?:arxiv|alphaxiv)\.org\/(?:abs|pdf|html|overview)|huggingface\.co\/papers)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[a-z]{2})?\/\d{7})(?:v\d+)?)/i)?.[1];
  if (paper) return `https://arxiv.org/pdf/${paper}`;
  const book = at.match(/^gutenberg\.org\/(?:ebooks|files|cache\/epub)\/(\d+)/)?.[1];
  if (book) return `https://www.gutenberg.org/ebooks/${book}.epub3.images`;
  const scan = at.match(/^archive\.org\/details\/([\w.-]+)/)?.[1];
  if (scan) return `https://archive.org/download/${scan}/${scan}.pdf`;
  return /\.(pdf|epub)$|\/pdf(\/|$)/i.test(u.pathname) ? url : null;
}

// A page that only stands for something Vicaria cannot give, whatever the site answers: a book somebody sells or
// describes, music, a whole channel, a post that its site shows in its own app. Said at once (article.<answer>), never
// saved as the page around it: an Amazon link once became 35 minutes of delivery dates.
export function neverAnItem(url: string): "book" | "music" | "oneVideo" | "closed" | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile)\./, ""), at = host + u.pathname.toLowerCase();
  if (/^(amazon|audible)\.(com?\.)?[a-z]{2,3}$|^(a\.co|amzn\.[a-z]+|books\.apple\.com|books\.google\.[a-z.]+)$/.test(host)) return "book";
  if (/^(goodreads\.com\/(\w\w\/)?book\/|openlibrary\.org\/(works|books)\/|standardebooks\.org\/ebooks\/[^/]+\/[^/]+|archive\.org\/details\/|play\.google\.com\/store\/books|barnesandnoble\.com\/w\/|bookshop\.org\/(p|a)\/|kobo\.com\/.*ebook)/.test(at)) return "book";
  if (/^open\.spotify\.com\/(intl-\w+\/)?(track|album|artist|playlist)\/|^music\.apple\.com\//.test(at)) return "music";
  if (/^(music\.)?youtube\.com\/(@|channel\/|c\/|user\/|playlist)/.test(at)) return "oneVideo";
  return /(^|\.)(tiktok|instagram|facebook|threads|snapchat|pinterest|reddit)\.(com|net)$|^(redd\.it|fb\.watch|pin\.it)$/.test(host) ? "closed" : null;
}
