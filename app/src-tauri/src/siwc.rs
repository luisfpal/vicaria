// Sign in with ChatGPT: the reader's own ChatGPT plan answers, with no API key. OpenAI offers this to open-source and
// locally hosted apps; paid or remotely hosted ones join a waitlist instead
// (https://developers.openai.com/siwc/token-sharing-open-source). Vicaria is free and talks to OpenAI from the reader's
// device with no server between. The UI follows OpenAI's guidelines: "Continue with ChatGPT", one welcome notice, and
// "Using ChatGPT plan" with a Manage usage link beside Ask. OAuth with PKCE in the
// system browser, a loopback redirect to 127.0.0.1, and a client id OpenAI issues to this installation on the first
// sign-in. The terms ask that tokens stay on the reader's device and are used only by this app: they live in one file in
// the app's data folder and never reach the web view; questions go out from here and the answer streams back as the
// same "native-ai-chunk" events the desktop plans use.
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Mutex;

const AUTHORIZE: &str = "https://auth.openai.com/api/accounts/authorize";
const TOKEN: &str = "https://auth.openai.com/api/accounts/oauth/token";
const REVOKE: &str = "https://auth.openai.com/api/accounts/oauth/revoke";
const ISSUER: &str = "https://auth.openai.com";
const API: &str = "https://api.openai.com/v1";
const RESOURCE: &str = "https://api.openai.com/v1";
const SCOPE: &str = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PLAN_SCOPE: &str = "chatgpt.tokens.use.direct";
const DYNAMIC: &str = "dynamic_agent_client";
const NAME: &str = "Vicaria";
const PORT: u16 = 1455;
const SIGN_IN_WAIT: Duration = Duration::from_secs(600);

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq)]
struct Store {
    host_id: String,
    #[serde(default)]
    client_id: Option<String>,
    #[serde(default)]
    access: Option<String>,
    #[serde(default)]
    refresh: Option<String>,
    #[serde(default)]
    expires_at: u64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    email: Option<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    signed_in: bool,
    name: Option<String>,
    email: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChunkEvent {
    req_id: String,
    delta: String,
}

// one sign-in at a time; refreshes are serialized so two questions never spend the same rotating refresh token
fn store_lock() -> &'static Mutex<()> {
    static L: OnceLock<Mutex<()>> = OnceLock::new();
    L.get_or_init(|| Mutex::new(()))
}
struct Pending {
    listener: tokio::net::TcpListener,
    redirect: String,
    verifier: String,
    state: String,
    nonce: String,
}
fn pending() -> &'static Mutex<Option<Pending>> {
    static P: OnceLock<Mutex<Option<Pending>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(None))
}
fn cancelled() -> &'static tokio::sync::Notify {
    static N: OnceLock<tokio::sync::Notify> = OnceLock::new();
    N.get_or_init(tokio::sync::Notify::new)
}
fn stopped() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static S: OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    S.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

// Where the tokens are kept and where OpenAI is: the app's data folder and OpenAI's addresses, or a test's own
#[derive(Clone)]
pub struct Ctx {
    dir: PathBuf,
    token: String,
    revoke: String,
    api: String,
}
impl Ctx {
    pub fn of(app: &AppHandle) -> Result<Ctx, String> {
        Ok(Ctx { dir: app.path().app_data_dir().map_err(|e| e.to_string())?, token: TOKEN.into(), revoke: REVOKE.into(), api: API.into() })
    }
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}
fn random(n: usize) -> Vec<u8> {
    let mut b = vec![0u8; n];
    getrandom::getrandom(&mut b).expect("system random");
    b
}
fn b64url(b: &[u8]) -> String {
    use base64::Engine;
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(b)
}
fn challenge(verifier: &str) -> String {
    use sha2::Digest;
    b64url(&sha2::Sha256::digest(verifier.as_bytes()))
}
// a random version 4 UUID, the host id OpenAI asks for ("urn:uuid:..."): opaque, made once per installation
fn new_host_id() -> String {
    let mut b = random(16);
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let h: String = b.iter().map(|x| format!("{x:02x}")).collect();
    format!("urn:uuid:{}-{}-{}-{}-{}", &h[0..8], &h[8..12], &h[12..16], &h[16..20], &h[20..32])
}

fn path(c: &Ctx) -> Result<PathBuf, String> {
    std::fs::create_dir_all(&c.dir).map_err(|e| e.to_string())?;
    Ok(c.dir.join("chatgpt.json"))
}
fn load(c: &Ctx) -> Store {
    path(c).ok().and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}
fn save(c: &Ctx, s: &Store) -> Result<(), String> {
    let p = path(c)?;
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec(s).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp, &p).map_err(|e| e.to_string())
}

pub fn authorize_url(client_id: Option<&str>, host_id: &str, redirect: &str, verifier: &str, state: &str, nonce: &str) -> String {
    let mut u = reqwest::Url::parse(AUTHORIZE).expect("constant url");
    {
        let mut q = u.query_pairs_mut();
        q.append_pair("response_type", "code")
            .append_pair("client_id", client_id.unwrap_or(DYNAMIC))
            .append_pair("redirect_uri", redirect)
            .append_pair("scope", SCOPE)
            .append_pair("resource", RESOURCE)
            .append_pair("code_challenge", &challenge(verifier))
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", state)
            .append_pair("nonce", nonce)
            .append_pair("ext_agent_host_id", host_id);
        // the app's own name, the same on every installation, only when OpenAI registers a new client
        if client_id.is_none() {
            q.append_pair("agent_name_hint", NAME);
        }
    }
    u.into()
}

