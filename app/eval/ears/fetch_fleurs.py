"""Fetch the first N real human recordings of FLEURS dev (English US, Latin American Spanish) by streaming the
tar.gz and stopping early, plus their reference transcripts. Output: data/<lang>/<file>.wav and data/<lang>/refs.json"""
import csv, io, json, sys, tarfile, urllib.request
from pathlib import Path

N = int(sys.argv[1]) if len(sys.argv) > 1 else 40
BASE = "https://huggingface.co/datasets/google/fleurs/resolve/main/data"
out = Path(__file__).parent / "data"
for lang in ["en_us", "es_419"]:
    d = out / lang; d.mkdir(parents=True, exist_ok=True)
    tsv = urllib.request.urlopen(f"{BASE}/{lang}/dev.tsv").read().decode()
    refs = {}
    for row in csv.reader(io.StringIO(tsv), delimiter="\t", quoting=csv.QUOTE_NONE):
        refs[row[1]] = row[2]  # file name -> raw transcription (cased, punctuated)
    got = {}
    with urllib.request.urlopen(f"{BASE}/{lang}/audio/dev.tar.gz") as r:
        with tarfile.open(fileobj=r, mode="r|gz") as tf:
            for m in tf:
                if not m.isfile() or not m.name.endswith(".wav"): continue
                name = m.name.split("/")[-1]
                if name not in refs: continue
                (d / name).write_bytes(tf.extractfile(m).read())
                got[name] = refs[name]
                if len(got) >= N: break
    (d / "refs.json").write_text(json.dumps(got, ensure_ascii=False, indent=1))
    print(lang, len(got))

# The same clips at a phone's level, in data_norm/: peaks raised to -1 dBFS (no clipping: an RMS target clipped the
# peaks and cost the model words). FLEURS English is recorded very quietly (peaks near -50 dBFS).
import numpy as np, soundfile as sf
for lang in ["en_us", "es_419"]:
    src, dst = out / lang, out.parent / "data_norm" / lang; dst.mkdir(parents=True, exist_ok=True)
    (dst / "refs.json").write_text((src / "refs.json").read_text())
    for f in json.loads((src / "refs.json").read_text()):
        x, sr = sf.read(src / f, dtype="float32")
        y = x * (10 ** (-1 / 20) / max(float(np.abs(x).max()), 1e-6))
        sf.write(dst / f, y, sr, subtype="PCM_16")
print("normalised copies in data_norm/")
