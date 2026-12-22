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
            if self.cancel.load(Ordering::SeqCst) {
                return Err("paused".into());
            }
            let final_path = dir.join(local);
            if tokio::fs::metadata(&final_path).await.map(|m| m.len() == *expected).unwrap_or(false) {
                continue;
            }
            let part_path = dir.join(format!("{local}.part"));
            let mut have = tokio::fs::metadata(&part_path).await.map(|m| m.len()).unwrap_or(0);
            if have > *expected {
                let _ = tokio::fs::remove_file(&part_path).await;
                have = 0;
            }
            if have < *expected {
                let mut req = client.get(format!("{}/{remote}", self.base));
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
                    tokio::fs::OpenOptions::new().append(true).open(&part_path).await
                } else {
                    have = 0;
                    tokio::fs::File::create(&part_path).await
                }
                .map_err(|e| format!("open {local}: {e}"))?;
                let mut stream = resp.bytes_stream();
                while let Some(chunk) = stream.next().await {
                    if self.cancel.load(Ordering::SeqCst) {
                        let _ = file.flush().await;
                        return Err("paused".into());
                    }
                    let bytes = chunk.map_err(|e| format!("read {local}: {e}"))?;
                    file.write_all(&bytes).await.map_err(|e| format!("write {local}: {e}"))?;
                    have += bytes.len() as u64;
                    if last_emit.elapsed().as_millis() >= 200 {
                        last_emit = std::time::Instant::now();
                        let (got, _) = self.got(dir);
                        let _ = app.emit(self.event, Progress { status: "downloading".into(), got, total, error: None });
                    }
                }
                file.flush().await.map_err(|e| format!("flush {local}: {e}"))?;
            }
            if have != *expected {
                let _ = tokio::fs::remove_file(&part_path).await;
                return Err(format!("size mismatch for {local}: got {have}, want {expected}"));
            }
            tokio::fs::rename(&part_path, &final_path).await.map_err(|e| format!("rename {local}: {e}"))?;
        }
        Ok(())
    }
}
