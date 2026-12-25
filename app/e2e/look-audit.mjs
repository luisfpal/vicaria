// What a person would call broken or cheap on a rendered screen, measured from the page itself.
//
//   import { look, sheet, SETUPS } from "./look-audit.mjs";
//   const found = await look(page, "podcast, speed", { dir: "shots", setup: "phone" });
//
// Each rule is a complaint that reached the person who uses the product, so none of them is a matter of style:
//   see-through      text behind a floating panel can be read through it (two captures compared, with and without it)
//   covers-own       a panel lies over a control of the bar it was opened from
//   wrapped          a row of buttons broken over several lines (a wall of pills)
//   crowded          more controls than the budget in one panel or one bar
//   cut              words cut by their box, on either side; a control whose label ends in "..."
//   overlap          two texts drawn over each other
//   off-screen       a control or a text that runs past the edge of the screen
//   under-bar        a control under the system's navigation bar or home indicator
//   touching         two fields of a form with nothing between them
//   small-target     on a touch screen, a control whose real hit area is under 44 px (HIG)
//   twice            the same action, or the same sentence, shown two times on one screen
//   raw              markup, JSON, undefined, unfilled {placeholders}, exit codes or long addresses shown to a reader
//   emoji-icon       an emoji or a typed symbol used as an icon inside a control
//   side-band        a picture or a video narrower than the column it stands alone in, on a phone
// It measures what is on the screen now: the caller opens each state (panel, sheet, end of the scroll) and calls look().

export const SETUPS = {
  // width and height in CSS px, the insets the system takes, touch, theme
  "android-dark": { width: 412, height: 915, dpr: 2, top: 40, bottom: 48, touch: true, scheme: "dark" }, // three-button bar
  "android": { width: 412, height: 915, dpr: 2, top: 52, bottom: 24, touch: true, scheme: "light" },     // gesture bar
  "small": { width: 360, height: 640, dpr: 2, top: 24, bottom: 48, touch: true, scheme: "light" },
  "iphone": { width: 402, height: 874, dpr: 2, top: 62, bottom: 34, touch: true, scheme: "light" },
  "ipad": { width: 834, height: 1194, dpr: 1, top: 24, bottom: 20, touch: true, scheme: "light" },
  "desktop": { width: 1440, height: 900, dpr: 1, top: 0, bottom: 0, touch: false, scheme: "light" },
  "desktop-dark": { width: 1280, height: 800, dpr: 1, top: 0, bottom: 0, touch: false, scheme: "dark" },
};
export const BUDGET = { panel: 4, bar: 7 };

