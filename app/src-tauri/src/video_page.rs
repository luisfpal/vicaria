//! The page a YouTube video plays in on Mac, Linux and iOS. YouTube refuses (error 153) an embed whose page has no web
//! address, and the app's own page is tauri://localhost there. So the app serves itself one small page from this
//! machine, which holds the embed and passes its messages on both ways. Nothing else is served: one address, with a
//! random part, on the loopback only.
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::OnceCell;

const PAGE: &str = r#"<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style><script>
const want = decodeURIComponent(location.hash.slice(1));
if (/^[\w-]{11}\?[\w=&.%-]*$/.test(want)) {
  const y = document.createElement("iframe"); let first = [];
  y.allow = "accelerometer; autoplay; encrypted-media; fullscreen; gyroscope; picture-in-picture"; y.referrerPolicy = "strict-origin-when-cross-origin"; y.allowFullscreen = true;
  y.src = "https://www.youtube.com/embed/" + want + "&origin=" + encodeURIComponent(location.origin);
  y.onload = () => { for (const m of first || []) y.contentWindow.postMessage(m, "https://www.youtube.com"); first = null; };
  document.documentElement.append(y);
  addEventListener("message", e => {
    if (e.source === y.contentWindow) parent.postMessage(e.data, "*");
    else if (e.source === parent) first ? first.push(e.data) : y.contentWindow.postMessage(e.data, "https://www.youtube.com");
  });
}
</script>"#;

static ADDRESS: OnceCell<String> = OnceCell::const_new();

/// The page's address; the first call starts serving it.
pub async fn address() -> Result<String, String> {
    ADDRESS.get_or_try_init(|| async {
        let mut b = [0u8; 16];
        getrandom::getrandom(&mut b).map_err(|e| e.to_string())?;
        let path = format!("/{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>());
        let listener = TcpListener::bind(("127.0.0.1", 0)).await.map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let url = format!("http://127.0.0.1:{port}{path}");
        tauri::async_runtime::spawn(async move {
            loop {
                match listener.accept().await {
                    Ok((s, _)) => { let path = path.clone(); tauri::async_runtime::spawn(async move { let _ = serve(s, &path, port).await; }); }
                    Err(_) => tokio::time::sleep(std::time::Duration::from_millis(200)).await,
                }
            }
        });
        Ok(url)
    }).await.cloned()
}

async fn serve(mut s: TcpStream, path: &str, port: u16) -> std::io::Result<()> {
    let mut buf = Vec::new();
    let mut part = [0u8; 2048];
    let head = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        while !buf.windows(4).any(|w| w == b"\r\n\r\n") && buf.len() < 16_384 {
            let n = s.read(&mut part).await?;
            if n == 0 { break; }
            buf.extend_from_slice(&part[..n]);
        }
        Ok::<_, std::io::Error>(String::from_utf8_lossy(&buf).into_owned())
    }).await.unwrap_or_else(|_| Ok(String::new()))?;
    let (status, body) = if allowed(&head, path, port) { ("200 OK", PAGE) } else { ("404 Not Found", "") };
    let out = format!("HTTP/1.1 {status}\r\ncontent-type: text/html; charset=utf-8\r\ncontent-length: {}\r\ncache-control: no-store\r\nx-content-type-options: nosniff\r\nconnection: close\r\n\r\n{body}", body.len());
    s.write_all(out.as_bytes()).await?;
    s.shutdown().await
}

fn allowed(head: &str, path: &str, port: u16) -> bool {
    let mut lines = head.lines();
    lines.next().is_some_and(|l| l.strip_prefix("GET ").and_then(|r| r.split(' ').next()) == Some(path))
        // a site that points its own name at this machine is not answered
        && lines.any(|l| l.split_once(':').is_some_and(|(k, v)| k.eq_ignore_ascii_case("host") && v.trim() == format!("127.0.0.1:{port}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn get(port: u16, path: &str, host: &str) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        s.write_all(format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n").as_bytes()).await.unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).await.unwrap();
        out
    }

    #[tokio::test]
    async fn serves_its_one_page_and_nothing_else() {
        let url = address().await.unwrap();
        assert_eq!(url, address().await.unwrap());
        let u = tauri::Url::parse(&url).unwrap();
        let (port, me) = (u.port().unwrap(), format!("127.0.0.1:{}", u.port().unwrap()));
        assert!(get(port, u.path(), &me).await.contains("https://www.youtube.com/embed/"));
        assert!(get(port, "/", &me).await.starts_with("HTTP/1.1 404"));
        assert!(get(port, u.path(), "evil.example").await.starts_with("HTTP/1.1 404"));
    }
}
