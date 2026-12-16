use std::{fs::{self, File, OpenOptions}, io::{self, Read, Seek, SeekFrom, Write}, net::TcpStream, path::{Path, PathBuf}};
const MAX_TRACK: u64 = 64 * 1024 * 1024;
const MAX_CACHE: u64 = 512 * 1024 * 1024;

pub fn valid_key(key: &str) -> bool {
    key.starts_with("bitrack_v_BV") && key.len() <= 80 &&
        key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
pub fn path(directory: &Path, key: &str) -> PathBuf { directory.join(format!("{key}.m4a")) }

pub fn serve(socket: &mut TcpStream, file: &Path, method: &str, range: Option<&str>) -> io::Result<()> {
    let mut input = File::open(file)?;
    let size = input.metadata()?.len();
    let bounds = range.and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-'));
    let selected = match bounds {
        Some(("", suffix)) => suffix.parse::<u64>().ok().filter(|n| *n > 0).map(|n| (size.saturating_sub(n), size.saturating_sub(1))),
        Some((start, end)) => start.parse::<u64>().ok().zip(if end.is_empty() { Some(size.saturating_sub(1)) } else { end.parse().ok() }).map(|(s,e)| (s,e.min(size.saturating_sub(1)))),
        None => None,
    };
    if size == 0 || (range.is_some() && selected.is_none()) || selected.is_some_and(|(s,e)| s >= size || s > e) {
        write!(socket, "HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{size}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")?;
        return Ok(());
    }
    let (start,end) = selected.unwrap_or((0,size-1));
    let length = end-start+1;
    write!(socket, "HTTP/1.1 {}\r\nContent-Type: audio/mp4\r\nAccept-Ranges: bytes\r\nContent-Length: {length}\r\nConnection: close\r\n", if selected.is_some() { "206 Partial Content" } else { "200 OK" })?;
    if selected.is_some() { write!(socket,"Content-Range: bytes {start}-{end}/{size}\r\n")?; }
    socket.write_all(b"\r\n")?;
    if method != "HEAD" { input.seek(SeekFrom::Start(start))?; io::copy(&mut input.take(length), socket)?; }
    // Refresh recency without changing the audio file.
    let _ = File::options().write(true).open(file).and_then(|f| f.set_modified(std::time::SystemTime::now()));
    Ok(())
}

pub fn copy_complete<R: Read>(input: &mut R, socket: &mut TcpStream, file: &Path, expected: u64) -> io::Result<()> {
    let partial = file.with_extension("part");
    let mut output = if expected > 0 && expected <= MAX_TRACK {
        OpenOptions::new().write(true).create_new(true).open(&partial).ok()
    } else { None };
    let owned = output.is_some();
    let mut connected = true;
    let mut count = 0;
    let mut buffer = [0; 32768];
    let result = (|| {
        loop {
            let length = input.read(&mut buffer)?;
            if length == 0 { break; }
            count += length as u64;
            if connected && socket.write_all(&buffer[..length]).is_err() { connected = false; }
            if let Some(cache) = output.as_mut() {
                if count > MAX_TRACK || cache.write_all(&buffer[..length]).is_err() { output = None; }
            }
            if !connected && output.is_none() { break; }
        }
        if count != expected { return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "Incomplete audio")); }
        if let Some(cache) = output.as_mut() { cache.flush()?; }
        Ok(())
    })();
    let complete = result.is_ok() && output.is_some();
    drop(output);
    if owned {
        if complete { fs::rename(&partial,file)?; evict(file.parent().unwrap(), file); }
        else { let _ = fs::remove_file(&partial); }
    }
    result
}
fn evict(directory: &Path, keep: &Path) {
    let Ok(entries) = fs::read_dir(directory) else { return };
    let mut files: Vec<_> = entries.flatten().filter_map(|entry| {
        let file = entry.path();
        if file.extension()?.to_str()? != "m4a" { return None; }
        let info = entry.metadata().ok()?;
        Some((file,info.len(),info.modified().ok()?))
    }).collect();
    let mut total: u64 = files.iter().map(|f| f.1).sum();
    files.sort_by_key(|f| f.2);
    for (file,size,_) in files {
        if total <= MAX_CACHE { break; }
        if file != keep && fs::remove_file(file).is_ok() { total -= size; }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn temp() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("qiyin-cache-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&dir).unwrap(); dir
    }
    fn sockets() -> (TcpStream, TcpStream) {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        (listener.accept().unwrap().0, client)
    }
    #[test]
    fn commits_only_complete_audio_and_replays_ranges_without_network() {
        let dir = temp(); let file = path(&dir,"bitrack_v_BV1234567890");
        let (mut server, _) = sockets();
        copy_complete(&mut &b"0123456789"[..], &mut server, &file, 10).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"0123456789");
        let (mut server, mut client) = sockets();
        serve(&mut server, &file, "GET", Some("bytes=3-6")).unwrap();
        drop(server);
        let mut response=String::new(); client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 206"));
        assert!(response.ends_with("3456"));
        assert!(response.contains("Content-Range: bytes 3-6/10"));
        let (mut server, mut client) = sockets();
        serve(&mut server,&file,"GET",Some("bytes=30-")).unwrap();drop(server);
        let mut response=String::new();client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 416"));
        fs::remove_dir_all(dir).unwrap();
    }
    #[test]
    fn incomplete_download_is_not_a_playable_cache_entry() {
        let dir=temp();let file=path(&dir,"bitrack_v_BV1234567890");
        let (mut server, _)=sockets();
        assert!(copy_complete(&mut &b"short"[..],&mut server,&file,100).is_err());
        assert!(!file.exists());assert!(!file.with_extension("part").exists());
        assert!(!valid_key("../secret"));assert!(!valid_key("bitrack_v_BV/../../file"));
        fs::remove_dir_all(dir).unwrap();
    }
}
