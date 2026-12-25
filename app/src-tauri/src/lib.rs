#[cfg(desktop)]
mod ai_cli;
mod siwc;
mod video_page;
#[cfg(target_os = "ios")]
mod ios;
mod web_rag;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod stt;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod tts;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod dl;
#[cfg(not(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64"))))]
mod asr;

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

#[cfg(any(target_os = "ios", all(target_os = "macos", target_arch = "x86_64")))]
mod asr {
    use tauri::AppHandle;
    pub async fn download(_: &AppHandle) -> Result<(), String> { Err("unsupported".into()) }
    pub fn pause() {}
    pub fn remove(_: &AppHandle) -> Result<(), String> { Ok(()) }
    pub fn status(_: &AppHandle) -> Result<(), String> { Err("unsupported".into()) }
    pub async fn transcribe(_: AppHandle, _: String, _: String) -> Result<Vec<(f64, String)>, String> { Err("unsupported".into()) }
    pub fn stop() {}
}

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use futures_util::StreamExt;
use tauri::{ipc::Response, AppHandle, Emitter, Manager};

const MAX_BOOK_BYTES: usize = 150 * 1024 * 1024;
const MAX_ARTICLE_BYTES: usize = 20 * 1024 * 1024; // some pages carry all their pictures and data inside: 6.4 MB for one paper on the web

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

fn build_client_from(bind: Option<std::net::IpAddr>) -> Result<reqwest::Client, String> {
    build_client_with(bind, 5, 30)
}

// Podcast audio reaches its file through a chain of measurement hops (podtrac, chartable, podscribe, the host's CDN):
// eight redirects were seen on one episode, all https, each checked like the first address.
fn build_client_with(bind: Option<std::net::IpAddr>, max_redirects: usize, timeout_secs: u64) -> Result<reqwest::Client, String> {
    let policy = reqwest::redirect::Policy::custom(move |attempt| {
        if attempt.previous().len() >= max_redirects {
            return attempt.error("Too many redirects.");
        }
        match validate_public_https_url(attempt.url()) {
            Ok(()) => attempt.follow(),
            Err(msg) => attempt.error(msg),
        }
    });
    reqwest::Client::builder()
        .user_agent("Vicaria/1.1")
        .timeout(Duration::from_secs(timeout_secs))
        .connect_timeout(Duration::from_secs(6))
        .local_address(bind)
        .redirect(policy)
        .build()
        .map_err(|e| format!("http: {e}"))
}

async fn safe_fetch_limited(url: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    Ok(safe_fetch_typed(url, max_bytes).await?.0)
}

// A page takes seconds, a scanned book minutes on a phone's connection: what ends a download is silence, not its length
const SILENCE: Duration = Duration::from_secs(30);

async fn safe_fetch_typed(url: &str, max_bytes: usize) -> Result<(Vec<u8>, String), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "Invalid URL.".to_string())?;
    validate_public_https_url(&parsed)?;
    let client = build_client_with(None, 5, if max_bytes > MAX_ARTICLE_BYTES { 900 } else { 120 })?;
    let resp = tokio::time::timeout(SILENCE, client.get(parsed).send())
        .await
        .map_err(|_| "download failed: no answer".to_string())?
        .map_err(|e| format!("download failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status().as_u16()));
    }
    if let Some(len) = resp.content_length() {
        if len as usize > max_bytes {
            return Err("File is too large.".into());
        }
    }
    let kind = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut out = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = tokio::time::timeout(SILENCE, stream.next()).await.map_err(|_| "read response: it stopped".to_string())? {
        let data = chunk.map_err(|e| format!("read response: {e}"))?;
        if out.len().saturating_add(data.len()) > max_bytes {
            return Err("File is too large.".into());
        }
        out.extend_from_slice(&data);
    }
    Ok((unpacked(out, max_bytes)?, kind))
}

// Amazon, among others, now and then sends a page compressed though nobody asked for that, and its bytes became an
// article of strange signs. Unpacked it keeps to the same limit.
fn unpacked(bytes: Vec<u8>, max_bytes: usize) -> Result<Vec<u8>, String> {
    use std::io::Read;
    if !bytes.starts_with(&[0x1f, 0x8b]) {
        return Ok(bytes);
    }
    let mut out = Vec::new();
    match flate2::read::MultiGzDecoder::new(&bytes[..]).take(max_bytes as u64 + 1).read_to_end(&mut out) {
        Ok(_) if out.len() > max_bytes => Err("File is too large.".into()),
        Ok(_) => Ok(out),
        Err(_) => Ok(bytes),
    }
}

