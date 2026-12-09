// Native on-device multilingual Whisper Base (INT8) dictation engine via Rust ONNX Runtime.
// Supports automatic language detection per utterance (speak English, Spanish, or switch freely without
// changing any setting), with leading/trailing silence trimming and KV-cached greedy decoding.

use crate::tts::ensure_ort;
use futures_util::StreamExt;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

const HF_BASE: &str =
    "https://huggingface.co/onnx-community/whisper-base/resolve/27a07b4b52b3a4c5886134bb4320e93e1a4bbc7c";

const FILES: &[(&str, &str, u64)] = &[
    ("onnx/encoder_model_quantized.onnx", "encoder_model_quantized.onnx", 23_201_314),
    ("onnx/decoder_model_merged_quantized.onnx", "decoder_model_merged_quantized.onnx", 53_693_315),
    ("tokenizer.json", "tokenizer.json", 2_480_466),
];

const N_MELS: usize = 80;
const N_FFT: usize = 400;
const N_FREQ: usize = N_FFT / 2 + 1; // 201
const HOP: usize = 160;
const N_FRAMES: usize = 3000;
const MAX_SAMPLES: usize = 480_000; // 30 s at 16 kHz
const DEC_LAYERS: usize = 6;
const DEC_HEADS: usize = 8;
const HEAD_DIM: usize = 64;

// Whisper's languages in token order: <|en|> is 50259, <|zh|> 50260, and so on.
const LANGS: &[&str] = &["en", "zh", "de", "es", "ru", "ko", "fr", "ja", "pt", "tr", "pl", "ca", "nl", "ar", "sv", "it", "id", "hi", "fi", "vi", "he", "uk",
    "el", "ms", "cs", "ro", "da", "hu", "ta", "no", "th", "ur", "hr", "bg", "lt", "la", "mi", "ml", "cy", "sk", "te", "fa", "lv", "bn", "sr", "az", "sl", "kn",
    "et", "mk", "br", "eu", "is", "hy", "ne", "mn", "bs", "kk", "sq", "sw", "gl", "mr", "pa", "si", "km", "sn", "yo", "so", "af", "oc", "ka", "be", "tg", "sd",
    "gu", "am", "yi", "lo", "uz", "fo", "ht", "ps", "tk", "nn", "mt", "sa", "lb", "my", "bo", "tl", "mg", "as", "tt", "haw", "ln", "ha", "ba", "jw", "su"];
fn lang_token(code: &str) -> Option<usize> { LANGS.iter().position(|l| *l == code).map(|i| LANG_START + i) }
const SOT: i64 = 50258;
const EOS: i64 = 50257;
const LANG_START: usize = 50259;
const LANG_END: usize = 50357;
const TRANSCRIBE: i64 = 50359;
const NO_TIMESTAMPS: i64 = 50363;

// Standard OpenAI Whisper suppress_tokens from generation_config.json (subtitle markers, non-speech symbols)
const SUPPRESS_TOKENS: &[usize] = &[
    1, 2, 7, 8, 9, 10, 14, 25, 26, 27, 28, 29, 31, 58, 59, 60, 61, 62, 63, 90, 91, 92, 93, 359,
    503, 522, 542, 873, 893, 902, 918, 922, 931, 1350, 1853, 1982, 2460, 2627, 3246, 3253, 3268,
    3536, 3846, 3961, 4183, 4667, 6585, 6647, 7273, 9061, 9383, 10428, 10929, 11938, 12033, 12331,
    12562, 13793, 14157, 14635, 15265, 15618, 16553, 16604, 18362, 18956, 20075, 21675, 22520,
    26130, 26161, 26435, 28279, 29464, 31650, 32302, 32470, 36865, 42863, 47425, 49870, 50254,
    50258, 50358, 50359, 50360, 50361, 50362,
];

#[derive(Serialize, Clone)]
pub struct SttProgress {
    pub status: String,
    pub got: u64,
    pub total: u64,
    pub error: Option<String>,
}

struct SttEngine {
    encoder: Session,
    decoder: Session,
    id_to_piece: Vec<Option<String>>,
    byte_decoder: HashMap<char, u8>,
    mel_filters: Vec<f32>, // [N_MELS * N_FREQ]
    hann: Vec<f32>,        // [N_FFT]
    cos_tab: Vec<f32>,     // [N_FREQ * N_FFT]
    sin_tab: Vec<f32>,     // [N_FREQ * N_FFT]
}