#[derive(Debug, PartialEq)]
pub struct Callback {
    code: String,
    state: String,
    client_id: Option<String>,
}
// "GET /auth/callback?code=...&state=... HTTP/1.1": the code, or the reason the reader's browser came back without one
pub fn parse_callback(request_line: &str) -> Result<Option<Callback>, String> {
    let target = request_line.split_whitespace().nth(1).unwrap_or("");
    let u = reqwest::Url::parse(&format!("http://127.0.0.1{target}")).map_err(|_| "bad request".to_string())?;
    if u.path() != "/auth/callback" {
        return Ok(None);
    }
    let get = |k: &str| u.query_pairs().find(|(a, _)| a == k).map(|(_, v)| v.into_owned());
    if let Some(e) = get("error") {
        return Err(if e == "access_denied" { "chatgpt:denied".into() } else { format!("chatgpt:auth:{}", get("error_description").unwrap_or(e)) });
    }
    match (get("code"), get("state")) {
        (Some(code), Some(state)) => Ok(Some(Callback { code, state, client_id: get("client_id") })),
        _ => Err("chatgpt:auth:no code".into()),
    }
}

fn claims(id_token: &str) -> Option<serde_json::Value> {
    use base64::Engine;
    let part = id_token.split('.').nth(1)?;
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).ok()?;
    serde_json::from_slice(&bytes).ok()
}
// The ID token came straight from the token endpoint over TLS, so the issuer is already authenticated (OpenID Connect
// Core 3.1.3.7); what is left to check is that it was made for this client, for this sign-in, and is still valid.
pub fn check_id_token(c: &serde_json::Value, client_id: &str, nonce: &str, at: u64) -> Result<(), String> {
    let aud_ok = match &c["aud"] {
        serde_json::Value::String(a) => a == client_id,
        serde_json::Value::Array(a) => a.iter().any(|x| x == client_id),
        _ => false,
    };
    if c["iss"] != ISSUER || !aud_ok || c["nonce"] != nonce || c["exp"].as_u64().unwrap_or(0) + 60 < at {
        return Err("chatgpt:auth:the sign-in could not be verified".into());
    }
    Ok(())
}

#[derive(Deserialize, Debug)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    id_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
    #[serde(default)]
    scope: Option<String>,
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Vicaria")
        .connect_timeout(Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("chatgpt:network:{e}"))
}
async fn token_call(c: &Ctx, form: &[(&str, &str)]) -> Result<TokenResponse, String> {
    let res = client()?
        .post(&c.token)
        .timeout(Duration::from_secs(30))
        .form(form)
        .send()
        .await
        .map_err(|e| format!("chatgpt:network:{e}"))?;
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    if status != 200 {
        let j: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
        let code = j["error"].as_str().or_else(|| j["error"]["code"].as_str()).unwrap_or("").to_string();
        // a refresh token that is spent, expired or withdrawn means signing in again; anything else is reported
        if matches!(code.as_str(), "invalid_grant" | "invalid_refresh_token" | "token_expired" | "refresh_token_expired" | "refresh_token_invalidated" | "refresh_token_reused") {
            return Err("chatgpt:signin".into());
        }
        return Err(format!("chatgpt:http:{status}:{}", if code.is_empty() { body.chars().take(200).collect() } else { code }));
    }
    serde_json::from_str(&body).map_err(|e| format!("chatgpt:http:{status}:{e}"))
}

// Opens the sign-in page: the desktop apps open the system browser here; on Android the web view hands the address to
// the system browser (OpenAI rejects sign-in inside an embedded web view).
#[cfg(desktop)]
fn open_browser(url: &str) {
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    #[cfg(windows)]
    let _ = std::process::Command::new("rundll32").args(["url.dll,FileProtocolHandler", url]).spawn();
}

pub async fn begin(c: &Ctx) -> Result<String, String> {
    let _g = store_lock().lock().await;
    let mut s = load(c);
    // the host id is saved before the first sign-in, as OpenAI asks, and kept for good
    if s.host_id.is_empty() {
        s.host_id = new_host_id();
        save(c, &s)?;
    }
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", PORT)).await {
        Ok(l) => l,
        Err(_) => tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| format!("chatgpt:auth:{e}"))?,
    };
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let redirect = format!("http://127.0.0.1:{port}/auth/callback");
    let (verifier, state, nonce) = (b64url(&random(32)), b64url(&random(16)), b64url(&random(16)));
    let url = authorize_url(s.client_id.as_deref(), &s.host_id, &redirect, &verifier, &state, &nonce);
    *pending().lock().await = Some(Pending { listener, redirect, verifier, state, nonce });
    Ok(url)
}

const PAGE_OK: &str = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Vicaria</title><body style=\"font:18px system-ui;max-width:28em;margin:3em auto;padding:0 1em\"><h1>Vicaria</h1><p>ChatGPT is connected. You can go back to Vicaria.</p><p>ChatGPT está conectado. Puedes volver a Vicaria.</p>";
const PAGE_FAIL: &str = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Vicaria</title><body style=\"font:18px system-ui;max-width:28em;margin:3em auto;padding:0 1em\"><h1>Vicaria</h1><p>The sign-in did not finish. Go back to Vicaria and try again.</p><p>No se completó el inicio de sesión. Vuelve a Vicaria e inténtalo de nuevo.</p>";

async fn reply(sock: &mut tokio::net::TcpStream, status: &str, body: &str) {
    let head = format!("HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n\r\n", body.len());
    let _ = sock.write_all(head.as_bytes()).await;
    let _ = sock.write_all(body.as_bytes()).await;
    let _ = sock.shutdown().await;
}

