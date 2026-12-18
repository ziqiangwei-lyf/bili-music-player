//! Local transport equivalent of Listen1's extension media request-header rules.
//! Stream Range/206 responses immediately and cache only complete audio on disk.
use std::{collections::HashMap, io::{Read, Write}, net::{TcpListener, TcpStream}, sync::{Arc, Mutex, atomic::{AtomicUsize, Ordering}}, time::Duration};
use reqwest::{blocking::Client, Url};
use std::path::{Path, PathBuf};
use crate::audio_cache;
#[derive(Clone)]
struct MediaTarget { url: String, backups: Vec<String>, key: Option<String>, resolve_on_open: bool }

#[derive(Clone)]
pub struct AudioTransport {
    port: u16,
    targets: Arc<Mutex<HashMap<String, MediaTarget>>>,
    cache_dir: PathBuf,
}
fn valid_audio(value: &str) -> bool {
    let Ok(url) = Url::parse(value) else { return false };
    url.scheme() == "https" && url.username().is_empty() && url.password().is_none() && url.port().is_none() &&
        url.host_str().is_some_and(|host| ["bilivideo.com", "bilivideo.cn", "akamaized.net"].iter().any(|suffix| host.ends_with(&format!(".{suffix}"))))
}
impl AudioTransport {
    pub fn start(cache_dir: PathBuf) -> Result<Self, Box<dyn std::error::Error>> {
        std::fs::create_dir_all(&cache_dir)?;
        for entry in std::fs::read_dir(&cache_dir)?.flatten() {
            if entry.path().extension().is_some_and(|ext| ext == "part") { let _ = std::fs::remove_file(entry.path()); }
        }
        let cache = cache_dir.clone();
        let listener = TcpListener::bind("127.0.0.1:0")?;
        let port = listener.local_addr()?.port();
        let targets = Arc::new(Mutex::new(HashMap::<String, MediaTarget>::new()));
        let client = Client::builder().connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(90))
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() < 3 && valid_audio(attempt.url().as_str()) { attempt.follow() } else { attempt.stop() }
            })).build()?;
        let shared = targets.clone();
        let active = Arc::new(AtomicUsize::new(0));
        std::thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                if active.fetch_add(1, Ordering::SeqCst) >= 8 { active.fetch_sub(1, Ordering::SeqCst); continue }
                let client = client.clone(); let targets = shared.clone(); let count = active.clone(); let cache = cache.clone();
                std::thread::spawn(move || {
                    let _ = serve(stream, &client, &targets, &cache);
                    count.fetch_sub(1, Ordering::SeqCst);
                });
            }
        });
        Ok(Self { port, targets, cache_dir })
    }
}
#[tauri::command]
pub fn listen1_stream(url: String, token: String, key: Option<String>, urls: Option<Vec<String>>, state: tauri::State<'_, AudioTransport>) -> Result<String, String> {
    let url = url.replacen("http://", "https://", 1);
    if !valid_audio(&url) || token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("Invalid audio URL or session".into());
    }
    let mut targets = state.targets.lock().map_err(|_| "Audio transport unavailable")?;
    let key = key.filter(|key| audio_cache::valid_key(key));
    targets.insert(token.clone(), MediaTarget { url, key, resolve_on_open: false, backups: urls.unwrap_or_default().into_iter().filter(|url| valid_audio(url)).take(2).collect() });
    Ok(format!("http://127.0.0.1:{}/media/{}", state.port, token))
}
#[tauri::command]
pub fn listen1_cached(key: String, token: String, state: tauri::State<'_, AudioTransport>) -> Result<Option<String>, String> {
    if !audio_cache::valid_key(&key) || token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) { return Err("Invalid cache request".into()); }
    if !audio_cache::path(&state.cache_dir, &key).is_file() { return Ok(None); }
    state.targets.lock().map_err(|_| "Audio transport unavailable")?.insert(token.clone(), MediaTarget { url: String::new(), key: Some(key), backups: vec![], resolve_on_open: false });
    Ok(Some(format!("http://127.0.0.1:{}/media/{}", state.port, token)))
}
#[cfg(target_os = "android")]
impl AudioTransport {
    pub fn prepare_queue(&self, tracks: &mut [serde_json::Value]) -> Result<(), String> {
        if tracks.is_empty() || tracks.len() > 300 {
            return Err("播放队列为空或超出上限".into());
        }
        let mut pending = HashMap::new();
        for track in tracks {
            let key = track["id"].as_str().filter(|id| audio_cache::valid_key(id))
                .ok_or("无效的歌曲编号")?.to_owned();
            let token = track["token"].as_str()
                .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
                .ok_or("无效的播放会话")?.to_owned();
            track["url"] = serde_json::json!(format!("http://127.0.0.1:{}/media/{}", self.port, token));
            pending.insert(token, MediaTarget {
                url: String::new(), backups: vec![], key: Some(key), resolve_on_open: true,
            });
        }
        let mut targets = self.targets.lock().map_err(|_| "音频服务暂不可用")?;
        targets.retain(|_, target| !target.resolve_on_open);
        targets.extend(pending);
        Ok(())
    }
}