static STT_ENGINE: OnceLock<Mutex<Option<SttEngine>>> = OnceLock::new();
static DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static DL_CANCEL: AtomicBool = AtomicBool::new(false);

pub fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    Ok(base.join("models").join("whisper-base"))
}

fn total_bytes() -> u64 {
    FILES.iter().map(|(_, _, sz)| *sz).sum()
}

fn current_got(dir: &Path) -> (u64, bool) {
    let mut got = 0u64;
    let mut done = true;
    for (_, local, sz) in FILES {
        if let Ok(m) = std::fs::metadata(dir.join(local)) {
            if m.len() == *sz {
                got += *sz;
                continue;
            }
        }
        done = false;
        if let Ok(m) = std::fs::metadata(dir.join(format!("{local}.part"))) {
            got += m.len().min(*sz);
        }
    }
    (got, done)
}

pub fn status(app: &AppHandle) -> Result<SttProgress, String> {
    let dir = model_dir(app)?;
    let total = total_bytes();
    let (got, done) = current_got(&dir);
    let st = if done {
        "done"
    } else if DL_ACTIVE.load(Ordering::SeqCst) {
        "downloading"
    } else if got > 0 {
        "paused"
    } else {
        "idle"
    };
    Ok(SttProgress { status: st.into(), got, total, error: None })
}

pub fn pause() {
    DL_CANCEL.store(true, Ordering::SeqCst);
}

pub fn remove(app: &AppHandle) -> Result<(), String> {
    DL_CANCEL.store(true, Ordering::SeqCst);
    if let Some(m) = STT_ENGINE.get() {
        if let Ok(mut g) = m.lock() {
            *g = None;
        }
    }
    let dir = model_dir(app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("remove stt: {e}"))?;
    }
    let _ = app.emit(
        "native-stt-progress",
        SttProgress { status: "idle".into(), got: 0, total: total_bytes(), error: None },
    );
    Ok(())
}

pub async fn download(app: AppHandle) -> Result<SttProgress, String> {
    let dir = model_dir(&app)?;
    let total = total_bytes();
    let (got0, done0) = current_got(&dir);
    if done0 {
        let p = SttProgress { status: "done".into(), got: total, total, error: None };
        let _ = app.emit("native-stt-progress", p.clone());
        return Ok(p);
    }
    if DL_ACTIVE.swap(true, Ordering::SeqCst) {
        return Ok(SttProgress { status: "downloading".into(), got: got0, total, error: None });
    }
    DL_CANCEL.store(false, Ordering::SeqCst);
    let res = download_inner(&app, &dir, total).await;
    DL_ACTIVE.store(false, Ordering::SeqCst);
    match res {
        Ok(p) => {
            let _ = app.emit("native-stt-progress", p.clone());
            Ok(p)
        }
        Err(err) => {
            let (got, _) = current_got(&dir);
            let st = if DL_CANCEL.load(Ordering::SeqCst) { "paused" } else { "error" };
            let p = SttProgress {
                status: st.into(),
                got,
                total,
                error: if st == "error" { Some(err.clone()) } else { None },
            };
            let _ = app.emit("native-stt-progress", p.clone());
            if st == "paused" { Ok(p) } else { Err(err) }
        }
    }
}

async fn download_inner(app: &AppHandle, dir: &Path, total: u64) -> Result<SttProgress, String> {
    tokio::fs::create_dir_all(dir).await.map_err(|e| format!("mkdir: {e}"))?;
    let client = reqwest::Client::builder()
        .user_agent("Vicaria/1.0")
        .build()
        .map_err(|e| format!("http: {e}"))?;
    let mut last_emit = std::time::Instant::now() - std::time::Duration::from_secs(1);

    for (remote, local, expected) in FILES {
        if DL_CANCEL.load(Ordering::SeqCst) {
            return Err("paused".into());
        }
        let final_path = dir.join(local);
        if let Ok(m) = tokio::fs::metadata(&final_path).await {
            if m.len() == *expected {
                continue;
            }
        }
        let part_path = dir.join(format!("{local}.part"));
        let mut have = tokio::fs::metadata(&part_path).await.map(|m| m.len()).unwrap_or(0);
        if have > *expected {
            let _ = tokio::fs::remove_file(&part_path).await;
            have = 0;
        }
        let url = format!("{HF_BASE}/{remote}");
        let mut req = client.get(&url);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let resp = req.send().await.map_err(|e| format!("fetch {local}: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("HTTP {} for {local}", resp.status().as_u16()));
        }
        let append = resp.status().as_u16() == 206 && have > 0;
        let mut file = if append {
            tokio::fs::OpenOptions::new().append(true).open(&part_path).await
        } else {
            have = 0;
            tokio::fs::File::create(&part_path).await
        }
        .map_err(|e| format!("open {local}: {e}"))?;

        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if DL_CANCEL.load(Ordering::SeqCst) {
                let _ = file.flush().await;
                return Err("paused".into());
            }
            let bytes = chunk.map_err(|e| format!("read {local}: {e}"))?;
            file.write_all(&bytes).await.map_err(|e| format!("write {local}: {e}"))?;
            have += bytes.len() as u64;
            if last_emit.elapsed().as_millis() >= 180 {
                last_emit = std::time::Instant::now();
                let (got, _) = current_got(dir);
                let _ = app.emit(
                    "native-stt-progress",
                    SttProgress { status: "downloading".into(), got, total, error: None },
                );
            }
        }
        file.flush().await.map_err(|e| format!("flush {local}: {e}"))?;
        drop(file);
        if have != *expected {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("size mismatch for {local}: got {have}, want {expected}"));
        }
        tokio::fs::rename(&part_path, &final_path).await.map_err(|e| format!("rename: {e}"))?;
    }
    Ok(SttProgress { status: "done".into(), got: total, total, error: None })
}