function inPage({ top, bottom, touch, budget, atEnd }) {
  const W = document.documentElement.clientWidth || innerWidth, H = innerHeight, out = [], seenKey = new Set();
  const say = s => (s || "").replace(/\s+/g, " ").trim();
  const name = el => say(el.getAttribute?.("aria-label") || el.innerText || el.textContent || el.getAttribute?.("title") || el.getAttribute?.("placeholder") || "");
  const where = el => { const c = typeof el.className === "string" ? el.className : el.className?.baseVal || ""; return `${el.tagName.toLowerCase()}${c.trim() ? "." + c.trim().split(/\s+/).slice(0, 2).join(".") : ""}`; };
  const add = (rule, el, detail) => { const k = rule + where(el) + detail; if (!seenKey.has(k)) { seenKey.add(k); out.push({ rule, where: where(el), detail }); } };
  const shown = el => el.checkVisibility ? el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true, opacityProperty: true, visibilityProperty: true }) : !!el.offsetParent;
  const cs = el => getComputedStyle(el);
  const hit = (a, b, m = 0) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > m && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > m;
  const inView = r => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W;
  // the floating layer an element belongs to: a bar, a sheet, a dialog, a popover; null for the page itself
  const layers = new Map();
  const layer = el => {
    if (!el || el === document.body || el === document.documentElement) return null;
    if (layers.has(el)) return layers.get(el);
    const s = cs(el), role = el.getAttribute("role");
    const z = parseInt(s.zIndex, 10) || 0;
    const own = role === "dialog" || role === "menu" || role === "listbox" || el.matches?.("dialog[open],[popover]") || s.position === "fixed" || s.position === "sticky" || (s.position === "absolute" && z >= 10 && (s.boxShadow !== "none" || s.borderTopWidth !== "0px"));
    const v = own ? el : layer(el.parentElement);
    layers.set(el, v); return v;
  };
  const scroller = (el, axis) => { for (let e = el; e && e !== document.body; e = e.parentElement) { const o = cs(e)[axis === "x" ? "overflowX" : "overflowY"]; if ((o === "auto" || o === "scroll") && (axis === "x" ? e.scrollWidth > e.clientWidth + 1 : e.scrollHeight > e.clientHeight + 1)) return e; } return null; };

  // ---- the texts on the screen ----
  const texts = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const el = n.parentElement;
    if (!el || !n.data.trim() || el.closest("script,style,noscript,template,option,[aria-hidden=true] textarea")) continue;
    if (!shown(el)) continue;
    const r = document.createRange(); r.selectNodeContents(n);
    const all = [...r.getClientRects()].filter(x => x.width > 1 && x.height > 1 && inView(x));
    if (!all.length) continue;
    // the part of each line that the boxes around it let through
    const rects = all.map(x => { let q = { left: x.left, right: x.right, top: x.top, bottom: x.bottom }; for (let e = el; e && e !== document.body; e = e.parentElement) { const c = cs(e); if (c.display === "inline") continue; const b = e.getBoundingClientRect(); if (c.overflowX !== "visible") q = { ...q, left: Math.max(q.left, b.left), right: Math.min(q.right, b.right) }; if (c.overflowY !== "visible") q = { ...q, top: Math.max(q.top, b.top), bottom: Math.min(q.bottom, b.bottom) }; if (c.position === "fixed") break; } return { ...q, width: q.right - q.left, height: q.bottom - q.top }; }).filter(x => x.width > 1 && x.height > 1);
    // words for a screen reader only, clipped to a dot, are not on the screen
    const b = el.getBoundingClientRect(); if (b.width <= 2 || b.height <= 2 || /inset|rect\(0/.test(cs(el).clipPath + cs(el).clip)) continue;
    texts.push({ el, text: say(n.data), all, rects, layer: layer(el) });
  }
  // ---- the controls on the screen: what a finger can reach, topmost at its own middle ----
  const SEL = "button,a[href],input:not([type=hidden]),select,textarea,summary,[role=button],[role=slider],[role=switch],[role=tab],[role=menuitem],[role=option]";
  const controls = [...document.querySelectorAll(SEL)].filter(el => {
    if (!shown(el)) return false;
    const r = el.getBoundingClientRect(); if (!inView(r) || r.width < 2 || r.height < 2) return false;
    if (el.matches("input[type=file]")) return false;
    const x = Math.min(W - 1, Math.max(0, (Math.max(r.left, 0) + Math.min(r.right, W)) / 2)), y = Math.min(H - 1, Math.max(0, (Math.max(r.top, 0) + Math.min(r.bottom, H)) / 2));
    const t = document.elementFromPoint(x, y);
    return !!t && (el === t || el.contains(t) || t.contains(el) && !t.matches("body,html,main") || !!t.closest("label")?.contains(el));
  }).filter((el, _, all) => !all.some(o => o !== el && o.contains(el) && o.matches("button,a[href]")));
  const line = p => { while (p?.tagName === "SPAN" && cs(p).display === "inline") p = p.parentElement; return p; }; // an inline wrapper does not end the sentence
  const inText = el => (el.tagName === "A" || el.tagName === "BUTTON" && !!el.closest("p,li,blockquote")) && cs(el).display.startsWith("inline") && say(line(el.parentElement)?.textContent).length > name(el).length + 8;

  // ---- floating panels, for the capture test ----
  const panels = [...new Set([...document.querySelectorAll("*")].filter(el => layer(el) === el && shown(el)))].filter(el => {
    const r = el.getBoundingClientRect(); if (!inView(r) || r.width <= 60 || r.height <= 28 || parseInt(cs(el).zIndex, 10) < 0) return false; // below the page: its background
    if (r.width * r.height >= W * H * 0.98 && !texts.some(t => t.layer === el)) return false; // a dimmer over the whole screen is meant to be seen through
    // under a sheet or a dimmer it is not what the reader looks at now
    const at = [[.5, .5], [.2, .5], [.8, .5], [.5, .25], [.5, .75]].map(([x, y]) => document.elementFromPoint(Math.min(W - 1, Math.max(0, r.left + r.width * x)), Math.min(H - 1, Math.max(0, r.top + r.height * y)))), over = t => t && !el.contains(t) && !t.contains(el);
    return at.filter(over).length < 3;
  });
  panels.forEach((el, i) => el.setAttribute("data-look-panel", i));
  const boxes = panels.map((el, i) => { const r = el.getBoundingClientRect(); 
    // glass that really blurs: its own backdrop filter, and none above it (a filter inside a filtered parent blurs nothing)
    const blur = e => +(/blur\(([\d.]+)px/.exec(cs(e).backdropFilter || cs(e).webkitBackdropFilter || "")?.[1] || 0);
    let nested = false; for (let e = el.parentElement; e; e = e.parentElement) if (blur(e) || cs(e).filter !== "none") nested = true;
    // what lies over it is in front of it, not behind it
    const mine = el.getBoundingClientRect(), over = panels.filter(q => q !== el && !el.contains(q) && !q.contains(el)).map(q => q.getBoundingClientRect()).filter(q => hit(mine, q)).filter(q => { const t = document.elementFromPoint((Math.max(mine.left, q.left, 0) + Math.min(mine.right, q.right, W)) / 2, (Math.max(mine.top, q.top, 0) + Math.min(mine.bottom, q.bottom, H)) / 2); return t && !el.contains(t); }).map(q => [q.left - Math.max(0, mine.left) - 44, q.top - Math.max(0, mine.top) - 44, q.right - Math.max(0, mine.left) + 44, q.bottom - Math.max(0, mine.top) + 60]); // with its shadow
    return { i, over, where: where(el), r: parseFloat(cs(el).borderTopLeftRadius) || 0, glass: blur(el) >= 12 && !nested, x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(W, r.right) - Math.max(0, r.left), h: Math.min(H, r.bottom) - Math.max(0, r.top) }; });

  // ---- cut, overlap, off-screen ----
  for (const t of texts) {
    const long = t.text.length > 60 ? t.text.slice(0, 57) + "..." : t.text;
    const ctl = t.el.closest(SEL);
    let ellipsis = false, lines = t.all; // the lines still in view: what a list has scrolled away is not cut by what holds the list
    for (let e = t.el; e && e !== document.body; e = e.parentElement) {
      const s = cs(e), hx = /hidden|clip/.test(s.overflowX), hy = /hidden|clip/.test(s.overflowY);
      if (s.textOverflow === "ellipsis" && hx && e.scrollWidth > e.clientWidth + 1) { ellipsis = true; if (ctl && !ctl.closest("li,[role=listitem],[role=option],article") && ctl.contains(e)) add("cut", ctl, `the label is cut short: "${long}"`); }
      if (/auto|scroll/.test(s.overflowX) && e.scrollWidth > e.clientWidth + 1) break;
      if (/auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1) { const b = e.getBoundingClientRect(); lines = lines.filter(r => r.top < b.bottom - 3 && r.bottom > b.top + 3); }
      if (s.webkitLineClamp && s.webkitLineClamp !== "none") break;
      if (!hx && !hy) continue;
      const b = e.getBoundingClientRect(); if (b.width < 3 || b.height < 3) break;
      for (const r of lines) {
        if (hx && !ellipsis && (r.left < b.left - 2 || r.right > b.right + 2) && r.top < b.bottom && r.bottom > b.top) { add("cut", t.el, `cut at the side by ${where(e)}: "${long}"`); break; }
        if (hy && !/auto|scroll/.test(s.overflowY) && r.top < b.bottom - 3 && r.bottom > b.bottom + 4) { add("cut", t.el, `cut through the line by ${where(e)}: "${long}"`); break; }
      }
      if (ellipsis) break;
    }
    if (!scroller(t.el, "x") && !ellipsis) for (const r of t.all) if (r.right > W + 1 || r.left < -1) { add("off-screen", t.el, `text past the edge: "${long}"`); break; }
  }
  for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
    const a = texts[i], b = texts[j];
    if (a.layer !== b.layer || a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el) || a.el.closest("svg.sg,canvas") !== b.el.closest("svg.sg,canvas")) continue;
    for (const x of a.rects) for (const y of b.rects) {
      const w = Math.min(x.right, y.right) - Math.max(x.left, y.left), h = Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top);
      if (w > 4 && h > Math.min(x.height, y.height) * 0.35) { const top = document.elementFromPoint((Math.max(x.left, y.left) + Math.min(x.right, y.right)) / 2, (Math.max(x.top, y.top) + Math.min(x.bottom, y.bottom)) / 2); if (top && (a.el.contains(top) || b.el.contains(top) || top.contains(a.el) && top.contains(b.el))) add("overlap", a.el, `"${a.text.slice(0, 40)}" over "${b.text.slice(0, 40)}"`); }
    }
  }
  // two fields or menus of a form, one right under the other with nothing between them
  const fields = [...document.querySelectorAll("select,textarea,input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file])")].filter(e => { const r = e.getBoundingClientRect(); return shown(e) && r.width > 40 && r.height > 20; }); // also below the fold
  for (const a of fields) for (const b of fields) {
    const x = a.getBoundingClientRect(), y = b.getBoundingClientRect(), gap = y.top - x.bottom;
    if (a !== b && gap > -2 && gap < 4 && Math.min(x.right, y.right) - Math.max(x.left, y.left) > 20) add("touching", b, `"${name(b).slice(0, 30) || where(b)}" touches "${name(a).slice(0, 30) || where(a)}" above it`);
  }
  const small = new Map();
  for (const el of controls) {
    const r = el.getBoundingClientRect();
    if (!scroller(el, "x") && (r.right > W + 1 || r.left < -1)) add("off-screen", el, `${name(el).slice(0, 40) || where(el)} runs past the edge by ${Math.round(Math.max(r.right - W, -r.left))} px`);
    // in the page itself only the end of the scroll counts: anywhere else the reader scrolls it clear
    const floats = !!layer(el) && !scroller(el, "y");
    if (bottom && (floats || atEnd) && r.top < H && r.bottom > H - bottom + 2) add("under-bar", el, `${name(el).slice(0, 40) || where(el)} is under the system bar by ${Math.round(r.bottom - (H - bottom))} px`);
    if (top && floats && r.bottom > 0 && r.top < top - 2) add("under-bar", el, `${name(el).slice(0, 40) || where(el)} is under the status bar by ${Math.round(top - r.top)} px`);
    if (touch && !inText(el) && !el.disabled) {
      // the real hit area, whatever draws it (padding, a pseudo-element, a label): walk out from the middle until it ends
      const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
      // the part of it that a scrolling box lets through now: the rest comes with a scroll
      const past = [scroller(el, "x"), scroller(el, "y")].map((e, k) => { if (!e || e === document.documentElement) return () => false; const q = e.getBoundingClientRect(); return k ? (x, y) => y < q.top && e.scrollTop > 0 || y > q.bottom - 1 && e.scrollTop + e.clientHeight < e.scrollHeight - 1 : x => x < q.left && e.scrollLeft > 0 || x > q.right - 1 && e.scrollLeft + e.clientWidth < e.scrollWidth - 1; });
      const own = (x, y) => { if (x < 0 || y < 0 || x >= W || y >= H || past.some(f => f(x, y))) return true; const t = document.elementFromPoint(x, y); if (!t || !floats && layer(t) && layer(t) !== layer(el)) return true; /* a bar floats over this part: scrolling clears it */ return (el === t || el.contains(t) || !!t.closest("label")?.contains(el)); };
      if (!own(cx, cy) || past.some(f => f(cx, cy))) continue; // its middle is under a bar now: scrolling brings it out
      let by = null; const reach = (dx, dy) => { let k = 0; while (k < 24 && own(cx + dx * k, cy + dy * k)) k++; if (k < 21) by = document.elementFromPoint(cx + dx * k, cy + dy * k); return k; };
      const w = reach(-1, 0) + reach(1, 0), h = reach(0, -1) + reach(0, 1);
      if (w < 42 || h < 42) if (!el.matches("input[type=checkbox],input[type=radio]") || !el.closest("label")) { const home = layer(el) || el.closest("section,article,nav,main,form") || document.body; (small.get(home) || small.set(home, []).get(home)).push(`${name(el).slice(0, 22) || where(el)} ${w}x${h}${by ? ` (then ${where(by)})` : ""}`); }
    }
    const label = [...el.querySelectorAll("*"), el].filter(e => ![...e.children].length || e === el).map(e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join("")).join(" ");
    const sym = label.match(/\p{Extended_Pictographic}|[\u25A0-\u25FF\u2190-\u21FF\u2700-\u27BF\u2B00-\u2BFF]/u);
    if (sym && !/[©®™]/.test(sym[0])) add("emoji-icon", el, `"${sym[0]}" typed as an icon in "${name(el).slice(0, 40)}"`);
  }

  for (const [home, list] of small) add("small-target", home, `${list.length} under 44 px: ${list.slice(0, 6).join(", ")}${list.length > 6 ? ", ..." : ""}`);

  // ---- wrapped rows and budgets ----
  const groups = new Map();
  for (const el of controls) { let p = el.parentElement; while (p && p.children.length === 1 && p !== document.body) p = p.parentElement; if (p) (groups.get(p) || groups.set(p, []).get(p)).push(el); }
  for (const [p, els] of groups) {
    if (els.length < 3 || p.closest("table,.prose")) continue;
    const rs = els.map(e => e.getBoundingClientRect());
    const pw = p.getBoundingClientRect().width, rows = [];
    for (const r of rs) { const m = (r.top + r.bottom) / 2; if (!rows.some(y => Math.abs(y - m) < r.height / 2)) rows.push(m); }
    if (rows.length > 1 && rs.every(r => r.width < pw * 0.8 && r.height < 72) && cs(p).display !== "grid" && rs.some((r, i) => i && Math.abs((r.top + r.bottom) / 2 - (rs[i - 1].top + rs[i - 1].bottom) / 2) < 4)) add("wrapped", p, `${els.length} buttons over ${rows.length} lines: ${els.slice(0, 4).map(e => name(e).slice(0, 16)).join(", ")}...`);
  }
  for (const el of panels) {
    const mine = controls.filter(c => layer(c) === el), r = el.getBoundingClientRect(), s = cs(el);
    if (!mine.length || r.height > H * 0.62 || el.getAttribute("role") === "menu" || el.getAttribute("role") === "listbox") continue;
    const bar = s.position === "sticky" || (r.width > W * 0.6 && r.height < 130 && s.position === "fixed");
    const max = bar ? budget.bar : budget.panel;
    if (mine.length > max) add("crowded", el, `${mine.length} controls in one ${bar ? "bar" : "panel"} (budget ${max}): ${mine.map(c => name(c).slice(0, 14)).join(", ").slice(0, 160)}`);
    // the panel over a control of the bar that opened it
    if (s.position === "absolute") { const home = layer(el.parentElement); if (home) for (const c of home.querySelectorAll(SEL)) { if (el.contains(c) || !shown(c)) continue; if (hit(r, c.getBoundingClientRect(), 3)) add("covers-own", el, `lies over "${name(c).slice(0, 40) || where(c)}" of the bar it opened from`); } }
  }

  // ---- the same thing twice ----
  const byName = new Map();
  for (const el of controls) { const n = name(el).toLowerCase(); if (n.length > 1 && n.length < 60 && !/^\d/.test(n)) (byName.get(n) || byName.set(n, []).get(n)).push(el); }
  for (const [n, els] of byName) {
    const kinds = new Set(els.map(e => where(e.parentElement) + "/" + where(e)));
    if (els.length > 1 && els.length < 4 && kinds.size > 1) add("twice", els[1], `"${n}" is offered ${els.length} times: ${[...kinds].join(" and ").slice(0, 120)}`);
  }
  const lines = new Map();
  const covered = t => { const q = t.rects[0]; if (!q) return true; const at = document.elementFromPoint((q.left + q.right) / 2, (q.top + q.bottom) / 2); return !!at && layer(at) !== t.layer && !at.contains(t.el); }; // under a bar now
  for (const t of texts) if (t.text.length > 14 && !t.el.closest("[aria-hidden=true]") && !covered(t)) { const k = t.text.toLowerCase(); if (lines.has(k) && lines.get(k) !== t.el && !lines.get(k).contains(t.el)) add("twice", t.el, `the same words are shown twice: "${t.text.slice(0, 60)}"`); else lines.set(k, t.el); }

  // ---- machine text ----
  const RAW = [[/\*\*\S|\S\*\*|__\w+__|^#{1,6}\s+\S/, "markdown"], [/[{[]\s*"[\w-]+"\s*:/, "JSON"], [/\bundefined\b|\bNaN\b|\[object \w+\]|\bnull\b(?=[.,)]|$)/, "a missing value"], [/<\/?(?:br|p|div|span|b|i|a|h\d)\b[^>]*>/i, "HTML"], [/&(?:amp|nbsp|lt|gt|quot|#\d+);/, "an HTML entity"], [/\{\{[^}]*\}\}|(?:^|\s)\{[a-z]+\}/i, "an unfilled placeholder"], [/exit(?:ed)? (?:with )?(?:status|code)|TypeError|ReferenceError|stack trace|ECONN|errno/i, "a machine error"], [/https?:\/\/\S{48,}/, "a long address"], [/\bPAGE \d+ ?\/ ?\d+/i, "a page marker from a scan"]];
  for (const t of texts) { if (t.el.closest("pre,code,textarea,.katex")) continue; for (const [re, what] of RAW) if (re.test(t.text)) add("raw", t.el, `${what}: "${t.text.slice(0, 80)}"`); }

  // ---- pictures that leave side bands on a phone ----
  if (W < 600) for (const el of document.querySelectorAll("img,video,iframe,figure svg,figure canvas")) {
    if (!shown(el)) continue; const r = el.getBoundingClientRect(); if (!inView(r) || r.width < 120 || r.height < 90) continue;
    let p = el.parentElement; while (p && p !== document.body && (cs(p).display.startsWith("inline") || p.getBoundingClientRect().width <= r.width + 2)) p = p.parentElement;
    if (!p || [...p.children].some(c => !c.contains(el) && [...c.querySelectorAll("img,svg,canvas,video")].some(i => Math.abs(i.getBoundingClientRect().width - r.width) < 4))) continue; // the last picture of a grid
    const s = cs(p), b = p.getBoundingClientRect(), room = b.width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight);
    const beside = [...p.children].some(c => !c.contains(el) && c.getBoundingClientRect().width > 8 && Math.abs(c.getBoundingClientRect().top - r.top) < r.height * 0.8 && !hit(c.getBoundingClientRect(), r));
    if (!beside && r.width < room * 0.85 && room - r.width > 40) add("side-band", el, `${Math.round(r.width)} px wide in a column of ${Math.round(room)}`);
  }
  const words = texts.filter(t => !t.el.closest(".prose")).reduce((n, t) => n + t.text.split(/\s+/).length, 0);
  if (document.scrollingElement.scrollWidth > W + 1) out.push({ rule: "off-screen", where: "page", detail: `the page scrolls sideways by ${document.scrollingElement.scrollWidth - W} px` });
  return { found: out, boxes, stats: { controls: controls.length, words } };
}

