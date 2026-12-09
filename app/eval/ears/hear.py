"""A strong recogniser used as the judge's ears: Whisper large-v3-turbo (MLX on a Mac, faster-whisper elsewhere)."""
import sys
import numpy as np


def hear(samples: np.ndarray, sr: int, lang: str | None = None) -> str:
    import librosa
    x = librosa.resample(samples.astype(np.float32), orig_sr=sr, target_sr=16000) if sr != 16000 else samples.astype(np.float32)
    if sys.platform == "darwin":
        import mlx_whisper
        return mlx_whisper.transcribe(x, path_or_hf_repo="mlx-community/whisper-large-v3-turbo", language=lang)["text"].strip()
    from faster_whisper import WhisperModel
    global _fw
    try: _fw
    except NameError: _fw = WhisperModel("large-v3-turbo", compute_type="int8")
    segs, _ = _fw.transcribe(x, language=lang)
    return " ".join(s.text for s in segs).strip()