fn resolve_bilibili(client: &Client, key: &str) -> Option<Vec<String>> {
    let id = key.strip_prefix("bitrack_v_")?;
    let (bvid, part) = id.split_once('-').map_or((id, None), |(bvid, cid)| (bvid, Some(cid)));
    if bvid.len() != 12 || !bvid.starts_with("BV") || !bvid.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return None;
    }
    let api = |path: &str, params: &[(&str, &str)]| -> Option<serde_json::Value> {
        let response = client.get(format!("https://api.bilibili.com{path}"))
            .query(params).timeout(Duration::from_secs(7))
            .header("Referer", "https://www.bilibili.com/")
            .header("User-Agent", "Mozilla/5.0").header("Cookie", "buvid3=0")
            .send().ok()?.error_for_status().ok()?.text().ok()?;
        let value: serde_json::Value = serde_json::from_str(&response).ok()?;
        (value["code"].as_i64() == Some(0)).then_some(value)
    };
    let view = api("/x/web-interface/view", &[("bvid", bvid)])?;
    if view["data"]["bvid"].as_str()? != bvid { return None; }
    let cid = view["data"]["pages"].as_array()?.iter()
        .filter_map(|page| page["cid"].as_u64())
        .find(|cid| part.is_none_or(|wanted| cid.to_string() == wanted))?.to_string();
    let play = api("/x/player/playurl", &[("fnval", "16"), ("bvid", bvid), ("cid", &cid)])?;
    let audio = &play["data"]["dash"]["audio"][0];
    let sources = ["baseUrl", "base_url"].iter().filter_map(|key| audio[*key].as_str())
        .chain(["backupUrl", "backup_url"].iter().filter_map(|key| audio[*key].as_array())
            .flatten().filter_map(serde_json::Value::as_str));
    let mut urls = Vec::new();
    for source in sources {
        let url = source.replacen("http://", "https://", 1);
        if valid_audio(&url) && !urls.contains(&url) { urls.push(url); }
        if urls.len() == 3 { break; }
    }
    (!urls.is_empty()).then_some(urls)
}

