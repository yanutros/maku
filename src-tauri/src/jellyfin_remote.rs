//! Ce que l'administrateur d'un serveur Jellyfin ou Emby envoie à Maku depuis son tableau de bord : un message (« le
//! serveur redémarre ce soir »), pause, lecture, arrêt. Le serveur n'en propose les boutons que pour une application
//! qui dit savoir les recevoir (ses « capacités ») et qui garde une liaison WebSocket ouverte avec lui.

use crate::config::{Config, SavedServer};
use crate::jellyfin;
use anyhow::{anyhow, bail, Result};
use futures::{SinkExt, StreamExt};
use reqwest::{header, Client, StatusCode};
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::time::Duration;
use tokio::time::{Instant, MissedTickBehavior};
use tokio_tungstenite::tungstenite::handshake::{client::generate_key, derive_accept_key};
use tokio_tungstenite::tungstenite::protocol::{Role, WebSocketConfig};
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::WebSocketStream;

/// Signe de vie, tant que le serveur n'a pas dit son propre délai.
const KEEP_ALIVE: Duration = Duration::from_secs(30);
/// Attente avant de rouvrir une liaison perdue, doublée à chaque échec.
const RETRY: Duration = Duration::from_secs(5);
const RETRY_MAX: Duration = Duration::from_secs(300);
/// Un serveur annonce aussi ses nouveautés, par longues listes d'identifiants.
const MAX_MESSAGE: usize = 8 << 20;
/// Un message s'affiche dans une carte : au-delà, il est coupé.
const MAX_TEXT: usize = 1000;

/// Serveur à écouter, avec le compte ouvert dessus.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Link {
    base: String,
    token: String,
    device: String,
    user: String,
    name: String,
    emby: bool,
}

impl Link {
    fn new(s: &SavedServer, client_id: &str) -> Self {
        Link {
            base: s.uri.trim_end_matches('/').to_owned(),
            token: s.token.clone(),
            device: s.device(client_id).to_owned(),
            user: s.user_id.clone().unwrap_or_default(),
            name: s.name.clone(),
            emby: s.is_emby(),
        }
    }

    /// Adresse de la liaison. Emby lit le jeton dans l'adresse ; Jellyfin, dans l'en-tête, où il ne laisse pas de trace.
    fn socket_url(&self) -> String {
        let device = urlencoding::encode(&self.device);
        if self.emby {
            let base = self.base.strip_suffix("/emby").unwrap_or(&self.base);
            format!("{base}/embywebsocket?api_key={}&deviceId={device}", urlencoding::encode(&self.token))
        } else {
            format!("{}/socket?deviceId={device}", self.base)
        }
    }
}

/// Les serveurs à écouter : celui qui est ouvert, ou tous ceux du mode unifié.
pub fn links(c: &Config) -> Vec<Link> {
    let servers: Vec<SavedServer> = if c.unified.enabled {
        c.unified_members().into_iter().map(|m| m.server).filter(|s| !c.unified.off.contains(&s.key())).collect()
    } else {
        c.server.clone().into_iter().collect()
    };
    servers.iter().filter(|s| s.is_jellyfin() && !s.token.is_empty()).map(|s| Link::new(s, &c.client_id)).collect()
}

/// Ce que la page reçoit (événement « server-command »).
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Command {
    /// `title` : absent quand le serveur n'a mis que son titre par défaut. `ms` : durée choisie ; absente, le message attend « OK ».
    Message { server: String, title: Option<String>, text: String, ms: Option<u64> },
    /// `action` : celles de `mediaCommand` (player.svelte.ts). `other` : demandée par un autre compte que le sien.
    Media { action: String, other: bool },
}

/// Lit un message du serveur ; `None` pour tout ce qui ne demande rien à Maku.
fn command(link: &Link, v: &Value) -> Option<Command> {
    let data = &v["Data"];
    match v["MessageType"].as_str()? {
        "GeneralCommand" if data["Name"] == "DisplayMessage" => {
            let args = &data["Arguments"];
            let text: String = args["Text"].as_str()?.trim().chars().take(MAX_TEXT).collect();
            if text.is_empty() {
                return None;
            }
            let title = args["Header"].as_str().map(str::trim).filter(|h| !h.is_empty() && *h != "Message from Server");
            let ms = args["TimeoutMs"].as_u64().or_else(|| args["TimeoutMs"].as_str()?.parse().ok());
            // Une minuterie de la page ne va pas au-delà de vingt-quatre jours : plus long se fermerait aussitôt.
            let ms = ms.filter(|ms| *ms > 0).map(|ms| ms.min(86_400_000));
            Some(Command::Message { server: link.name.clone(), title: title.map(|h| h.chars().take(120).collect()), text, ms })
        }
        "Playstate" => {
            let action = match data["Command"].as_str()? {
                "Stop" => "stop".to_owned(),
                "Pause" => "pause".into(),
                "Unpause" => "play".into(),
                "PlayPause" => "play_pause".into(),
                "NextTrack" => "next".into(),
                "PreviousTrack" => "previous".into(),
                // Le serveur compte en dix-millionièmes de seconde.
                "Seek" => format!("seek:{}", data["SeekPositionTicks"].as_u64()? / 10_000),
                _ => return None,
            };
            let plain = |id: &str| id.replace('-', "").to_lowercase();
            let other = data["ControllingUserId"].as_str().is_some_and(|id| !id.is_empty() && plain(id) != plain(&link.user));
            Some(Command::Media { action, other })
        }
        _ => None,
    }
}