// Two captures of a panel, with everything behind it and with nothing: what differs in fine detail is text that shows
// through. A real blur leaves only slow changes of tone, which stay under the threshold.
const HIDE = i => `body *{visibility:hidden!important}[data-look-panel="${i}"],[data-look-panel="${i}"] *{visibility:visible!important}`;
const SAME = i => `[data-look-panel="${i}"],[data-look-panel="${i}"] *{visibility:visible!important}`;
const FREEZE = "*,*::before,*::after{animation:none!important;transition:none!important;caret-color:transparent!important}";
async function seeThrough(page, box, bench) {
  const clip = { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.w), height: Math.round(box.h) };
  if (clip.width < 8 || clip.height < 8) return 0;
  const shot = async css => { const h = await page.addStyleTag({ content: FREEZE + css }); await page.waitForTimeout(60); const b = await page.screenshot({ clip, animations: "disabled" }); await h.evaluate(e => e.remove()); return "data:image/png;base64," + b.toString("base64"); };
  const [a, b] = [await shot(SAME(box.i)), await shot(HIDE(box.i))];
  return bench.evaluate(async ([a, b, k, radius, over]) => {
    const px = async u => { const i = new Image(); i.src = u; await i.decode(); const c = document.createElement("canvas"); c.width = i.width; c.height = i.height; const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(i, 0, 0); return { d: g.getImageData(0, 0, i.width, i.height).data, w: i.width, h: i.height }; };
    const [A, B] = await Promise.all([px(a), px(b)]); if (A.w !== B.w || A.h !== B.h) return 0;
    const lum = P => { const o = new Float32Array(P.w * P.h); for (let i = 0; i < o.length; i++) o[i] = 0.299 * P.d[i * 4] + 0.587 * P.d[i * 4 + 1] + 0.114 * P.d[i * 4 + 2]; return o; };
    const la = lum(A), lb = lum(B), W = A.w, H = A.h, s = W / k, R = Math.min(radius * s, W / 2, H / 2), pad = Math.ceil(2 * s);
    // inside the rounded shape: what shows past its corners is the page, not a leak
    const inside = (x, y) => { if (x < pad || y < pad || x >= W - pad || y >= H - pad) return false; const dx = Math.max(R - x, x - (W - R), 0), dy = Math.max(R - y, y - (H - R), 0); return dx * dx + dy * dy <= (R - pad) * (R - pad) || !dx || !dy; };
    let edges = 0, n = 0;
    for (let y = 0; y < H; y++) for (let x = 3; x < W - 3; x++) {
      if (!inside(x, y) || over.some(q => x / s >= q[0] && y / s >= q[1] && x / s <= q[2] && y / s <= q[3])) continue; const i = y * W + x; n++;
      if (Math.abs((la[i + 1] - lb[i + 1]) - (la[i - 1] - lb[i - 1])) <= 10) continue;
      let own = false; for (let q = -2; q <= 2 && !own; q++) own = Math.abs(lb[i + q + 1] - lb[i + q - 1]) > 4; // an edge of the panel's own drawing
      if (!own) edges++;
    }
    return n ? edges / n : 0;
  }, [a, b, clip.width, box.r || 0, box.over || []]);
}