// Standard GPT-2 / Whisper byte-level BPE unicode-to-byte table
fn gpt2_byte_decoder() -> HashMap<char, u8> {
    let mut bs: Vec<u32> = Vec::new();
    for b in b'!'..=b'~' { bs.push(b as u32); }
    for b in 0xa1u32..=0xac { bs.push(b); }
    for b in 0xaeu32..=0xff { bs.push(b); }
    let mut cs = bs.clone();
    let mut n = 0u32;
    for b in 0u32..256 {
        if !bs.contains(&b) {
            bs.push(b);
            cs.push(256 + n);
            n += 1;
        }
    }
    let mut map = HashMap::with_capacity(256);
    for (b, c) in bs.into_iter().zip(cs.into_iter()) {
        if let Some(ch) = char::from_u32(c) {
            map.insert(ch, b as u8);
        }
    }
    map
}

// Slaney mel filterbank matching librosa / HuggingFace WhisperFeatureExtractor (80 bins, 0..8000 Hz)
fn build_mel_filters() -> Vec<f32> {
    let sr = 16000.0f64;
    let f_min = 0.0f64;
    let f_max = 8000.0f64;
    let f_sp = 200.0 / 3.0;
    let min_log_hz = 1000.0;
    let min_log_mel = min_log_hz / f_sp;
    let logstep = (6.4f64).ln() / 27.0;

    let hz_to_mel = |f: f64| -> f64 {
        if f >= min_log_hz { min_log_mel + (f / min_log_hz).ln() / logstep } else { f / f_sp }
    };
    let mel_to_hz = |m: f64| -> f64 {
        if m >= min_log_mel { min_log_hz * (logstep * (m - min_log_mel)).exp() } else { m * f_sp }
    };

    let m_min = hz_to_mel(f_min);
    let m_max = hz_to_mel(f_max);
    let mut freqs = vec![0.0f64; N_MELS + 2];
    for i in 0..(N_MELS + 2) {
        freqs[i] = mel_to_hz(m_min + (m_max - m_min) * (i as f64) / ((N_MELS + 1) as f64));
    }

    let fft_freqs: Vec<f64> = (0..N_FREQ).map(|k| (k as f64) * (sr / N_FFT as f64)).collect();
    let mut filters = vec![0.0f32; N_MELS * N_FREQ];
    for m in 0..N_MELS {
        let f_left = freqs[m];
        let f_center = freqs[m + 1];
        let f_right = freqs[m + 2];
        let enorm = 2.0 / (f_right - f_left);
        for k in 0..N_FREQ {
            let fk = fft_freqs[k];
            let lower = (fk - f_left) / (f_center - f_left);
            let upper = (f_right - fk) / (f_right - f_center);
            let w = lower.min(upper).max(0.0) * enorm;
            filters[m * N_FREQ + k] = w as f32;
        }
    }
    filters
}