// Waits for the browser to come back, trades the code for tokens and keeps them.
pub async fn finish(c: &Ctx) -> Result<Status, String> {
    let p = pending().lock().await.take().ok_or("chatgpt:auth:no sign-in started")?;
    let wait = tokio::time::timeout(SIGN_IN_WAIT, async {
        loop {
            let (mut sock, _) = p.listener.accept().await.map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 8192];
            let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut buf)).await.unwrap_or(Ok(0)).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = head.lines().next().unwrap_or("");
            match parse_callback(line) {
                Ok(None) => reply(&mut sock, "404 Not Found", "").await, // a favicon or a stray request
                Ok(Some(cb)) if cb.state != p.state => reply(&mut sock, "400 Bad Request", PAGE_FAIL).await,
                Ok(Some(cb)) => {
                    reply(&mut sock, "200 OK", PAGE_OK).await;
                    return Ok::<Callback, String>(cb);
                }
                Err(e) => {
                    reply(&mut sock, "200 OK", PAGE_FAIL).await;
                    return Err(e);
                }
            }
        }
    });
    // the reader pressed Cancel in the app: stop waiting for the browser
    let cb = tokio::select! {
        r = wait => r.map_err(|_| "chatgpt:timeout".to_string())??,
        _ = cancelled().notified() => return Err("chatgpt:denied".into()),
    };
    drop(p.listener);

    let _g = store_lock().lock().await;
    let mut s = load(c);
    let client_id = cb.client_id.clone().or_else(|| s.client_id.clone()).ok_or("chatgpt:auth:OpenAI did not issue a client for this app")?;
    let t = token_call(c, &[
        ("grant_type", "authorization_code"),
        ("client_id", &client_id),
        ("code", &cb.code),
        ("code_verifier", &p.verifier),
        ("redirect_uri", &p.redirect),
        ("resource", RESOURCE),
    ])
    .await?;
    let id = t.id_token.as_deref().and_then(claims).unwrap_or_default();
    check_id_token(&id, &client_id, &p.nonce, now())?;
    s.client_id = Some(client_id);
    s.name = id["name"].as_str().map(String::from);
    s.email = id["email"].as_str().map(String::from);
    // signed in, but the reader did not let Vicaria use the plan: nothing to keep
    if !t.scope.as_deref().unwrap_or("").split_whitespace().any(|x| x == PLAN_SCOPE) {
        save(c, &s)?;
        return Err("chatgpt:noplan".into());
    }
    s.access = Some(t.access_token);
    s.refresh = t.refresh_token;
    s.expires_at = now() + t.expires_in.unwrap_or(3600);
    save(c, &s)?;
    Ok(Status { signed_in: true, name: s.name, email: s.email })
}

pub async fn cancel() {
    pending().lock().await.take();
    cancelled().notify_waiters();
}

pub async fn status(c: &Ctx) -> Status {
    let s = load(c);
    Status { signed_in: s.refresh.is_some() || (s.access.is_some() && s.expires_at > now()), name: s.name, email: s.email }
}

// A valid access token, refreshed a little before it runs out (an hour each; every refresh replaces the refresh token).
async fn access_token(c: &Ctx) -> Result<String, String> {
    let _g = store_lock().lock().await;
    let mut s = load(c);
    if let Some(a) = &s.access {
        if s.expires_at > now() + 120 {
            return Ok(a.clone());
        }
    }
    let (Some(refresh), Some(client_id)) = (s.refresh.clone(), s.client_id.clone()) else { return Err("chatgpt:signin".into()) };
    match token_call(c, &[("grant_type", "refresh_token"), ("client_id", &client_id), ("refresh_token", &refresh), ("resource", RESOURCE)]).await {
        Ok(t) => {
            s.access = Some(t.access_token.clone());
            if t.refresh_token.is_some() {
                s.refresh = t.refresh_token;
            }
            s.expires_at = now() + t.expires_in.unwrap_or(3600);
            save(c, &s)?;
            Ok(t.access_token)
        }
        Err(e) => {
            if e == "chatgpt:signin" {
                s.access = None;
                s.refresh = None;
                save(c, &s)?;
            }
            Err(e)
        }
    }
}

pub async fn sign_out(c: &Ctx) -> Result<(), String> {
    let _g = store_lock().lock().await;
    let mut s = load(c);
    if let (Some(r), Some(id)) = (&s.refresh, &s.client_id) {
        if let Ok(cl) = client() {
            let _ = cl.post(&c.revoke).timeout(Duration::from_secs(10)).form(&[("token", r.as_str()), ("token_type_hint", "refresh_token"), ("client_id", id.as_str())]).send().await;
        }
    }
    // the issued client and the host id stay: signing in again reuses them, as OpenAI asks
    s.access = None;
    s.refresh = None;
    s.expires_at = 0;
    s.name = None;
    s.email = None;
    save(c, &s)
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    id: String,
    name: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    is_default: bool,
}
// The plan's models, as OpenAI lists them for this sign-in: only those meant to be listed, by slug.
pub fn parse_models(j: &serde_json::Value) -> Vec<Model> {
    let empty = vec![];
    let list = j["models"].as_array().or_else(|| j["data"].as_array()).unwrap_or(&empty);
    let mut out: Vec<Model> = vec![];
    for m in list {
        if let Some(v) = m["visibility"].as_str() {
            if v != "list" {
                continue;
            }
        }
        let Some(id) = m["slug"].as_str().or_else(|| m["id"].as_str()) else { continue };
        if out.iter().any(|x| x.id == id) {
            continue;
        }
        let name = m["display_name"].as_str().or_else(|| m["title"].as_str()).unwrap_or(id).to_string();
        out.push(Model { id: id.into(), name, is_default: m["is_default"].as_bool().unwrap_or(false) || m["default"].as_bool().unwrap_or(false) });
    }
    out
}
pub async fn models(c: &Ctx) -> Result<Vec<Model>, String> {
    let token = access_token(c).await?;
    let res = client()?.get(format!("{}/models", c.api)).bearer_auth(token).timeout(Duration::from_secs(20)).send().await.map_err(|e| format!("chatgpt:network:{e}"))?;
    let status = res.status().as_u16();
    let j: serde_json::Value = serde_json::from_str(&res.text().await.unwrap_or_default()).unwrap_or_default();
    if status != 200 {
        return Err(error_of(status, &j));
    }
    Ok(parse_models(&j))
}

