// Model files fetched from Hugging Face at a pinned revision into app_data_dir()/models/<name>/: each file lands as
// <file>.part, resumes with a Range request after a pause, a dropped connection or a killed app, and is renamed only
// when its size is exact. Progress goes to the web view as one event per model, at most five times a second.

use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncWriteExt;

#[derive(Serialize, Clone)]
pub struct Progress {
    pub status: String, // "idle" | "downloading" | "paused" | "done" | "error"
    pub got: u64,
    pub total: u64,
    pub error: Option<String>,
}

pub struct Model {
    pub dir_name: &'static str,
    pub base: &'static str,
    // (path at the base, local name, exact size)
    pub files: &'static [(&'static str, &'static str, u64)],
    pub event: &'static str,
    pub active: &'static AtomicBool,
    pub cancel: &'static AtomicBool,
}

impl Model {
    pub fn dir(&self, app: &AppHandle) -> Result<PathBuf, String> {
        Ok(app.path().app_data_dir().map_err(|e| format!("app_data_dir: {e}"))?.join("models").join(self.dir_name))
    }

    pub fn total(&self) -> u64 {
        self.files.iter().map(|f| f.2).sum()
    }

    fn got(&self, dir: &Path) -> (u64, bool) {
        let mut got = 0;
        let mut done = true;
        for (_, local, size) in self.files {
            if std::fs::metadata(dir.join(local)).map(|m| m.len() == *size).unwrap_or(false) {
                got += size;
                continue;
            }
            done = false;
            if let Ok(m) = std::fs::metadata(dir.join(format!("{local}.part"))) {
                got += m.len().min(*size);
            }
        }
        (got, done)
    }

    pub fn status(&self, app: &AppHandle) -> Result<Progress, String> {
        let (got, done) = self.got(&self.dir(app)?);
        let status = if done {
            "done"
        } else if self.active.load(Ordering::SeqCst) {
            "downloading"
        } else if got > 0 {
            "paused"
        } else {
            "idle"
        };
        Ok(Progress { status: status.into(), got, total: self.total(), error: None })
    }

