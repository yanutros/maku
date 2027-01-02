//! Faux serveur des essais : garde chaque demande (méthode et adresse, type, corps) et y répond par un simple état.

use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub type Seen = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;

pub async fn fake(answer: fn(&str) -> u16) -> (String, Seen) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Seen::default();
    let log = seen.clone();
    tokio::spawn(async move {
        while let Ok((mut s, _)) = listener.accept().await {
            let (mut data, mut buf) = (Vec::new(), [0u8; 8192]);
            // Tout le corps annoncé, qui peut arriver après les en-têtes.
            let (head, body) = loop {
                let n = s.read(&mut buf).await.unwrap_or(0);
                data.extend_from_slice(&buf[..n]);
                let Some(end) = data.windows(4).position(|w| w == b"\r\n\r\n") else {
                    if n == 0 {
                        break (String::new(), Vec::new());
                    }
                    continue;
                };
                let head = String::from_utf8_lossy(&data[..end]).into_owned();
                let want = header(&head, "content-length").parse().unwrap_or(0);
                if n == 0 || data.len() - end - 4 >= want {
                    break (head, data[end + 4..].to_vec());
                }
            };
            let line = head.lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
            let status = answer(&line);
            log.lock().unwrap().push((line, header(&head, "content-type"), body));
            let _ = s.write_all(format!("HTTP/1.1 {status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
        }
    });
    (base, seen)
}

fn header(head: &str, name: &str) -> String {
    head.lines().filter_map(|l| l.split_once(": ")).find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.to_owned()).unwrap_or_default()
}
