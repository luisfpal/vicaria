// Native on-device Supertonic 3 INT8 neural voice engine (44.1 kHz, 31 languages including English & Spanish,
// 8 expressive voices F1-F5, M1/M2/M5). Runs natively via ONNX Runtime on macOS, Linux and Android at ~10-20x
// real time, with resumable Range downloads into app_data_dir()/models/supertonic3/.

use futures_util::StreamExt;
use ort::session::Session;
use ort::value::Tensor;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;
use unicode_normalization::UnicodeNormalization;

const HF_BASE: &str =
    "https://huggingface.co/askurios8/supertonic-3-int8/resolve/95618f5d61cef4923c3b802a332fd603723718f7";

const FILES: &[(&str, &str, u64)] = &[
    ("variants/mixed-fast/onnx/duration_predictor.onnx", "duration_predictor.onnx", 3_700_147),
    ("variants/mixed-fast/onnx/text_encoder.onnx", "text_encoder.onnx", 9_816_461),
    ("variants/mixed-fast/onnx/vector_estimator.onnx", "vector_estimator.onnx", 65_447_164),
    ("variants/mixed-fast/onnx/vocoder.onnx", "vocoder.onnx", 25_820_373),
    ("onnx/tts.json", "tts.json", 8_253),
    ("onnx/unicode_indexer.json", "unicode_indexer.json", 277_676),
    ("voice_styles/F5.json", "F5.json", 291_479),
    ("voice_styles/F1.json", "F1.json", 292_046),
    ("voice_styles/F2.json", "F2.json", 292_423),
    ("voice_styles/F3.json", "F3.json", 290_794),
    ("voice_styles/F4.json", "F4.json", 291_808),
    ("voice_styles/M5.json", "M5.json", 291_469),
    ("voice_styles/M2.json", "M2.json", 292_055),
    ("voice_styles/M1.json", "M1.json", 291_748),
];

const SUPPORTED_LANGS: &[&str] = &[
    "en", "es", "fr", "de", "pt", "it", "ko", "ja", "ar", "bg", "cs", "da", "el", "et", "fi",
    "hi", "hr", "hu", "id", "lt", "lv", "nl", "pl", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi",
];

#[derive(Serialize, Clone)]
pub struct TtsProgress {
    pub status: String, // "idle" | "downloading" | "paused" | "done" | "error"
    pub got: u64,
    pub total: u64,
    pub error: Option<String>,
}

#[derive(Deserialize)]
struct TtsCfg {
    ae: AeCfg,
    ttl: TtlCfg,
}
#[derive(Deserialize)]
struct AeCfg {
    sample_rate: usize,
    base_chunk_size: usize,
}
#[derive(Deserialize)]
struct TtlCfg {
    latent_dim: usize,
    chunk_compress_factor: usize,
}

#[derive(Deserialize)]
struct StyleTensor {
    dims: Vec<usize>,
    data: serde_json::Value,
}
#[derive(Deserialize)]
struct StyleFile {
    style_ttl: StyleTensor,
    style_dp: StyleTensor,
}

struct StyleData {
    ttl_dims: Vec<usize>,
    ttl: Vec<f32>,
    dp_dims: Vec<usize>,
    dp: Vec<f32>,
}

struct Engine {
    dp: Session,
    te: Session,
    ve: Session,
    vo: Session,
    indexer: Vec<i64>,
    sample_rate: usize,
    chunk_size: usize,
    latent_dim: usize,
    styles: HashMap<String, StyleData>,
    dir: PathBuf,
}

static ORT_ENV: OnceLock<Result<(), String>> = OnceLock::new();
static ENGINE: OnceLock<Mutex<Option<Engine>>> = OnceLock::new();
static DL_ACTIVE: AtomicBool = AtomicBool::new(false);
static DL_CANCEL: AtomicBool = AtomicBool::new(false);