fn load_engine(dir: &Path) -> Result<SttEngine, String> {
    ensure_ort()?;
    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 4))
        .unwrap_or(4);

    let enc_path = if dir.join("encoder_model_quantized.onnx").exists() {
        dir.join("encoder_model_quantized.onnx")
    } else {
        dir.join("onnx").join("encoder_model_quantized.onnx")
    };
    let dec_path = if dir.join("decoder_model_merged_quantized.onnx").exists() {
        dir.join("decoder_model_merged_quantized.onnx")
    } else {
        dir.join("onnx").join("decoder_model_merged_quantized.onnx")
    };

    let encoder = Session::builder()
        .map_err(|e| format!("enc builder: {e}"))?
        .with_intra_threads(threads)
        .map_err(|e| format!("enc threads: {e}"))?
        .commit_from_file(&enc_path)
        .map_err(|e| format!("enc load: {e}"))?;
    let decoder = Session::builder()
        .map_err(|e| format!("dec builder: {e}"))?
        .with_intra_threads(threads)
        .map_err(|e| format!("dec threads: {e}"))?
        .commit_from_file(&dec_path)
        .map_err(|e| format!("dec load: {e}"))?;

    let tok_raw = std::fs::read_to_string(dir.join("tokenizer.json"))
        .map_err(|e| format!("tokenizer.json: {e}"))?;
    let tok_val: serde_json::Value =
        serde_json::from_str(&tok_raw).map_err(|e| format!("parse tokenizer: {e}"))?;
    let mut id_to_piece: Vec<Option<String>> = vec![None; 52000];
    if let Some(vocab) = tok_val.get("model").and_then(|m| m.get("vocab")).and_then(|v| v.as_object()) {
        for (piece, id_v) in vocab {
            if let Some(id) = id_v.as_u64() {
                if (id as usize) < id_to_piece.len() {
                    id_to_piece[id as usize] = Some(piece.clone());
                }
            }
        }
    }

    let hann: Vec<f32> = (0..N_FFT)
        .map(|n| 0.5 * (1.0 - (std::f64::consts::TAU * n as f64 / N_FFT as f64).cos()) as f32)
        .collect();
    let mut cos_tab = vec![0.0f32; N_FREQ * N_FFT];
    let mut sin_tab = vec![0.0f32; N_FREQ * N_FFT];
    for k in 0..N_FREQ {
        let freq = std::f64::consts::TAU * (k as f64) / (N_FFT as f64);
        for n in 0..N_FFT {
            let ang = freq * (n as f64);
            cos_tab[k * N_FFT + n] = ang.cos() as f32;
            sin_tab[k * N_FFT + n] = ang.sin() as f32;
        }
    }

    Ok(SttEngine {
        encoder,
        decoder,
        id_to_piece,
        byte_decoder: gpt2_byte_decoder(),
        mel_filters: build_mel_filters(),
        hann,
        cos_tab,
        sin_tab,
    })
}

fn compute_log_mel(eng: &SttEngine, samples: &[f32]) -> Vec<f32> {
    let used = samples.len().min(MAX_SAMPLES);
    // Reflect-pad by N_FFT/2 on left, compute active frames only, pad rest with silence
    let pad = N_FFT / 2;
    let active_frames = ((used + HOP - 1) / HOP + 2).min(N_FRAMES);
    let mut mel_spec = vec![1e-10f32; N_MELS * N_FRAMES];
    let mut win = [0.0f32; N_FFT];
    let mut power = [0.0f32; N_FREQ];

    for t in 0..active_frames {
        let center = t * HOP;
        for n in 0..N_FFT {
            let idx = (center as isize) + (n as isize) - (pad as isize);
            let s = if idx < 0 {
                let r = (-idx) as usize;
                if r < used { samples[r] } else { 0.0 }
            } else if (idx as usize) < used {
                samples[idx as usize]
            } else {
                0.0
            };
            win[n] = s * eng.hann[n];
        }
        for k in 0..N_FREQ {
            let base = k * N_FFT;
            let mut re = 0.0f32;
            let mut im = 0.0f32;
            for n in 0..N_FFT {
                let w = win[n];
                re += w * eng.cos_tab[base + n];
                im -= w * eng.sin_tab[base + n];
            }
            power[k] = re * re + im * im;
        }
        for m in 0..N_MELS {
            let fbase = m * N_FREQ;
            let mut sum = 0.0f32;
            for k in 0..N_FREQ {
                sum += eng.mel_filters[fbase + k] * power[k];
            }
            mel_spec[m * N_FRAMES + t] = sum.max(1e-10);
        }
    }

    let mut max_log = f32::NEG_INFINITY;
    for v in &mut mel_spec {
        let lg = v.log10();
        if lg > max_log { max_log = lg; }
        *v = lg;
    }
    let floor = max_log - 8.0;
    for v in &mut mel_spec {
        *v = (v.max(floor) + 4.0) / 4.0;
    }
    mel_spec
}