// OpenAI's plan errors, as short codes the app turns into words
pub fn error_of(status: u16, j: &serde_json::Value) -> String {
    let e = if j["error"].is_object() { &j["error"] } else { &j["response"]["error"] };
    let code = e["code"].as_str().unwrap_or("");
    let msg = e["message"].as_str().or_else(|| j["detail"].as_str()).unwrap_or("");
    match code {
        "subscription_sharing_usage_limit_exceeded" => "chatgpt:limit".into(),
        "subscription_sharing_user_not_eligible" => "chatgpt:eligible".into(),
        "subscription_sharing_usage_unavailable" | "subscription_sharing_user_unavailable" => "chatgpt:unavailable".into(),
        "subscription_sharing_invalid_user" | "chatpass_v2_scope_not_authorized" | "chatpass_v2_invalid_authorization_context" => "chatgpt:signin".into(),
        _ if status == 401 => "chatgpt:signin".into(),
        _ if status == 429 => "chatgpt:limit".into(),
        _ if status == 503 => "chatgpt:unavailable".into(),
        _ => format!("chatgpt:http:{status}:{}", if msg.is_empty() { code } else { msg }),
    }
}

// What one server-sent event means for the answer: a piece of text, the end, or a failure.
#[derive(Debug, PartialEq)]
pub enum Event {
    Text(String),
    Done,
    Fail(String),
    Other,
}
pub fn event_of(data: &str) -> Event {
    let Ok(j) = serde_json::from_str::<serde_json::Value>(data) else { return Event::Other };
    match j["type"].as_str().unwrap_or("") {
        "response.output_text.delta" => Event::Text(j["delta"].as_str().unwrap_or("").to_string()),
        "response.completed" => Event::Done,
        "response.incomplete" => Event::Done, // what came is kept (a length limit), as with the other providers
        "response.failed" | "error" => Event::Fail(error_of(0, &j)),
        _ => Event::Other,
    }
}

pub fn request_body(model: &str, instructions: &str, input: &serde_json::Value, json: bool) -> serde_json::Value {
    let mut b = serde_json::json!({ "model": model, "instructions": instructions, "input": input, "stream": true, "store": false });
    if json {
        b["text"] = serde_json::json!({ "format": { "type": "json_object" } });
    }
    b
}

pub async fn ask(c: &Ctx, req_id: &str, model: &str, instructions: &str, input: &serde_json::Value, json: bool, mut on_delta: impl FnMut(&str)) -> Result<String, String> {
    let token = access_token(c).await?;
    let url = format!("{}/responses", c.api);
    let send = |body: serde_json::Value, token: String| {
        let url = url.clone();
        async move { client()?.post(&url).bearer_auth(token).header("accept", "text/event-stream").header("content-type", "application/json").body(body.to_string()).timeout(Duration::from_secs(300)).send().await.map_err(|e| format!("chatgpt:network:{e}")) }
    };
    let mut res = send(request_body(model, instructions, input, json), token.clone()).await?;
    // a model that does not take the JSON switch is asked again without it
    if res.status().as_u16() == 400 && json {
        res = send(request_body(model, instructions, input, false), token).await?;
    }
    let status = res.status().as_u16();
    if status != 200 {
        let j: serde_json::Value = serde_json::from_str(&res.text().await.unwrap_or_default()).unwrap_or_default();
        return Err(error_of(status, &j));
    }
    let mut stream = res.bytes_stream();
    let (mut buf, mut text, mut done) = (String::new(), String::new(), false);
    while let Some(chunk) = stream.next().await {
        if stopped().lock().map(|mut s| s.remove(req_id)).unwrap_or(false) {
            return Err("chatgpt:stopped".into());
        }
        buf.push_str(&String::from_utf8_lossy(&chunk.map_err(|_| "chatgpt:cut".to_string())?).replace("\r\n", "\n"));
        while let Some(i) = buf.find("\n\n") {
            let ev: String = buf.drain(..i + 2).collect();
            let data: String = ev.lines().filter_map(|l| l.strip_prefix("data:")).map(|l| l.trim_start()).collect::<Vec<_>>().join("\n");
            if data.is_empty() || data == "[DONE]" {
                continue;
            }
            match event_of(&data) {
                Event::Text(d) if !d.is_empty() => {
                    text.push_str(&d);
                    on_delta(&d);
                }
                Event::Done => done = true,
                Event::Fail(e) => return Err(e),
                _ => {}
            }
        }
    }
    // success is only a completed response; a stream that just stops was cut off
    if !done {
        return Err("chatgpt:cut".into());
    }
    Ok(text)
}

// ---- the app's side: its data folder, the system browser, and events to the web view ----
pub async fn app_begin(app: &AppHandle) -> Result<String, String> {
    let url = begin(&Ctx::of(app)?).await?;
    #[cfg(desktop)]
    open_browser(&url);
    #[cfg(target_os = "ios")]
    crate::ios::sheet(&url);
    Ok(url)
}
pub async fn app_ask(app: AppHandle, req_id: String, model: String, instructions: String, input: serde_json::Value, json: bool) -> Result<String, String> {
    let c = Ctx::of(&app)?;
    ask(&c, &req_id, &model, &instructions, &input, json, |d| {
        let _ = app.emit("native-ai-chunk", ChunkEvent { req_id: req_id.clone(), delta: d.to_string() });
    })
    .await
}

