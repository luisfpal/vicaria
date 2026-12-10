#[cfg(desktop)]
mod ai_cli;
mod siwc;
mod web_rag;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod stt;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod tts;

// Intel Macs and iOS have no prebuilt ORT 1.28 static binary; stub commands return "unsupported"
// so the UI cleanly falls back to the built-in OS voice/dictation engines.
#[cfg(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64")))]
mod tts {
    use serde::Serialize;
    use tauri::AppHandle;
    #[derive(Serialize)]
    pub struct TtsProgress { pub status: String }
    pub fn status(_: &AppHandle) -> Result<TtsProgress, String> { Err("unsupported".into()) }
    pub async fn download(_: AppHandle) -> Result<TtsProgress, String> { Err("unsupported".into()) }
    pub fn pause() {}
    pub fn remove(_: &AppHandle) -> Result<(), String> { Ok(()) }
    pub async fn warm(_: AppHandle) -> Result<(), String> { Err("unsupported".into()) }
    pub async fn speak_pcm_bytes(_: AppHandle, _: String, _: String, _: String, _: f32) -> Result<Vec<u8>, String> { Err("unsupported".into()) }
}

#[cfg(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64")))]
mod stt {
    use serde::Serialize;
    use tauri::AppHandle;
    #[derive(Serialize)]
    pub struct SttProgress { pub status: String }
    pub fn status(_: &AppHandle) -> Result<SttProgress, String> { Err("unsupported".into()) }
    pub async fn download(_: AppHandle) -> Result<SttProgress, String> { Err("unsupported".into()) }
    pub fn pause() {}
    pub fn remove(_: &AppHandle) -> Result<(), String> { Ok(()) }
    pub async fn warm(_: AppHandle) -> Result<(), String> { Err("unsupported".into()) }
    pub async fn transcribe(_: AppHandle, _: Vec<f32>, _: Vec<String>) -> Result<String, String> { Err("unsupported".into()) }
}

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use futures_util::StreamExt;
use tauri::{ipc::Response, AppHandle, Emitter, Manager};

const MAX_BOOK_BYTES: usize = 150 * 1024 * 1024;
const MAX_ARTICLE_BYTES: usize = 5 * 1024 * 1024;

fn is_public_ipv4(ip: Ipv4Addr) -> bool {
    let o = ip.octets();
    let is_cgnat = o[0] == 100 && (o[1] & 0b1100_0000) == 64;
    let is_benchmark = o[0] == 198 && (o[1] == 18 || o[1] == 19);
    !ip.is_private()
        && !ip.is_loopback()
        && !ip.is_link_local()
        && !ip.is_broadcast()
        && !ip.is_documentation()
        && !ip.is_unspecified()
        && !ip.is_multicast()
        && !is_cgnat
        && !is_benchmark
        && o[0] != 0
}

fn is_public_ipv6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_public_ipv4(v4);
    }
    let segs = ip.segments();
    let is_ula = (segs[0] & 0xfe00) == 0xfc00;
    let is_link_local = (segs[0] & 0xffc0) == 0xfe80;
    !ip.is_loopback() && !ip.is_unspecified() && !ip.is_multicast() && !is_ula && !is_link_local
}

fn is_public_host_str(host: &str) -> bool {
    let h = host.trim().trim_end_matches('.').to_ascii_lowercase();
    if h.is_empty()
        || h == "localhost"
        || h.ends_with(".localhost")
        || h.ends_with(".local")
        || h.ends_with(".internal")
        || h.ends_with(".home.arpa")
    {
        return false;
    }
    let trimmed = h.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = trimmed.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => is_public_ipv4(v4),
            IpAddr::V6(v6) => is_public_ipv6(v6),
        };
    }
    true
}

fn validate_public_https_url(url: &reqwest::Url) -> Result<(), String> {
    if url.scheme() != "https" {
        return Err("Only HTTPS URLs are allowed.".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URLs with embedded credentials are not allowed.".into());
    }
    let host = url.host_str().ok_or_else(|| "URL is missing a host.".to_string())?;
    if !is_public_host_str(host) {
        return Err("Local and private network addresses are blocked for security.".into());
    }
    Ok(())
}

fn build_safe_client() -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 5 {
            return attempt.error("Too many redirects.");
        }
        match validate_public_https_url(attempt.url()) {
            Ok(()) => attempt.follow(),
            Err(msg) => attempt.error(msg),
        }
    });
    reqwest::Client::builder()
        .user_agent("Vicaria/1.1")
        .timeout(Duration::from_secs(30))
        .redirect(policy)
        .build()
        .map_err(|e| format!("http: {e}"))
}