pub(crate) fn ensure_ort() -> Result<(), String> {
    ORT_ENV
        .get_or_init(|| {
            #[cfg(target_os = "android")]
            let builder = ort::init_from("libonnxruntime.so")
                .map_err(|e| format!("onnxruntime load failed: {e}"))?;
            #[cfg(not(target_os = "android"))]
            let builder = ort::init();
            builder.with_name("vicaria").commit();
            Ok(())
        })
        .clone()
}

pub fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir: {e}"))?;
    Ok(base.join("models").join("supertonic3"))
}

fn total_bytes() -> u64 {
    FILES.iter().map(|(_, _, sz)| *sz).sum()
}

fn current_got(dir: &Path) -> (u64, bool) {
    let mut got = 0u64;
    let mut all_done = true;
    for (_, local, sz) in FILES {
        let p = dir.join(local);
        if let Ok(m) = std::fs::metadata(&p) {
            if m.len() == *sz {
                got += *sz;
                continue;
            }
        }
        all_done = false;
        let part = dir.join(format!("{local}.part"));
        if let Ok(m) = std::fs::metadata(&part) {
            got += m.len().min(*sz);
        }
    }
    (got, all_done)
}

pub fn status(app: &AppHandle) -> Result<TtsProgress, String> {
    let dir = model_dir(app)?;
    let total = total_bytes();
    let (got, done) = current_got(&dir);
    let status = if done {
        "done"
    } else if DL_ACTIVE.load(Ordering::SeqCst) {
        "downloading"
    } else if got > 0 {
        "paused"
    } else {
        "idle"
    };
    Ok(TtsProgress {
        status: status.into(),
        got,
        total,
        error: None,
    })
}

pub fn pause() {
    DL_CANCEL.store(true, Ordering::SeqCst);
}

pub fn remove(app: &AppHandle) -> Result<(), String> {
    DL_CANCEL.store(true, Ordering::SeqCst);
    if let Some(m) = ENGINE.get() {
        if let Ok(mut g) = m.lock() {
            *g = None;
        }
    }
    let dir = model_dir(app)?;
    if dir.exists() {
        std::fs::remove_dir_all(&dir).map_err(|e| format!("remove models: {e}"))?;
    }
    let _ = app.emit(
        "native-tts-progress",
        TtsProgress {
            status: "idle".into(),
            got: 0,
            total: total_bytes(),
            error: None,
        },
    );
    Ok(())
}

pub async fn download(app: AppHandle) -> Result<TtsProgress, String> {
    let dir = model_dir(&app)?;
    let total = total_bytes();
    let (got0, done0) = current_got(&dir);
    if done0 {
        let p = TtsProgress { status: "done".into(), got: total, total, error: None };
        let _ = app.emit("native-tts-progress", p.clone());
        return Ok(p);
    }
    if DL_ACTIVE.swap(true, Ordering::SeqCst) {
        return Ok(TtsProgress { status: "downloading".into(), got: got0, total, error: None });
    }
    DL_CANCEL.store(false, Ordering::SeqCst);

    let res = download_inner(&app, &dir, total).await;
    DL_ACTIVE.store(false, Ordering::SeqCst);
    match res {
        Ok(p) => {
            let _ = app.emit("native-tts-progress", p.clone());
            Ok(p)
        }
        Err(err) => {
            let (got, _) = current_got(&dir);
            let st = if DL_CANCEL.load(Ordering::SeqCst) { "paused" } else { "error" };
            let p = TtsProgress {
                status: st.into(),
                got,
                total,
                error: if st == "error" { Some(err.clone()) } else { None },
            };
            let _ = app.emit("native-tts-progress", p.clone());
            if st == "paused" { Ok(p) } else { Err(err) }
        }
    }
}