/// Ouvre la liaison. Elle passe par le client des autres requêtes : mêmes certificats, mêmes règles de redirection.
async fn connect(http: &Client, link: &Link) -> Result<WebSocketStream<reqwest::Upgraded>> {
    let key = generate_key();
    let resp = http
        .get(link.socket_url())
        .headers(jellyfin::auth(&link.device, Some(&link.token)))
        .header(header::CONNECTION, "Upgrade")
        .header(header::UPGRADE, "websocket")
        .header(header::SEC_WEBSOCKET_VERSION, "13")
        .header(header::SEC_WEBSOCKET_KEY, &key)
        .timeout(Duration::from_secs(15))
        .send()
        .await?;
    if resp.status() != StatusCode::SWITCHING_PROTOCOLS {
        bail!("liaison refusée ({})", resp.status());
    }
    if resp.headers().get(header::SEC_WEBSOCKET_ACCEPT).and_then(|v| v.to_str().ok()) != Some(derive_accept_key(key.as_bytes()).as_str()) {
        bail!("réponse qui n'est pas celle d'un serveur WebSocket");
    }
    let config = WebSocketConfig::default().max_message_size(Some(MAX_MESSAGE)).max_frame_size(Some(MAX_MESSAGE));
    Ok(WebSocketStream::from_raw_socket(resp.upgrade().await?, Role::Client, Some(config)).await)
}

/// Dit au serveur ce que cette session sait recevoir. Après l'ouverture de la liaison : c'est elle qui crée la session.
async fn announce(http: &Client, link: &Link) -> Result<()> {
    let body = json!({
        "PlayableMediaTypes": [],
        "SupportedCommands": ["DisplayMessage"],
        "SupportsMediaControl": true,
        "SupportsPersistentIdentifier": true,
    });
    let request = http.post(format!("{}/Sessions/Capabilities/Full", link.base)).headers(jellyfin::auth(&link.device, Some(&link.token)));
    request.json(&body).send().await?.error_for_status()?;
    Ok(())
}

/// Écoute le serveur jusqu'à la perte de la liaison.
async fn listen(http: &Client, link: &Link, on: &(dyn Fn(Command) + Send + Sync)) -> Result<()> {
    let mut socket = connect(http, link).await?;
    announce(http, link).await?;
    let mut every = KEEP_ALIVE;
    let mut heard = Instant::now();
    let ticker = |every: Duration| {
        let mut t = tokio::time::interval_at(Instant::now() + every, every);
        t.set_missed_tick_behavior(MissedTickBehavior::Delay);
        t
    };
    let mut tick = ticker(every);
    let alive = || Message::text(json!({ "MessageType": "KeepAlive" }).to_string());
    loop {
        tokio::select! {
            got = socket.next() => {
                let got = got.ok_or_else(|| anyhow!("liaison fermée"))??;
                heard = Instant::now();
                let Message::Text(text) = got else { continue };
                let Ok(v) = serde_json::from_str::<Value>(&text) else { continue };
                if v["MessageType"] == "ForceKeepAlive" {
                    // Le serveur coupe sans signe de vie pendant ce délai : Maku en donne un à la moitié.
                    if let Some(s) = v["Data"].as_u64() {
                        every = Duration::from_secs((s / 2).clamp(5, 60));
                        tick = ticker(every);
                    }
                    socket.send(alive()).await?;
                } else if let Some(c) = command(link, &v) {
                    on(c);
                }
            }
            _ = tick.tick() => {
                // Réseau perdu sans que rien ne l'ait dit (Wi-Fi coupé, appareil sorti de veille).
                if heard.elapsed() > every * 3 {
                    bail!("le serveur ne répond plus");
                }
                socket.send(alive()).await?;
                socket.send(Message::Ping(Default::default())).await?;
            }
        }
    }
}

