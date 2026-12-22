// A podcast episode written out on the device: NVIDIA Parakeet TDT 0.6B v3 (int8, 25 European languages, CC-BY-4.0,
// ONNX export by istupakov) through ONNX Runtime, the same runtime as the Studio voice. On Rev16 podcast episodes
// it missed 5.0% and 7.6% of words, Whisper base 7.5%, Gemini on a Founders episode 4.1%; it reads an hour of audio
// in about 45 s on an M5 Pro (4 threads).
//
// The episode is downloaded once into the cache (resumable), decoded piece by piece (symphonia), brought to 16 kHz
// by the resampling graphs of onnx-asr (MIT, asr/*.onnx), cut every 20 to 30 s at the quietest 200 ms, and each
// piece is read by the model with a time on every word (80 ms frames). Finished pieces are appended to a file, so a
// killed app or a lost connection carries on where it stopped. Memory stays flat for a three-hour episode.

use crate::dl::{Model, Progress};
use futures_util::StreamExt;
use ort::session::Session;
use ort::value::Tensor;
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

static ACTIVE: AtomicBool = AtomicBool::new(false);
static CANCEL: AtomicBool = AtomicBool::new(false);
static STOP_JOB: AtomicBool = AtomicBool::new(false);

// ARM (phones, Apple silicon) reads istupakov's export. On x86 without VNNI its int8 encoder writes nonsense (92% of
// words wrong on a Ryzen 5700U); smcleod's export of the same model reads there (6.2%), a little worse on ARM.
#[cfg(not(target_arch = "x86_64"))]
pub static MODEL: Model = Model {
    dir_name: "parakeet-v3",
    base: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/2b137ccbd5ba5421c1e1391a227af0ab94a9beb5",
    files: &[
        ("encoder-model.int8.onnx", "encoder-model.int8.onnx", 636_386_400),
        ("decoder_joint-model.int8.onnx", "decoder_joint-model.int8.onnx", 23_543_873),
        ("nemo128.onnx", "nemo128.onnx", 138_778),
        ("vocab.txt", "vocab.txt", 93_939),
    ],
    event: "native-asr-progress",
    active: &ACTIVE,
    cancel: &CANCEL,
};
#[cfg(target_arch = "x86_64")]
pub static MODEL: Model = Model {
    dir_name: "parakeet-v3-x86",
    base: "https://huggingface.co/smcleod/parakeet-tdt-0.6b-v3-int8/resolve/2457ef738b36ee986b1b3bfebd5eedd0097b824a",
    files: &[
        ("encoder-model.int8.onnx", "encoder-model.int8.onnx", 652_183_999),
        ("decoder_joint-model.int8.onnx", "decoder_joint-model.int8.onnx", 18_202_004),
        ("nemo128.onnx", "nemo128.onnx", 139_764),
        ("vocab.txt", "vocab.txt", 93_939),
    ],
    event: "native-asr-progress",
    active: &ACTIVE,
    cancel: &CANCEL,
};

const RATE: usize = 16_000;
const FRAME_SEC: f64 = 0.08; // 10 ms windows, 8x subsampling
const MAX_TOKENS_PER_STEP: usize = 10;
const STATE: usize = 2 * 640; // two LSTM layers of 640 in the prediction network
const CUT_MIN: usize = 20 * RATE;
const CUT_MAX: usize = 30 * RATE;

const RESAMPLERS: &[(u32, &[u8])] = &[
    (8_000, include_bytes!("../asr/resample_8_16.onnx")),
    (11_025, include_bytes!("../asr/resample_11_16.onnx")),
    (22_050, include_bytes!("../asr/resample_22_16.onnx")),
    (24_000, include_bytes!("../asr/resample_24_16.onnx")),
    (32_000, include_bytes!("../asr/resample_32_16.onnx")),
    (44_100, include_bytes!("../asr/resample_44_16.onnx")),
    (48_000, include_bytes!("../asr/resample_48_16.onnx")),
];

struct Engine {
    pre: Session,
    enc: Session,
    dj: Session,
    vocab: Vec<String>,
    blank: usize,
    resamplers: HashMap<u32, Session>,
}

static ENGINE: OnceLock<Mutex<Option<Engine>>> = OnceLock::new();