// A page in the letters it was written in, as a browser decides it: what the server says, then UTF-8 if it is that, then
// what the page says, then Windows-1252 (paulgraham.com says nothing, and its dashes and quotes came out as a box)
fn page_text(bytes: &[u8], kind: &str) -> String {
    let named = |s: &str| {
        let low = s.to_ascii_lowercase();
        let at = low.find("charset=").map(|i| i + 8).or_else(|| low.find("encoding=").map(|i| i + 9))?;
        let name = low[at..].trim_start_matches(['"', '\'', ' ']).split(|c: char| !(c.is_ascii_alphanumeric() || "-_:".contains(c))).next()?;
        encoding_rs::Encoding::for_label(name.as_bytes())
    };
    let said = named(kind);
    if said.is_none_or(|e| e == encoding_rs::UTF_8) {
        if let Ok(s) = std::str::from_utf8(bytes) {
            return s.to_string();
        }
    }
    let head = String::from_utf8_lossy(&bytes[..bytes.len().min(2048)]).into_owned();
    said.or_else(|| named(&head)).unwrap_or(encoding_rs::WINDOWS_1252).decode(bytes).0.into_owned()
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

// the .epub and .pdf files of a command line; a relative name counts from the folder it was typed in
fn queue_args(app: &AppHandle, args: impl Iterator<Item = String>, cwd: &Path) {
    for arg in args {
        queue_path(app, cwd.join(arg));
    }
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
                        let allowed_ext = low.ends_with(".epub")
                            || low.ends_with(".pdf")
                            || low.ends_with(".jpg")
                            || low.ends_with(".jpeg")
                            || low.ends_with(".png")
                            || low.ends_with(".webp")
                            || low.ends_with(".gif")
                            || low.ends_with(".avif")
                            || low.ends_with(".heic")
                            || low.ends_with(".heif")
                            || low.ends_with(".bmp");
                        if !low.starts_with('.')
                            && allowed_ext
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

// A piece of a public file: podcast audio goes to the transcriber about ten minutes at a time, and a long show's feed
// is read from its start. The answer is the file's whole size (8 bytes, little-endian; 0 when the server does not
// say) followed by the bytes from `start` to `end` inclusive (fewer at the end of the file).
const MAX_RANGE_BYTES: u64 = 48 * 1024 * 1024;
#[tauri::command]
async fn native_fetch_range(url: String, start: u64, end: u64) -> Result<Response, String> {
    if end < start || end - start >= MAX_RANGE_BYTES {
        return Err("Range too large.".into());
    }
    let parsed = reqwest::Url::parse(&url).map_err(|_| "Invalid URL.".to_string())?;
    validate_public_https_url(&parsed)?;
    let resp = build_client_with(None, 12, 300)?
        .get(parsed)
        .header(reqwest::header::RANGE, format!("bytes={start}-{end}"))
        .send()
        .await
        .map_err(|e| format!("download failed: {e}"))?;
    let status = resp.status().as_u16();
    if status == 416 {
        return Ok(Response::new(0u64.to_le_bytes().to_vec()));
    }
    if status != 200 && status != 206 {
        return Err(format!("HTTP {status}"));
    }
    let ranged = status == 206;
    let total = resp
        .headers()
        .get(reqwest::header::CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.rsplit('/').next())
        .and_then(|v| v.trim().parse::<u64>().ok())
        .or(if ranged { None } else { resp.content_length() })
        .unwrap_or(0);
    let want = (end - start + 1) as usize;
    // a server that ignores Range sends the whole file: skip to `start` and stop once the piece is complete
    let mut skip = if ranged { 0 } else { start as usize };
    let mut out = Vec::with_capacity(8 + want.min(16 * 1024 * 1024));
    out.extend_from_slice(&total.to_le_bytes());
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let data = chunk.map_err(|e| format!("read response: {e}"))?;
        let mut d: &[u8] = &data;
        if skip > 0 {
            let n = skip.min(d.len());
            skip -= n;
            d = &d[n..];
        }
        let room = 8 + want - out.len();
        out.extend_from_slice(&d[..d.len().min(room)]);
        if out.len() >= 8 + want {
            break;
        }
    }
    Ok(Response::new(out))
}

#[tauri::command]
async fn native_fetch_bytes(url: String) -> Result<Response, String> {
    let bytes = safe_fetch_limited(&url, MAX_BOOK_BYTES).await?;
    Ok(Response::new(bytes))
}

// YouTube's player API, asked across mobile/embedded clients: Android first, then iOS, then TV embedded.
// Caption URLs from these clients work without the watch page's PO token; if a video has no captions at all,
// we still return the videoDetails JSON so the app can fall back to Gemini native video understanding.
const YOUTUBE_PLAYER: &str = "https://www.youtube.com/youtubei/v1/player";
fn youtube_player_body_for(video_id: &str, client_name: &str, client_version: &str) -> Result<String, String> {
    let id_ok = video_id.len() == 11 && video_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    let ver_ok = !client_version.is_empty() && client_version.len() <= 20 && client_version.chars().all(|c| c.is_ascii_digit() || c == '.');
    let name_ok = !client_name.is_empty() && client_name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    if !id_ok || !ver_ok || !name_ok {
        return Err("Not a YouTube video id.".into());
    }
    Ok(format!(r#"{{"context":{{"client":{{"clientName":"{client_name}","clientVersion":"{client_version}","hl":"en"}}}},"videoId":"{video_id}"}}"#))
}

#[cfg(test)]
fn youtube_player_body(video_id: &str, client_version: &str) -> Result<String, String> {
    youtube_player_body_for(video_id, "ANDROID", client_version)
}

// YouTube answers "confirm you're not a bot" to whole address ranges (shared mobile and ISP IPv4 addresses) while
// the same phone's IPv6 address is fine, so a refused request is tried again from each address family.
#[tauri::command]
async fn native_youtube_player(video_id: String, client_version: String) -> Result<String, String> {
    let clients: [(&str, &str, &str); 2] = [
        ("ANDROID", &client_version, "com.google.android.youtube/20.10.38 (Linux; U; Android 14)"),
        ("IOS", "20.10.4", "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3 like Mac OS X)"),
    ];
    let families: [(&str, Option<std::net::IpAddr>); 3] = [
        ("", None),
        ("IPv6", Some(std::net::IpAddr::V6(std::net::Ipv6Addr::UNSPECIFIED))),
        ("IPv4", Some(std::net::IpAddr::V4(std::net::Ipv4Addr::UNSPECIFIED))),
    ];
    let mut best_fallback: Option<String> = None;
    let mut tried: Vec<String> = Vec::new();
    for (fam, bind) in families {
        let http = build_client_from(bind)?;
        let mut unreachable = false;
        for (name, ver, ua) in clients {
            let who = if fam.is_empty() { name.to_string() } else { format!("{name} over {fam}") };
            let body = youtube_player_body_for(&video_id, name, ver)?;
            let resp = match http.post(YOUTUBE_PLAYER).header("content-type", "application/json").header("user-agent", ua).body(body).send().await {
                Ok(r) => r,
                Err(e) => { tried.push(format!("{who}: {}", if e.is_connect() { "no connection".to_string() } else { e.to_string() })); unreachable = e.is_connect(); if unreachable { break } else { continue } }
            };
            if !resp.status().is_success() { tried.push(format!("{who}: HTTP {}", resp.status().as_u16())); continue; }
            let text = match resp.bytes().await {
                Ok(b) if b.len() <= MAX_ARTICLE_BYTES => String::from_utf8_lossy(&b).into_owned(),
                Ok(_) => { tried.push(format!("{who}: too large")); continue; }
                Err(e) => { tried.push(format!("{who}: {e}")); continue; }
            };
            if text.contains("\"captionTracks\"") { return Ok(text); }
            if text.contains("\"videoDetails\"") { best_fallback.get_or_insert(text); continue; }
            tried.push(format!("{who}: {}", refusal_of(&text)));
        }
        if best_fallback.is_some() && !unreachable { break; }
    }
    best_fallback.ok_or_else(|| format!("YouTube refused ({})", tried.join("; ")))
}

fn refusal_of(text: &str) -> String {
    serde_json::from_str::<serde_json::Value>(text).ok()
        .and_then(|j| { let p = &j["playabilityStatus"]; Some(format!("{} {}", p["status"].as_str()?, p["reason"].as_str().unwrap_or("")).trim().to_string()) })
        .unwrap_or_else(|| "no video".into())
}

#[tauri::command]
async fn native_fetch_text(url: String) -> Result<String, String> {
    let (bytes, kind) = safe_fetch_typed(&url, MAX_ARTICLE_BYTES).await?;
    Ok(page_text(&bytes, &kind))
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

// A podcast episode's transcript written on the device (asr.rs)
#[tauri::command]
fn native_asr_status(app: AppHandle) -> Result<impl serde::Serialize, String> {
    asr::status(&app)
}

#[tauri::command]
async fn native_asr_download(app: AppHandle) -> Result<(), String> {
    asr::download(&app).await
}

#[tauri::command]
fn native_asr_pause() {
    asr::pause();
}

#[tauri::command]
fn native_asr_remove(app: AppHandle) -> Result<(), String> {
    asr::remove(&app)
}

#[tauri::command]
async fn native_asr_transcribe(app: AppHandle, key: String, url: String) -> Result<Vec<(f64, String)>, String> {
    asr::transcribe(app, key, url).await
}

#[tauri::command]
fn native_asr_stop() {
    asr::stop();
}

// Sign in with ChatGPT (siwc.rs): the reader's ChatGPT plan, on every platform the app runs on
#[tauri::command]
async fn chatgpt_begin(app: AppHandle) -> Result<String, String> {
    siwc::app_begin(&app).await
}
#[tauri::command]
async fn chatgpt_finish(app: AppHandle) -> Result<siwc::Status, String> {
    let r = siwc::finish(&siwc::Ctx::of(&app)?).await;
    #[cfg(target_os = "ios")]
    ios::close_sheet();
    r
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

// Sign in with OpenRouter in the system browser + safe HTTPS external launcher
#[tauri::command]
async fn openrouter_begin() -> Result<String, String> {
    siwc::or_app_begin().await
}
#[tauri::command]
async fn openrouter_finish() -> Result<String, String> {
    let r = siwc::or_finish(None).await;
    #[cfg(target_os = "ios")]
    ios::close_sheet();
    r
}
#[tauri::command]
async fn openrouter_cancel() {
    siwc::or_cancel().await
}
#[tauri::command]
fn open_external_url(url: String) -> Result<(), String> {
    siwc::open_external(&url)
}

// A video whose owner turned off embedding still plays as YouTube's own page. On a computer it opens in a Vicaria
// window trimmed to the player (no feed, no comments), which closes itself when the video ends and reports the second
// reached back to the reader. The page has no access to Vicaria's commands (capabilities name only "main"); it talks
// back by asking to navigate to vicaria.invalid, which is refused here and turned into an event.
#[cfg(desktop)]
const WATCH_SCRIPT: &str = r#"
(function(){
  if (location.hostname !== 'www.youtube.com' && location.hostname !== 'youtube.com') return;
  try {
    Object.defineProperty(document, 'hidden', { get: function(){ return false; }, configurable: true });
    Object.defineProperty(document, 'visibilityState', { get: function(){ return 'visible'; }, configurable: true });
    document.addEventListener('visibilitychange', function(e){ e.stopImmediatePropagation(); }, true);
  } catch (e) {}
  var css = '#masthead-container,ytd-masthead,#secondary,#below,#comments,ytd-watch-next-secondary-results-renderer,tp-yt-app-drawer,ytd-mini-guide-renderer{display:none!important}' +
    'html,body,ytd-app{background:#000!important;overflow:hidden!important}' +
    '#movie_player{position:fixed!important;inset:0!important;width:100vw!important;height:100vh!important;z-index:2147483646!important;background:#000!important}' +
    '#movie_player video{width:100vw!important;height:100vh!important;left:0!important;top:0!important;object-fit:contain!important}';
  function addCss(){ if (document.getElementById('vic-watch-css') || !document.documentElement) return; var s = document.createElement('style'); s.id = 'vic-watch-css'; s.textContent = css; document.documentElement.appendChild(s); }
  addCss(); document.addEventListener('DOMContentLoaded', addCss);
  var want = new URLSearchParams(location.search).get('v'), done = false, last = -1, sent = 0, touched = 0, userMuted = false, bound = null;
  ['pointerdown', 'keydown'].forEach(function(e){ document.addEventListener(e, function(){ touched = Date.now(); }, true); });
  function tell(kind, t){ location.href = 'https://vicaria.invalid/' + kind + '?t=' + Math.floor(t || 0); }
  function finish(t){ if (done) return; done = true; tell('ended', t); }
  function lengthOfThis(){ try { var r = window.ytInitialPlayerResponse; var n = r && r.videoDetails && r.videoDetails.videoId === want ? +r.videoDetails.lengthSeconds : 0; return n > 0 ? n : 0; } catch (e) { return 0; } }
  setInterval(function(){
    addCss();
    if (done) return;
    var pl = document.querySelector('#movie_player');
    var api = pl && typeof pl.getPlayerState === 'function' ? pl : null;
    var now = new URLSearchParams(location.search).get('v');
    try { if (api && api.getVideoData) now = api.getVideoData().video_id || now; } catch (e) {}
    if (want && now && now !== want) { finish(last); return; }
    try { if (api && api.getPlayerState() === 0) { finish(api.getCurrentTime()); return; } } catch (e) {}
    var v = document.querySelector('#movie_player video'); if (!v) return;
    var ad = !!pl && /ad-showing|ad-interrupting/.test(pl.className);
    // YouTube starts muted when it thinks nothing allowed sound; the reader asked for this video, so it has sound
    // unless they mute it themselves
    if (v.muted && !userMuted) { try { if (api && api.unMute) { api.unMute(); api.setVolume(100); } } catch (e) {} v.muted = false; }
    if (v !== bound) { bound = v; v.addEventListener('volumechange', function(){ if (Date.now() - touched < 1500) userMuted = v.muted; }); }
    var len = lengthOfThis();
    if (ad || !isFinite(v.duration) || v.duration <= 1 || (len && Math.abs(v.duration - len) >= 2.5)) return;
    if (len && v.currentTime >= v.duration - 0.9) { finish(v.duration); return; }
    last = Math.floor(v.currentTime || 0);
    if (Date.now() - sent > 4000) { sent = Date.now(); tell('time', last); }
  }, 500);
})();
"#;

#[cfg(desktop)]
static WATCH_LAST: Mutex<u64> = Mutex::new(0);
#[cfg(desktop)]
static WATCH_ENDED: Mutex<bool> = Mutex::new(false);

#[cfg(desktop)]
#[tauri::command]
fn watch_youtube(app: AppHandle, id: String, start: u64, title: String) -> Result<(), String> {
    if id.len() != 11 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("not a YouTube video id".into());
    }
    *WATCH_LAST.lock().unwrap() = start;
    *WATCH_ENDED.lock().unwrap() = false;
    let t = if start > 0 { format!("&t={start}s") } else { String::new() };
    let url: tauri::Url = format!("https://www.youtube.com/watch?v={id}{t}").parse().map_err(|e| format!("{e}"))?;
    // the window that is open goes on to this video: a second one of its name cannot be made while the first closes
    if let Some(old) = app.get_webview_window("watch") {
        old.navigate(url).map_err(|e| format!("{e}"))?;
        let _ = old.set_title(if title.trim().is_empty() { "YouTube" } else { &title });
        let _ = old.set_focus();
        return Ok(());
    }
    let nav = app.clone();
    let win = tauri::WebviewWindowBuilder::new(&app, "watch", tauri::WebviewUrl::External(url))
        .title(if title.trim().is_empty() { "YouTube".to_string() } else { title })
        .inner_size(1024.0, 600.0)
        .initialization_script(WATCH_SCRIPT)
        .on_navigation(move |u| {
            if u.host_str() == Some("vicaria.invalid") {
                let sec: u64 = u.query_pairs().find(|(k, _)| k == "t").and_then(|(_, v)| v.parse().ok()).unwrap_or(0);
                *WATCH_LAST.lock().unwrap() = sec;
                if u.path() == "/ended" {
                    *WATCH_ENDED.lock().unwrap() = true;
                    if let Some(w) = nav.get_webview_window("watch") { let _ = w.close(); }
                } else {
                    let _ = nav.emit_to("main", "watch-time", sec);
                }
                return false;
            }
            // only YouTube's and Google's own pages load here (consent, sign-in). The rest is not sent to the browser: this
            // also asks about the frames of an ad, and WebKitGTK opened one of them in another app (2026-12-23)
            let host = u.host_str().unwrap_or("");
            u.scheme() == "https" && (host == "youtube.com" || host.ends_with(".youtube.com") || host == "google.com" || host.ends_with(".google.com"))
        })
        .build()
        .map_err(|e| format!("{e}"))?;
    let done = app.clone();
    win.on_window_event(move |e| {
        if let tauri::WindowEvent::Destroyed = e {
            let sec = *WATCH_LAST.lock().unwrap();
            let ended = *WATCH_ENDED.lock().unwrap();
            let _ = done.emit_to("main", "watch-done", serde_json::json!({ "sec": sec, "ended": ended }));
        }
    });
    Ok(())
}

#[cfg(mobile)]
#[tauri::command]
fn watch_youtube(_id: String, _start: u64, _title: String) -> Result<(), String> {
    Err("the phone plays it in its own overlay".into())
}

#[tauri::command]
async fn video_page() -> Result<String, String> {
    video_page::address().await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // must come first: a second copy hands over its files and ends here
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
        queue_args(app, args.into_iter().skip(1), Path::new(&cwd));
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
    }));
    let builder = builder
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            native_list_incoming,
            native_read_incoming,
            native_fetch_bytes,
            native_fetch_range,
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
            openrouter_begin,
            openrouter_finish,
            openrouter_cancel,
            open_external_url,
            watch_youtube,
            video_page,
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
            native_asr_status,
            native_asr_download,
            native_asr_pause,
            native_asr_remove,
            native_asr_transcribe,
            native_asr_stop,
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
            queue_args(app.handle(), std::env::args().skip(1), Path::new(""));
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
    #[tokio::test]
    #[ignore = "live network"]
    async fn live_youtube_player_has_captions() {
        let s = super::native_youtube_player("L-s_3b5fRd8".into(), "20.10.38".into()).await;
        match &s { Ok(t) => eprintln!("ok len {} captions {}", t.len(), t.contains("captionTracks")), Err(e) => eprintln!("err {e}") }
        assert!(s.unwrap().contains("captionTracks"));
    }

    use super::*;

    #[test]
    fn a_page_is_read_in_its_own_letters() {
        let page_text = super::page_text;
        assert_eq!(page_text(b"independent-mindedness \x97 at", "text/html"), "independent-mindedness \u{2014} at");
        assert_eq!(page_text("caf\u{e9} \u{2014}".as_bytes(), "text/html"), "caf\u{e9} \u{2014}");
        assert_eq!(page_text(b"caf\xe9", "text/html; charset=ISO-8859-1"), "caf\u{e9}");
        assert_eq!(page_text(b"<meta charset=\"shift_jis\">\x93\xfa\x96\x7b", ""), "<meta charset=\"shift_jis\">\u{65e5}\u{672c}");
        assert_eq!(page_text(b"<?xml version=\"1.0\" encoding='iso-8859-2'?>\xb3", ""), "<?xml version=\"1.0\" encoding='iso-8859-2'?>\u{142}");
        // one broken byte in a page that says UTF-8 costs that letter, not the page
        assert_eq!(page_text(b"<meta charset=utf-8>\xe2\x80\x94 \xff", ""), "<meta charset=utf-8>\u{2014} \u{fffd}");
    }

    #[test]
    fn a_page_sent_squeezed_is_unpacked_and_never_past_the_limit() {
        use std::io::Write;
        let gz = |b: &[u8]| { let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default()); e.write_all(b).unwrap(); e.finish().unwrap() };
        assert_eq!(unpacked(gz(b"<html>Atomic Habits</html>"), 1000).unwrap(), b"<html>Atomic Habits</html>");
        assert_eq!(unpacked(b"%PDF-1.7".to_vec(), 1000).unwrap(), b"%PDF-1.7");
        assert_eq!(unpacked(vec![0x1f, 0x8b, 1, 2, 3], 1000).unwrap(), [0x1f, 0x8b, 1, 2, 3]); // not one after all
        assert!(unpacked(gz(&vec![b'a'; 5000]), 1000).is_err());
    }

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

    #[test]
    fn youtube_player_cascade_clients_validate_strictly() {
        for (client, ver) in [
            ("ANDROID", "20.10.38"),
            ("IOS", "20.10.4"),
            ("TVHTML5_SIMPLY_EMBEDDED_PLAYER", "2.0"),
        ] {
            let body = youtube_player_body_for("U35Ufbup_m0", client, ver).unwrap();
            assert!(body.contains(&format!(r#""clientName":"{client}""#)));
            assert!(body.contains(r#""videoId":"U35Ufbup_m0""#));
        }
        assert!(youtube_player_body_for("U35Ufbup_m0", "bad\"client", "2.0").is_err());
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
