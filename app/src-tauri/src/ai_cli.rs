// Plug-and-play desktop AI bridge: auto-detects official user-installed CLIs (claude, codex, gemini)
// and local Ollama so desktop readers can use subscriptions or local models they are already signed
// into without copying API keys. Runs only on desktop builds; never accesses browser cookies or
// private credentials of other apps.

use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize)]
pub struct DetectedTool {
    pub id: String,
    pub name: String,
    pub detail: String,
    pub model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ChunkEvent {
    req_id: String,
    delta: String,
}

fn search_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(p) = std::env::var("PATH") {
        dirs.extend(std::env::split_paths(&p));
    }
    if let Ok(home) = std::env::var("HOME") {
        let h = PathBuf::from(&home);
        for rel in [".local/bin", ".cargo/bin", ".npm-global/bin", "bin"] {
            dirs.push(h.join(rel));
        }
        // Include newest nvm node bin if present (common on macOS/Linux)
        if let Ok(rd) = std::fs::read_dir(h.join(".nvm/versions/node")) {
            let mut vers: Vec<PathBuf> = rd.flatten().map(|e| e.path().join("bin")).collect();
            vers.sort();
            vers.reverse();
            dirs.extend(vers);
        }
    }
    for sys in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
        dirs.push(PathBuf::from(sys));
    }
    dirs
}

fn find_bin(name: &str) -> Option<PathBuf> {
    for dir in search_dirs() {
        let cand = dir.join(name);
        if cand.is_file() {
            return Some(cand);
        }
    }
    None
}

async fn detect_ollama() -> Option<DetectedTool> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(650))
        .build()
        .ok()?;
    let resp = client.get("http://127.0.0.1:11434/api/tags").send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let raw = resp.text().await.ok()?;
    let val: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let model = val
        .get("models")
        .and_then(|m| m.as_array())
        .and_then(|arr| arr.first())
        .and_then(|m| m.get("name"))
        .and_then(|n| n.as_str())
        .map(|s| s.to_string())?;
    Some(DetectedTool {
        id: "local-ollama".into(),
        name: "Ollama".into(),
        detail: format!("Local model ({model})"),
        model: Some(model),
    })
}

pub async fn detect() -> Vec<DetectedTool> {
    let mut out = Vec::new();
    if find_bin("claude").is_some() {
        out.push(DetectedTool {
            id: "local-claude".into(),
            name: "Claude (signed in)".into(),
            detail: "Uses your local Claude CLI subscription".into(),
            model: None,
        });
    }
    if find_bin("codex").is_some() {
        out.push(DetectedTool {
            id: "local-codex".into(),
            name: "ChatGPT / Codex (signed in)".into(),
            detail: "Uses your local Codex CLI subscription".into(),
            model: None,
        });
    }
    if find_bin("gemini").is_some() {
        out.push(DetectedTool {
            id: "local-gemini".into(),
            name: "Google Gemini (signed in)".into(),
            detail: "Uses your local Gemini CLI account".into(),
            model: None,
        });
    }
    if let Some(ol) = detect_ollama().await {
        out.push(ol);
    }
    out
}

async fn ask_ollama(
    app: &AppHandle,
    req_id: &str,
    model: &str,
    system: &str,
    prompt: &str,
) -> Result<String, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| format!("ollama client: {e}"))?;
    let body = serde_json::json!({
        "model": model,
        "stream": true,
        "messages": [
            { "role": "system", "content": system },
            { "role": "user", "content": prompt }
        ]
    });
    let resp = client
        .post("http://127.0.0.1:11434/api/chat")
        .header("content-type", "application/json")
        .body(body.to_string())
        .send()
        .await
        .map_err(|e| format!("Could not reach Ollama: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("Ollama returned HTTP {}", resp.status().as_u16()));
    }
    let mut full = String::new();
    let mut buf = String::new();
    let mut stream = resp.bytes_stream();
    while let Some(item) = stream.next().await {
        let chunk = item.map_err(|e| format!("ollama stream: {e}"))?;
        buf.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].trim().to_string();
            buf.drain(..=nl);
            if line.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                if let Some(delta) = v.pointer("/message/content").and_then(|s| s.as_str()) {
                    if !delta.is_empty() {
                        full.push_str(delta);
                        let _ = app.emit(
                            "native-ai-chunk",
                            ChunkEvent {
                                req_id: req_id.to_string(),
                                delta: delta.to_string(),
                            },
                        );
                    }
                }
            }
        }
    }
    Ok(full)
}