fn threads() -> usize {
    std::thread::available_parallelism().map(|n| n.get().clamp(2, 4)).unwrap_or(4)
}

fn session_file(path: &Path) -> Result<Session, String> {
    Session::builder()
        .map_err(|e| format!("session builder: {e}"))?
        .with_intra_threads(threads())
        .map_err(|e| format!("threads: {e}"))?
        .commit_from_file(path)
        .map_err(|e| format!("load {}: {e}", path.display()))
}

fn load_engine(dir: &Path) -> Result<Engine, String> {
    crate::tts::ensure_ort()?;
    let text = std::fs::read_to_string(dir.join("vocab.txt")).map_err(|e| format!("vocab.txt: {e}"))?;
    let mut vocab = Vec::new();
    for line in text.lines() {
        let (tok, id) = line.rsplit_once(' ').ok_or("vocab line")?;
        let id: usize = id.parse().map_err(|_| "vocab id")?;
        if vocab.len() <= id {
            vocab.resize(id + 1, String::new());
        }
        vocab[id] = tok.to_string();
    }
    let blank = vocab.iter().position(|t| t == "<blk>").ok_or("no <blk> in vocab")?;
    Ok(Engine {
        pre: session_file(&dir.join("nemo128.onnx"))?,
        enc: session_file(&dir.join("encoder-model.int8.onnx"))?,
        dj: session_file(&dir.join("decoder_joint-model.int8.onnx"))?,
        vocab,
        blank,
        resamplers: HashMap::new(),
    })
}

fn resample(eng: &mut Engine, rate: u32, x: Vec<f32>) -> Result<Vec<f32>, String> {
    if !eng.resamplers.contains_key(&rate) {
        let bytes = RESAMPLERS.iter().find(|r| r.0 == rate).ok_or_else(|| format!("sample rate {rate} is not supported"))?.1;
        let s = Session::builder()
            .map_err(|e| format!("session builder: {e}"))?
            .with_intra_threads(1)
            .map_err(|e| format!("threads: {e}"))?
            .commit_from_memory(bytes)
            .map_err(|e| format!("resampler: {e}"))?;
        eng.resamplers.insert(rate, s);
    }
    let n = x.len();
    let s = eng.resamplers.get_mut(&rate).unwrap();
    let out = s
        .run(ort::inputs![
            "waveforms" => Tensor::from_array(([1usize, n], x)).map_err(|e| format!("wave: {e}"))?,
            "waveforms_lens" => Tensor::from_array(([1usize], vec![n as i64])).map_err(|e| format!("lens: {e}"))?,
        ])
        .map_err(|e| format!("resample: {e}"))?;
    let (_, y) = out["resampled"].try_extract_tensor::<f32>().map_err(|e| format!("resampled: {e}"))?;
    Ok(y.to_vec())
}

fn argmax(v: &[f32]) -> usize {
    let mut best = 0;
    for (i, x) in v.iter().enumerate() {
        if *x > v[best] {
            best = i;
        }
    }
    best
}

