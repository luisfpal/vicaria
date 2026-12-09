"""Listen to narration with numbers.

  uv run python narration.py pick <said.json> <list.tsv>
      From the text a listen-essays run captured, pick long sentences the app split into pieces; write the list the
      Rust eval renders: one line per whole sentence (w<n>) and per piece as the app sends it (p<n>_<m>).
  cargo test --release --lib tts::tests::eval -- --nocapture  (with VIC_TTS_MODEL, VIC_TTS_EVAL=<list.tsv>, VIC_TTS_OUT=<dir>)
  uv run python narration.py pace <dir> <list.tsv>
      Words a minute while the voice speaks and as heard with the player's pauses (target 150 to 168 heard).
  uv run python narration.py judge <dir> <list.tsv> [--gap 0.17]
      For every clip: silence at its start and end; for every split sentence, the silence a listener hears at each
      cut (end of one piece + the player's pause + start of the next) and the pitch slope at the end of each piece
      (falling = the voice closes a sentence); what a strong recogniser hears, as word errors against the text.

Natural targets (audiobook practice): about 0.5 s at a sentence end, 0.2 s at a comma, 0.8 s at a paragraph."""
import json, re, sys
from pathlib import Path
import numpy as np, soundfile as sf, librosa, jiwer
from hear import hear

def norm(s): return re.sub(r"\s+", " ", re.sub(r"[^\w\s']", " ", s.lower())).strip()

def pick(said_path, out):
    said = json.load(open(said_path)); groups = []
    for essay in said.values():
        s = [x for x in essay["lines"] if not x.startswith("SYSTEM: ")]
        i = 0
        while i < len(s) - 1:
            if not re.search(r"[.!?…\"”’)]\s*$", s[i]) and s[i + 1][:1].islower():
                g, j = [s[i]], i + 1
                while j < len(s) and s[j][:1].islower():
                    g.append(s[j]); j += 1
                    if re.search(r"[.!?…\"”’)]\s*$", g[-1]): break
                if 2 <= len(g) <= 3 and 120 < len(" ".join(g)) < 420: groups.append(g)
                i = j
            else: i += 1
    groups = groups[:16]
    with open(out, "w") as f:
        for n, g in enumerate(groups):
            f.write(f"w{n}\ten\t{' '.join(g)}\n")
            for m, p in enumerate(g): f.write(f"p{n}_{m}\ten\t{p}\n")
    print(f"{len(groups)} split sentences -> {out}")

def edges(x, sr, floor_db=-45):
    idx = np.where(np.abs(x) > 10 ** (floor_db / 20))[0]
    return (idx[0] / sr, (len(x) - 1 - idx[-1]) / sr) if len(idx) else (len(x) / sr, 0.0)

def end_slope(x, sr):  # semitones per second over the last 400 ms of voiced pitch
    f0, _, _ = librosa.pyin(x[-int(0.9 * sr):], fmin=70, fmax=400, sr=sr, frame_length=2048, hop_length=256)
    t = np.arange(len(f0)) * 256 / sr; ok = ~np.isnan(f0)
    if ok.sum() < 6: return float("nan")
    t, f = t[ok], 12 * np.log2(f0[ok]); keep = t >= t[-1] - 0.4
    return float(np.polyfit(t[keep], f[keep], 1)[0]) if keep.sum() >= 4 else float("nan")

def judge(d, listfile, gap):
    d = Path(d); lines = [l.rstrip("\n").split("\t", 2) for l in open(listfile) if l.strip()]
    text = {i: t for i, _, t in lines}
    clips = {i: sf.read(d / f"{i}.wav", dtype="float32") for i in text}
    lead = [edges(x, sr)[0] for x, sr in clips.values()]; trail = [edges(x, sr)[1] for x, sr in clips.values()]
    print(f"silence inside each clip: start median {np.median(lead)*1000:.0f} ms, end median {np.median(trail)*1000:.0f} ms")
    print(f"=> a listener hears about {(np.median(lead)+np.median(trail)+gap)*1000:.0f} ms between two sentences (with the player's {gap*1000:.0f} ms)")
    rows = []
    for w in sorted([i for i in text if i.startswith("w")], key=lambda s: int(s[1:])):
        n = w[1:]; ps = sorted([i for i in text if i.startswith(f"p{n}_")])
        if len(ps) < 2: continue
        cut = [edges(*clips[ps[k]])[1] + gap + edges(*clips[ps[k + 1]])[0] for k in range(len(ps) - 1)]
        slope = [end_slope(*clips[p]) for p in ps[:-1]]
        x, sr = clips[w]
        joined = np.concatenate(sum([[clips[p][0], np.zeros(int(gap * sr), np.float32)] for p in ps], [])[:-1])
        ref = norm(text[w])
        rows.append(dict(id=w, cut=cut, slope=slope, wer_whole=jiwer.wer(ref, norm(hear(x, sr, "en"))), wer_pieces=jiwer.wer(ref, norm(hear(joined, sr, "en")))))
        print(f"{w}: silence at the cut {[round(c, 2) for c in cut]} s, pitch slope at the cut {[round(s, 1) for s in slope]} st/s, word errors whole {rows[-1]['wer_whole']:.2f} pieces {rows[-1]['wer_pieces']:.2f}")
    cut = float(np.median([c for r in rows for c in r["cut"]])) if rows else 0.0
    if rows: print(f"median silence at a mid-sentence cut: {cut:.2f} s (target <= 0.3)")
    json.dump(rows, open(d / "narration-report.json", "w"), indent=1)
    # targets from audiobook practice: a clip carries at most 80 ms of silence at either end (the player designs the
    # pauses), and a cut inside a sentence is heard as at most 0.3 s of silence
    fails = [m for m, ok in [(f"clip start silence {np.median(lead)*1000:.0f} ms > 80", np.median(lead) <= 0.08),
                             (f"clip end silence {np.median(trail)*1000:.0f} ms > 80", np.median(trail) <= 0.08),
                             (f"cut silence {cut:.2f} s > 0.3", cut <= 0.3)] if not ok]
    print("PASS narration timing" if not fails else "FAIL narration timing: " + "; ".join(fails))
    return not fails

def pace(d, listfile, sentence=0.48, paragraph=0.95, every=4):
    """Words a minute: while the voice speaks, and as heard with the player's pauses (a paragraph every few sentences).
    Audiobook practice is about 150 to 165 heard; the check passes in 150 to 168."""
    d = Path(d); lines = [l.rstrip("\n").split("\t", 2) for l in open(listfile) if l.strip()]
    n_words = sum(len(t.split()) for _, _, t in lines)
    voiced = sum(len(sf.read(d / f"{i}.wav", dtype="float32")[0]) / sf.info(str(d / f"{i}.wav")).samplerate for i, _, _ in lines)
    gaps = len(lines) - 1; paras = gaps // every
    heard = voiced + (gaps - paras) * sentence + paras * paragraph
    v, h = n_words / voiced * 60, n_words / heard * 60
    print(f"{n_words} words: {v:.0f} a minute while speaking, {h:.0f} as heard (pauses {sentence:.2f} s, {paragraph:.2f} s every {every})")
    ok = 150 <= h <= 168
    print("PASS pace" if ok else f"FAIL pace: {h:.0f} words a minute heard, want 150 to 168")
    return ok

if __name__ == "__main__":
    a = sys.argv[1:]
    if a[0] == "pick": pick(a[1], a[2])
    elif a[0] == "pace": sys.exit(0 if pace(a[1], a[2]) else 1)
    else: sys.exit(0 if judge(a[1], a[2], float(a[a.index("--gap") + 1]) if "--gap" in a else 0.17) else 1)