/// Garde la liaison ouverte, et la rouvre de moins en moins souvent si le serveur la refuse.
async fn keep(http: Client, link: Link, on: impl Fn(Command) + Send + Sync) {
    let mut wait = RETRY;
    loop {
        let start = Instant::now();
        let _ = listen(&http, &link, &on).await;
        if start.elapsed() > RETRY_MAX / 5 {
            wait = RETRY;
        }
        tokio::time::sleep(wait).await;
        wait = (wait * 2).min(RETRY_MAX);
    }
}

/// Une liaison par serveur de `wanted`, relu à chaque changement de la configuration. Celle d'un compte quitté se ferme.
pub async fn watch<F: Fn(Command) + Clone + Send + Sync + 'static>(http: Client, changed: std::sync::Arc<tokio::sync::Notify>, wanted: impl Fn() -> Vec<Link>, on: F) {
    let mut open: HashMap<Link, tokio::task::JoinHandle<()>> = HashMap::new();
    loop {
        let now = wanted();
        open.retain(|link, task| {
            let kept = now.contains(link);
            if !kept {
                task.abort();
            }
            kept
        });
        for link in now {
            open.entry(link.clone()).or_insert_with(|| tokio::spawn(keep(http.clone(), link, on.clone())));
        }
        changed.notified().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::{mpsc, Notify};

    fn link(base: &str, emby: bool) -> Link {
        Link { base: base.into(), token: "jeton".into(), device: "appareil 1".into(), user: "aaaa-bbbb".into(), name: "Maison".into(), emby }
    }

    type Socket = WebSocketStream<TcpStream>;

    /// Faux serveur : les demandes reçues, et chaque liaison ouverte.
    async fn server() -> (String, Arc<Mutex<Vec<String>>>, mpsc::UnboundedReceiver<Socket>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (tx, rx) = mpsc::unbounded_channel();
        let lines = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let (lines, tx) = (lines.clone(), tx.clone());
                tokio::spawn(async move {
                    let mut got = Vec::new();
                    let mut buf = [0u8; 4096];
                    loop {
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        got.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&got).into_owned();
                        let whole = text.split_once("\r\n\r\n").is_some_and(|(_, body)| text.starts_with("GET") || body.ends_with('}'));
                        if n == 0 || whole {
                            break;
                        }
                    }
                    let text = String::from_utf8_lossy(&got).into_owned();
                    lines.lock().unwrap().push(text.clone());
                    if !text.starts_with("GET") {
                        let _ = s.write_all(b"HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n").await;
                        return;
                    }
                    let key = text.lines().find_map(|l| l.split_once(": ").filter(|(k, _)| k.eq_ignore_ascii_case("sec-websocket-key"))).unwrap().1.trim();
                    let head = format!("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Accept: {}\r\n\r\n", derive_accept_key(key.as_bytes()));
                    s.write_all(head.as_bytes()).await.unwrap();
                    let _ = tx.send(WebSocketStream::from_raw_socket(s, Role::Server, None).await);
                });
            }
        });
        (base, seen, rx)
    }

    async fn soon<T>(f: impl std::future::Future<Output = Option<T>>) -> T {
        tokio::time::timeout(Duration::from_secs(5), f).await.expect("trop long").expect("fermé")
    }

    async fn until(what: impl Fn() -> bool) {
        soon(async {
            while !what() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            Some(())
        })
        .await
    }

    #[tokio::test]
    async fn s_annonce_repond_au_signe_de_vie_et_transmet_le_message() {
        let (base, seen, mut sockets) = server().await;
        let (tx, mut got) = mpsc::unbounded_channel();
        let wanted = vec![link(&base, false)];
        tokio::spawn(watch(Client::new(), Arc::new(Notify::new()), move || wanted.clone(), move |c| drop(tx.send(c))));
        let mut s = soon(sockets.recv()).await;
        until(|| seen.lock().unwrap().len() == 2).await;
        {
            let seen = seen.lock().unwrap();
            assert!(seen[0].starts_with("GET /socket?deviceId=appareil%201 "), "{}", seen[0]);
            assert!(seen[0].contains("Token=\"jeton\""));
            assert!(seen[1].starts_with("POST /Sessions/Capabilities/Full "));
            let body: Value = serde_json::from_str(seen[1].split_once("\r\n\r\n").unwrap().1).unwrap();
            assert_eq!(body["SupportedCommands"], json!(["DisplayMessage"]));
            assert_eq!(body["SupportsMediaControl"], true);
        }
        s.send(Message::text(r#"{"MessageType":"ForceKeepAlive","Data":60}"#)).await.unwrap();
        let answer = soon(s.next()).await.unwrap();
        assert_eq!(serde_json::from_str::<Value>(answer.to_text().unwrap()).unwrap()["MessageType"], "KeepAlive");
        s.send(Message::text(r#"{"MessageType":"GeneralCommand","Data":{"Name":"DisplayMessage","Arguments":{"Header":"Maintenance","Text":"Ce soir","TimeoutMs":"5000"}}}"#)).await.unwrap();
        assert_eq!(soon(got.recv()).await, Command::Message { server: "Maison".into(), title: Some("Maintenance".into()), text: "Ce soir".into(), ms: Some(5000) });
    }

    /// Compte quitté : sa liaison se ferme, sinon l'administrateur écrirait à quelqu'un qui n'est plus là.
    #[tokio::test]
    async fn suit_le_compte_ouvert() {
        let (base, _, mut sockets) = server().await;
        let wanted = Arc::new(Mutex::new(vec![link(&base, false)]));
        let (list, changed) = (wanted.clone(), Arc::new(Notify::new()));
        tokio::spawn(watch(Client::new(), changed.clone(), move || list.lock().unwrap().clone(), |_| ()));
        let mut first = soon(sockets.recv()).await;
        // Rien de nouveau : la liaison n'est ni refaite, ni doublée.
        changed.notify_one();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(sockets.try_recv().is_err());
        wanted.lock().unwrap()[0].token = "autre".into();
        changed.notify_one();
        soon(sockets.recv()).await;
        soon(async { while let Some(Ok(_)) = first.next().await {} Some(()) }).await;
    }

    #[test]
    fn commandes_du_tableau_de_bord() {
        let l = link("http://x", false);
        let state = |data: Value| command(&l, &json!({ "MessageType": "Playstate", "Data": data }));
        let media = |action: &str, other| Some(Command::Media { action: action.into(), other });
        assert_eq!(state(json!({ "Command": "Stop", "ControllingUserId": "cccc" })), media("stop", true));
        assert_eq!(state(json!({ "Command": "Pause", "ControllingUserId": "AAAABBBB" })), media("pause", false));
        assert_eq!(state(json!({ "Command": "Unpause" })), media("play", false));
        assert_eq!(state(json!({ "Command": "Seek", "SeekPositionTicks": 90_000_000u64 })), media("seek:9000", false));
        assert_eq!(state(json!({ "Command": "Rewind" })), None);
        let message = |args: Value| command(&l, &json!({ "MessageType": "GeneralCommand", "Data": { "Name": "DisplayMessage", "Arguments": args } }));
        assert_eq!(message(json!({ "Header": "Message from Server", "Text": " Bonjour " })), Some(Command::Message { server: "Maison".into(), title: None, text: "Bonjour".into(), ms: None }));
        // Durée nulle : pas de durée, comme absente.
        let lasts = |ms: Value| match message(json!({ "Text": "x", "TimeoutMs": ms })) {
            Some(Command::Message { ms, .. }) => ms,
            _ => panic!(),
        };
        assert_eq!((lasts(json!(0)), lasts(json!("0")), lasts(Value::Null)), (None, None, None));
        assert_eq!((lasts(json!(3000)), lasts(json!(u64::MAX))), (Some(3000), Some(86_400_000)));
        assert_eq!(message(json!({ "Text": "  " })), None);
        assert_eq!(command(&l, &json!({ "MessageType": "LibraryChanged", "Data": {} })), None);
    }

    #[test]
    fn adresse_de_la_liaison() {
        assert_eq!(link("https://x/jellyfin", false).socket_url(), "https://x/jellyfin/socket?deviceId=appareil%201");
        assert_eq!(link("https://x/emby", true).socket_url(), "https://x/embywebsocket?api_key=jeton&deviceId=appareil%201");
        assert_eq!(link("http://x:8096", true).socket_url(), "http://x:8096/embywebsocket?api_key=jeton&deviceId=appareil%201");
    }

    #[test]
    fn serveurs_a_ecouter() {
        let saved = |kind: &str, id: &str, token: &str| SavedServer { machine_id: id.into(), kind: kind.into(), token: token.into(), user_id: Some("u".into()), ..Default::default() };
        let mut c = Config { server: Some(saved("", "p", "t")), ..Default::default() };
        assert!(links(&c).is_empty());
        c.server = Some(saved("emby", "e", "t"));
        assert!(links(&c)[0].emby);
        c.unified.enabled = true;
        c.jellyfin_saved = Some(saved("jellyfin", "j", "t"));
        assert_eq!(links(&c).len(), 2);
        c.unified.off = vec![c.jellyfin_saved.as_ref().unwrap().key()].into_iter().collect();
        assert_eq!(links(&c).len(), 1);
        c.unified.enabled = false;
        c.server = Some(saved("jellyfin", "j", ""));
        assert!(links(&c).is_empty());
    }
}