fn decode_tokens(eng: &SttEngine, tokens: &[i64]) -> String {
    let mut bytes = Vec::new();
    for &id in tokens {
        if id >= 50257 || id < 0 { continue; }
        if let Some(Some(piece)) = eng.id_to_piece.get(id as usize) {
            for ch in piece.chars() {
                if let Some(&b) = eng.byte_decoder.get(&ch) {
                    bytes.push(b);
                }
            }
        }
    }
    String::from_utf8_lossy(&bytes).trim().to_string()
}

fn make_kv_inputs(
    input_ids: Vec<i64>,
    enc_dims: &[usize],
    enc_data: &[f32],
    dec_k: &[Vec<f32>],
    dec_v: &[Vec<f32>],
    dec_len: usize,
    enc_k: &[Vec<f32>],
    enc_v: &[Vec<f32>],
    enc_kv_len: usize,
    use_cache: bool,
) -> Result<Vec<(String, ort::value::DynValue)>, String> {
    let mut map: Vec<(String, ort::value::DynValue)> = Vec::with_capacity(27);
    let seq = input_ids.len();
    map.push(("input_ids".into(), Tensor::from_array(([1usize, seq], input_ids)).map_err(|e| e.to_string())?.into_dyn()));
    map.push(("encoder_hidden_states".into(), Tensor::from_array((enc_dims.to_vec(), enc_data.to_vec())).map_err(|e| e.to_string())?.into_dyn()));
    for i in 0..DEC_LAYERS {
        map.push((format!("past_key_values.{i}.decoder.key"), Tensor::from_array(([1usize, DEC_HEADS, dec_len, HEAD_DIM], dec_k[i].clone())).map_err(|e| e.to_string())?.into_dyn()));
        map.push((format!("past_key_values.{i}.decoder.value"), Tensor::from_array(([1usize, DEC_HEADS, dec_len, HEAD_DIM], dec_v[i].clone())).map_err(|e| e.to_string())?.into_dyn()));
        map.push((format!("past_key_values.{i}.encoder.key"), Tensor::from_array(([1usize, DEC_HEADS, enc_kv_len, HEAD_DIM], enc_k[i].clone())).map_err(|e| e.to_string())?.into_dyn()));
        map.push((format!("past_key_values.{i}.encoder.value"), Tensor::from_array(([1usize, DEC_HEADS, enc_kv_len, HEAD_DIM], enc_v[i].clone())).map_err(|e| e.to_string())?.into_dyn()));
    }
    map.push(("use_cache_branch".into(), Tensor::from_array(([1usize], vec![use_cache])).map_err(|e| e.to_string())?.into_dyn()));
    Ok(map)
}

// Where to cut a long recording: the quietest 20 ms between 25 and 30 s, so a window never ends inside a word.
fn window_cuts(samples: &[f32]) -> Vec<usize> {
    let (sr, win) = (16_000usize, 320usize);
    let mut cuts = vec![0usize];
    while samples.len() - cuts.last().unwrap() > MAX_SAMPLES {
        let start = cuts.last().unwrap() + 25 * sr;
        let end = (cuts.last().unwrap() + MAX_SAMPLES).min(samples.len());
        let quiet = (start..end.saturating_sub(win)).step_by(win)
            .min_by(|&a, &b| {
                let e = |i: usize| samples[i..i + win].iter().map(|x| x * x).sum::<f32>();
                e(a).partial_cmp(&e(b)).unwrap_or(std::cmp::Ordering::Equal)
            })
            .unwrap_or(end);
        cuts.push(quiet.max(cuts.last().unwrap() + 1));
    }
    cuts.push(samples.len());
    cuts
}

/// Transcribe a recording of any length. `langs` are the languages the reader may be speaking (the app's language,
/// the book's, English, Spanish): the model picks among them only, instead of among all 99, which is where short or
/// accented clips went wrong. Silence is the caller's to judge (it raises quiet speech to a normal level first).
fn transcribe_sync(dir: &Path, samples: &[f32], langs: &[String]) -> Result<String, String> {
    let cuts = window_cuts(samples);
    let mut parts = Vec::new();
    for w in cuts.windows(2) {
        let t = transcribe_window(dir, &samples[w[0]..w[1]], langs)?;
        if !t.is_empty() { parts.push(t); }
    }
    Ok(parts.join(" "))
}