pub fn stop(req_id: String) {
    if let Ok(mut s) = stopped().lock() {
        s.insert(req_id);
    }
}

// ---- Sign in with OpenRouter (PKCE in the system browser) + external HTTPS launcher ----
const OR_AUTHORIZE: &str = "https://openrouter.ai/auth";
const OR_KEYS: &str = "https://openrouter.ai/api/v1/auth/keys";
const PAGE_OR_OK: &str = "<!doctype html><meta charset=utf-8><meta name=viewport content=\"width=device-width\"><title>Vicaria</title><body style=\"font:18px system-ui;max-width:28em;margin:3em auto;padding:0 1em\"><h1>Vicaria</h1><p>OpenRouter is connected. You can go back to Vicaria.</p><p>OpenRouter está conectado. Puedes volver a Vicaria.</p>";

struct OrPending {
    listener: tokio::net::TcpListener,
    path: String,
    verifier: String,
}
fn or_pending() -> &'static Mutex<Option<OrPending>> {
    static P: OnceLock<Mutex<Option<OrPending>>> = OnceLock::new();
    P.get_or_init(|| Mutex::new(None))
}
fn or_cancelled() -> &'static tokio::sync::Notify {
    static N: OnceLock<tokio::sync::Notify> = OnceLock::new();
    N.get_or_init(tokio::sync::Notify::new)
}

pub fn open_external(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "invalid url".to_string())?;
    if parsed.scheme() != "https" {
        return Err("only https urls are allowed".into());
    }
    #[cfg(desktop)]
    open_browser(parsed.as_str());
    #[cfg(target_os = "ios")]
    crate::ios::open(parsed.as_str());
    Ok(())
}

pub async fn or_begin() -> Result<String, String> {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .map_err(|e| format!("openrouter:auth:{e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let nonce = b64url(&random(16));
    let verifier = b64url(&random(32));
    let path = format!("/openrouter/callback/{nonce}");
    let callback = format!("http://127.0.0.1:{port}{path}");
    let mut u = reqwest::Url::parse(OR_AUTHORIZE).expect("constant url");
    u.query_pairs_mut()
        .append_pair("callback_url", &callback)
        .append_pair("code_challenge", &challenge(&verifier))
        .append_pair("code_challenge_method", "S256");
    *or_pending().lock().await = Some(OrPending { listener, path, verifier });
    Ok(u.into())
}

pub async fn or_app_begin() -> Result<String, String> {
    let url = or_begin().await?;
    #[cfg(desktop)]
    open_browser(&url);
    #[cfg(target_os = "ios")]
    crate::ios::sheet(&url);
    Ok(url)
}

pub async fn or_finish(keys_endpoint: Option<&str>) -> Result<String, String> {
    let p = or_pending().lock().await.take().ok_or("openrouter:auth:no sign-in started")?;
    let expected_path = p.path.clone();
    let wait = tokio::time::timeout(SIGN_IN_WAIT, async {
        loop {
            let (mut sock, _) = p.listener.accept().await.map_err(|e| e.to_string())?;
            let mut buf = vec![0u8; 8192];
            let n = tokio::time::timeout(Duration::from_secs(10), sock.read(&mut buf))
                .await
                .unwrap_or(Ok(0))
                .unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]).to_string();
            let line = head.lines().next().unwrap_or("");
            let target = line.split_whitespace().nth(1).unwrap_or("");
            let Ok(u) = reqwest::Url::parse(&format!("http://127.0.0.1{target}")) else {
                reply(&mut sock, "400 Bad Request", PAGE_FAIL).await;
                continue;
            };
            if u.path() == "/favicon.ico" {
                reply(&mut sock, "404 Not Found", "").await;
                continue;
            }
            if u.path() != expected_path {
                reply(&mut sock, "400 Bad Request", PAGE_FAIL).await;
                continue;
            }
            let code = u.query_pairs().find(|(k, _)| k == "code").map(|(_, v)| v.into_owned());
            match code {
                Some(c) if !c.is_empty() => {
                    reply(&mut sock, "200 OK", PAGE_OR_OK).await;
                    return Ok::<String, String>(c);
                }
                _ => {
                    reply(&mut sock, "200 OK", PAGE_FAIL).await;
                    return Err("openrouter:denied".into());
                }
            }
        }
    });
    let code = tokio::select! {
        r = wait => r.map_err(|_| "openrouter:timeout".to_string())??,
        _ = or_cancelled().notified() => return Err("openrouter:denied".into()),
    };
    drop(p.listener);

    let endpoint = keys_endpoint.unwrap_or(OR_KEYS);
    let payload = serde_json::json!({
        "code": code,
        "code_verifier": p.verifier,
        "code_challenge_method": "S256"
    })
    .to_string();
    let res = client()?
        .post(endpoint)
        .timeout(Duration::from_secs(30))
        .header("content-type", "application/json")
        .body(payload)
        .send()
        .await
        .map_err(|e| format!("openrouter:network:{e}"))?;
    let status = res.status().as_u16();
    let body = res.text().await.unwrap_or_default();
    if status != 200 {
        return Err(format!("openrouter:http:{status}"));
    }
    let j: serde_json::Value = serde_json::from_str(&body).map_err(|e| format!("openrouter:parse:{e}"))?;
    let key = j["key"].as_str().unwrap_or("").trim();
    if key.is_empty() {
        return Err("openrouter:nokey".into());
    }
    Ok(key.to_string())
}