async fn download_inner(app: &AppHandle, dir: &Path, total: u64) -> Result<TtsProgress, String> {
    tokio::fs::create_dir_all(dir)
        .await
        .map_err(|e| format!("mkdir: {e}"))?;
    let client = reqwest::Client::builder()
        .user_agent("Vicaria/1.0")
        .build()
        .map_err(|e| format!("http client: {e}"))?;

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
        let mut have = tokio::fs::metadata(&part_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);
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
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("HTTP {} for {local}", status.as_u16()));
        }
        let append = status.as_u16() == 206 && have > 0;
        let mut file = if append {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(&part_path)
                .await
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
            file.write_all(&bytes)
                .await
                .map_err(|e| format!("write {local}: {e}"))?;
            have += bytes.len() as u64;
            if last_emit.elapsed().as_millis() >= 180 {
                last_emit = std::time::Instant::now();
                let (got, _) = current_got(dir);
                let _ = app.emit(
                    "native-tts-progress",
                    TtsProgress {
                        status: "downloading".into(),
                        got,
                        total,
                        error: None,
                    },
                );
            }
        }
        file.flush().await.map_err(|e| format!("flush {local}: {e}"))?;
        drop(file);
        if have != *expected {
            let _ = tokio::fs::remove_file(&part_path).await;
            return Err(format!("size mismatch for {local}: got {have}, want {expected}"));
        }
        tokio::fs::rename(&part_path, &final_path)
            .await
            .map_err(|e| format!("rename {local}: {e}"))?;
    }

    Ok(TtsProgress {
        status: "done".into(),
        got: total,
        total,
        error: None,
    })
}

fn flatten_f32(v: &serde_json::Value, out: &mut Vec<f32>) {
    match v {
        serde_json::Value::Number(n) => {
            if let Some(f) = n.as_f64() {
                out.push(f as f32);
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                flatten_f32(item, out);
            }
        }
        _ => {}
    }
}

fn load_style(dir: &Path, voice: &str) -> Result<StyleData, String> {
    let safe = match voice {
        "F1" | "F2" | "F3" | "F4" | "F5" | "M1" | "M2" | "M5" => voice,
        _ => "F5",
    };
    let raw = std::fs::read_to_string(dir.join(format!("{safe}.json")))
        .map_err(|e| format!("read style {safe}: {e}"))?;
    let sf: StyleFile = serde_json::from_str(&raw).map_err(|e| format!("parse style: {e}"))?;
    let mut ttl = Vec::new();
    flatten_f32(&sf.style_ttl.data, &mut ttl);
    let mut dp = Vec::new();
    flatten_f32(&sf.style_dp.data, &mut dp);
    Ok(StyleData {
        ttl_dims: sf.style_ttl.dims,
        ttl,
        dp_dims: sf.style_dp.dims,
        dp,
    })
}

fn load_session(path: &Path, threads: usize) -> Result<Session, String> {
    Session::builder()
        .map_err(|e| format!("session builder: {e}"))?
        .with_intra_threads(threads)
        .map_err(|e| format!("threads: {e}"))?
        .commit_from_file(path)
        .map_err(|e| format!("load {}: {e}", path.display()))
}

fn load_engine(dir: &Path) -> Result<Engine, String> {
    ensure_ort()?;
    let cfg: TtsCfg = serde_json::from_str(
        &std::fs::read_to_string(dir.join("tts.json")).map_err(|e| format!("tts.json: {e}"))?,
    )
    .map_err(|e| format!("parse tts.json: {e}"))?;
    let indexer: Vec<i64> = serde_json::from_str(
        &std::fs::read_to_string(dir.join("unicode_indexer.json"))
            .map_err(|e| format!("unicode_indexer.json: {e}"))?,
    )
    .map_err(|e| format!("parse indexer: {e}"))?;

    let threads = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 4))
        .unwrap_or(4);

    let dp = load_session(&dir.join("duration_predictor.onnx"), threads)?;
    let te = load_session(&dir.join("text_encoder.onnx"), threads)?;
    let ve = load_session(&dir.join("vector_estimator.onnx"), threads)?;
    let vo = load_session(&dir.join("vocoder.onnx"), threads)?;

    Ok(Engine {
        dp,
        te,
        ve,
        vo,
        indexer,
        sample_rate: cfg.ae.sample_rate,
        chunk_size: cfg.ae.base_chunk_size * cfg.ttl.chunk_compress_factor,
        latent_dim: cfg.ttl.latent_dim * cfg.ttl.chunk_compress_factor,
        styles: HashMap::new(),
        dir: dir.to_path_buf(),
    })
}