fn transcribe_window(dir: &Path, samples: &[f32], langs: &[String]) -> Result<String, String> {
    if samples.len() < 1600 {
        return Ok(String::new());
    }

    let lock = STT_ENGINE.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().map_err(|_| "stt lock poisoned".to_string())?;
    if guard.is_none() {
        *guard = Some(load_engine(dir)?);
    }
    let eng = guard.as_mut().unwrap();

    let features = compute_log_mel(eng, samples);
    let feat_t = Tensor::from_array(([1usize, N_MELS, N_FRAMES], features))
        .map_err(|e| format!("feat tensor: {e}"))?;
    let enc_out = eng
        .encoder
        .run(ort::inputs!["input_features" => feat_t])
        .map_err(|e| format!("encoder run: {e}"))?;
    let (enc_shape, enc_slice) = enc_out["last_hidden_state"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("enc extract: {e}"))?;
    let enc_dims: Vec<usize> = enc_shape.iter().map(|&d| d as usize).collect();
    let enc_data: Vec<f32> = enc_slice.to_vec();
    drop(enc_out);

    let empty = vec![Vec::<f32>::new(); DEC_LAYERS];

    // Step 0: automatic language detection from <|startoftranscript|>
    let det_in = make_kv_inputs(vec![SOT], &enc_dims, &enc_data, &empty, &empty, 0, &empty, &empty, 0, false)?;
    let det_out = eng.decoder.run(det_in).map_err(|e| format!("lang detect: {e}"))?;
    let (_, det_logits) = det_out["logits"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("det logits: {e}"))?;
    let mut best_lang = 50259usize; // fallback en
    let mut best_score = f32::NEG_INFINITY;
    let allowed: Vec<usize> = langs.iter().filter_map(|l| lang_token(l)).collect();
    let pool: Vec<usize> = if allowed.is_empty() { (LANG_START..=LANG_END).collect() } else { allowed };
    for tok in pool {
        if let Some(&v) = det_logits.get(tok) {
            if v > best_score {
                best_score = v;
                best_lang = tok;
            }
        }
    }
    drop(det_out);

    // Step 1: prefill [<|sot|>, detected_lang, <|transcribe|>, <|notimestamps|>]
    let prompt = vec![SOT, best_lang as i64, TRANSCRIBE, NO_TIMESTAMPS];
    let pre_in = make_kv_inputs(prompt, &enc_dims, &enc_data, &empty, &empty, 0, &empty, &empty, 0, false)?;
    let pre_out = eng.decoder.run(pre_in).map_err(|e| format!("prefill: {e}"))?;
    let (lshape, lslice) = pre_out["logits"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("pre logits: {e}"))?;
    let vocab = *lshape.last().unwrap_or(&51865) as usize;
    let last_row = &lslice[lslice.len() - vocab..];
    let mut next_tok = argmax_token(last_row, true);

    let mut dec_k = Vec::with_capacity(DEC_LAYERS);
    let mut dec_v = Vec::with_capacity(DEC_LAYERS);
    let mut enc_k = Vec::with_capacity(DEC_LAYERS);
    let mut enc_v = Vec::with_capacity(DEC_LAYERS);
    let mut dec_len = 0usize;
    let mut enc_kv_len = 0usize;
    for i in 0..DEC_LAYERS {
        let (dk_s, dk) = pre_out[format!("present.{i}.decoder.key")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (_, dv) = pre_out[format!("present.{i}.decoder.value")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (ek_s, ek) = pre_out[format!("present.{i}.encoder.key")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        let (_, ev) = pre_out[format!("present.{i}.encoder.value")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        dec_len = dk_s[2] as usize;
        enc_kv_len = ek_s[2] as usize;
        dec_k.push(dk.to_vec());
        dec_v.push(dv.to_vec());
        enc_k.push(ek.to_vec());
        enc_v.push(ev.to_vec());
    }
    drop(pre_out);

    let mut generated = Vec::new();
    for _ in 0..200 {
        if next_tok == EOS { break; }
        if generated.len() >= 4 && generated[generated.len() - 4..].iter().all(|&t| t == next_tok) {
            break;
        }
        generated.push(next_tok);
        let step_in = make_kv_inputs(vec![next_tok], &enc_dims, &enc_data, &dec_k, &dec_v, dec_len, &enc_k, &enc_v, enc_kv_len, true)?;
        let step_out = eng.decoder.run(step_in).map_err(|e| format!("decode step: {e}"))?;
        let (_, sl) = step_out["logits"].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
        next_tok = argmax_token(&sl[sl.len() - vocab..], false);
        for i in 0..DEC_LAYERS {
            let (dk_s, dk) = step_out[format!("present.{i}.decoder.key")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            let (_, dv) = step_out[format!("present.{i}.decoder.value")].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
            dec_len = dk_s[2] as usize;
            dec_k[i] = dk.to_vec();
            dec_v[i] = dv.to_vec();
        }
    }

    Ok(decode_tokens(eng, &generated))
}

fn argmax_token(xs: &[f32], first_step: bool) -> i64 {
    let mut best_i = EOS as usize;
    let mut best_v = f32::NEG_INFINITY;
    let limit = (EOS as usize + 1).min(xs.len());
    for i in 0..limit {
        if first_step && (i == 220 || i == EOS as usize) {
            continue;
        }
        if SUPPRESS_TOKENS.binary_search(&i).is_ok() {
            continue;
        }
        let v = xs[i];
        if v > best_v {
            best_v = v;
            best_i = i;
        }
    }
    best_i as i64
}

pub async fn warm(app: AppHandle) -> Result<(), String> {
    let dir = model_dir(&app)?;
    let (_, done) = current_got(&dir);
    if !done {
        return Err("Dictation model is not downloaded yet.".into());
    }
    tokio::task::spawn_blocking(move || {
        let lock = STT_ENGINE.get_or_init(|| Mutex::new(None));
        let mut g = lock.lock().map_err(|_| "stt lock poisoned".to_string())?;
        if g.is_none() {
            *g = Some(load_engine(&dir)?);
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

pub async fn transcribe(app: AppHandle, samples: Vec<f32>, langs: Vec<String>) -> Result<String, String> {
    let dir = model_dir(&app)?;
    let (_, done) = current_got(&dir);
    if !done {
        return Err("Dictation model is not downloaded yet.".into());
    }
    tokio::task::spawn_blocking(move || transcribe_sync(&dir, &samples, &langs))
        .await
        .map_err(|e| format!("join: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_wav_16k(path: &Path) -> Vec<f32> {
        let b = std::fs::read(path).expect("read wav");
        // Find "data" chunk
        let mut i = 12;
        while i + 8 <= b.len() {
            let id = &b[i..i + 4];
            let sz = u32::from_le_bytes(b[i + 4..i + 8].try_into().unwrap()) as usize;
            if id == b"data" {
                let slice = &b[i + 8..(i + 8 + sz).min(b.len())];
                return slice
                    .chunks_exact(2)
                    .map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0)
                    .collect();
            }
            i += 8 + sz;
        }
        Vec::new()
    }

    // 16-bit integer or 32-bit float WAV, mono, already at 16 kHz
    fn read_wav_any(path: &Path) -> Vec<f32> {
        let b = std::fs::read(path).expect("read wav");
        let (mut i, mut float, mut bits) = (12, false, 16u16);
        while i + 8 <= b.len() {
            let id = &b[i..i + 4];
            let sz = u32::from_le_bytes(b[i + 4..i + 8].try_into().unwrap()) as usize;
            if id == b"fmt " {
                float = u16::from_le_bytes([b[i + 8], b[i + 9]]) == 3;
                bits = u16::from_le_bytes([b[i + 22], b[i + 23]]);
            }
            if id == b"data" {
                let s = &b[i + 8..(i + 8 + sz).min(b.len())];
                return if bits == 32 && float {
                    s.chunks_exact(4).map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect()
                } else {
                    s.chunks_exact(2).map(|c| i16::from_le_bytes([c[0], c[1]]) as f32 / 32768.0).collect()
                };
            }
            i += 8 + sz + (sz & 1);
        }
        Vec::new()
    }

    // Dictation evaluation on real recordings with the engine the apps ship (not part of the normal test run):
    // VIC_WHISPER=<model dir> VIC_STT_EVAL=<dir with *.wav and refs.json> cargo test --lib stt::tests::eval -- --nocapture
    // prints one STT_EVAL line per clip (file, milliseconds, transcript) for an external scorer.
    #[test]
    fn eval_dictation_on_recordings() {
        let (Ok(model), Ok(data)) = (std::env::var("VIC_WHISPER"), std::env::var("VIC_STT_EVAL")) else { return; };
        if let Ok(dump) = std::env::var("VIC_STT_DUMP") {
            // the log-mel features of one clip, as raw f32, to compare with a reference implementation
            let eng = load_engine(Path::new(&model)).expect("engine");
            let mel = compute_log_mel(&eng, &read_wav_any(Path::new(&dump)));
            std::fs::write(format!("{dump}.mel.f32"), mel.iter().flat_map(|v| v.to_le_bytes()).collect::<Vec<u8>>()).expect("write");
            return;
        }
        let refs: serde_json::Value = serde_json::from_slice(&std::fs::read(Path::new(&data).join("refs.json")).expect("refs")).expect("json");
        for (file, _) in refs.as_object().expect("object") {
            let samples = read_wav_any(&Path::new(&data).join(file));
            let t0 = std::time::Instant::now();
            let langs: Vec<String> = std::env::var("VIC_STT_LANGS").unwrap_or_else(|_| "en,es".into()).split(',').map(|x| x.to_string()).collect();
            let text = transcribe_sync(Path::new(&model), &samples, &langs).expect("transcribe");
            println!("STT_EVAL\t{}", serde_json::json!({ "f": file, "ms": t0.elapsed().as_millis() as u64, "sec": samples.len() as f64 / 16000.0, "hyp": text }));
        }
    }

    #[test]
    fn long_recordings_are_cut_in_quiet_places_under_thirty_seconds() {
        let sr = 16_000;
        let mut x: Vec<f32> = (0..sr * 70).map(|i| 0.2 * ((i as f32) * 0.03).sin()).collect();
        for i in (sr * 27)..(sr * 27 + 3200) { x[i] = 0.0; } // a pause at 27 s
        let c = window_cuts(&x);
        assert_eq!(*c.first().unwrap(), 0);
        assert_eq!(*c.last().unwrap(), x.len());
        assert!(c.windows(2).all(|w| w[1] - w[0] <= MAX_SAMPLES), "{c:?}");
        assert!((sr * 27..sr * 27 + 3200).contains(&c[1]), "first cut not in the pause: {}", c[1]);
        assert_eq!(window_cuts(&x[..sr * 10]), vec![0, sr * 10]);
        assert_eq!(lang_token("en"), Some(50259));
        assert_eq!(lang_token("es"), Some(50262));
    }

    #[test]
    fn native_whisper_auto_detects_english_when_present() {
        let Ok(whisper_env) = std::env::var("VIC_WHISPER") else { return; };
        let model_dir = Path::new(&whisper_env);
        let wav_path = Path::new("../tests/fixtures/dictation.wav");
        if !model_dir.join("onnx/encoder_model_quantized.onnx").exists() || !wav_path.exists() {
            return;
        }
        let samples = read_wav_16k(wav_path);
        // Warm load
        let t0 = std::time::Instant::now();
        let text = transcribe_sync(model_dir, &samples, &[]).expect("transcribe en");
        let cold_ms = t0.elapsed().as_millis();
        let t1 = std::time::Instant::now();
        let text2 = transcribe_sync(model_dir, &samples, &[]).expect("transcribe en warm");
        let warm_ms = t1.elapsed().as_millis();
        println!("RUST_STT_BENCH cold={}ms warm={}ms text={:?}", cold_ms, warm_ms, text2);
        assert!(text.to_lowercase().contains("anger"), "expected 'anger' in {:?}", text);
        assert_eq!(text, text2);

        // Round-trip Spanish TTS -> auto-detect Whisper STT (proves both Supertonic Spanish clarity and auto-detect)
        let tts_env = std::env::var("VIC_TTS_MODEL").unwrap_or_default();
        let tts_dir = Path::new(&tts_env);
        if !tts_env.is_empty() && tts_dir.join("vocoder.onnx").exists() {
            let (sr, pcm44) = crate::tts::synth_sync(
                tts_dir,
                "La felicidad de tu vida depende de la calidad de tus pensamientos.",
                "es",
                "F1",
                1.0,
            )
            .expect("es tts");
            let ratio = sr as f64 / 16000.0;
            let n16 = (pcm44.len() as f64 / ratio) as usize;
            let pcm16: Vec<f32> = (0..n16)
                .map(|i| {
                    let pos = i as f64 * ratio;
                    let j = (pos as usize).min(pcm44.len() - 1);
                    pcm44[j]
                })
                .collect();
            let t2 = std::time::Instant::now();
            let es_text = transcribe_sync(model_dir, &pcm16, &[]).expect("transcribe es");
            println!("RUST_ES_ROUNDTRIP {}ms text={:?}", t2.elapsed().as_millis(), es_text);
            let low = es_text.to_lowercase();
            assert!(low.contains("felicidad") || low.contains("pensamientos"), "expected Spanish in {:?}", es_text);
        }
    }
}
