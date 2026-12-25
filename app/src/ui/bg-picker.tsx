// Choosing a reading background: the presets, the reader's photos and how readable the page stays. Loaded only where
// the picker is shown (settings, the reader's text panel), so the first screen carries just the layer (background.tsx).
import { useEffect } from "preact/hooks";
import { use, toast } from "./state";
import { get, put, del } from "../core/idb";
import { AA, AAA, type RGB } from "../core/contrast";
import "../core/i18n-more";
import { t } from "../core/i18n";
import type { Key } from "../core/i18n";
import {
  BG_IMG_PREFIX, PRESETS, bg, bgGallery, bgUrls, cellsOf, css, ensureBgGallery, photoUrl, setBg, useBgLook,
  type BgPhotoEntry,
} from "./background";

async function encodeBgPhoto(file: File): Promise<{ blob: Blob; cells: RGB[] }> {
  const bmp = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(bmp.width * scale));
    c.height = Math.max(1, Math.round(bmp.height * scale));
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob>((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error("no image")), "image/jpeg", 0.85));
    const cells = cellsOf((g, w, h) => g.drawImage(bmp, 0, 0, w, h));
    return { blob, cells };
  } finally {
    bmp.close?.();
  }
}

export async function choosePhotos(files: FileList | File[]) {
  const arr = Array.from(files);
  if (!arr.length) return;
  let list = await ensureBgGallery();
  const urls = { ...bgUrls.get() };
  let last: BgPhotoEntry | null = null;
  let failed = 0;
  for (let i = 0; i < arr.length; i++) {
    try {
      const { blob, cells } = await encodeBgPhoto(arr[i]);
      const id = `p-${Date.now().toString(36)}-${i.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
      await put("images", blob, [BG_IMG_PREFIX, id]);
      await put("kv", blob, "bg:photo").catch(() => {});
      const u = URL.createObjectURL(blob);
      urls[id] = u;
      const entry: BgPhotoEntry = { id, cells };
      list = [...list, entry];
      last = entry;
    } catch {
      failed++;
    }
  }
  if (last) {
    await put("kv", list, "bg:photos");
    bgGallery.set(list);
    bgUrls.set(urls);
    photoUrl.set(urls[last.id]);
    setBg({ kind: "photo", photoId: last.id, cells: last.cells });
  } else if (failed) {
    toast(t("reader.badPicture"));
  }
}

export async function choosePhoto(file: File) {
  await choosePhotos([file]);
}

export async function selectBgPhoto(id: string) {
  const list = await ensureBgGallery();
  const entry = list.find(x => x.id === id);
  if (!entry) return;
  let u = bgUrls.get()[id];
  if (!u) {
    const blob = await get<Blob>("images", [BG_IMG_PREFIX, id]).catch(() => undefined);
    if (blob) {
      u = URL.createObjectURL(blob);
      bgUrls.set({ ...bgUrls.get(), [id]: u });
    }
  }
  if (u) photoUrl.set(u);
  setBg({ kind: "photo", photoId: entry.id, cells: entry.cells });
}

export async function clearPhoto() {
  const list = await ensureBgGallery();
  const curId = bg.get().photoId || list[0]?.id;
  if (!curId) {
    await del("kv", "bg:photo").catch(() => {});
    photoUrl.set("");
    setBg({ kind: "none", photoId: undefined, cells: undefined });
    return;
  }
  const rest = list.filter(x => x.id !== curId);
  await del("images", [BG_IMG_PREFIX, curId]).catch(() => {});
  const urls = { ...bgUrls.get() };
  if (urls[curId]) {
    URL.revokeObjectURL(urls[curId]);
    delete urls[curId];
  }
  bgGallery.set(rest);
  bgUrls.set(urls);
  if (rest.length) {
    await put("kv", rest, "bg:photos");
    const next = rest[rest.length - 1];
    photoUrl.set(urls[next.id] || "");
    setBg({ kind: "photo", photoId: next.id, cells: next.cells });
  } else {
    await del("kv", "bg:photos").catch(() => {});
    await del("kv", "bg:photo").catch(() => {});
    photoUrl.set("");
    setBg({ kind: "none", photoId: undefined, cells: undefined });
  }
}
export function BgPicker() {
  const b = use(bg), url = use(photoUrl), look = useBgLook();
  const gallery = use(bgGallery), urls = use(bgUrls);
  const ratio = look ? look.contrast.toFixed(1) : "";
  useEffect(() => {
    void ensureBgGallery();
  }, [b.kind, b.photoId]);
  const extraPhotos = gallery.length > 1 ? gallery : [];
  return (
    <div class="bgpick">
      <div class="bggrid">
        <button type="button" class={`swb none ${b.kind === "none" ? "on" : ""}`} onClick={() => setBg({ kind: "none" })} aria-label={t("reader.bgNoneLabel")}>{t("reader.bgNone")}</button>
        {Object.entries(PRESETS).map(([k, p]) => { const name = t(("reader.preset." + k) as Key); return <button key={k} type="button" class={`swb ${b.kind === "preset" && b.preset === k ? "on" : ""}`} style={{ backgroundImage: css(p) }} aria-label={name} title={name} onClick={() => setBg({ kind: "preset", preset: k })} />; })}
        {extraPhotos.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            class={`swb ${b.kind === "photo" && b.photoId === item.id ? "on" : ""}`}
            style={urls[item.id] ? { backgroundImage: `url("${urls[item.id]}")` } : undefined}
            aria-label={`${t("reader.bgPhoto")} ${idx + 1}`}
            title={`${t("reader.bgPhoto")} ${idx + 1}`}
            onClick={() => void selectBgPhoto(item.id)}
          />
        ))}
        <label class={`swb photo ${b.kind === "photo" && extraPhotos.length === 0 ? "on" : ""}`} style={b.kind === "photo" && extraPhotos.length === 0 && url ? { backgroundImage: `url("${url}")`, color: "transparent" } : undefined} title={t("reader.bgYourPhoto")}>{extraPhotos.length > 0 ? `+ ${t("reader.bgPhoto")}` : t("reader.bgPhoto")}<input type="file" accept="image/*" multiple hidden onChange={e => { const inp = e.target as HTMLInputElement; const fs = inp.files; if (fs && fs.length) void choosePhotos(fs); inp.value = ""; }} /></label>
      </div>
      {b.kind !== "none" && look && <>
        <label>{t("reader.dim")} <input type="range" min="0" max="0.95" step="0.05" value={look.dim} onInput={e => setBg({ dim: +(e.target as HTMLInputElement).value, auto: false })} /></label>
        <label>{t("reader.blur")} <input type="range" min="0" max="40" step="2" value={b.blur} onInput={e => setBg({ blur: +(e.target as HTMLInputElement).value })} /></label>
        <label class="check"><input type="checkbox" checked={b.auto} onChange={e => setBg({ auto: (e.target as HTMLInputElement).checked })} /> {t("reader.keepReadable")}</label>
        <p class={`contrast ${look.contrast >= AA ? "ok" : "low"}`} role="status">{look.contrast >= AAA ? t("reader.contrastAAA", { ratio }) : look.contrast >= AA ? t("reader.contrastAA", { ratio }) : t("reader.contrastLow", { ratio })}</p>
        <label class="check"><input type="checkbox" checked={b.appWide !== false} onChange={e => setBg({ appWide: (e.target as HTMLInputElement).checked })} /> {t("reader.bgAppWide")}</label>
        <label class="check"><input type="checkbox" checked={b.sync} onChange={e => setBg({ sync: (e.target as HTMLInputElement).checked })} /> {b.kind === "photo" ? t("reader.bgSyncPhoto") : t("reader.bgSync")}</label>
        {b.kind === "photo" && <button class="link danger" onClick={clearPhoto}>{t("reader.removePhoto")}</button>}
      </>}
    </div>
  );
}