pub async fn or_cancel() {
    or_pending().lock().await.take();
    or_cancelled().notify_waiters();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_sign_in_names_the_app_and_asks_for_plan_use() {
        let u = reqwest::Url::parse(&authorize_url(None, "urn:uuid:x", "http://127.0.0.1:1455/auth/callback", "v", "s", "n")).unwrap();
        let q: std::collections::HashMap<_, _> = u.query_pairs().into_owned().collect();
        assert_eq!(q["client_id"], "dynamic_agent_client");
        assert_eq!(q["agent_name_hint"], "Vicaria");
        assert_eq!(q["redirect_uri"], "http://127.0.0.1:1455/auth/callback");
        assert!(q["scope"].split(' ').any(|x| x == "chatgpt.tokens.use.direct"));
        assert_eq!(q["resource"], "https://api.openai.com/v1");
        assert_eq!(q["code_challenge"], challenge("v"));
        assert_eq!(q["code_challenge_method"], "S256");
        assert_eq!(q["ext_agent_host_id"], "urn:uuid:x");
        // later sign-ins reuse the issued client and do not register a new one
        let again = authorize_url(Some("oaiapp_1"), "urn:uuid:x", "http://127.0.0.1:1455/auth/callback", "v", "s", "n");
        assert!(again.contains("client_id=oaiapp_1") && !again.contains("agent_name_hint"));
    }

    #[test]
    fn pkce_challenge_matches_rfc_7636() {
        // the example verifier and challenge of RFC 7636, appendix B
        assert_eq!(challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn host_ids_are_version_4_uuids() {
        let h = new_host_id();
        assert!(h.starts_with("urn:uuid:") && h.len() == 45 && h.as_bytes()[23] == b'4', "{h}");
        assert_ne!(h, new_host_id());
    }

    #[test]
    fn the_callback_gives_the_code_or_why_not() {
        let cb = parse_callback("GET /auth/callback?code=abc&state=st&client_id=oaiapp_9 HTTP/1.1").unwrap().unwrap();
        assert_eq!(cb, Callback { code: "abc".into(), state: "st".into(), client_id: Some("oaiapp_9".into()) });
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1").unwrap(), None);
        assert_eq!(parse_callback("GET /auth/callback?error=access_denied&state=st HTTP/1.1").unwrap_err(), "chatgpt:denied");
        assert!(parse_callback("GET /auth/callback?state=st HTTP/1.1").is_err());
    }

    #[test]
    fn an_id_token_for_another_client_or_sign_in_is_refused() {
        let c = serde_json::json!({ "iss": "https://auth.openai.com", "aud": ["oaiapp_1"], "nonce": "n", "exp": 2000 });
        assert!(check_id_token(&c, "oaiapp_1", "n", 1000).is_ok());
        assert!(check_id_token(&c, "oaiapp_2", "n", 1000).is_err());
        assert!(check_id_token(&c, "oaiapp_1", "other", 1000).is_err());
        assert!(check_id_token(&c, "oaiapp_1", "n", 5000).is_err());
        let c = serde_json::json!({ "iss": "https://evil.example", "aud": "oaiapp_1", "nonce": "n", "exp": 2000 });
        assert!(check_id_token(&c, "oaiapp_1", "n", 1000).is_err());
    }

    #[test]
    fn the_answer_streams_and_plan_errors_have_names() {
        assert_eq!(event_of(r#"{"type":"response.output_text.delta","delta":"Hi"}"#), Event::Text("Hi".into()));
        assert_eq!(event_of(r#"{"type":"response.completed","response":{}}"#), Event::Done);
        assert_eq!(event_of(r#"{"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#), Event::Fail("chatgpt:limit".into()));
        assert_eq!(event_of(r#"{"type":"response.created"}"#), Event::Other);
        assert_eq!(error_of(403, &serde_json::json!({"error":{"code":"subscription_sharing_user_not_eligible"}})), "chatgpt:eligible");
        assert_eq!(error_of(401, &serde_json::json!({"detail":"no"})), "chatgpt:signin");
        assert_eq!(error_of(400, &serde_json::json!({"error":{"code":"x","message":"Bad model"}})), "chatgpt:http:400:Bad model");
    }

    #[test]
    fn requests_follow_the_plan_rules() {
        let b = request_body("m", "be brief", &serde_json::json!([{"role":"user","content":[{"type":"input_text","text":"hi"}]}]), true);
        assert_eq!(b["store"], false);
        assert_eq!(b["stream"], true);
        assert!(b["input"].is_array() && b.get("max_output_tokens").is_none() && b.get("temperature").is_none());
        assert_eq!(b["text"]["format"]["type"], "json_object");
    }

    #[test]
    fn only_listed_models_are_offered() {
        let j = serde_json::json!({"models":[{"slug":"gpt-a","display_name":"GPT A","visibility":"list"},{"slug":"gpt-hidden","visibility":"hide"},{"slug":"gpt-a","visibility":"list"}]});
        assert_eq!(parse_models(&j), vec![Model { id: "gpt-a".into(), name: "GPT A".into(), is_default: false }]);
        let j = serde_json::json!({"data":[{"id":"gpt-b"}]});
        assert_eq!(parse_models(&j)[0].id, "gpt-b");
    }

    // ---- the whole sign-in against a stand-in for OpenAI ----
    use std::sync::{Arc, Mutex as SMutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    #[derive(Default)]
    struct Fake { challenge: String, nonce: String, access: String, refresh: String, revoked: bool, asked_with: Vec<String> }

    async fn read_req(sock: &mut tokio::net::TcpStream) -> (String, String, std::collections::HashMap<String, String>, String) {
        let mut buf = Vec::new();
        let mut b = [0u8; 4096];
        loop {
            let n = sock.read(&mut b).await.unwrap();
            if n == 0 { break; }
            buf.extend_from_slice(&b[..n]);
            if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let head = String::from_utf8_lossy(&buf[..i]).to_string();
                let len: usize = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap())).unwrap_or(0);
                while buf.len() < i + 4 + len { let n = sock.read(&mut b).await.unwrap(); buf.extend_from_slice(&b[..n]); }
                let body = String::from_utf8_lossy(&buf[i + 4..i + 4 + len]).to_string();
                let mut lines = head.lines();
                let first = lines.next().unwrap().to_string();
                let headers = lines.filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim().to_lowercase(), v.trim().to_string())).collect();
                let mut parts = first.split_whitespace();
                return (parts.next().unwrap().to_string(), parts.next().unwrap().to_string(), headers, body);
            }
        }
        unreachable!()
    }
    fn form(body: &str) -> std::collections::HashMap<String, String> {
        reqwest::Url::parse(&format!("http://x/?{body}")).unwrap().query_pairs().into_owned().collect()
    }
    fn jwt(claims: serde_json::Value) -> String {
        format!("{}.{}.sig", b64url(br#"{"alg":"RS256"}"#), b64url(claims.to_string().as_bytes()))
    }
    async fn serve(fake: Arc<SMutex<Fake>>) -> String {
        let l = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let base = format!("http://127.0.0.1:{}", l.local_addr().unwrap().port());
        tokio::spawn(async move {
            loop {
                let (mut sock, _) = l.accept().await.unwrap();
                let fake = fake.clone();
                tokio::spawn(async move {
                    let (method, path, headers, body) = read_req(&mut sock).await;
                    let (status, ctype, out) = {
                        let mut f = fake.lock().unwrap();
                        let bearer = headers.get("authorization").cloned().unwrap_or_default();
                        match (method.as_str(), path.as_str()) {
                            ("POST", "/token") => {
                                let q = form(&body);
                                if q["client_id"] != "oaiapp_test" || q["resource"] != RESOURCE {
                                    (400, "application/json", r#"{"error":"invalid_client"}"#.to_string())
                                } else if q["grant_type"] == "authorization_code" && q["code"] == "c0de" && challenge(&q["code_verifier"]) == f.challenge {
                                    f.access = "a1".into(); f.refresh = "r1".into();
                                    let id = jwt(serde_json::json!({ "iss": ISSUER, "aud": ["oaiapp_test"], "nonce": f.nonce, "exp": now() + 3600, "name": "Reader", "email": "reader@example.org" }));
                                    (200, "application/json", serde_json::json!({ "access_token": "a1", "refresh_token": "r1", "id_token": id, "expires_in": 3600, "scope": "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct" }).to_string())
                                } else if q["grant_type"] == "refresh_token" && q["refresh_token"] == f.refresh {
                                    let n = f.refresh[1..].parse::<u32>().unwrap() + 1;
                                    f.access = format!("a{n}"); f.refresh = format!("r{n}");
                                    (200, "application/json", serde_json::json!({ "access_token": f.access, "refresh_token": f.refresh, "expires_in": 3600 }).to_string())
                                } else if q["grant_type"] == "refresh_token" {
                                    (400, "application/json", r#"{"error":"refresh_token_reused"}"#.to_string())
                                } else {
                                    (400, "application/json", r#"{"error":"invalid_grant"}"#.to_string())
                                }
                            }
                            ("POST", "/revoke") => { f.revoked = form(&body)["token"] == f.refresh; (200, "text/plain", String::new()) }
                            _ if bearer != format!("Bearer {}", f.access) => (401, "application/json", r#"{"detail":"no"}"#.to_string()),
                            ("GET", "/api/models") => (200, "application/json", r#"{"models":[{"slug":"gpt-test","display_name":"GPT Test","visibility":"list"}]}"#.to_string()),
                            ("POST", "/api/responses") => {
                                let j: serde_json::Value = serde_json::from_str(&body).unwrap();
                                let a = f.access.clone(); f.asked_with.push(a);
                                assert_eq!((j["store"].as_bool(), j["stream"].as_bool(), j["instructions"].as_str()), (Some(false), Some(true), Some("be brief")));
                                (200, "text/event-stream", "event: response.created\ndata: {\"type\":\"response.created\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Hel\"}\n\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"lo\"}\n\ndata: {\"type\":\"response.completed\",\"response\":{}}\n\n".to_string())
                            }
                            _ => (404, "text/plain", String::new()),
                        }
                    };
                    let head = format!("HTTP/1.1 {status} X\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", out.len());
                    let _ = sock.write_all(head.as_bytes()).await;
                    let _ = sock.write_all(out.as_bytes()).await;
                    let _ = sock.shutdown().await;
                });
            }
        });
        base
    }
    // the reader's browser, coming back to the app
    async fn browser(url: &str) -> String {
        let u = reqwest::Url::parse(url).unwrap();
        let mut sock = tokio::net::TcpStream::connect((u.host_str().unwrap(), u.port().unwrap())).await.unwrap();
        let target = format!("{}?{}", u.path(), u.query().unwrap_or(""));
        sock.write_all(format!("GET {target} HTTP/1.1\r\nhost: 127.0.0.1\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        sock.read_to_string(&mut out).await.unwrap();
        out
    }

    #[tokio::test]
    async fn a_reader_signs_in_asks_and_signs_out() {
        let fake = Arc::new(SMutex::new(Fake::default()));
        let base = serve(fake.clone()).await;
        let dir = std::env::temp_dir().join(format!("vic-siwc-{}", b64url(&random(6))));
        let c = Ctx { dir: dir.clone(), token: format!("{base}/token"), revoke: format!("{base}/revoke"), api: format!("{base}/api") };

        // first sign-in: a new client is asked for in the app's name
        let url = reqwest::Url::parse(&begin(&c).await.unwrap()).unwrap();
        let q: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!((q["client_id"].as_str(), q["agent_name_hint"].as_str()), ("dynamic_agent_client", "Vicaria"));
        { let mut f = fake.lock().unwrap(); f.challenge = q["code_challenge"].clone(); f.nonce = q["nonce"].clone(); }
        let waiting = tokio::spawn({ let c = c.clone(); async move { finish(&c).await } });
        // a forged return (another state) is refused and the app keeps waiting for the real one
        let forged = browser(&format!("{}?code=c0de&state=forged&client_id=oaiapp_test", q["redirect_uri"])).await;
        assert!(forged.starts_with("HTTP/1.1 400"), "{forged}");
        let page = browser(&format!("{}?code=c0de&state={}&client_id=oaiapp_test", q["redirect_uri"], q["state"])).await;
        assert!(page.contains("ChatGPT is connected"), "{page}");
        let st = waiting.await.unwrap().unwrap();
        assert_eq!((st.signed_in, st.name.as_deref()), (true, Some("Reader")));
        assert_eq!(status(&c).await, st);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(dir.join("chatgpt.json")).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // the plan's models, and an answer that streams
        assert_eq!(models(&c).await.unwrap(), vec![Model { id: "gpt-test".into(), name: "GPT Test".into(), is_default: false }]);
        let mut seen = vec![];
        let input = serde_json::json!([{ "role": "user", "content": [{ "type": "input_text", "text": "hi" }] }]);
        assert_eq!(ask(&c, "q1", "gpt-test", "be brief", &input, false, |d| seen.push(d.to_string())).await.unwrap(), "Hello");
        assert_eq!(seen, vec!["Hel", "lo"]);

        // an hour later the token is renewed, and the refresh token with it
        let mut s = load(&c); s.expires_at = 0; save(&c, &s).unwrap();
        ask(&c, "q2", "gpt-test", "be brief", &input, false, |_| {}).await.unwrap();
        assert_eq!(fake.lock().unwrap().asked_with, vec!["a1", "a2"]);
        assert_eq!(load(&c).refresh.as_deref(), Some("r2"));

        // a spent refresh token means signing in again, not an endless error
        let mut s = load(&c); s.expires_at = 0; s.refresh = Some("r1".into()); save(&c, &s).unwrap();
        assert_eq!(ask(&c, "q3", "gpt-test", "x", &input, false, |_| {}).await.unwrap_err(), "chatgpt:signin");
        assert!(!status(&c).await.signed_in);

        // signing in again reuses the client OpenAI issued; Cancel in the app stops the wait
        let again = begin(&c).await.unwrap();
        assert!(again.contains("client_id=oaiapp_test") && !again.contains("agent_name_hint"));
        let waiting = tokio::spawn({ let c = c.clone(); async move { finish(&c).await } });
        tokio::time::sleep(Duration::from_millis(50)).await;
        cancel().await;
        assert_eq!(waiting.await.unwrap().unwrap_err(), "chatgpt:denied");

        // signing out withdraws the refresh token at OpenAI and forgets the tokens here
        let mut s = load(&c); s.refresh = Some(fake.lock().unwrap().refresh.clone()); save(&c, &s).unwrap();
        sign_out(&c).await.unwrap();
        assert!(fake.lock().unwrap().revoked);
        let s = load(&c);
        assert!(s.access.is_none() && s.refresh.is_none() && s.client_id.as_deref() == Some("oaiapp_test") && !s.host_id.is_empty());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn openrouter_browser_sign_in_exchanges_pkce_code_and_rejects_wrong_path() {
        let keys_listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let keys_port = keys_listener.local_addr().unwrap().port();
        let keys_url = format!("http://127.0.0.1:{keys_port}/api/v1/auth/keys");
        let auth_url = reqwest::Url::parse(&or_begin().await.unwrap()).unwrap();
        let q: std::collections::HashMap<_, _> = auth_url.query_pairs().into_owned().collect();
        let expected_challenge = q["code_challenge"].clone();
        let cb_url = q["callback_url"].clone();
        assert_eq!(q["code_challenge_method"], "S256");

        tokio::spawn(async move {
            let (mut sock, _) = keys_listener.accept().await.unwrap();
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await.unwrap();
            let req = String::from_utf8_lossy(&buf[..n]);
            let body = req.split("\r\n\r\n").nth(1).unwrap_or("");
            let j: serde_json::Value = serde_json::from_str(body).unwrap();
            let ok = j["code"] == "or_test_code"
                && j["code_challenge_method"] == "S256"
                && challenge(j["code_verifier"].as_str().unwrap_or("")) == expected_challenge;
            let (status, out) = if ok {
                (200, r#"{"key":"sk-or-v1-fake-test-key"}"#)
            } else {
                (400, r#"{"error":"bad_verifier"}"#)
            };
            let head = format!("HTTP/1.1 {status} X\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n", out.len());
            let _ = sock.write_all(head.as_bytes()).await;
            let _ = sock.write_all(out.as_bytes()).await;
            let _ = sock.shutdown().await;
        });

        let waiting = tokio::spawn({
            let keys_url = keys_url.clone();
            async move { or_finish(Some(&keys_url)).await }
        });
        // Wrong callback path is rejected and listener stays alive for the real callback
        let cb_parsed = reqwest::Url::parse(&cb_url).unwrap();
        let bad = browser(&format!("http://127.0.0.1:{}/openrouter/callback/wrong?code=evil", cb_parsed.port().unwrap())).await;
        assert!(bad.starts_with("HTTP/1.1 400"), "{bad}");
        let page = browser(&format!("{cb_url}?code=or_test_code")).await;
        assert!(page.contains("OpenRouter is connected"), "{page}");
        let key = waiting.await.unwrap().unwrap();
        assert_eq!(key, "sk-or-v1-fake-test-key");

        // External launcher rejects non-https URLs
        assert!(open_external("javascript:alert(1)").is_err());
        assert!(open_external("http://example.com").is_err());
    }
}
