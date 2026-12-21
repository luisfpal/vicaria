// Personal Captures (Clips): phrases, quotes, own thoughts, and gallery images (including bulk imports of hundreds
// of photos at once). Lives cleanly inside Places without polluting the Library, Books shelf, or Reading progress,
// while feeding phrases & extracted image ideas into Library Brain and Daily Review.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { t, lang } from "../core/i18n";
import { allOps, onOp } from "../core/ops";
import { foldThoughts, putThought, type Thought } from "../wiser/data";
import { buildVocab, cleanTags, hasTag, toggled, type TagCount } from "../core/tags";
import {
  acquireClipImageUrl,
  batchDeleteClips,
  batchTagClips,
  deleteClipImageIfUnused,
  downloadClipImage,
  exportClipsZip,
  extractClipImagesWithAi,
  importClipImages,
  peekClipImageUrl,
  releaseClipImageUrl,
  saveTextClip,
  type ClipImportProgress,
} from "../wiser/clips";
import { findSimilarClips, groupClipsBySimilarity } from "../wiser/clip-cluster";
import { dayOf } from "../wiser/budget";
import {
  buildReviewQueue,
  loadReviewState,
  saveReviewState,
  scheduleReview,
  snoozeReview,
  type ReviewGrade,
  type ReviewItem,
  type ReviewState,
} from "../wiser/review";
import { onDoc } from "../core/docs";
import { ReviewDeck } from "./review-deck";
import { TagChips, TagFilter } from "./tagbar";
import { MicButton, useDictation } from "./mic";
import { go, toast } from "./state";

const PAGE_SIZE = 48;
const GROUP_PREVIEW = 12;
type FilterKind = "all" | "phrases" | "images";
type ViewMode = "grid" | "groups";