// One piece of 16 kHz audio to words, each with its start in seconds from the piece's start.
fn recognize(eng: &mut Engine, wav: &[f32]) -> Result<Vec<(f64, String)>, String> {
    let n = wav.len();
    let pre = eng
        .pre
        .run(ort::inputs![
            "waveforms" => Tensor::from_array(([1usize, n], wav.to_vec())).map_err(|e| format!("wave: {e}"))?,
            "waveforms_lens" => Tensor::from_array(([1usize], vec![n as i64])).map_err(|e| format!("lens: {e}"))?,
        ])
        .map_err(|e| format!("features: {e}"))?;
    let (fshape, feats) = pre["features"].try_extract_tensor::<f32>().map_err(|e| format!("features: {e}"))?;
    let (_, flens) = pre["features_lens"].try_extract_tensor::<i64>().map_err(|e| format!("features_lens: {e}"))?;
    let (bins, frames, flen) = (fshape[1] as usize, fshape[2] as usize, flens[0]);
    let feats = feats.to_vec();
    drop(pre);

    let enc = eng
        .enc
        .run(ort::inputs![
            "audio_signal" => Tensor::from_array(([1usize, bins, frames], feats)).map_err(|e| format!("signal: {e}"))?,
            "length" => Tensor::from_array(([1usize], vec![flen])).map_err(|e| format!("length: {e}"))?,
        ])
        .map_err(|e| format!("encoder: {e}"))?;
    let (eshape, e) = enc["outputs"].try_extract_tensor::<f32>().map_err(|e| format!("outputs: {e}"))?;
    let (_, elens) = enc["encoded_lengths"].try_extract_tensor::<i64>().map_err(|e| format!("encoded_lengths: {e}"))?;
    let (dim, steps) = (eshape[1] as usize, eshape[2] as usize);
    let len = (elens[0].max(0) as usize).min(steps);
    let e = e.to_vec();
    drop(enc);

    // TDT greedy decoding (onnx-asr's): each step gives a token and how many frames to move on
    let vocab_size = eng.vocab.len();
    let (mut s1, mut s2) = (vec![0f32; STATE], vec![0f32; STATE]);
    let mut last = eng.blank as i32;
    let mut tokens: Vec<(usize, usize)> = Vec::new();
    let (mut t, mut emitted) = (0usize, 0usize);
    let mut frame = vec![0f32; dim];
    while t < len {
        for (k, f) in frame.iter_mut().enumerate() {
            *f = e[k * steps + t];
        }
        let out = eng
            .dj
            .run(ort::inputs![
                "encoder_outputs" => Tensor::from_array(([1usize, dim, 1usize], frame.clone())).map_err(|e| format!("enc out: {e}"))?,
                "targets" => Tensor::from_array(([1usize, 1usize], vec![last])).map_err(|e| format!("targets: {e}"))?,
                "target_length" => Tensor::from_array(([1usize], vec![1i32])).map_err(|e| format!("target_length: {e}"))?,
                "input_states_1" => Tensor::from_array(([2usize, 1usize, 640usize], s1.clone())).map_err(|e| format!("s1: {e}"))?,
                "input_states_2" => Tensor::from_array(([2usize, 1usize, 640usize], s2.clone())).map_err(|e| format!("s2: {e}"))?,
            ])
            .map_err(|e| format!("decoder: {e}"))?;
        let (_, logits) = out["outputs"].try_extract_tensor::<f32>().map_err(|e| format!("logits: {e}"))?;
        let token = argmax(&logits[..vocab_size]);
        let step = argmax(&logits[vocab_size..]);
        if token != eng.blank {
            let (_, n1) = out["output_states_1"].try_extract_tensor::<f32>().map_err(|e| format!("state 1: {e}"))?;
            let (_, n2) = out["output_states_2"].try_extract_tensor::<f32>().map_err(|e| format!("state 2: {e}"))?;
            s1.copy_from_slice(n1);
            s2.copy_from_slice(n2);
            last = token as i32;
            tokens.push((t, token));
            emitted += 1;
        }
        if step > 0 {
            t += step;
            emitted = 0;
        } else if token == eng.blank || emitted == MAX_TOKENS_PER_STEP {
            t += 1;
            emitted = 0;
        }
    }

    let mut words: Vec<(f64, String)> = Vec::new();
    for (t, id) in tokens {
        let piece = &eng.vocab[id];
        if piece.starts_with('<') && piece.ends_with('>') {
            continue;
        }
        if let Some(rest) = piece.strip_prefix('\u{2581}') {
            words.push((t as f64 * FRAME_SEC, rest.to_string()));
        } else if let Some(w) = words.last_mut() {
            w.1.push_str(piece);
        } else {
            words.push((t as f64 * FRAME_SEC, piece.to_string()));
        }
    }
    words.retain(|w| !w.1.is_empty());
    Ok(words)
}

// Where to end a piece: the quietest 200 ms between 20 and 30 s in.
fn cut_at(x: &[f32]) -> usize {
    let win = RATE / 5;
    let mut acc = vec![0f64; x.len() + 1];
    for (i, v) in x.iter().enumerate() {
        acc[i + 1] = acc[i] + (*v as f64) * (*v as f64);
    }
    let (mut best, mut at) = (f64::MAX, CUT_MAX);
    let mut i = CUT_MIN;
    while i + win <= CUT_MAX.min(x.len()) {
        let e = acc[i + win] - acc[i];
        if e < best {
            best = e;
            at = i + win / 2;
        }
        i += RATE / 100;
    }
    at
}