// Chromium's small headless shell draws sharp ghosts through a real blur; the full browser (channel: "chromium") and a
// phone do not. A renderer that fails on a known good panel is not asked about blurred ones.
const GLASS = `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0;background:#fff"><p style="margin:0;font:17px/1.5 system-ui">${"Rome imported grain from Egypt on a schedule. ".repeat(14)}</p><div data-look-panel="0" style="position:fixed;left:10px;top:30px;width:300px;height:70px;background:#ffffffb8;backdrop-filter:blur(20px)"></div>`;
async function blurs(context, bench) {
  const p = await context.newPage(); await p.setContent(GLASS); await p.waitForTimeout(100);
  const e = await seeThrough(p, { i: 0, x: 10, y: 30, w: 300, h: 70 }, bench); await p.close(); return e < 0.002;
}

const report = [];
const benches = new Map(); // a spare page for each context, so several setups can be walked side by side
export async function look(page, name, { dir = "", setup = "", budget = {}, allow = [], atEnd = false } = {}) {
  const s = SETUPS[setup] || {};
  await page.evaluate(() => document.fonts?.ready); await page.waitForTimeout(250);
  const r = await page.evaluate(inPage, { top: s.top || 0, bottom: s.bottom || 0, touch: !!s.touch, budget: { ...BUDGET, ...budget }, atEnd });
  let spare = benches.get(page.context());
  if (!spare || spare.page.isClosed()) { const q = await page.context().newPage(); spare = { page: q, trusted: await blurs(page.context(), q) }; benches.set(page.context(), spare); if (!spare.trusted) console.error("look: this browser does not blur what is behind glass (use Playwright's full Chromium: channel \"chromium\"), so see-through is not judged on glass"); await page.bringToFront(); }
  const { page: bench, trusted } = spare;
  for (const b of r.boxes) { if (b.glass && !trusted) continue; const e = await seeThrough(page, b, bench); if (e > 0.002) r.found.push({ rule: "see-through", where: b.where, detail: `what lies behind can be read through it (${(e * 100).toFixed(1)}% of its pixels are edges from behind)` }); }
  const found = r.found.filter(f => !allow.some(a => a.rule === f.rule && new RegExp(a.where).test(f.where + " " + f.detail)));
  let file = "";
  if (dir) { file = `${dir}/${[setup, name].filter(Boolean).join("-").replace(/[^\w]+/g, "-").toLowerCase()}.png`; const h = await page.addStyleTag({ content: FREEZE }); await page.waitForTimeout(60); await page.screenshot({ path: file, animations: "disabled" }); await h.evaluate(e => e.remove()); }
  await page.evaluate(() => document.querySelectorAll("[data-look-panel]").forEach(e => e.removeAttribute("data-look-panel")));
  report.push({ setup, name, file, found, stats: r.stats });
  return found;
}
export const looked = () => report;