// Viewport-aware thumbnail: only acquires an ObjectURL when near the viewport and releases its ref on
// unmount/scroll-away so 1,000+ gallery images scroll smoothly without leaking RAM or revoking visible blobs.
function ClipThumb({ imgKey, alt, w, h }: { imgKey: string; alt: string; w?: number; h?: number }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === "undefined" || !!peekClipImageUrl(imgKey, "thumb"));
  const [src, setSrc] = useState<string | null>(() => peekClipImageUrl(imgKey, "thumb"));

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") { setNear(true); return; }
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight + 500 && rect.bottom > -500) setNear(true);
    const obs = new IntersectionObserver(
      entries => {
        const visible = entries.some(e => e.isIntersecting);
        setNear(visible);
      },
      { rootMargin: "500px 0px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [imgKey]);

  useEffect(() => {
    if (!near) { setSrc(null); return; }
    let live = true;
    let acquired = false;
    acquireClipImageUrl(imgKey, "thumb")
      .then(u => {
        if (!live) {
          if (u) releaseClipImageUrl(imgKey, "thumb");
          return;
        }
        if (u) {
          acquired = true;
          setSrc(u);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      if (acquired) releaseClipImageUrl(imgKey, "thumb");
    };
  }, [imgKey, near]);

  const ratio = w && h ? `${w} / ${h}` : "4 / 3";
  return (
    <div ref={wrapRef} class="clip-thumb-wrap" style={{ aspectRatio: ratio }}>
      {src ? <img src={src} alt={alt} loading="lazy" decoding="async" /> : <div class="clip-thumb-ph" />}
    </div>
  );
}

function MiniThumb({ imgKey }: { imgKey: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true, acquired = false;
    acquireClipImageUrl(imgKey, "thumb").then(u => {
      if (!live) { if (u) releaseClipImageUrl(imgKey, "thumb"); return; }
      if (u) { acquired = true; setSrc(u); }
    }).catch(() => {});
    return () => { live = false; if (acquired) releaseClipImageUrl(imgKey, "thumb"); };
  }, [imgKey]);
  return <div class="clip-related-thumb">{src && <img src={src} alt="" loading="lazy" decoding="async" />}</div>;
}

function ClipLightbox({
  clip,
  allClips,
  vocab,
  onClose,
  onSelectClip,
  onSaved,
  onDelete,
  onExtractOne,
}: {
  clip: Thought;
  allClips: Thought[];
  vocab: TagCount[];
  onClose: () => void;
  onSelectClip: (next: Thought) => void;
  onSaved: (next: Thought) => void;
  onDelete: (clip: Thought) => void;
  onExtractOne: (clip: Thought) => Promise<void>;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [text, setText] = useState(clip.text);
  const [by, setBy] = useState(clip.by || "");
  const [from, setFrom] = useState(clip.from || "");
  const [tags, setTags] = useState<string[]>(clip.tags ?? (clip.domain ? [clip.domain] : []));
  const [busy, setBusy] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const meLabel = t("clips.me");

  const related = useMemo(() => findSimilarClips(clip, allClips, 4), [clip, allClips]);

  useEffect(() => {
    if (!clip.img) { setSrc(null); return; }
    let live = true;
    let acqThumb = false, acqFull = false;
    // Show cached thumbnail immediately (Apple Photos zero-flash open), then upgrade seamlessly to full resolution
    acquireClipImageUrl(clip.img, "thumb").then(u => {
      if (!live) { if (u) releaseClipImageUrl(clip.img!, "thumb"); return; }
      if (u) { acqThumb = true; setSrc(prev => prev ?? u); }
    }).catch(() => {});
    acquireClipImageUrl(clip.img, "full").then(u => {
      if (!live) { if (u) releaseClipImageUrl(clip.img!, "full"); return; }
      if (u) { acqFull = true; setSrc(u); }
    }).catch(() => {});
    return () => {
      live = false;
      if (acqThumb && clip.img) releaseClipImageUrl(clip.img, "thumb");
      if (acqFull && clip.img) releaseClipImageUrl(clip.img, "full");
    };
  }, [clip.img]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  async function saveEdits() {
    if (busy) return;
    const cleanText = text.trim().slice(0, 8000);
    if (!cleanText && !clip.img) return;
    setBusy(true);
    try {
      const nextTags = cleanTags(tags);
      const updated: Thought = {
        ...clip,
        text: cleanText,
        by: by.trim().slice(0, 120) || undefined,
        from: from.trim().slice(0, 300) || undefined,
        tags: nextTags.length ? nextTags : undefined,
        domain: nextTags[0] || undefined,
        ...(clip.img ? { ocr: cleanText ? "done" : clip.ocr || "none" } : {}),
      };
      await putThought(updated);
      onSaved(updated);
      toast(t("clips.saved"));
      onClose();
    } catch {
      toast(t("reader.saveFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="clip-modal-bg" role="dialog" aria-modal="true" aria-label={t("clips.detailTitle")} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div class="clip-modal">
        <div class="clip-modal-head">
          <b>{t("clips.detailTitle")}</b>
          <button type="button" class="icon" aria-label={t("reader.close")} onClick={onClose}>×</button>
        </div>
        <div class="clip-modal-body">
          {clip.img && (
            <div class="clip-modal-img">
              {src ? <img src={src} alt={text || t("clips.photoAlt")} /> : <div class="clip-thumb-ph" style="height:220px" />}
            </div>
          )}
          <label class="clip-field">
            <span class="muted small">{clip.img ? t("clips.captionLabel") : t("clips.phraseLabel")}</span>
            <textarea
              rows={clip.img ? 3 : 4}
              maxLength={8000}
              value={text}
              placeholder={clip.img ? t("clips.captionPlaceholder") : t("clips.phrasePlaceholder")}
              onInput={e => setText((e.target as HTMLTextAreaElement).value)}
            />
          </label>
          <div class="row clip-source-row">
            <input
              type="text"
              class="grow"
              maxLength={120}
              value={by}
              placeholder={t("clips.authorPlaceholder")}
              aria-label={t("clips.authorPlaceholder")}
              onInput={e => setBy((e.target as HTMLInputElement).value)}
            />
            <button
              type="button"
              class={`chip small ${by.trim().toLowerCase() === meLabel.toLowerCase() ? "on" : ""}`}
              onClick={() => setBy(by.trim().toLowerCase() === meLabel.toLowerCase() ? "" : meLabel)}
            >
              {meLabel}
            </button>
          </div>
          <input
            type="text"
            maxLength={300}
            value={from}
            placeholder={t("clips.fromPlaceholder")}
            aria-label={t("clips.fromPlaceholder")}
            onInput={e => setFrom((e.target as HTMLInputElement).value)}
          />
          <TagChips all={vocab} on={tags} max={8} label={t("wiser.nuggetDomain")} onToggle={x => setTags(toggled(tags, x))} />
          {related.length > 0 && (
            <div class="clip-related">
              <span class="muted small">{t("clips.relatedHeading")}</span>
              <div class="clip-related-list">
                {related.map(({ clip: rel, sharedTag, sharedAuthor }) => (
                  <button
                    key={rel.id}
                    type="button"
                    class="clip-related-item"
                    onClick={() => onSelectClip(rel)}
                  >
                    {rel.img && <MiniThumb imgKey={rel.img} />}
                    <div class="clip-related-txt">
                      <span>{rel.text || rel.by || t("clips.photoAlt")}</span>
                      {(sharedTag || sharedAuthor) && (
                        <div class="muted small">{sharedTag ? `#${sharedTag}` : sharedAuthor}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div class="clip-modal-foot">
          {clip.img && (
            <button
              type="button"
              class="btn ghost small"
              disabled={downloading}
              onClick={async () => {
                setDownloading(true);
                try {
                  const res = await downloadClipImage(clip);
                  if (res === "downloaded") toast(t("clips.downloadedImage"));
                } finally {
                  setDownloading(false);
                }
              }}
            >
              {t("clips.downloadImage")}
            </button>
          )}
          {!clip.img && text.trim() && (
            <button
              type="button"
              class="btn ghost small"
              onClick={() => {
                void import("./share").then(m => m.openShare({
                  text: text.trim().slice(0, 400),
                  author: by.trim() || undefined,
                  source: from.trim() || undefined,
                  domain: tags[0] || undefined,
                })).catch(console.warn);
              }}
            >
              {t("clips.shareCard")}
            </button>
          )}
          {clip.img && !text.trim() && (
            <button
              type="button"
              class="btn ghost small"
              disabled={extracting}
              onClick={async () => {
                setExtracting(true);
                try { await onExtractOne(clip); }
                finally { setExtracting(false); }
              }}
            >
              {extracting ? t("clips.extractingOne") : t("clips.extractOne")}
            </button>
          )}
          {text.trim() && (
            <button
              type="button"
              class="btn ghost small"
              onClick={() => {
                const prompt = t("clips.explorePrompt", { text: text.trim().slice(0, 380) });
                onClose();
                go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
              }}
            >
              {t("clips.askBrain")}
            </button>
          )}
          <button
            type="button"
            class="link danger small"
            onClick={() => { onDelete(clip); onClose(); }}
          >
            {t("clips.delete")}
          </button>
          <button type="button" class="btn small" style="margin-left:auto" disabled={busy || (!text.trim() && !clip.img)} onClick={() => void saveEdits()}>
            {t("clips.save")}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ClipsView({
  composerOpen,
  onComposerChange,
  onCountChange,
}: {
  composerOpen: boolean;
  onComposerChange: (open: boolean) => void;
  onCountChange?: (n: number) => void;
}) {
  const [clips, setClips] = useState<Thought[] | null>(null);
  const [filter, setFilter] = useState<FilterKind>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("grid");
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(() => new Set());
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE_SIZE);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [batchExporting, setBatchExporting] = useState(false);

  // Quick capture composer state (progressive disclosure: calm 1-box entry, expands author & tags on focus/input)
  const [text, setText] = useState("");
  const [by, setBy] = useState("");
  const [from, setFrom] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreview, setPendingPreview] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [composerExpanded, setComposerExpanded] = useState(false);

  // Bulk gallery import state
  const [imp, setImp] = useState<ClipImportProgress | null>(null);
  const impAbort = useRef<AbortController | null>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const singleImgRef = useRef<HTMLInputElement>(null);

  // Vision OCR batch extraction state
  const [ocrProg, setOcrProg] = useState<{ done: number; total: number } | null>(null);
  const ocrAbort = useRef<AbortController | null>(null);

  // Active clip lightbox + speaking state + multi-select batch mode + drag/drop + Serendipity Revisit
  const [selected, setSelected] = useState<Thought | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
  const [batchTag, setBatchTag] = useState("");
  const [dropping, setDropping] = useState(false);
  const [revisiting, setRevisiting] = useState(false);
  const [revState, setRevState] = useState<ReviewState>(loadReviewState);
  const [revisitRevSnap, setRevisitRevSnap] = useState<ReviewState>(loadReviewState);
  const [revisitGraded, setRevisitGraded] = useState<Set<string>>(() => new Set());
  const [revisitDone, setRevisitDone] = useState(0);
  const [revisitRound, setRevisitRound] = useState(0);
  const REVISIT_GOAL = 5;

  useEffect(() => onDoc(k => { if (k === "review") setRevState(loadReviewState()); }), []);

  const dictation = useDictation({ text, setText });
  const meLabel = t("clips.me");

  // Clipboard image paste (Karakeep / Apple Notes style): Cmd+V / Ctrl+V screenshots directly into Clips
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const it of Array.from(items)) {
        if (it.kind === "file" && it.type.startsWith("image/")) {
          const f = it.getAsFile();
          if (f) files.push(f);
        }
      }
      if (!files.length) return;
      e.preventDefault();
      if (files.length === 1 && composerOpen && text.trim()) {
        setPendingFile(files[0]);
      } else {
        void handleBulkGallery(files);
      }
    };
    addEventListener("paste", onPaste);
    return () => removeEventListener("paste", onPaste);
  }, [composerOpen, text, clips, by, from, tags]);

  useEffect(() => {
    let live = true, timer = 0;
    const load = () => {
      allOps()
        .then(ops => {
          if (!live) return;
          const list = foldThoughts(ops);
          setClips(list);
          onCountChange?.(list.length);
        })
        .catch(() => { if (live) setClips([]); });
    };
    load();
    const off = onOp(o => {
      if (o.k === "thought") {
        clearTimeout(timer);
        timer = window.setTimeout(load, 60);
      }
    });
    return () => { live = false; off(); clearTimeout(timer); };
  }, []);

  useEffect(() => {
    if (!pendingFile) { setPendingPreview(null); return; }
    const u = URL.createObjectURL(pendingFile);
    setPendingPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [pendingFile]);

  useEffect(() => () => {
    impAbort.current?.abort();
    ocrAbort.current?.abort();
    void import("../ai/speak").then(s => s.stopSpeaking()).catch(() => {});
  }, []);

  const vocab = useMemo(
    () => buildVocab((clips || []).map(c => c.tags ?? (c.domain ? [c.domain] : []))),
    [clips],
  );

  const counts = useMemo(() => {
    const all = clips || [];
    const images = all.filter(c => !!c.img).length;
    const phrases = all.length - images;
    const unreadImages = all.filter(c => !!c.img && !c.text.trim() && c.ocr !== "done").length;
    const untaggedTexts = all.filter(c => c.text.trim().length >= 8 && !(c.tags && c.tags.length > 0) && !c.domain).length;
    return { all: all.length, phrases, images, unreadImages, untaggedTexts };
  }, [clips]);

  const filtered = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return (clips || []).filter(c => {
      if (filter === "images" && !c.img) return false;
      if (filter === "phrases" && c.img) return false;
      if (tag && !hasTag(c.tags ?? (c.domain ? [c.domain] : []), tag)) return false;
      if (ql) {
        const hay = [c.text, c.by || "", c.from || "", ...(c.tags ?? [c.domain || ""])].join(" ").toLowerCase();
        if (!hay.includes(ql)) return false;
      }
      return true;
    });
  }, [clips, filter, tag, q]);

  const clusters = useMemo(
    () => (viewMode === "groups" ? groupClipsBySimilarity(filtered, { unlabeledImages: t("clips.unlabeledImages"), otherNotes: t("clips.otherNotes") }) : []),
    [filtered, viewMode],
  );

  const revisitQueue = useMemo(() => {
    if (!revisiting || !clips?.length) return [];
    return buildReviewQueue(
      null,
      clips,
      revisitRevSnap,
      Date.now(),
      REVISIT_GOAL + 4,
      tag || undefined,
      [],
      { includeImages: true, maxPhotos: 3, seed: `clips:${dayOf()}:${revisitRound}`, interleaveKinds: true },
    );
  }, [revisiting, clips, revisitRevSnap, tag, revisitRound]);

  const activeRevisitItems = useMemo(
    () => (revisitDone >= REVISIT_GOAL ? [] : revisitQueue.filter(it => !revisitGraded.has(it.id)).slice(0, Math.max(0, REVISIT_GOAL - revisitDone))),
    [revisitDone, revisitQueue, revisitGraded],
  );

  const hasMoreRevisit = useMemo(
    () => activeRevisitItems.length > 0 || (!!clips?.length && buildReviewQueue(null, clips, revState, Date.now(), 1, tag || undefined, [], { includeImages: true }).length > 0),
    [activeRevisitItems.length, clips, revState, tag],
  );

  function gradeRevisit(item: ReviewItem, action: ReviewGrade | "snooze") {
    const prevEntry = revState[item.id];
    const nextEntry = action === "snooze" ? snoozeReview(prevEntry, 3) : scheduleReview(prevEntry, action);
    const next: ReviewState = { ...revState, [item.id]: nextEntry };
    const snap = revState;
    setRevState(next);
    setRevisitGraded(prev => { const s = new Set(prev); s.add(item.id); return s; });
    setRevisitDone(n => n + 1);
    saveReviewState(next, snap).catch(() => toast(t("reader.saveFailed")));
    if (action === "mastered") {
      toast(t("wiser.reviewRetired"), {
        ms: 6000,
        action: {
          label: t("wiser.undo"),
          run: () => {
            const cur = loadReviewState();
            const restored: ReviewState = { ...cur };
            if (prevEntry) restored[item.id] = prevEntry;
            else delete restored[item.id];
            setRevState(restored);
            setRevisitGraded(prev => { const s = new Set(prev); s.delete(item.id); return s; });
            setRevisitDone(n => Math.max(0, n - 1));
            saveReviewState(restored, cur).catch(() => {});
          },
        },
      });
    }
  }

  async function applyRevisitIntention(item: ReviewItem, intention: string) {
    const target = (clips || []).find(x => x.id === item.thoughtId);
    if (!target) return;
    const updated: Thought = { ...target, act: intention };
    await putThought(updated);
    setClips(prev => (prev ? prev.map(x => (x.id === updated.id ? updated : x)) : prev));
  }

  // Smooth infinite scroll for 1,000+ clips so users never have to tap "Show more" 25 times
  useEffect(() => {
    if (viewMode !== "grid" || filtered.length <= limit || typeof IntersectionObserver === "undefined") return;
    const el = sentinelRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      entries => {
        if (entries.some(e => e.isIntersecting)) setLimit(n => n + PAGE_SIZE);
      },
      { rootMargin: "600px 0px" },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [viewMode, filtered.length, limit]);

  async function handleSaveText(e: Event) {
    e.preventDefault();
    if (saving || (!text.trim() && !pendingFile)) return;
    setSaving(true);
    try {
      const existingKeys = new Set((clips || []).filter(c => c.img).map(c => c.img!));
      await saveTextClip({
        text,
        by,
        from,
        tags,
        image: pendingFile,
        existingImgKeys: existingKeys,
      });
      setText("");
      setBy("");
      setFrom("");
      setTags([]);
      setPendingFile(null);
      if (singleImgRef.current) singleImgRef.current.value = "";
      onComposerChange(false);
      toast(t("clips.saved"));
    } catch {
      toast(t("reader.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function handleBulkGallery(files: FileList | File[] | null) {
    if (!files || !files.length) return;
    // Single file picked while composer is open with typed text -> attach to that clip!
    if (files.length === 1 && composerOpen && text.trim()) {
      setPendingFile(files[0]);
      if (galleryRef.current) galleryRef.current.value = "";
      return;
    }
    impAbort.current?.abort();
    const ac = new AbortController();
    impAbort.current = ac;
    setImp({ done: 0, total: files.length, added: 0, skipped: 0, failed: 0 });
    try {
      const res = await importClipImages(files, {
        by,
        from,
        tags,
        existing: clips || [],
        onProgress: p => setImp(p),
        signal: ac.signal,
      });
      if (galleryRef.current) galleryRef.current.value = "";
      if (res.added.length > 0 && res.skipped > 0) {
        toast(t("clips.importedWithDupes", { n: res.added.length, dup: res.skipped }));
      } else if (res.added.length > 0) {
        toast(t("clips.imported", { n: res.added.length }));
      } else if (res.skipped > 0) {
        toast(t("clips.allDuplicates", { n: res.skipped }));
      } else {
        toast(t("clips.importFailed"));
      }
      onComposerChange(false);
    } finally {
      setImp(null);
      impAbort.current = null;
    }
  }

  async function handleExtract(targets: Thought[]) {
    if (ocrProg) return;
    ocrAbort.current?.abort();
    const ac = new AbortController();
    ocrAbort.current = ac;
    setOcrProg({ done: 0, total: targets.length });
    try {
      const res = await extractClipImagesWithAi(
        targets,
        lang === "es" ? "es" : "en",
        (done, total) => setOcrProg({ done, total }),
        ac.signal,
        vocab.map(v => v.tag),
      );
      if (res.status === "no-key") toast(t("clips.ocrNeedKey"));
      else if (res.status === "no-vision") toast(t("clips.ocrNeedVision"));
      else if (res.extracted > 0 || res.tagged > 0) toast(t("clips.ocrDone", { n: Math.max(res.extracted, res.tagged) }));
      else toast(t("clips.ocrNone"));
    } finally {
      setOcrProg(null);
      ocrAbort.current = null;
    }
  }

  async function handleDelete(clip: Thought) {
    await putThought({ ...clip, gone: true });
    const rest = (clips || []).filter(c => c.id !== clip.id);
    if (clip.img) {
      await deleteClipImageIfUnused(clip.img, rest);
    }
    toast(t("clips.deleted"));
  }

  async function toggleSpeak(clip: Thought) {
    if (!clip.text.trim()) return;
    const sp = await import("../ai/speak");
    if (speakingId === clip.id && sp.isSpeaking()) {
      sp.stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(clip.id);
    try {
      await sp.speakMarkdown(clip.text, lang, { title: clip.by || t("clips.tab"), sourceId: clip.id });
    } finally {
      setSpeakingId(cur => (cur === clip.id ? null : cur));
    }
  }

  function togglePick(id: string) {
    setPickedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function applyBatchTag(e: Event) {
    e.preventDefault();
    const clean = batchTag.trim();
    if (!clean || !pickedIds.size) return;
    const targets = (clips || []).filter(c => pickedIds.has(c.id));
    const updated = await batchTagClips(targets, clean);
    if (updated.length) {
      const byId = new Map(updated.map(u => [u.id, u]));
      setClips(prev => (prev ? prev.map(x => byId.get(x.id) ?? x) : prev));
      toast(t("clips.batchTagged", { n: updated.length, tag: clean.replace(/^#+/, "") }));
    }
    setBatchTag("");
  }

  async function applyBatchDelete() {
    if (!pickedIds.size) return;
    const all = clips || [];
    const targets = all.filter(c => pickedIds.has(c.id));
    await batchDeleteClips(targets, all);
    setClips(prev => (prev ? prev.filter(x => !pickedIds.has(x.id)) : prev));
    setPickedIds(new Set());
    setSelecting(false);
    toast(t("clips.batchDeleted", { n: targets.length }));
  }

  async function applyBatchDownload() {
    if (!pickedIds.size || batchExporting) return;
    setBatchExporting(true);
    try {
      const targets = (clips || []).filter(c => pickedIds.has(c.id));
      const res = await exportClipsZip(targets);
      if (res.count > 0) toast(t("clips.batchDownloaded", { n: res.count }));
    } finally {
      setBatchExporting(false);
    }
  }

  function renderClipCard(c: Thought) {
    const picked = selecting && pickedIds.has(c.id);
    return (
      <article key={c.id} class={`clip-card ${c.img ? "has-img" : "text-only"} ${picked ? "pick-on" : ""}`}>
        {selecting && (
          <button
            type="button"
            class={`clip-check ${picked ? "on" : ""}`}
            aria-pressed={picked}
            aria-label={t("clips.select")}
            onClick={() => togglePick(c.id)}
          >
            {picked ? "✓" : ""}
          </button>
        )}
        {c.img && (
          <button type="button" class="clip-img-btn" onClick={() => (selecting ? togglePick(c.id) : setSelected(c))} aria-label={c.text || t("clips.openImage")}>
            <ClipThumb imgKey={c.img} alt={c.text || t("clips.photoAlt")} w={c.imgW} h={c.imgH} />
          </button>
        )}
        {(!c.img || c.text || c.by || c.from || (c.tags?.length || 0) > 0) && (
          <div class="clip-card-body">
            {c.text && (
              <button type="button" class="clip-body-tap" onClick={() => (selecting ? togglePick(c.id) : setSelected(c))}>
                <blockquote class="clip-text">{c.text}</blockquote>
              </button>
            )}
            <div class="clip-card-foot">
              <div class="clip-meta-col">
                {(c.by || c.from) && (
                  <p class="muted small clip-meta">{[c.by, c.from].filter(Boolean).join(" · ")}</p>
                )}
                {(c.tags?.length || 0) > 0 && (
                  <p class="tags clip-tags">{c.tags!.map(x => `#${x}`).join(" ")}</p>
                )}
              </div>
              {!selecting && !c.img && c.text && (
                <div class="row clip-card-acts">
                  <button type="button" class="icon clip-mini-ico" aria-label={speakingId === c.id ? t("voice.stop") : t("voice.listen")} title={speakingId === c.id ? t("voice.stop") : t("voice.listen")} onClick={() => void toggleSpeak(c)}>
                    {speakingId === c.id
                      ? <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="currentColor" /></svg>
                      : <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 7h3l4-3.5v11L6 11H3z" fill="currentColor" /><path d="M12.5 6.2a4 4 0 0 1 0 5.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>}
                  </button>
                  <button
                    type="button"
                    class="link small"
                    onClick={() => {
                      const prompt = t("clips.explorePrompt", { text: c.text.slice(0, 380) });
                      go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
                    }}
                  >
                    {t("clips.askBrain")}
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </article>
    );
  }

  const showComposer = composerOpen || (clips !== null && clips.length === 0);
  const showMetaFields = composerExpanded || composerOpen || !!text.trim() || !!by.trim() || !!pendingFile || tags.length > 0;
  const visible = filtered.slice(0, limit);
  const organizeTargets = useMemo(
    () => (clips || []).filter(c => (c.img && !c.text.trim() && c.ocr !== "done") || (c.text.trim().length >= 8 && !(c.tags && c.tags.length > 0) && !c.domain)),
    [clips],
  );

  return (
    <div
      class={`clips-root ${dropping ? "dropping" : ""}`}
      onDragOver={e => {
        if (e.dataTransfer?.types?.includes("Files")) {
          e.preventDefault();
          e.stopPropagation();
          if (!dropping) setDropping(true);
        }
      }}
      onDragLeave={e => {
        if (e.currentTarget === e.target) setDropping(false);
      }}
      onDrop={e => {
        e.preventDefault();
        e.stopPropagation();
        setDropping(false);
        const fs = e.dataTransfer?.files;
        if (fs && fs.length) void handleBulkGallery(fs);
      }}
    >
      <input
        ref={galleryRef}
        type="file"
        accept="image/*"
        multiple
        style="display:none"
        aria-label={t("clips.importPhotos")}
        onChange={e => void handleBulkGallery((e.target as HTMLInputElement).files)}
      />
      <input
        ref={singleImgRef}
        type="file"
        accept="image/*"
        style="display:none"
        aria-label={t("clips.attachPhoto")}
        onChange={e => {
          const f = (e.target as HTMLInputElement).files?.[0] || null;
          setPendingFile(f);
        }}
      />

      {showComposer && (
        <form class="clip-composer" onSubmit={e => void handleSaveText(e)}>
          <div class="clip-composer-row">
            <textarea
              rows={showMetaFields ? 3 : 2}
              maxLength={8000}
              value={text}
              placeholder={t("clips.phrasePlaceholder")}
              aria-label={t("clips.phrasePlaceholder")}
              onFocus={() => setComposerExpanded(true)}
              onInput={e => setText((e.target as HTMLTextAreaElement).value)}
            />
            <MicButton d={dictation} label={t("close.say")} />
          </div>

          {pendingPreview && (
            <div class="clip-attach-preview">
              <img src={pendingPreview} alt={t("clips.photoAlt")} />
              <button
                type="button"
                class="icon"
                aria-label={t("clips.removePhoto")}
                onClick={() => {
                  setPendingFile(null);
                  if (singleImgRef.current) singleImgRef.current.value = "";
                }}
              >
                ×
              </button>
            </div>
          )}

          {showMetaFields && (
            <>
              <div class="row clip-source-row">
                <input
                  type="text"
                  class="grow"
                  maxLength={120}
                  value={by}
                  placeholder={t("clips.authorPlaceholder")}
                  aria-label={t("clips.authorPlaceholder")}
                  onInput={e => setBy((e.target as HTMLInputElement).value)}
                />
                <button
                  type="button"
                  class={`chip small ${by.trim().toLowerCase() === meLabel.toLowerCase() ? "on" : ""}`}
                  onClick={() => setBy(by.trim().toLowerCase() === meLabel.toLowerCase() ? "" : meLabel)}
                >
                  {meLabel}
                </button>
              </div>
              <TagChips all={vocab} on={tags} max={8} label={t("wiser.nuggetDomain")} onToggle={x => setTags(toggled(tags, x))} />
            </>
          )}

          <div class="row clip-composer-actions">
            <button
              type="button"
              class="btn ghost small ico-inline"
              onClick={() => galleryRef.current?.click()}
              disabled={!!imp}
            >
              <svg width="14" height="14" viewBox="0 0 18 18" aria-hidden="true">
                <rect x="2.5" y="3.5" width="13" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.5" />
                <circle cx="6.5" cy="7.2" r="1.2" fill="currentColor" />
                <path d="M3.5 13l3.6-3.4 2.5 2.3 2.2-2.1 2.7 3.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" />
              </svg>
              <span>{t("clips.importPhotos")}</span>
            </button>
            {showMetaFields && !pendingFile && (
              <button type="button" class="link small" onClick={() => singleImgRef.current?.click()}>
                {t("clips.attachPhoto")}
              </button>
            )}
            <span class="grow" />
            {(clips?.length || 0) > 0 && (
              <button type="button" class="link small" onClick={() => { setComposerExpanded(false); onComposerChange(false); }}>
                {t("reader.close")}
              </button>
            )}
            <button type="submit" class="btn small" disabled={saving || (!text.trim() && !pendingFile)}>
              {t("clips.save")}
            </button>
          </div>
          {showMetaFields && <p class="muted small clip-hint">{t("clips.bulkHint")}</p>}
        </form>
      )}

      {imp && (
        <div class="clip-progress" role="status">
          <div class="row" style="justify-content:space-between;align-items:center">
            <span>{t("clips.importing", { done: imp.done, total: imp.total })}</span>
            <button type="button" class="link small" onClick={() => impAbort.current?.abort()}>{t("chat.stop")}</button>
          </div>
          <div class="clip-progress-bar">
            <div style={{ width: `${Math.round((imp.done / Math.max(1, imp.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      {ocrProg && (
        <div class="clip-progress" role="status">
          <div class="row" style="justify-content:space-between;align-items:center">
            <span>{t("clips.extracting", { done: ocrProg.done, total: ocrProg.total })}</span>
            <button type="button" class="link small" onClick={() => ocrAbort.current?.abort()}>{t("chat.stop")}</button>
          </div>
          <div class="clip-progress-bar">
            <div style={{ width: `${Math.round((ocrProg.done / Math.max(1, ocrProg.total)) * 100)}%` }} />
          </div>
        </div>
      )}

      {(clips?.length || 0) > 0 && (
        <>
          <div class="clips-toolbar">
            <div class="seg" role="tablist" aria-label={t("clips.tab")}>
              <button type="button" role="tab" aria-selected={filter === "all"} class={`chip small ${filter === "all" ? "on" : ""}`} onClick={() => { setFilter("all"); setLimit(PAGE_SIZE); }}>
                {t("clips.filterAll")} <small>{counts.all}</small>
              </button>
              <button type="button" role="tab" aria-selected={filter === "phrases"} class={`chip small ${filter === "phrases" ? "on" : ""}`} onClick={() => { setFilter("phrases"); setLimit(PAGE_SIZE); }}>
                {t("clips.filterPhrases")} <small>{counts.phrases}</small>
              </button>
              <button type="button" role="tab" aria-selected={filter === "images"} class={`chip small ${filter === "images" ? "on" : ""}`} onClick={() => { setFilter("images"); setLimit(PAGE_SIZE); }}>
                {t("clips.filterImages")} <small>{counts.images}</small>
              </button>
            </div>
            <div class="row" style="gap:8px;flex-wrap:wrap;align-items:center">
              <div class="seg" role="tablist" aria-label={t("clips.viewGroups")}>
                <button type="button" role="tab" aria-selected={viewMode === "grid"} class={`chip small ${viewMode === "grid" ? "on" : ""}`} onClick={() => setViewMode("grid")}>
                  {t("clips.viewGrid")}
                </button>
                <button type="button" role="tab" aria-selected={viewMode === "groups"} class={`chip small ${viewMode === "groups" ? "on" : ""}`} onClick={() => setViewMode("groups")}>
                  {t("clips.viewGroups")}
                </button>
              </div>
              <button type="button" class="btn ghost small" onClick={() => galleryRef.current?.click()} disabled={!!imp}>
                + {t("clips.importPhotos")}
              </button>
              <button
                type="button"
                class="btn ghost small"
                onClick={() => {
                  const fresh = loadReviewState();
                  setRevState(fresh);
                  setRevisitRevSnap(fresh);
                  setRevisitGraded(new Set());
                  setRevisitDone(0);
                  setRevisitRound(r => r + 1);
                  setRevisiting(true);
                }}
              >
                {t("clips.revisit")}
              </button>
              <button
                type="button"
                class={`link small ${selecting ? "on" : ""}`}
                onClick={() => {
                  setSelecting(s => !s);
                  setPickedIds(new Set());
                }}
              >
                {selecting ? t("reader.close") : t("clips.select")}
              </button>
              {organizeTargets.length > 0 && !ocrProg && (
                <button
                  type="button"
                  class="link small"
                  onClick={() => void handleExtract(organizeTargets)}
                >
                  {counts.unreadImages > 0
                    ? t("clips.extractBatch", { n: counts.unreadImages })
                    : t("clips.autoTagBatch", { n: counts.untaggedTexts })}
                </button>
              )}
              {(tag || q.trim()) && filtered.some(c => c.text.trim()) && (
                <button
                  type="button"
                  class="link small"
                  onClick={() => {
                    const topic = tag || q.trim();
                    const prompt = t("clips.synthesizePrompt", { topic });
                    go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
                  }}
                >
                  {t("places.synthesizeBtn")}
                </button>
              )}
            </div>
          </div>

          <TagFilter tags={vocab} active={tag} max={8} onPick={x => { setTag(x); setLimit(PAGE_SIZE); }} />

          {(clips?.length || 0) > 4 && (
            <input
              type="search"
              placeholder={t("clips.search")}
              aria-label={t("clips.search")}
              value={q}
              onInput={e => { setQ((e.target as HTMLInputElement).value); setLimit(PAGE_SIZE); }}
              style="margin-bottom:12px"
            />
          )}

          {filtered.length === 0 ? (
            <p class="muted">{t("clips.emptyFilter")}</p>
          ) : (
            <>
              {viewMode === "groups" ? (
                <div class="clips-groups">
                  {clusters.map(gr => {
                    const isExpanded = expandedGroups.has(gr.id);
                    const shownItems = isExpanded ? gr.items : gr.items.slice(0, GROUP_PREVIEW);
                    const imagesOnly = gr.items.every(x => !!x.img && !x.text.trim());
                    return (
                      <section key={gr.id} class="clip-group">
                        <div class="clip-group-head">
                          <span class="clip-group-title">
                            <span>{gr.label}</span>
                            <small>{gr.items.length}</small>
                          </span>
                          <div class="row" style="gap:10px;align-items:center">
                            {gr.kind === "unlabeled" && !ocrProg && (
                              <button
                                type="button"
                                class="link small"
                                onClick={() => void handleExtract(gr.items)}
                              >
                                {t("clips.extractBatch", { n: gr.items.length })}
                              </button>
                            )}
                            {gr.kind !== "unlabeled" && gr.kind !== "other" && gr.items.some(x => x.text.trim()) && (
                              <button
                                type="button"
                                class="link small"
                                onClick={() => {
                                  const topic = gr.queryTag || gr.label.replace(/^#/, "");
                                  const prompt = t("clips.synthesizePrompt", { topic });
                                  go(`/ideas?tab=chat&ask=${encodeURIComponent(prompt)}`);
                                }}
                              >
                                {t("places.synthesizeBtn")}
                              </button>
                            )}
                            {gr.items.length > GROUP_PREVIEW && (
                              <button
                                type="button"
                                class="link small"
                                onClick={() => setExpandedGroups(prev => {
                                  const next = new Set(prev);
                                  if (next.has(gr.id)) next.delete(gr.id);
                                  else next.add(gr.id);
                                  return next;
                                })}
                              >
                                {isExpanded ? t("studio.showLess") : t("wiser.showMore", { n: gr.items.length - GROUP_PREVIEW })}
                              </button>
                            )}
                          </div>
                        </div>
                        <div class={`clips-grid ${imagesOnly ? "images-only" : ""}`}>
                          {shownItems.map(renderClipCard)}
                        </div>
                      </section>
                    );
                  })}
                </div>
              ) : (
                <>
                  <div class={`clips-grid ${filter === "images" ? "images-only" : ""}`}>
                    {visible.map(renderClipCard)}
                  </div>
                  {filtered.length > limit && (
                    <>
                      <div ref={sentinelRef} class="clips-sentinel" aria-hidden="true" />
                      <p style="margin-top:14px">
                        <button type="button" class="btn ghost small" onClick={() => setLimit(n => n + PAGE_SIZE)}>
                          {t("wiser.showMore", { n: filtered.length - limit })}
                        </button>
                      </p>
                    </>
                  )}
                </>
              )}

              {selecting && (
                <div class="clips-batch-bar" role="toolbar" aria-label={t("clips.select")}>
                  <span class="small"><b>{t("clips.selectedCount", { n: pickedIds.size })}</b></span>
                  <button
                    type="button"
                    class="link small"
                    onClick={() => setPickedIds(pickedIds.size === filtered.length ? new Set() : new Set(filtered.map(c => c.id)))}
                  >
                    {t("clips.selectAll")}
                  </button>
                  <form class="row" style="gap:6px;flex:1 1 160px" onSubmit={e => void applyBatchTag(e)}>
                    <input
                      type="text"
                      class="grow"
                      maxLength={40}
                      value={batchTag}
                      placeholder={t("clips.batchTagPlaceholder")}
                      aria-label={t("clips.batchTagPlaceholder")}
                      onInput={e => setBatchTag((e.target as HTMLInputElement).value)}
                    />
                    <button type="submit" class="btn ghost small" disabled={!batchTag.trim() || !pickedIds.size}>
                      {t("clips.batchTagAdd")}
                    </button>
                  </form>
                  <button
                    type="button"
                    class="btn ghost small"
                    disabled={!pickedIds.size || batchExporting}
                    onClick={() => void applyBatchDownload()}
                  >
                    {t("clips.batchDownload")}
                  </button>
                  <button
                    type="button"
                    class="link danger small"
                    disabled={!pickedIds.size}
                    onClick={() => void applyBatchDelete()}
                  >
                    {t("clips.delete")}
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {revisiting && (
        <div
          class="clip-modal-bg"
          role="dialog"
          aria-modal="true"
          aria-label={t("clips.revisitTitle")}
          onClick={e => { if (e.target === e.currentTarget) setRevisiting(false); }}
        >
          <div class="clip-modal serendipity">
            <ReviewDeck
              title={t("clips.revisitTitle")}
              items={activeRevisitItems}
              revState={revState}
              doneInSession={revisitDone}
              sessionGoal={REVISIT_GOAL}
              onGrade={gradeRevisit}
              onApply={applyRevisitIntention}
              hasMore={hasMoreRevisit}
              onMore={() => { setRevisitRevSnap(revState); setRevisitGraded(new Set()); setRevisitDone(0); setRevisitRound(n => n + 1); }}
              onClose={() => setRevisiting(false)}
            />
          </div>
        </div>
      )}

      {selected && (
        <ClipLightbox
          key={selected.id}
          clip={selected}
          allClips={clips || []}
          vocab={vocab}
          onClose={() => setSelected(null)}
          onSelectClip={next => setSelected(next)}
          onSaved={updated => {
            setSelected(updated);
            setClips(prev => (prev ? prev.map(x => (x.id === updated.id ? updated : x)) : prev));
          }}
          onDelete={c => void handleDelete(c)}
          onExtractOne={async c => { await handleExtract([c]); }}
        />
      )}
    </div>
  );
}