async fn safe_fetch_limited(url: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "Invalid URL.".to_string())?;
    validate_public_https_url(&parsed)?;
    let client = build_safe_client()?;
    let resp = client
        .get(parsed)
        .send()
        .await
        .map_err(|e| format!("download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > max_bytes {
            return Err("File is too large.".into());
        }
    }
    let mut out = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| format!("read response: {e}"))?;
        if out.len().saturating_add(data.len()) > max_bytes {
            return Err("File is too large.".into());
        }
        out.extend_from_slice(&data);
    }
    Ok(out)
}

// Queued files opened via OS file associations ("Open with Vicaria") or CLI arguments.
static OPENED_FILES: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();

fn opened_map() -> &'static Mutex<HashMap<String, PathBuf>> {
    OPENED_FILES.get_or_init(|| Mutex::new(HashMap::new()))
}

fn queue_path(app: &AppHandle, path: PathBuf) {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_lowercase());
    if !matches!(ext.as_deref(), Some("epub" | "pdf")) || !path.is_file() {
        return;
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("book.epub")
        .to_string();
    if let Ok(mut g) = opened_map().lock() {
        g.insert(name.clone(), path);
    }
    let _ = app.emit("native-incoming-file", name);
}

fn incoming_dirs(app: &AppHandle) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(d) = app.path().app_data_dir() {
        dirs.push(d.join("incoming"));
        dirs.push(d.join("files").join("incoming"));
    }
    dirs
}

#[tauri::command]
fn native_list_incoming(app: AppHandle) -> Vec<String> {
    let mut names: Vec<String> = opened_map()
        .lock()
        .map(|g| g.keys().cloned().collect())
        .unwrap_or_default();
    for dir in incoming_dirs(&app) {
        if let Ok(rd) = std::fs::read_dir(&dir) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.is_file() {
                    if let Some(n) = p.file_name().and_then(|x| x.to_str()) {
                        let low = n.to_lowercase();
                        if !low.starts_with('.')
                            && (low.ends_with(".epub") || low.ends_with(".pdf"))
                            && !names.iter().any(|x| x == n)
                        {
                            names.push(n.to_string());
                        }
                    }
                }
            }
        }
    }
    names
}

#[tauri::command]
fn native_read_incoming(app: AppHandle, name: String) -> Result<Response, String> {
    // Prevent path traversal; only exact filename allowed
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("invalid file name".into());
    }
    if let Ok(mut g) = opened_map().lock() {
        if let Some(p) = g.remove(&name) {
            let bytes = std::fs::read(&p).map_err(|e| format!("read {}: {e}", p.display()))?;
            return Ok(Response::new(bytes));
        }
    }
    for dir in incoming_dirs(&app) {
        let p = dir.join(&name);
        if p.is_file() {
            let bytes = std::fs::read(&p).map_err(|e| format!("read incoming: {e}"))?;
            let _ = std::fs::remove_file(&p);
            return Ok(Response::new(bytes));
        }
    }
    Err("file not found".into())
}

#[tauri::command]
async fn native_fetch_bytes(url: String) -> Result<Response, String> {
    let bytes = safe_fetch_limited(&url, MAX_BOOK_BYTES).await?;
    Ok(Response::new(bytes))
}