    pub fn pause(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    pub fn remove(&self, app: &AppHandle) -> Result<(), String> {
        self.cancel.store(true, Ordering::SeqCst);
        let dir = self.dir(app)?;
        if dir.exists() {
            std::fs::remove_dir_all(&dir).map_err(|e| format!("remove models: {e}"))?;
        }
        let _ = app.emit(self.event, Progress { status: "idle".into(), got: 0, total: self.total(), error: None });
        Ok(())
    }

    pub async fn download(&self, app: &AppHandle) -> Result<Progress, String> {
        let dir = self.dir(app)?;
        let total = self.total();
        let (got0, done0) = self.got(&dir);
        if done0 {
            let p = Progress { status: "done".into(), got: total, total, error: None };
            let _ = app.emit(self.event, p.clone());
            return Ok(p);
        }
        if self.active.swap(true, Ordering::SeqCst) {
            return Ok(Progress { status: "downloading".into(), got: got0, total, error: None });
        }
        self.cancel.store(false, Ordering::SeqCst);
        let res = self.fetch_all(app, &dir).await;
        self.active.store(false, Ordering::SeqCst);
        let (got, _) = self.got(&dir);
        match res {
            Ok(()) => {
                let p = Progress { status: "done".into(), got: total, total, error: None };
                let _ = app.emit(self.event, p.clone());
                Ok(p)
            }
            Err(err) => {
                let paused = self.cancel.load(Ordering::SeqCst);
                let p = Progress {
                    status: if paused { "paused" } else { "error" }.into(),
                    got,
                    total,
                    error: if paused { None } else { Some(err.clone()) },
                };
                let _ = app.emit(self.event, p.clone());
                if paused { Ok(p) } else { Err(err) }
            }
        }
    }

    async fn fetch_all(&self, app: &AppHandle, dir: &Path) -> Result<(), String> {
        tokio::fs::create_dir_all(dir).await.map_err(|e| format!("mkdir: {e}"))?;
        let client = reqwest::Client::builder()
            .user_agent("Vicaria/1.0")
            .connect_timeout(std::time::Duration::from_secs(15))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        let total = self.total();
        let mut last_emit = std::time::Instant::now() - std::time::Duration::from_secs(1);
        for (remote, local, expected) in self.files {
            let final_path = dir.join(local);
            if tokio::fs::metadata(&final_path).await.map(|m| m.len() == *expected).unwrap_or(false) {
                continue;
            }
            let part_path = dir.join(format!("{local}.part"));
            let before: u64 = self.files.iter().take_while(|f| f.1 != *local).map(|f| f.2).sum();
            let cancel = || self.cancel.load(Ordering::SeqCst);
            fetch_resumable(&client, &format!("{}/{remote}", self.base), &part_path, Some(*expected), &cancel, |have, _, waiting| {
                if waiting.is_some() || last_emit.elapsed().as_millis() >= 200 {
                    last_emit = std::time::Instant::now();
                    let got = (before + have).min(total);
                    let _ = app.emit(self.event, Progress { status: "downloading".into(), got, total, error: waiting.map(|w| w.to_string()) });
                }
            })
            .await
            .map_err(|e| format!("{local}: {e}"))?;
            tokio::fs::rename(&part_path, &final_path).await.map_err(|e| format!("rename {local}: {e}"))?;
        }
        Ok(())
    }
}

// One file into `part`, resuming with a Range request from what is already there. A dropped connection, a stall of
// 30 s, a server error or a body that ends early is waited out and resumed (1 s, doubling to 30 s, for as long as
// the app runs and `cancel` says go on); what is on disk is never thrown away for it. Only a refusal (a 4xx other
// than 408 and 429) or a file larger than `expected` ends it. `progress` gets the bytes held, the size when known,
// and the reason it is waiting while it waits.
pub async fn fetch_resumable(
    client: &reqwest::Client,
    url: &str,
    part: &Path,
    expected: Option<u64>,
    cancel: &(dyn Fn() -> bool + Sync),
    mut progress: impl FnMut(u64, u64, Option<&str>) + Send,
) -> Result<u64, String> {
    use std::time::Duration;
    const STALL: Duration = Duration::from_secs(30);
    let mut have = tokio::fs::metadata(part).await.map(|m| m.len()).unwrap_or(0);
    if expected.is_some_and(|e| have > e) {
        let _ = tokio::fs::remove_file(part).await;
        have = 0;
    }
    let mut total = expected.unwrap_or(0);
    let mut backoff = Duration::from_secs(1);
    loop {
        if cancel() {
            return Err("paused".into());
        }
        if expected.is_some_and(|e| have == e) {
            return Ok(have);
        }
        let mut req = client.get(url);
        if have > 0 {
            req = req.header("Range", format!("bytes={have}-"));
        }
        let why: String = match req.send().await {
            Err(e) => format!("connection: {e}"),
            Ok(resp) => {
                let status = resp.status();
                let code = status.as_u16();
                if code == 416 && have > 0 {
                    // nothing left past what we hold: the file is whole, or ours is not a prefix of it
                    if expected.is_none_or(|e| have == e) {
                        return Ok(have);
                    }
                    let _ = tokio::fs::remove_file(part).await;
                    have = 0;
                    continue;
                }
                if status.is_server_error() || code == 408 || code == 429 {
                    format!("HTTP {code}")
                } else if !status.is_success() {
                    return Err(format!("HTTP {code}"));
                } else {
                    // a server that ignores Range sends the whole file again: start it over
                    let append = code == 206 && have > 0;
                    if !append {
                        have = 0;
                    }
                    total = expected.or(resp.content_length().map(|n| n + have)).unwrap_or(0);
                    let file = if append {
                        tokio::fs::OpenOptions::new().append(true).open(part).await
                    } else {
                        tokio::fs::File::create(part).await
                    };
                    let mut file = file.map_err(|e| format!("open: {e}"))?;
                    let mut stream = resp.bytes_stream();
                    let mut why = String::new();
                    loop {
                        if cancel() {
                            let _ = file.flush().await;
                            return Err("paused".into());
                        }
                        match tokio::time::timeout(STALL, stream.next()).await {
                            Err(_) => { why = "stalled".into(); break; }
                            Ok(None) => break,
                            Ok(Some(Err(e))) => { why = format!("read: {e}"); break; }
                            Ok(Some(Ok(bytes))) => {
                                file.write_all(&bytes).await.map_err(|e| format!("write: {e}"))?;
                                have += bytes.len() as u64;
                                backoff = Duration::from_secs(1);
                                progress(have, total, None);
                            }
                        }
                    }
                    file.flush().await.map_err(|e| format!("flush: {e}"))?;
                    drop(file);
                    if why.is_empty() {
                        match expected {
                            Some(e) if have == e => return Ok(have),
                            Some(e) if have > e => {
                                let _ = tokio::fs::remove_file(part).await;
                                return Err(format!("larger than expected: got {have}, want {e}"));
                            }
                            None if total == 0 || have >= total => return Ok(have),
                            _ => why = "ended early".into(),
                        }
                    }
                    why
                }
            }
        };
        progress(have, total, Some(&why));
        let until = tokio::time::Instant::now() + backoff;
        while tokio::time::Instant::now() < until {
            if cancel() {
                return Err("paused".into());
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        backoff = (backoff * 2).min(Duration::from_secs(30));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;
    use std::sync::Arc;
    use tokio::io::AsyncReadExt;

    // A server for `body` that honours Range (or not) and cuts the first `drops` replies after 100 KB.
    async fn serve(body: Arc<Vec<u8>>, ranges: bool, drops: usize) -> (String, Arc<AtomicUsize>) {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/f", l.local_addr().unwrap());
        let n = Arc::new(AtomicUsize::new(0));
        let n2 = n.clone();
        tokio::spawn(async move {
            loop {
                let (mut s, _) = l.accept().await.unwrap();
                let (body, n) = (body.clone(), n2.clone());
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 4096];
                    let k = s.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..k]).to_lowercase();
                    let from = req.split("range: bytes=").nth(1).and_then(|r| r.split('-').next()).and_then(|v| v.trim().parse::<usize>().ok()).filter(|_| ranges).unwrap_or(0);
                    let head = if from > 0 {
                        format!("HTTP/1.1 206 Partial Content\r\ncontent-length: {}\r\ncontent-range: bytes {}-{}/{}\r\n\r\n", body.len() - from, from, body.len() - 1, body.len())
                    } else {
                        format!("HTTP/1.1 200 OK\r\ncontent-length: {}\r\n\r\n", body.len())
                    };
                    s.write_all(head.as_bytes()).await.unwrap();
                    let rest = &body[from..];
                    if n.fetch_add(1, Ordering::SeqCst) < drops {
                        let _ = s.write_all(&rest[..rest.len().min(100_000)]).await;
                        return; // the connection drops mid-body
                    }
                    let _ = s.write_all(rest).await;
                });
            }
        });
        (url, n)
    }

    async fn run(ranges: bool, drops: usize, expected: Option<u64>) -> (Vec<u8>, Vec<u8>, usize, usize) {
        let body: Arc<Vec<u8>> = Arc::new((0..1_000_000u32).map(|i| (i * 7 % 251) as u8).collect());
        let (url, hits) = serve(body.clone(), ranges, drops).await;
        let dir = std::env::temp_dir().join(format!("vic-dl-{}-{ranges}-{drops}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let part = dir.join("f.part");
        let mut waits = 0;
        let got = fetch_resumable(&reqwest::Client::new(), &url, &part, expected, &|| false, |_, _, w| { if w.is_some() { waits += 1; } }).await.unwrap();
        assert_eq!(got as usize, body.len());
        let on_disk = std::fs::read(&part).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        (on_disk, body.to_vec(), waits, hits.load(Ordering::SeqCst))
    }

    #[tokio::test]
    async fn resumes_after_dropped_connections() {
        let (disk, body, waits, hits) = run(true, 2, Some(1_000_000)).await;
        assert!(disk == body, "bytes differ");
        assert_eq!((waits, hits), (2, 3));
    }

    #[tokio::test]
    async fn starts_over_when_the_server_ignores_range() {
        let (disk, body, waits, hits) = run(false, 1, None).await;
        assert!(disk == body, "bytes differ");
        assert_eq!((waits, hits), (1, 2));
    }
}
