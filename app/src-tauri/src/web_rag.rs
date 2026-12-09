// Fast, ad-free, zero-key live web grounding in Rust for Wiser lessons and Ask.
// Queries Wikipedia and DuckDuckGo Instant Answer APIs over HTTPS with a strict 2.5 s timeout,
// returning clean plain-text snippets (no HTML, no ads, no tracking).

use serde::Serialize;
use std::time::Duration;

#[derive(Debug, Clone, Serialize)]
pub struct WebSnippet {
    pub title: String,
    pub snippet: String,
    pub url: String,
    pub source: String,
}

fn strip_html(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn url_encode(s: &str) -> String {
    let mut out = String::with_capacity(s.len() * 2);
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            b' ' => out.push_str("%20"),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

async fn search_wikipedia(
    client: &reqwest::Client,
    query: &str,
    lang: &str,
    limit: usize,
) -> Vec<WebSnippet> {
    let host = if lang.to_lowercase().starts_with("es") {
        "es.wikipedia.org"
    } else {
        "en.wikipedia.org"
    };
    let url = format!(
        "https://{host}/w/api.php?action=query&list=search&srlimit={limit}&format=json&utf8=1&srsearch={}",
        url_encode(query)
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(body) = resp.text().await else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
        return Vec::new();
    };
    let Some(items) = val.pointer("/query/search").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    items
        .iter()
        .filter_map(|it| {
            let title = it.get("title")?.as_str()?.trim().to_string();
            let raw = it.get("snippet")?.as_str().unwrap_or("");
            let snippet = strip_html(raw);
            if title.is_empty() || snippet.is_empty() {
                return None;
            }
            let slug = url_encode(&title.replace(' ', "_"));
            Some(WebSnippet {
                title,
                snippet,
                url: format!("https://{host}/wiki/{slug}"),
                source: "Wikipedia".into(),
            })
        })
        .collect()
}

async fn search_ddg(client: &reqwest::Client, query: &str) -> Vec<WebSnippet> {
    let url = format!(
        "https://api.duckduckgo.com/?q={}&format=json&no_html=1&skip_disambig=1",
        url_encode(query)
    );
    let Ok(resp) = client.get(&url).send().await else {
        return Vec::new();
    };
    if !resp.status().is_success() {
        return Vec::new();
    }
    let Ok(body) = resp.text().await else {
        return Vec::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&body) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let heading = val
        .get("Heading")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let abs = val
        .get("AbstractText")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let abs_url = val
        .get("AbstractURL")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    if !abs.is_empty() {
        out.push(WebSnippet {
            title: if heading.is_empty() { query.to_string() } else { heading },
            snippet: abs.chars().take(420).collect(),
            url: abs_url,
            source: "Web".into(),
        });
    }
    out
}

pub async fn search(query: String, lang: String, limit: usize) -> Vec<WebSnippet> {
    let q = query.trim();
    if q.len() < 2 {
        return Vec::new();
    }
    let lim = limit.clamp(1, 5);
    let Ok(client) = reqwest::Client::builder()
        .user_agent("Vicaria/1.1 (+https://github.com/luisfpal/vicaria)")
        .timeout(Duration::from_millis(2500))
        .build()
    else {
        return Vec::new();
    };
    let (wiki, ddg) = futures_util::future::join(search_wikipedia(&client, q, &lang, lim), search_ddg(&client, q)).await;
    let mut out = Vec::new();
    for item in ddg.into_iter().chain(wiki.into_iter()) {
        if out.len() >= lim {
            break;
        }
        if !out.iter().any(|x: &WebSnippet| x.title.eq_ignore_ascii_case(&item.title)) {
            out.push(item);
        }
    }
    out
}