// YouTube's player API, asked as its Android client asks: the answer lists caption tracks whose URLs work without the
// token the watch page's own caption URLs now need. Only this endpoint, only a video id: not a general POST proxy.
const YOUTUBE_PLAYER: &str = "https://www.youtube.com/youtubei/v1/player";
fn youtube_player_body(video_id: &str, client_version: &str) -> Result<String, String> {
    let id_ok = video_id.len() == 11 && video_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let ver_ok = !client_version.is_empty() && client_version.len() <= 20 && client_version.chars().all(|c| c.is_ascii_digit() || c == '.');
    if !id_ok || !ver_ok {
        return Err("Not a YouTube video id.".into());
    }
    Ok(format!(r#"{{"context":{{"client":{{"clientName":"ANDROID","clientVersion":"{client_version}","hl":"en"}}}},"videoId":"{video_id}"}}"#))
}

#[tauri::command]
async fn native_youtube_player(video_id: String, client_version: String) -> Result<String, String> {
    let body = youtube_player_body(&video_id, &client_version)?;
    let resp = build_safe_client()?
        .post(YOUTUBE_PLAYER)
        .header("content-type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|e| format!("YouTube did not answer: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    let bytes = resp.bytes().await.map_err(|e| format!("read response: {e}"))?;
    if bytes.len() > MAX_ARTICLE_BYTES {
        return Err("File is too large.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
async fn native_fetch_text(url: String) -> Result<String, String> {
    let bytes = safe_fetch_limited(&url, MAX_ARTICLE_BYTES).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[tauri::command]
async fn native_web_search(query: String, lang: String, limit: usize) -> Vec<web_rag::WebSnippet> {
    web_rag::search(query, lang, limit).await
}

#[tauri::command]
async fn native_ai_detect() -> Vec<serde_json::Value> {
    #[cfg(desktop)]
    {
        ai_cli::detect()
            .await
            .into_iter()
            .filter_map(|t| serde_json::to_value(t).ok())
            .collect()
    }
    #[cfg(not(desktop))]
    {
        Vec::new()
    }
}

#[tauri::command]
async fn native_ai_ask(
    app: AppHandle,
    tool: String,
    req_id: String,
    system: String,
    prompt: String,
    model: Option<String>,
) -> Result<String, String> {
    #[cfg(desktop)]
    {
        ai_cli::ask(app, tool, req_id, system, prompt, model).await
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, tool, req_id, system, prompt, model);
        Err("Local AI tools are available on desktop.".into())
    }
}

// The models the reader's plan includes, asked of the client itself (Claude Code, Codex, agy, the Gemini CLI, Ollama)
#[tauri::command]
async fn native_ai_models(app: AppHandle, tool: String) -> Result<Vec<serde_json::Value>, String> {
    #[cfg(desktop)]
    {
        use tauri::Manager;
        let root = app.path().app_data_dir().map_err(|e| format!("app_data_dir: {e}"))?.join("ai-home");
        Ok(ai_cli::models(&tool, &root).await?.into_iter().filter_map(|m| serde_json::to_value(m).ok()).collect())
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, tool);
        Ok(Vec::new())
    }
}

#[tauri::command]
fn native_tts_status(app: AppHandle) -> Result<tts::TtsProgress, String> {
    tts::status(&app)
}

#[tauri::command]
async fn native_tts_download(app: AppHandle) -> Result<tts::TtsProgress, String> {
    tts::download(app).await
}

#[tauri::command]
fn native_tts_pause() {
    tts::pause();
}

#[tauri::command]
fn native_tts_remove(app: AppHandle) -> Result<(), String> {
    tts::remove(&app)
}

#[tauri::command]
async fn native_tts_warm(app: AppHandle) -> Result<(), String> {
    tts::warm(app).await
}

#[tauri::command]
async fn native_tts_speak(
    app: AppHandle,
    text: String,
    lang: String,
    voice: String,
    rate: f32,
) -> Result<Response, String> {
    let bytes = tts::speak_pcm_bytes(app, text, lang, voice, rate).await?;
    Ok(Response::new(bytes))
}

#[tauri::command]
fn native_stt_status(app: AppHandle) -> Result<stt::SttProgress, String> {
    stt::status(&app)
}

#[tauri::command]
async fn native_stt_download(app: AppHandle) -> Result<stt::SttProgress, String> {
    stt::download(app).await
}

#[tauri::command]
fn native_stt_pause() {
    stt::pause();
}

#[tauri::command]
fn native_stt_remove(app: AppHandle) -> Result<(), String> {
    stt::remove(&app)
}

#[tauri::command]
async fn native_stt_warm(app: AppHandle) -> Result<(), String> {
    stt::warm(app).await
}

#[tauri::command]
async fn native_stt_transcribe(app: AppHandle, samples: Vec<f32>, langs: Option<Vec<String>>) -> Result<String, String> {
    stt::transcribe(app, samples, langs.unwrap_or_default()).await
}

// Sign in with ChatGPT (siwc.rs): the reader's ChatGPT plan, on every platform the app runs on
#[tauri::command]
async fn chatgpt_begin(app: AppHandle) -> Result<String, String> {
    siwc::app_begin(&app).await
}
#[tauri::command]
async fn chatgpt_finish(app: AppHandle) -> Result<siwc::Status, String> {
    siwc::finish(&siwc::Ctx::of(&app)?).await
}
#[tauri::command]
async fn chatgpt_cancel() {
    siwc::cancel().await
}
#[tauri::command]
async fn chatgpt_status(app: AppHandle) -> Result<siwc::Status, String> {
    Ok(siwc::status(&siwc::Ctx::of(&app)?).await)
}
#[tauri::command]
async fn chatgpt_sign_out(app: AppHandle) -> Result<(), String> {
    siwc::sign_out(&siwc::Ctx::of(&app)?).await
}
#[tauri::command]
async fn chatgpt_models(app: AppHandle) -> Result<Vec<siwc::Model>, String> {
    siwc::models(&siwc::Ctx::of(&app)?).await
}
#[tauri::command]
async fn chatgpt_ask(app: AppHandle, req_id: String, model: String, instructions: String, input: serde_json::Value, json: bool) -> Result<String, String> {
    siwc::app_ask(app, req_id, model, instructions, input, json).await
}
#[tauri::command]
fn chatgpt_stop(req_id: String) {
    siwc::stop(req_id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            native_list_incoming,
            native_read_incoming,
            native_fetch_bytes,
            native_fetch_text,
            native_youtube_player,
            native_web_search,
            native_ai_detect,
            native_ai_ask,
            native_ai_models,
            chatgpt_begin,
            chatgpt_finish,
            chatgpt_cancel,
            chatgpt_status,
            chatgpt_sign_out,
            chatgpt_models,
            chatgpt_ask,
            chatgpt_stop,
            native_tts_status,
            native_tts_download,
            native_tts_pause,
            native_tts_remove,
            native_tts_warm,
            native_tts_speak,
            native_stt_status,
            native_stt_download,
            native_stt_pause,
            native_stt_remove,
            native_stt_warm,
            native_stt_transcribe,
        ]);
    // Desktop shells use Tauri's signed updater; Android updates in-app via MainActivity's VicariaUpdater bridge.
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    let app = builder
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            // Pick up any .epub / .pdf passed on the command line (Linux/desktop "Open with")
            for arg in std::env::args().skip(1) {
                let p = Path::new(&arg);
                if p.is_file() {
                    queue_path(app.handle(), p.to_path_buf());
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = event {
            for u in urls {
                if let Ok(path) = u.to_file_path() {
                    queue_path(handle, path);
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (handle, event);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn youtube_player_takes_only_a_video_id_and_a_version() {
        let body = youtube_player_body("arj7oStGLkU", "20.10.38").unwrap();
        assert!(body.contains(r#""videoId":"arj7oStGLkU""#) && body.contains(r#""clientName":"ANDROID""#));
        for bad in ["arj7oStGLk", "arj7oStGLkU1", "arj7oStG\"}x", "../../etc/pa"] {
            assert!(youtube_player_body(bad, "20.10.38").is_err(), "{bad}");
        }
        assert!(youtube_player_body("arj7oStGLkU", "20\",\"x").is_err());
        assert!(youtube_player_body("arj7oStGLkU", "").is_err());
    }

    // VIC_YT_LIVE=1 cargo test live_youtube -- --nocapture: asks YouTube for a TED talk's caption tracks
    #[test]
    fn live_youtube_player_lists_caption_tracks() {
        if std::env::var("VIC_YT_LIVE").ok().as_deref() != Some("1") { return; }
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().unwrap();
        let text = rt.block_on(native_youtube_player("arj7oStGLkU".into(), "20.10.38".into())).unwrap();
        assert!(text.contains("captionTracks") && text.contains("timedtext"), "no caption tracks in the answer");
        println!("player answer: {} bytes, caption tracks present", text.len());
    }

    #[test]
    fn blocks_ssrf_and_non_https_urls() {
        let bad = [
            "http://example.com/book.epub",
            "file:///etc/passwd",
            "https://localhost/book.epub",
            "https://foo.localhost/book.epub",
            "https://printer.local/book.epub",
            "https://127.0.0.1/book.epub",
            "https://10.0.0.5/book.epub",
            "https://172.16.0.1/book.epub",
            "https://192.168.1.1/book.epub",
            "https://169.254.169.254/latest/meta-data/",
            "https://100.64.0.1/book.epub",
            "https://[::1]/book.epub",
            "https://[fc00::1]/book.epub",
            "https://[fe80::1]/book.epub",
            "https://user:pass@example.com/book.epub",
        ];
        for u in bad {
            let parsed = reqwest::Url::parse(u).unwrap();
            assert!(validate_public_https_url(&parsed).is_err(), "expected block for {u}");
        }
        let good = [
            "https://www.gutenberg.org/ebooks/2680.epub3.images",
            "https://archive.org/download/meditations/meditations.epub",
            "https://example.substack.com/p/mental-models",
        ];
        for u in good {
            let parsed = reqwest::Url::parse(u).unwrap();
            assert!(validate_public_https_url(&parsed).is_ok(), "expected allow for {u}");
        }
    }
}