// Every screen of a run on one picture per setup, with what was found under each: the thing to look at and to hand to a critic.
export async function sheet(context, dir, { columns = 5, width = 300 } = {}) {
  const fs = await import("node:fs"), out = [];
  for (const setup of [...new Set(report.map(r => r.setup))]) {
    const cells = report.filter(r => r.setup === setup && r.file).map(r => `<figure><img src="data:image/png;base64,${fs.readFileSync(r.file).toString("base64")}"><figcaption><b>${r.name}</b> ${r.stats.controls} controls, ${r.stats.words} words${r.found.map(f => `<br><i>${f.rule}</i> ${f.detail.replace(/</g, "&lt;").slice(0, 90)}`).join("")}</figcaption></figure>`);
    if (!cells.length) continue;
    const p = await context.newPage(); await p.setViewportSize({ width: columns * (width + 16) + 16, height: 800 });
    await p.setContent(`<style>body{margin:8px;font:12px/1.35 system-ui;background:#777;display:grid;grid-template-columns:repeat(${columns},${width}px);gap:16px;align-items:start}figure{margin:0;background:#fff}img{width:100%;display:block}figcaption{padding:6px}i{color:#b00;font-style:normal;font-weight:600}</style>${cells.join("")}`);
    await p.waitForTimeout(200); const f = `${dir}/sheet-${setup || "all"}.png`; await p.screenshot({ path: f, fullPage: true }); out.push(f); await p.close();
  }
  return out;
}
