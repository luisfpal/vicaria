// The keyboard of an iPhone, an iPad or a phone's browser lies over the page, which keeps its height: whatever is docked
// at the bottom is under the keys, or moves there once iOS stops holding the page up (after the first letters typed).
// Everything docked keeps clear of --sab, which counts --keys, the part of the page the keyboard covers. The Android app
// needs none of this: MainActivity gives the page the room above the keys. Loaded at the first tap in a field.
const seen = window.visualViewport, root = document.documentElement;
const fit = () => {
  const under = Math.round(root.clientHeight - seen!.height - seen!.offsetTop);
  if (under > 60 && seen!.scale < 1.2) root.style.setProperty("--keys", `${under}px`); else root.style.removeProperty("--keys");
};
// iOS slides the page up for the keyboard, shows what lies under the page's lower edge behind its glass keys, and cuts
// everything fixed at that edge: the library or the text showed through under a sheet or a panel. The page itself carries
// their colour on, from that edge down.
const strip = document.createElement("div");
const fill = () => {
  const up = innerWidth < 700 && root.clientHeight - seen!.height > 120 && seen!.scale < 1.2, over = up && [...document.querySelectorAll<HTMLElement>(".sheetwrap > .sheet, .panel")].pop();
  if (!over) { strip.remove(); return; }
  strip.style.cssText = `position:absolute;left:0;right:0;z-index:99;height:60vh;top:${seen!.pageTop - seen!.offsetTop + root.clientHeight}px;background:${getComputedStyle(over).backgroundColor}`;
  if (!strip.isConnected) document.body.append(strip);
};
if (seen && !("VicariaInsets" in window)) { const all = () => { fit(); fill(); }; seen.addEventListener("resize", all); seen.addEventListener("scroll", all); addEventListener("scroll", all, { passive: true }); all(); }
export {};