#[derive(Serialize, Clone)]
struct JobProgress {
    key: String,
    phase: &'static str, // "audio" | "words"
    done: f64,
    total: f64,
}

// Decode, resample, cut and recognize from `from_sec`. `piece` gets each finished piece (its end in seconds and its
// words on the episode's clock) and returns false to stop.
pub fn transcribe_file(
    model_dir: &Path,
    audio: &Path,
    from_sec: f64,
    mut piece: impl FnMut(f64, f64, Vec<(f64, String)>) -> bool,
) -> Result<(), String> {
    use symphonia::core::audio::SampleBuffer;
    use symphonia::core::codecs::DecoderOptions;
    use symphonia::core::errors::Error as SymErr;
    use symphonia::core::formats::{FormatOptions, SeekMode, SeekTo};
    use symphonia::core::io::MediaSourceStream;
    use symphonia::core::meta::MetadataOptions;
    use symphonia::core::probe::Hint;
    use symphonia::core::units::Time;

    let lock = ENGINE.get_or_init(|| Mutex::new(None));
    let mut guard = lock.lock().map_err(|_| "engine lock")?;
    if guard.is_none() {
        *guard = Some(load_engine(model_dir)?);
    }
    let eng = guard.as_mut().unwrap();

    let file = std::fs::File::open(audio).map_err(|e| format!("open audio: {e}"))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let probed = symphonia::default::get_probe()
        .format(&Hint::new(), mss, &FormatOptions { enable_gapless: true, ..Default::default() }, &MetadataOptions::default())
        .map_err(|e| format!("audio format: {e}"))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != symphonia::core::codecs::CODEC_TYPE_NULL)
        .ok_or("no audio track")?
        .clone();
    let rate = track.codec_params.sample_rate.ok_or("no sample rate")?;
    let total_sec = match (track.codec_params.n_frames, track.codec_params.time_base) {
        (Some(n), Some(tb)) => {
            let t = tb.calc_time(n);
            t.seconds as f64 + t.frac
        }
        _ => 0.0,
    };
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("decoder: {e}"))?;

    let mut start = 0.0f64;
    if from_sec > 1.0 {
        let to = SeekTo::Time { time: Time::new(from_sec as u64, from_sec.fract()), track_id: Some(track.id) };
        if let Ok(seeked) = format.seek(SeekMode::Accurate, to) {
            if let Some(tb) = track.codec_params.time_base {
                let t = tb.calc_time(seeked.actual_ts);
                start = t.seconds as f64 + t.frac;
            }
        }
    }

    // source-rate samples waiting to be resampled, with 0.1 s of context kept on both sides of each 10 s block
    let r = rate as usize;
    let ctx = r / 10;
    let block = r * 10;
    let mut src: Vec<f32> = vec![0.0; ctx];
    let mut pending: Vec<f32> = Vec::new(); // 16 kHz, starting at `at`
    let mut at = start;
    let mut ended = false;

    let mut flush_piece = |eng: &mut Engine, pending: &mut Vec<f32>, at: &mut f64, upto: usize| -> Result<bool, String> {
        let wav: Vec<f32> = pending.drain(..upto).collect();
        let words = if wav.len() > RATE / 3 { recognize(eng, &wav)? } else { Vec::new() };
        let len = wav.len() as f64 / RATE as f64;
        let words = words.into_iter().map(|(t, w)| (*at + t, w)).collect();
        let keep_going = piece(*at + len, total_sec, words);
        *at += len;
        Ok(keep_going && !STOP_JOB.load(Ordering::SeqCst))
    };

    let mut sample_buf: Option<SampleBuffer<f32>> = None;
    loop {
        if !ended {
            match format.next_packet() {
                Ok(packet) if packet.track_id() == track.id => match decoder.decode(&packet) {
                    Ok(buf) => {
                        let spec = *buf.spec();
                        let chans = spec.channels.count().max(1);
                        let need = buf.capacity() as u64;
                        if sample_buf.as_ref().map(|b| b.capacity() < need as usize * chans).unwrap_or(true) {
                            sample_buf = Some(SampleBuffer::<f32>::new(need, spec));
                        }
                        let sb = sample_buf.as_mut().unwrap();
                        sb.copy_interleaved_ref(buf);
                        for frame in sb.samples().chunks(chans) {
                            src.push(frame.iter().sum::<f32>() / chans as f32);
                        }
                    }
                    Err(SymErr::DecodeError(_)) => {}
                    Err(e) => return Err(format!("decode: {e}")),
                },
                Ok(_) => {}
                Err(SymErr::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => ended = true,
                Err(SymErr::ResetRequired) => ended = true,
                Err(e) => return Err(format!("read audio: {e}")),
            }
        }
        // resample whole blocks (and the rest at the end, padded with silence)
        while src.len() >= ctx + block + ctx || (ended && src.len() > ctx) {
            let body = (src.len() - ctx).min(block);
            if src.len() < ctx + body + ctx {
                src.resize(ctx + body + ctx, 0.0);
            }
            if rate as usize == RATE {
                pending.extend_from_slice(&src[ctx..ctx + body]);
            } else {
                let y = resample(eng, rate, src[..ctx + body + ctx].to_vec())?;
                let a = ctx * RATE / r;
                let b = ((ctx + body) * RATE / r).min(y.len());
                pending.extend_from_slice(&y[a..b]);
            }
            src.drain(..body);
            if ended && src.len() <= ctx + ctx {
                src.truncate(ctx);
                break;
            }
        }
        while pending.len() >= CUT_MAX {
            let cut = cut_at(&pending);
            if !flush_piece(eng, &mut pending, &mut at, cut)? {
                return Ok(());
            }
        }
        if ended && src.len() <= ctx {
            if !pending.is_empty() {
                let n = pending.len();
                flush_piece(eng, &mut pending, &mut at, n)?;
            }
            return Ok(());
        }
    }
}

