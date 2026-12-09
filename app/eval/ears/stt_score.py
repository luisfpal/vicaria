"""Word error rate per language for dictation runs.
  uv run python stt_score.py out/*.json                      results of stt_bench.mjs
  uv run python stt_score.py --native en_us:rust-en.txt ...   STT_EVAL lines printed by the Rust eval test
Normalisation: lower case, punctuation removed, accents kept."""
import json, re, sys, unicodedata
from pathlib import Path
import jiwer

HERE = Path(__file__).parent

def norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).lower()
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s']", " ", s)).strip()

def runs():
    args = sys.argv[1:]
    if args and args[0] == "--native":
        clips = []
        for spec in args[1:]:
            lang, path = spec.split(":", 1)
            refs = json.load(open(HERE / "data" / lang / "refs.json"))
            for line in open(path):
                if line.startswith("STT_EVAL"):
                    j = json.loads(line.split("\t", 1)[1])
                    clips.append({"lang": lang, "f": j["f"], "ref": refs[j["f"]], "hyp": j["hyp"], "ms": j["ms"], "sec": j["sec"]})
        yield {"name": "native (Rust)", "clips": clips}
    else:
        for p in args: yield json.load(open(p))

print(f"{'run':26} {'lang':7} {'WER':>6} {'x RT':>6} {'empty':>6} {'>50%':>6}")
for r in runs():
    for lang in ["en_us", "es_419"]:
        cs = [c for c in r["clips"] if c["lang"] == lang]
        if not cs: continue
        w = jiwer.wer([norm(c["ref"]) for c in cs], [norm(c["hyp"]) or "<empty>" for c in cs])
        rt = sum(c["ms"] for c in cs) / 1000 / sum(c["sec"] for c in cs)
        empty = sum(1 for c in cs if not norm(c["hyp"]))
        bad = sum(1 for c in cs if jiwer.wer(norm(c["ref"]), norm(c["hyp"]) or "x") > 0.5)
        print(f"{r['name'][:26]:26} {lang:7} {w*100:5.1f}% {rt:6.3f} {empty:3}/{len(cs):<2} {bad:3}/{len(cs)}")