fn path_env_with_bin(bin: &Path) -> String {
    let mut paths: Vec<PathBuf> = Vec::new();
    if let Some(p) = bin.parent() {
        paths.push(p.to_path_buf());
    }
    paths.extend(search_dirs());
    std::env::join_paths(paths)
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

pub async fn ask(
    app: AppHandle,
    tool: String,
    req_id: String,
    system: String,
    prompt: String,
    model: Option<String>,
) -> Result<String, String> {
    if tool == "local-ollama" {
        let m = match model.filter(|s| !s.trim().is_empty()) {
            Some(m) => m,
            None => detect_ollama()
                .await
                .and_then(|t| t.model)
                .ok_or_else(|| "Ollama is not running or has no models installed.".to_string())?,
        };
        return ask_ollama(&app, &req_id, &m, &system, &prompt).await;
    }

    let (bin_name, args): (&str, Vec<&str>) = match tool.as_str() {
        "local-claude" => ("claude", vec!["-p", "--output-format", "text"]),
        "local-codex" => ("codex", vec!["exec", "--skip-git-repo-check", "-"]),
        "local-gemini" => ("gemini", vec![]),
        _ => return Err(format!("Unknown local AI tool: {tool}")),
    };

    let bin = find_bin(bin_name).ok_or_else(|| format!("{bin_name} CLI was not found on this device."))?;
    let combined = if system.trim().is_empty() {
        prompt
    } else {
        format!("{system}\n\n---\n\n{prompt}")
    };

    let mut cmd = Command::new(&bin);
    cmd.args(&args)
        .env("PATH", path_env_with_bin(&bin))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let mut child = cmd.spawn().map_err(|e| format!("Failed to start {bin_name}: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(combined.as_bytes()).await;
        let _ = stdin.shutdown().await;
    }

    let stdout = child.stdout.take().ok_or_else(|| "No stdout from CLI".to_string())?;
    let stderr = child.stderr.take();
    let stderr_task = tokio::spawn(async move {
        let mut s = String::new();
        if let Some(err) = stderr {
            let mut r = BufReader::new(err).lines();
            while let Ok(Some(l)) = r.next_line().await {
                if !s.is_empty() {
                    s.push(' ');
                }
                s.push_str(l.trim());
                if s.len() > 240 {
                    break;
                }
            }
        }
        s
    });
    let mut reader = BufReader::new(stdout).lines();
    let mut full = String::new();
    let read_fut = async {
        while let Ok(Some(line)) = reader.next_line().await {
            let delta = if full.is_empty() {
                line
            } else {
                format!("\n{line}")
            };
            full.push_str(&delta);
            let _ = app.emit(
                "native-ai-chunk",
                ChunkEvent {
                    req_id: req_id.clone(),
                    delta,
                },
            );
        }
        let status = child.wait().await.map_err(|e| format!("wait: {e}"))?;
        let err_msg = stderr_task.await.unwrap_or_default();
        if !status.success() && full.trim().is_empty() {
            if !err_msg.is_empty() {
                return Err(format!("{bin_name}: {err_msg}"));
            }
            return Err(format!("{bin_name} exited with status {status}. Make sure you are signed in."));
        }
        Ok(full)
    };

    tokio::time::timeout(Duration::from_secs(120), read_fut)
        .await
        .map_err(|_| format!("{bin_name} timed out."))?
}