fn strip_urls(raw: &str) -> String {
    raw.split_whitespace()
        .filter(|tok| {
            let lower = tok.to_ascii_lowercase();
            !lower.starts_with("http://") && !lower.starts_with("https://")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn normalize_text(raw: &str) -> String {
    let mut s = strip_urls(raw)
        .replace('\u{2014}', ", ")
        .replace('\u{2013}', ", ")
        .replace('\u{2018}', "'")
        .replace('\u{2019}', "'")
        .replace('\u{201c}', "\"")
        .replace('\u{201d}', "\"")
        .replace('\u{2026}', "...")
        .replace('\u{2197}', " ");
    s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    // a clause piece ends in a comma: keep it a comma (a full stop would make the voice close the sentence)
    if !s.is_empty() && !matches!(s.chars().last(), Some('.' | '!' | '?' | ';' | ':' | ',' | '"' | '\'' | ')')) {
        s.push('.');
    }
    s
}

// Supertonic 3 stays crisp and well-paced on chunks up to ~240 characters. Splitting long sentences at natural
// clause boundaries prevents rushed or garbled vocoder output on dense essays.
fn split_for_synth(text: &str, max_chars: usize) -> Vec<String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    if trimmed.chars().count() <= max_chars {
        return vec![trimmed.to_string()];
    }
    let mut out = Vec::new();
    let mut rest = trimmed;
    while rest.chars().count() > max_chars {
        let mut byte_limit = rest.len();
        let mut count = 0usize;
        for (idx, _) in rest.char_indices() {
            if count == max_chars {
                byte_limit = idx;
                break;
            }
            count += 1;
        }
        let slice = &rest[..byte_limit];
        let cut = slice
            .rfind("; ")
            .or_else(|| slice.rfind(": "))
            .or_else(|| slice.rfind(", "))
            .or_else(|| slice.rfind(' '))
            .filter(|&pos| pos >= byte_limit / 3)
            .map(|pos| pos + 1)
            .unwrap_or(byte_limit);
        let head = rest[..cut].trim();
        if !head.is_empty() {
            out.push(head.to_string());
        }
        rest = rest[cut..].trim_start();
    }
    if !rest.is_empty() {
        out.push(rest.to_string());
    }
    out
}

fn synth_chunk(eng: &mut Engine, clean: &str, use_lang: &str, voice_key: &str, rate: f32) -> Result<Vec<f32>, String> {
    let style = eng.styles.get(voice_key).unwrap();
    let tagged = format!("<{use_lang}>{}</{use_lang}>", clean.nfkd().collect::<String>());
    let ids: Vec<i64> = tagged
        .chars()
        .map(|c| {
            let cp = c as usize;
            if cp < eng.indexer.len() && eng.indexer[cp] >= 0 {
                eng.indexer[cp]
            } else {
                // fallback to space id when unknown
                eng.indexer.get(32).copied().unwrap_or(2)
            }
        })
        .collect();
    let l = ids.len();
    let mask_vec = vec![1.0f32; l];

    let ids_t = Tensor::from_array(([1usize, l], ids.clone())).map_err(|e| format!("ids tensor: {e}"))?;
    let dp_style_t = Tensor::from_array((style.dp_dims.clone(), style.dp.clone()))
        .map_err(|e| format!("dp style tensor: {e}"))?;
    let mask_t = Tensor::from_array(([1usize, 1usize, l], mask_vec.clone()))
        .map_err(|e| format!("mask tensor: {e}"))?;

    let dp_out = eng
        .dp
        .run(ort::inputs![
            "text_ids" => ids_t,
            "style_dp" => dp_style_t,
            "text_mask" => mask_t,
        ])
        .map_err(|e| format!("dp run: {e}"))?;
    let (_, dur_slice) = dp_out["duration"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("dur extract: {e}"))?;
    let raw_dur = dur_slice.first().copied().unwrap_or(1.0).max(0.2);
    let speed = rate.clamp(0.5, 2.5);
    // 1.0x is audiobook pace: about 160 words a minute as heard with the player's pauses. The model's own timing
    // read 195 a minute while speaking (178 heard); PACE stretches it (eval/ears/narration.py pace).
    const PACE: f32 = 0.93;
    let dur = raw_dur / (PACE * speed);
    drop(dp_out);

    let ids_t2 = Tensor::from_array(([1usize, l], ids)).map_err(|e| format!("ids2: {e}"))?;
    let ttl_style_t = Tensor::from_array((style.ttl_dims.clone(), style.ttl.clone()))
        .map_err(|e| format!("ttl style: {e}"))?;
    let mask_t2 = Tensor::from_array(([1usize, 1usize, l], mask_vec.clone()))
        .map_err(|e| format!("mask2: {e}"))?;

    let te_out = eng
        .te
        .run(ort::inputs![
            "text_ids" => ids_t2,
            "style_ttl" => ttl_style_t,
            "text_mask" => mask_t2,
        ])
        .map_err(|e| format!("te run: {e}"))?;
    let (emb_shape, emb_slice) = te_out["text_emb"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("emb extract: {e}"))?;
    let emb_dims: Vec<usize> = emb_shape.iter().map(|&d| d as usize).collect();
    let emb_data: Vec<f32> = emb_slice.to_vec();
    drop(te_out);

    let wav_len = ((dur * eng.sample_rate as f32).floor() as usize).max(eng.chunk_size);
    let lat_len = (wav_len + eng.chunk_size - 1) / eng.chunk_size;
    let dim = eng.latent_dim;

    // Deterministic Box-Muller Gaussian noise for consistent, artifact-free flow matching
    let mut seed: u32 = 12345;
    let mut rnd = || -> f32 {
        seed = seed.wrapping_mul(1103515245).wrapping_add(12345);
        (seed as f32) / 4294967296.0
    };
    let mut x = vec![0.0f32; dim * lat_len];
    for v in &mut x {
        let u = rnd().max(1e-4);
        let w = rnd();
        *v = (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * w).cos();
    }

    // more denoising steps give smoother, more natural prosody (UTMOS rises from 5 to 8 steps); desktops have the
    // headroom (RTF about 0.08 at 8 steps on an M-series CPU), phones keep 5 so speech stays ahead of playback
    let steps = if cfg!(target_os = "android") { 5usize } else { 8usize };
    let lm_vec = vec![1.0f32; lat_len];

    for k in 0..steps {
        let noisy_t = Tensor::from_array(([1usize, dim, lat_len], x))
            .map_err(|e| format!("noisy: {e}"))?;
        let emb_t = Tensor::from_array((emb_dims.clone(), emb_data.clone()))
            .map_err(|e| format!("emb: {e}"))?;
        let ttl_t = Tensor::from_array((style.ttl_dims.clone(), style.ttl.clone()))
            .map_err(|e| format!("ttl: {e}"))?;
        let lm_t = Tensor::from_array(([1usize, 1usize, lat_len], lm_vec.clone()))
            .map_err(|e| format!("lm: {e}"))?;
        let tm_t = Tensor::from_array(([1usize, 1usize, l], mask_vec.clone()))
            .map_err(|e| format!("tm: {e}"))?;
        let cur_t = Tensor::from_array(([1usize], vec![k as f32]))
            .map_err(|e| format!("cur: {e}"))?;
        let tot_t = Tensor::from_array(([1usize], vec![steps as f32]))
            .map_err(|e| format!("tot: {e}"))?;

        let ve_out = eng
            .ve
            .run(ort::inputs![
                "noisy_latent" => noisy_t,
                "text_emb" => emb_t,
                "style_ttl" => ttl_t,
                "latent_mask" => lm_t,
                "text_mask" => tm_t,
                "current_step" => cur_t,
                "total_step" => tot_t,
            ])
            .map_err(|e| format!("ve step {k}: {e}"))?;
        let (_, den) = ve_out["denoised_latent"]
            .try_extract_tensor::<f32>()
            .map_err(|e| format!("den extract: {e}"))?;
        x = den.to_vec();
    }

    let lat_t = Tensor::from_array(([1usize, dim, lat_len], x)).map_err(|e| format!("lat: {e}"))?;
    let vo_out = eng
        .vo
        .run(ort::inputs!["latent" => lat_t])
        .map_err(|e| format!("vocoder: {e}"))?;
    let (_, wav) = vo_out["wav_tts"]
        .try_extract_tensor::<f32>()
        .map_err(|e| format!("wav extract: {e}"))?;

    let keep = wav_len.min(wav.len());
    let mut out = trim_silence(&wav[..keep], eng.sample_rate as usize);
    fade_edges(&mut out, eng.sample_rate as usize);
    Ok(out)
}

// The model pads every clip with about half a second of silence at each end (measured: 457 ms before, 602 ms after,
// medians over 49 clips). Played one after another that is 1.2 s between sentences, where a narrator pauses about
// 0.4 s. Keep the voice and a short margin (40 ms before the first sound, 65 ms after the last, so soft consonants
// and breath tails survive); the player adds the pause the text calls for.
fn trim_silence(wav: &[f32], sample_rate: usize) -> Vec<f32> {
    let win = (sample_rate / 100).max(1); // 10 ms windows
    let floor = 0.002_f32; // about -54 dBFS RMS: below a soft fricative, above the model's silence
    let loud = |i: usize| {
        let w = &wav[i..(i + win).min(wav.len())];
        (w.iter().map(|x| x * x).sum::<f32>() / w.len().max(1) as f32).sqrt() > floor
    };
    let starts: Vec<usize> = (0..wav.len()).step_by(win).collect();
    let (Some(&first), Some(&last)) = (starts.iter().find(|&&i| loud(i)), starts.iter().rev().find(|&&i| loud(i))) else {
        return wav.to_vec();
    };
    let a = first.saturating_sub(sample_rate * 40 / 1000);
    let z = (last + win + sample_rate * 65 / 1000).min(wav.len());
    wav[a..z].to_vec()
}

// A few milliseconds of fade at both ends: chunks start and stop at zero, so joining sentences and clause splits never
// clicks.
fn fade_edges(wav: &mut [f32], sample_rate: usize) {
    let n = (sample_rate * 6 / 1000).min(wav.len() / 2);
    for i in 0..n {
        let g = i as f32 / n as f32;
        wav[i] *= g;
        let j = wav.len() - 1 - i;
        wav[j] *= g;
    }
}

pub(crate) fn synth_sync(dir: &Path, text: &str, lang: &str, voice: &str, rate: f32) -> Result<(u32, Vec<f32>), String> {
    let lock = ENGINE.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().map_err(|_| "engine lock poisoned".to_string())?;
    if guard.is_none() {
        *guard = Some(load_engine(dir)?);
    }
    let eng = guard.as_mut().unwrap();

    let clean = normalize_text(text);
    if clean.is_empty() {
        return Ok((eng.sample_rate as u32, Vec::new()));
    }

    let voice_key = match voice {
        "F1" | "F2" | "F3" | "F4" | "F5" | "M1" | "M2" | "M5" => voice,
        _ => "F5",
    };
    if !eng.styles.contains_key(voice_key) {
        let st = load_style(&eng.dir, voice_key)?;
        eng.styles.insert(voice_key.to_string(), st);
    }

    let lang_code = lang.to_lowercase();
    let base_lang = lang_code.split(['-', '_']).next().unwrap_or("en");
    let use_lang = if SUPPORTED_LANGS.contains(&base_lang) { base_lang } else { "en" };

    let parts = split_for_synth(&clean, 240);
    let sr = eng.sample_rate as u32;
    if parts.len() == 1 {
        let wav = synth_chunk(eng, &parts[0], use_lang, voice_key, rate)?;
        return Ok((sr, wav));
    }
    let breath_samples = (sr as usize * 160) / 1000; // a comma's pause between pieces of one long sentence
    let mut combined = Vec::new();
    for (idx, part) in parts.iter().enumerate() {
        let mut wav = synth_chunk(eng, part, use_lang, voice_key, rate)?;
        combined.append(&mut wav);
        if idx + 1 < parts.len() {
            combined.resize(combined.len() + breath_samples, 0.0);
        }
    }
    Ok((sr, combined))
}

pub async fn warm(app: AppHandle) -> Result<(), String> {
    let dir = model_dir(&app)?;
    let (_, done) = current_got(&dir);
    if !done {
        return Err("Studio voice is not downloaded yet.".into());
    }
    tokio::task::spawn_blocking(move || {
        let lock = ENGINE.get_or_init(|| Mutex::new(None));
        let mut g = lock.lock().map_err(|_| "lock poisoned".to_string())?;
        if g.is_none() {
            *g = Some(load_engine(&dir)?);
        }
        Ok(())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
}

pub async fn speak_pcm_bytes(
    app: AppHandle,
    text: String,
    lang: String,
    voice: String,
    rate: f32,
) -> Result<Vec<u8>, String> {
    let dir = model_dir(&app)?;
    let (_, done) = current_got(&dir);
    if !done {
        return Err("Studio voice is not downloaded yet.".into());
    }
    let (sr, pcm) = tokio::task::spawn_blocking(move || synth_sync(&dir, &text, &lang, &voice, rate))
        .await
        .map_err(|e| format!("join: {e}"))??;

    // Pack as: 4-byte little-endian u32 sample_rate + raw little-endian f32 PCM samples
    let mut out = Vec::with_capacity(4 + pcm.len() * 4);
    out.extend_from_slice(&sr.to_le_bytes());
    for s in pcm {
        out.extend_from_slice(&s.to_le_bytes());
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_adds_ending_punctuation_and_cleans_dashes() {
        assert_eq!(normalize_text("Hello \u{2014}   world"), "Hello , world.");
        assert_eq!(normalize_text("Already done!"), "Already done!");
        assert_eq!(normalize_text("genuinely interested in,"), "genuinely interested in,");
        assert_eq!(normalize_text("Read https://paulgraham.com/greatwork.html now \u{2197}"), "Read now.");
        assert_eq!(normalize_text("   "), "");
    }

    #[test]
    fn trim_silence_keeps_the_voice_and_a_short_margin() {
        let sr = 44100;
        let mut w = vec![0.0f32; sr / 2]; // 500 ms of silence
        w.extend((0..sr / 5).map(|i| 0.3 * ((i as f32) * 0.05).sin())); // 200 ms of sound
        w.extend(vec![0.0f32; sr * 6 / 10]); // 600 ms of silence
        let t = trim_silence(&w, sr);
        let secs = t.len() as f32 / sr as f32;
        assert!((0.25..0.35).contains(&secs), "trimmed to {secs} s");
        assert_eq!(trim_silence(&vec![0.0; 1000], sr).len(), 1000); // all silence: left alone
    }

    #[test]
    fn fade_edges_starts_and_ends_at_zero() {
        let mut w = vec![1.0f32; 1000];
        fade_edges(&mut w, 44100);
        assert_eq!(w[0], 0.0);
        assert!(w[999].abs() < 0.01);
        assert_eq!(w[500], 1.0);
        let mut tiny = vec![1.0f32; 3];
        fade_edges(&mut tiny, 44100);
        assert!(tiny.iter().all(|x| x.is_finite()));
    }

    #[test]
    fn split_for_synth_breaks_long_sentences_cleanly() {
        let long = "The best way to do great work is to find something you are genuinely interested in, and then work on it steadily over many years; along the way you will notice surprising connections between different fields, which leads to ideas nobody else had noticed yet.";
        let parts = split_for_synth(long, 120);
        assert!(parts.len() >= 2);
        for p in &parts {
            assert!(p.chars().count() <= 125);
        }
    }

    #[test]
    fn local_supertonic_benchmark_when_present() {
        let dir = Path::new("/private/tmp/claude-501/vb/s3");
        if !dir.join("vocoder.onnx").exists() {
            return;
        }
        let t0 = std::time::Instant::now();
        let (sr, pcm) = synth_sync(
            dir,
            "It was the best of times, it was the worst of times, it was the age of wisdom.",
            "en",
            "F1",
            1.0,
        )
        .expect("en synth");
        let ms = t0.elapsed().as_millis();
        assert_eq!(sr, 44100);
        let sec = pcm.len() as f32 / sr as f32;
        assert!(sec > 2.0, "expected >2s audio, got {sec}");
        let rms = (pcm.iter().map(|s| s * s).sum::<f32>() / pcm.len() as f32).sqrt();
        assert!(rms > 0.01, "audio looks silent: rms={rms}");
        // Warm second call (real playback latency)
        let t1 = std::time::Instant::now();
        let (sr2, pcm2) = synth_sync(
            dir,
            "La felicidad de tu vida depende de la calidad de tus pensamientos.",
            "es",
            "F1",
            1.0,
        )
        .expect("es synth");
        let ms2 = t1.elapsed().as_millis();
        let sec2 = pcm2.len() as f32 / sr2 as f32;
        assert!(sec2 > 1.5);
        println!(
            "RUST_TTS_BENCH cold_en={}ms ({:.2}s) warm_es={}ms ({:.2}s, rtf={:.3})",
            ms,
            sec,
            ms2,
            sec2,
            (ms2 as f32 / 1000.0) / sec2
        );
    }

    // Narration evaluation with the engine the apps ship (not part of the normal test run):
    // VIC_TTS_MODEL=<model dir> VIC_TTS_EVAL=<file: one "id<TAB>lang<TAB>text" per line> VIC_TTS_OUT=<dir>
    // cargo test --release --lib tts::tests::eval -- --nocapture   writes <id>.wav (16-bit) per line
    #[test]
    fn eval_narration_to_wav() {
        let (Ok(model), Ok(list), Ok(out)) = (std::env::var("VIC_TTS_MODEL"), std::env::var("VIC_TTS_EVAL"), std::env::var("VIC_TTS_OUT")) else { return; };
        let voice = std::env::var("VIC_TTS_VOICE").unwrap_or_else(|_| "F1".into());
        for line in std::fs::read_to_string(&list).expect("list").lines().filter(|l| !l.trim().is_empty()) {
            let mut f = line.splitn(3, '\t');
            let (id, lang, text) = (f.next().unwrap(), f.next().unwrap_or("en"), f.next().unwrap_or(""));
            let t0 = std::time::Instant::now();
            let (sr, pcm) = synth_sync(Path::new(&model), text, lang, &voice, 1.0).expect("synth");
            let mut wav = Vec::with_capacity(44 + pcm.len() * 2);
            let data = (pcm.len() * 2) as u32;
            wav.extend_from_slice(b"RIFF"); wav.extend_from_slice(&(36 + data).to_le_bytes()); wav.extend_from_slice(b"WAVEfmt ");
            wav.extend_from_slice(&16u32.to_le_bytes()); wav.extend_from_slice(&1u16.to_le_bytes()); wav.extend_from_slice(&1u16.to_le_bytes());
            wav.extend_from_slice(&sr.to_le_bytes()); wav.extend_from_slice(&(sr * 2).to_le_bytes()); wav.extend_from_slice(&2u16.to_le_bytes());
            wav.extend_from_slice(&16u16.to_le_bytes()); wav.extend_from_slice(b"data"); wav.extend_from_slice(&data.to_le_bytes());
            for s in &pcm { wav.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes()); }
            std::fs::write(Path::new(&out).join(format!("{id}.wav")), wav).expect("write");
            println!("TTS_EVAL\t{id}\t{}ms\t{:.2}s", t0.elapsed().as_millis(), pcm.len() as f32 / sr as f32);
        }
    }
}