fn job_dir(app: &AppHandle, key: &str) -> Result<PathBuf, String> {
    let safe: String = key.chars().filter(|c| c.is_ascii_alphanumeric()).take(40).collect();
    Ok(app.path().app_cache_dir().map_err(|e| format!("cache dir: {e}"))?.join("transcripts").join(safe))
}

// The episode's file, fetched once into the cache; a partial file resumes with a Range request.
async fn fetch_audio(app: &AppHandle, key: &str, url: &str, dir: &Path) -> Result<PathBuf, String> {
    let done = dir.join("audio");
    if done.exists() {
        return Ok(done);
    }
    tokio::fs::create_dir_all(dir).await.map_err(|e| format!("mkdir: {e}"))?;
    let part = dir.join("audio.part");
    let parsed = reqwest::Url::parse(url).map_err(|_| "Invalid URL.".to_string())?;
    crate::validate_public_https_url(&parsed)?;
    let client = crate::build_client_with(None, 12, 6 * 3600)?;
    let mut have = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
    let mut req = client.get(parsed);
    if have > 0 {
        req = req.header("Range", format!("bytes={have}-"));
    }
    let resp = req.send().await.map_err(|e| format!("audio: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let append = resp.status().as_u16() == 206 && have > 0;
    if !append {
        have = 0;
    }
    let total = resp.content_length().map(|n| n + have).unwrap_or(0);
    if total > 2_000_000_000 {
        return Err("File is too large.".into());
    }
    let mut file = if append {
        tokio::fs::OpenOptions::new().append(true).open(&part).await
    } else {
        tokio::fs::File::create(&part).await
    }
    .map_err(|e| format!("open: {e}"))?;
    let mut stream = resp.bytes_stream();
    let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
    while let Some(chunk) = stream.next().await {
        if STOP_JOB.load(Ordering::SeqCst) {
            let _ = file.flush().await;
            return Err("stopped".into());
        }
        let bytes = chunk.map_err(|e| format!("audio: {e}"))?;
        file.write_all(&bytes).await.map_err(|e| format!("write: {e}"))?;
        have += bytes.len() as u64;
        if last.elapsed().as_millis() >= 250 {
            last = std::time::Instant::now();
            let _ = app.emit("native-asr-job", JobProgress { key: key.into(), phase: "audio", done: have as f64, total: total as f64 });
        }
    }
    file.flush().await.map_err(|e| format!("flush: {e}"))?;
    drop(file);
    if total > 0 && have != total {
        return Err("The download stopped early.".into());
    }
    tokio::fs::rename(&part, &done).await.map_err(|e| format!("rename: {e}"))?;
    Ok(done)
}

// The words of the pieces already written (one JSON line per piece), and where they end.
fn read_done(path: &Path) -> (f64, Vec<(f64, String)>) {
    let mut to = 0.0;
    let mut words = Vec::new();
    if let Ok(f) = std::fs::File::open(path) {
        for line in std::io::BufReader::new(f).lines().map_while(Result::ok) {
            if let Ok(v) = serde_json::from_str::<(f64, Vec<(f64, String)>)>(&line) {
                to = v.0;
                words.extend(v.1);
            }
        }
    }
    (to, words)
}

pub async fn transcribe(app: AppHandle, key: String, url: String) -> Result<Vec<(f64, String)>, String> {
    let model_dir = MODEL.dir(&app)?;
    if MODEL.status(&app)?.status != "done" {
        return Err("model".into());
    }
    STOP_JOB.store(false, Ordering::SeqCst);
    let dir = job_dir(&app, &key)?;
    let audio = fetch_audio(&app, &key, &url, &dir).await?;
    let words_path = dir.join("words.jsonl");
    let app2 = app.clone();
    let key2 = key.clone();
    let words = tokio::task::spawn_blocking(move || -> Result<Vec<(f64, String)>, String> {
        let (from, mut words) = read_done(&words_path);
        let mut out = std::fs::OpenOptions::new().create(true).append(true).open(&words_path).map_err(|e| format!("words: {e}"))?;
        let mut failed: Option<String> = None;
        transcribe_file(&model_dir, &audio, from, |to, total, piece| {
            let line = serde_json::to_string(&(to, &piece)).unwrap_or_default();
            if let Err(e) = writeln!(out, "{line}") {
                failed = Some(format!("words: {e}"));
                return false;
            }
            words.extend(piece);
            let _ = app2.emit("native-asr-job", JobProgress { key: key2.clone(), phase: "words", done: to, total });
            true
        })?;
        if let Some(e) = failed {
            return Err(e);
        }
        if STOP_JOB.load(Ordering::SeqCst) {
            return Err("stopped".into());
        }
        Ok(words)
    })
    .await
    .map_err(|e| format!("join: {e}"))??;
    let _ = std::fs::remove_dir_all(&dir);
    Ok(words)
}

pub fn stop() {
    STOP_JOB.store(true, Ordering::SeqCst);
}

pub fn status(app: &AppHandle) -> Result<Progress, String> {
    MODEL.status(app)
}

pub async fn download(app: &AppHandle) -> Result<(), String> {
    MODEL.download(app).await.map(|_| ())
}

pub fn pause() {
    MODEL.pause();
}

pub fn remove(app: &AppHandle) -> Result<(), String> {
    MODEL.remove(app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cut_lands_in_the_quiet_stretch() {
        let mut x = vec![0.5f32; CUT_MAX + RATE];
        for v in &mut x[(24 * RATE)..(24 * RATE + RATE / 2)] {
            *v = 0.0;
        }
        let c = cut_at(&x);
        assert!(c > 24 * RATE && c < 24 * RATE + RATE / 2, "cut at {c}");
    }

    // VIC_PARAKEET=<model dir> VIC_ASR_AUDIO=<mp3> cargo test --release --lib asr::tests::local -- --nocapture
    #[test]
    fn local_episode_when_present() {
        let (Ok(model), Ok(audio)) = (std::env::var("VIC_PARAKEET"), std::env::var("VIC_ASR_AUDIO")) else { return; };
        let t0 = std::time::Instant::now();
        let mut all: Vec<(f64, String)> = Vec::new();
        let mut secs = 0.0;
        transcribe_file(Path::new(&model), Path::new(&audio), 0.0, |to, _, w| {
            secs = to;
            all.extend(w);
            true
        })
        .expect("transcribe");
        let dt = t0.elapsed().as_secs_f64();
        eprintln!("{} words, {:.0} s of audio in {:.1} s (RTF {:.4})", all.len(), secs, dt, dt / secs);
        let text: Vec<String> = all.iter().map(|w| w.1.clone()).collect();
        if let Ok(out) = std::env::var("VIC_ASR_OUT") {
            std::fs::write(out, text.join(" ")).unwrap();
        }
        assert!(all.windows(2).all(|p| p[0].0 <= p[1].0 + 0.5), "times go forward");
    }
}