fn serve(mut stream: TcpStream, client: &Client, targets: &Mutex<HashMap<String, MediaTarget>>, cache: &Path) -> Result<(), Box<dyn std::error::Error>> {
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    stream.set_write_timeout(Some(Duration::from_secs(15)))?;
    let mut input = Vec::new();
    while !input.ends_with(b"\r\n\r\n") && input.len() < 8192 {
        let mut byte = [0];
        if stream.read(&mut byte)? == 0 { return Ok(()) }
        input.push(byte[0]);
    }
    let text = String::from_utf8_lossy(&input);
    let mut lines = text.split("\r\n");
    let parts: Vec<_> = lines.next().unwrap_or("").split_whitespace().collect();
    if parts.len() != 3 || !["GET", "HEAD"].contains(&parts[0]) {
        stream.write_all(b"HTTP/1.1 405 Method Not Allowed\r\nConnection: close\r\n\r\n")?; return Ok(())
    }
    let token = parts[1].strip_prefix("/media/").unwrap_or("");
    let target = targets.lock().map_err(|_| "Poisoned transport")?.get(token).cloned();
    let Some(target) = target else {
        stream.write_all(b"HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n")?; return Ok(())
    };
    let range = text.lines().find_map(|line| line.split_once(':').filter(|(key,_)| key.eq_ignore_ascii_case("range")).map(|(_,value)| value.trim()));
    if let Some(key) = &target.key {
        let file = audio_cache::path(cache, key);
        if file.is_file() { audio_cache::serve(&mut stream, &file, parts[0], range)?; return Ok(()); }
    }
    let resolved = if target.resolve_on_open {
        target.key.as_deref().and_then(|key| resolve_bilibili(client, key)).unwrap_or_default()
    } else {
        std::iter::once(target.url.clone()).chain(target.backups.clone()).collect()
    };
    let mut selected = None;
    for url in &resolved {
    let mut request = client.request(if parts[0] == "HEAD" { reqwest::Method::HEAD } else { reqwest::Method::GET }, url)
        .header("Referer", "https://www.bilibili.com/").header("User-Agent", "Mozilla/5.0")
        .header("Accept-Encoding", "identity");
    for line in lines.clone() {
        if let Some((key, value)) = line.split_once(':') {
            if key.eq_ignore_ascii_case("range") || key.eq_ignore_ascii_case("if-range") { request = request.header(key, value.trim()); }
        }
    }
    if let Ok(response) = request.send() {
        if response.status().is_success() { selected = Some(response); break; }
    }
    }
    let Some(mut response) = selected else {
        stream.write_all(b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    };
    write!(stream, "HTTP/1.1 {} {}\r\nConnection: close\r\n", response.status().as_u16(), response.status().canonical_reason().unwrap_or("Response"))?;
    for name in ["content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"] {
        if let Some(value) = response.headers().get(name) { write!(stream, "{}: {}\r\n", name, value.to_str()?)?; }
    }
    stream.write_all(b"\r\n")?;
    stream.flush()?;
    if parts[0] == "GET" {
        let expected = response.content_length().unwrap_or(0);
        let audio_type = response.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|value| value.starts_with("audio/") || value.starts_with("video/mp4") || value.starts_with("application/octet-stream"));
        let full = response.status().as_u16() == 200 || response.headers().get("content-range").and_then(|v| v.to_str().ok()).is_some_and(|value| value == format!("bytes 0-{}/{}", expected.saturating_sub(1), expected));
        if let Some(key) = target.key.filter(|_| full && audio_type && response.status().is_success()) {
            audio_cache::copy_complete(&mut response, &mut stream, &audio_cache::path(cache, &key), expected)?;
        } else { std::io::copy(&mut response, &mut stream)?; }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_media_targets() {
        assert!(valid_audio("https://upos-sz.bilivideo.com/a.m4s"));
        for url in ["http://upos-sz.bilivideo.com/a", "https://bilivideo.com.evil.test/a", "https://127.0.0.1/a", "https://user@upos-sz.bilivideo.com/a", "https://upos-sz.bilivideo.com:444/a"] { assert!(!valid_audio(url)); }
    }
}

#[cfg(test)]
mod streaming_tests {
    use super::*;
    use std::sync::mpsc;
    #[test]
    fn forwards_range_and_first_bytes_before_upstream_finishes() {
        let upstream = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/audio", upstream.local_addr().unwrap());
        let (release, gate) = mpsc::channel();
        let origin = std::thread::spawn(move || {
            let (mut socket, _) = upstream.accept().unwrap();
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") { let mut b=[0]; socket.read_exact(&mut b).unwrap(); head.push(b[0]); }
            let head=String::from_utf8(head).unwrap().to_lowercase();
            assert!(head.contains("range: bytes=100-"));
            assert!(head.contains("referer: https://www.bilibili.com/"));
            socket.write_all(b"HTTP/1.1 206 Partial Content\r\nContent-Type: audio/mp4\r\nContent-Length: 100000000\r\nContent-Range: bytes 100-100000099/100000100\r\n\r\nfirst-bytes").unwrap();
            socket.flush().unwrap();
            gate.recv_timeout(Duration::from_secs(5)).unwrap();
        });
        let proxy=TcpListener::bind("127.0.0.1:0").unwrap();
        let address=proxy.local_addr().unwrap();
        let worker=std::thread::spawn(move || {
            let (stream,_)=proxy.accept().unwrap();
            let targets=Mutex::new(HashMap::from([("test-token".to_owned(), MediaTarget { url, key: None, backups: vec![], resolve_on_open: false })]));
            let _=serve(stream,&Client::new(),&targets, &std::env::temp_dir());
        });
        let mut socket=TcpStream::connect(address).unwrap();
        socket.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        socket.write_all(b"GET /media/test-token HTTP/1.1\r\nHost: localhost\r\nRange: bytes=100-\r\n\r\n").unwrap();
        let mut response=Vec::new();
        while !response.ends_with(b"first-bytes") { let mut b=[0]; socket.read_exact(&mut b).unwrap(); response.push(b[0]); }
        assert!(String::from_utf8_lossy(&response).starts_with("HTTP/1.1 206"));
        release.send(()).unwrap(); origin.join().unwrap(); worker.join().unwrap();
    }
}
