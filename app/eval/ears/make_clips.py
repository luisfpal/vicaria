"""Spoken questions for the fake microphone (eval/lib/senses.mjs mouth), 48 kHz mono WAV in clips/:
  q-en        "What does Marcus Aurelius say about anger?"
  q-en-pause  "Why does he think we should not be afraid of" + 1.3 s thinking pause + "death, if it is just a change?"
  q-es        "¿Qué dice Marco Aurelio sobre la ira?"
  q-en-quiet  q-en 16 dB quieter (a soft voice or a phone held away)
Each has 0.8 s of room tone before and 3 s after. Voices: macOS `say` (Samantha, Paulina); on other systems put your
own recordings in clips/ with the same names."""
import shutil, subprocess, tempfile
from pathlib import Path
import numpy as np, soundfile as sf, librosa

OUT = Path(__file__).parent / "clips"; OUT.mkdir(exist_ok=True)
if not shutil.which("say"): raise SystemExit("no `say` here: record the clips yourself (see the docstring)")
rng = np.random.default_rng(0)
tmp = Path(tempfile.mkdtemp())

def speak(text: str, voice: str) -> np.ndarray:
    f = tmp / "s.aiff"; subprocess.run(["say", "-v", voice, "-o", str(f), text], check=True)
    return librosa.load(f, sr=48000)[0]
def level(x, db): return x * (10 ** (db / 20) / np.sqrt((x ** 2).mean()))
def sil(s): return np.zeros(int(48000 * s), np.float32)
def save(name, parts):
    y = np.concatenate(parts); y = y + (rng.standard_normal(len(y)) * 10 ** (-55 / 20)).astype(np.float32)
    sf.write(OUT / f"{name}.wav", y, 48000, subtype="PCM_16"); print(name, f"{len(y) / 48000:.1f} s")

en = speak("What does Marcus Aurelius say about anger?", "Samantha")
save("q-en", [sil(0.8), level(en, -22), sil(3)])
save("q-en-pause", [sil(0.8), level(speak("Why does he think we should not be afraid of", "Samantha"), -22), sil(1.3), level(speak("death, if it is just a change?", "Samantha"), -22), sil(3)])
save("q-es", [sil(0.8), level(speak("¿Qué dice Marco Aurelio sobre la ira?", "Paulina"), -22), sil(3)])
save("q-en-quiet", [sil(0.8), level(en, -38), sil(3)])
shutil.rmtree(tmp)
