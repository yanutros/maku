//! Relais d'invitation : pendant que l'écran « Configurer avec ton téléphone » est ouvert, Maku
//! sert sur le réseau local une petite page à une adresse secrète (affichée en QR code). Le
//! téléphone y envoie le code d'invitation de l'administrateur ; l'interface l'applique et publie
//! l'avancement (dont le lien d'autorisation Tracearr), que la page du téléphone affiche. Avec Emby, ou
//! Jellyfin sans le plugin Maku, l'interface demande ensuite l'identifiant et le mot de passe du serveur : la page
//! les envoie à `…/account`, qui n'existe que le temps de cette demande.
//!
//! Même relais pour se connecter à Jellyfin ou Emby sur un téléviseur : le téléphone saisit l'adresse,
//! l'identifiant et le mot de passe (page `relay-login.html`), la télé se connecte et publie le résultat.
//!
//! Le relais des Réglages sert aussi, à l'adresse `…/tmdb`, une page où coller sa clé d'API TMDB
//! (`relay-tmdb.html`), avec son propre avancement.
//!
//! Et, à l'adresse `…/journal`, le journal de diagnostic d'Android que l'interface y a déposé : le
//! téléphone le télécharge, pour l'envoyer.

use anyhow::{anyhow, Result};
use std::net::{IpAddr, UdpSocket};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const PAGE: &str = include_str!("relay.html");
const LOGIN_PAGE: &str = include_str!("relay-login.html");
const TMDB_PAGE: &str = include_str!("relay-tmdb.html");
/// Lecture des QR codes sur le téléphone (jsQR, Apache-2.0), intégrée à la page.
const JSQR: &str = include_str!("../../node_modules/jsqr/dist/jsQR.js");

pub struct Relay {
    pub url: String,
    shared: Arc<Shared>,
    task: tauri::async_runtime::JoinHandle<()>,
}

/// Pages servies et avancement publié par l'interface, pour chacune.
struct Shared {
    token: String,
    page: String,
    /// Invitation (« code ») ou connexion (« login ») : chemin où la page envoie ce qu'on a saisi.
    route: &'static str,
    status: Mutex<String>,
    /// Page de la clé TMDB (relais des Réglages seulement).
    tmdb_page: Option<String>,
    tmdb_status: Mutex<String>,
    /// Journal de diagnostic à télécharger (déposé par l'interface).
    journal: Mutex<Option<String>>,
}

const WAITING: &str = r#"{"step":"waiting"}"#;
const RECEIVED: &str = r#"{"step":"received"}"#;

/// L'avancement publié demande-t-il l'identifiant et le mot de passe du serveur (`step` vaut « login ») ?
fn asks_account(status: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(status).is_ok_and(|s| s["step"] == "login")
}

impl Relay {
    /// Avancement de la page principale, ou de celle de la clé TMDB (`tmdb`).
    pub fn set_status(&self, json: String, tmdb: bool) {
        let slot = if tmdb { &self.shared.tmdb_status } else { &self.shared.status };
        *slot.lock().unwrap() = json;
    }

    pub fn set_journal(&self, text: String) {
        *self.shared.journal.lock().unwrap() = Some(text);
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        self.task.abort();
    }
}

/// Adresse de l'appareil sur le réseau local, celle que le téléphone peut joindre.
fn lan_ip() -> Option<IpAddr> {
    let networks = if_addrs::get_if_addrs().unwrap_or_default();
    let networks = networks.iter().filter(|n| n.is_oper_up() && !n.is_p2p()).map(|n| (n.name.as_str(), n.ip()));
    choose_ip(outgoing_ip(), networks)
}

/// VPN et bloqueurs de publicité, données mobiles, réseaux de machines virtuelles : le téléphone n'y est pas.
const UNREACHABLE: [&str; 17] = [
    "tun", "tap", "utun", "ppp", "wg", "ipsec", "tailscale", "zt", "rmnet", "ccmni", "pdp", "wwan", "clat", "docker", "br-", "veth", "vethernet",
];

/// L'adresse qui mène vers l'extérieur, si elle est sur le Wi-Fi ou le câble. Avec un VPN actif, c'est la sienne, que le
/// téléphone ne peut pas joindre : celle du Wi-Fi passe alors devant, puis celle du câble, puis une autre.
fn choose_ip<'a>(outgoing: Option<IpAddr>, networks: impl Iterator<Item = (&'a str, IpAddr)>) -> Option<IpAddr> {
    let local: Vec<(String, IpAddr)> = networks
        .map(|(name, ip)| (name.to_ascii_lowercase(), ip))
        .filter(|(name, ip)| {
            let usable = matches!(ip, IpAddr::V4(v4) if !v4.is_loopback() && !v4.is_link_local());
            usable && !UNREACHABLE.iter().any(|prefix| name.starts_with(prefix))
        })
        .collect();
    if local.iter().any(|(_, ip)| Some(*ip) == outgoing) {
        return outgoing;
    }
    let rank = |name: &str| ["wl", "wi-fi", "en", "eth"].iter().position(|prefix| name.starts_with(prefix)).unwrap_or(usize::MAX);
    local.iter().min_by_key(|(name, _)| rank(name)).map(|(_, ip)| *ip).or(outgoing)
}

/// Adresse par laquelle l'appareil sort vers Internet.
fn outgoing_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    // Aucun paquet n'est envoyé : la « connexion » UDP choisit seulement l'interface de sortie.
    socket.connect("192.0.2.1:9").ok()?;
    socket.local_addr().ok().map(|a| a.ip())
}

/// Page servie : l'invitation (`login` vide), ou la connexion au serveur nommé (« Jellyfin », « Emby »),
/// avec l'adresse déjà saisie sur la télé (`url`).
pub async fn start(app: AppHandle, login: Option<(&str, &str)>) -> Result<Relay> {
    let ip = lan_ip().ok_or_else(|| anyhow!(crate::i18n::tr("relay.noNetwork")))?;
    let listener = TcpListener::bind("0.0.0.0:0").await?;
    let port = listener.local_addr()?.port();
    let token = uuid::Uuid::new_v4().simple().to_string();
    // Textes des pages dans la langue de l'interface.
    let lang = |page: String| page.replace("<html lang=\"fr\">", &format!("<html lang=\"{}\">", crate::i18n::language()));
    let page = match login {
        None => PAGE.replace("/*I18N*/{}", &crate::i18n::section_json("relay")).replace("/*JSQR*/", JSQR),
        Some((server, url)) => LOGIN_PAGE
            .replace("/*I18N*/{}", &crate::i18n::section_json("relayLogin"))
            .replace("/*SERVER*/", &js_text(server))
            .replace("/*URL*/", &js_text(url)),
    };
    let shared = Arc::new(Shared {
        token: token.clone(),
        page: lang(page),
        route: if login.is_some() { "login" } else { "code" },
        status: Mutex::new(WAITING.into()),
        tmdb_page: login.is_none().then(|| lang(TMDB_PAGE.replace("/*I18N*/{}", &crate::i18n::section_json("relayTmdb")))),
        tmdb_status: Mutex::new(WAITING.into()),
        journal: Mutex::new(None),
    });

    let task = {
        let shared = shared.clone();
        tauri::async_runtime::spawn(async move {
            while let Ok((conn, _)) = listener.accept().await {
                let (app, shared) = (app.clone(), shared.clone());
                tauri::async_runtime::spawn(async move {
                    let _ = serve(conn, &app, &shared).await;
                });
            }
        })
    };
    Ok(Relay { url: format!("http://{ip}:{port}/{token}"), shared, task })
}

/// Réponse à une requête (code, type, contenu), et l'événement à transmettre à l'interface s'il y en a un. Rien
/// n'existe hors de l'adresse secrète : tout autre chemin répond « introuvable », sans rien dire de ce qui est servi.
fn route(method: &str, path: &str, body: &str, shared: &Shared) -> (&'static str, &'static str, String, Option<(&'static str, String)>) {
    let base = format!("/{}", shared.token);
    let tmdb = format!("{base}/tmdb");
    let html = "text/html; charset=utf-8";
    let ok = || ("200 OK", "application/json", r#"{"ok":true}"#.to_string());
    let journal = shared.journal.lock().unwrap().clone();
    let mut event = None;
    let (code, kind, content) = match (method, path, shared.tmdb_page.as_ref()) {
        ("GET", p, _) if p == format!("{base}/journal") && journal.is_some() => ("200 OK", "text/plain; charset=utf-8", journal.unwrap_or_default()),
        ("GET", p, _) if p == base => ("200 OK", html, shared.page.clone()),
        ("GET", p, _) if p == format!("{base}/status") => ("200 OK", "application/json", shared.status.lock().unwrap().clone()),
        ("POST", p, _) if p == format!("{base}/{}", shared.route) => {
            *shared.status.lock().unwrap() = RECEIVED.into();
            event = Some((if shared.route == "login" { "relay-login" } else { "relay-code" }, body.trim().to_string()));
            ok()
        }
        // Invitation acceptée, à finir avec le compte du serveur : reçu seulement si Maku vient de le demander.
        ("POST", p, Some(_)) if p == format!("{base}/account") && asks_account(&shared.status.lock().unwrap()) => {
            *shared.status.lock().unwrap() = RECEIVED.into();
            event = Some(("relay-account", body.to_string()));
            ok()
        }
        ("GET", p, Some(page)) if p == tmdb => ("200 OK", html, page.clone()),
        ("GET", p, Some(_)) if p == format!("{tmdb}/status") => ("200 OK", "application/json", shared.tmdb_status.lock().unwrap().clone()),
        ("POST", p, Some(_)) if p == tmdb => {
            *shared.tmdb_status.lock().unwrap() = RECEIVED.into();
            event = Some(("relay-tmdb", body.trim().to_string()));
            ok()
        }
        _ => ("404 Not Found", "text/plain", crate::i18n::tr("relay.notFound")),
    };
    (code, kind, content, event)
}

/// Texte placé dans une chaîne JavaScript de la page, sans pouvoir en sortir.
fn js_text(text: &str) -> String {
    let quoted = serde_json::to_string(text).unwrap_or_default();
    quoted[1..quoted.len().saturating_sub(1)].replace('<', "\\u003c")
}

async fn serve(mut conn: TcpStream, app: &AppHandle, shared: &Shared) -> Result<()> {
    // En-têtes puis corps (8 Ko au plus : un code d'invitation est bien plus court).
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let header_end = loop {
        let n = conn.read(&mut chunk).await?;
        if n == 0 {
            return Ok(());
        }
        buf.extend_from_slice(&chunk[..n]);
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > 16 * 1024 {
            return Ok(());
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut parts = head.lines().next().unwrap_or_default().split(' ');
    let (method, path) = (parts.next().unwrap_or_default(), parts.next().unwrap_or_default());
    let length = head
        .lines()
        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse().unwrap_or(0)))
        .unwrap_or(0usize)
        .min(8 * 1024);
    while buf.len() < header_end + length {
        let n = conn.read(&mut chunk).await?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    let body = String::from_utf8_lossy(&buf[header_end..buf.len().min(header_end + length)]).to_string();

    let (code, kind, content, event) = route(method, path, &body, shared);
    if let Some((name, payload)) = event {
        app.emit(name, payload)?;
    }
    // Le journal arrive comme un fichier à enregistrer, pour l'envoyer ensuite.
    let download = if kind.starts_with("text/plain") && code == "200 OK" {
        "Content-Disposition: attachment; filename=\"maku-journal.txt\"\r\n"
    } else {
        ""
    };
    let response = format!(
        "HTTP/1.1 {code}\r\nContent-Type: {kind}\r\n{download}Content-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{content}",
        content.len()
    );
    conn.write_all(response.as_bytes()).await?;
    conn.shutdown().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Relais de l'invitation (`login` faux) ou de la connexion Jellyfin / Emby d'un téléviseur.
    fn shared(login: bool) -> Shared {
        Shared {
            token: "secret123".into(),
            page: "<html>page</html>".into(),
            route: if login { "login" } else { "code" },
            status: Mutex::new(WAITING.into()),
            tmdb_page: (!login).then(|| "<html>tmdb</html>".to_string()),
            tmdb_status: Mutex::new(WAITING.into()),
            journal: Mutex::new(None),
        }
    }

    /// Adresse retenue pour un appareil qui sort par `outgoing` et porte ces réseaux.
    fn chosen(outgoing: &str, networks: &[(&str, &str)]) -> Option<String> {
        let networks = networks.iter().map(|(name, ip)| (*name, ip.parse().unwrap()));
        choose_ip(outgoing.parse().ok(), networks).map(|ip| ip.to_string())
    }

    #[test]
    fn vpn_actif_l_adresse_du_wifi_est_donnee_au_telephone() {
        // Tablette Android avec un VPN ou un bloqueur de publicité, et des données mobiles.
        let tablette = [("lo", "127.0.0.1"), ("tun0", "198.51.100.1"), ("rmnet_data0", "198.51.100.77"), ("wlan0", "192.0.2.27")];
        assert_eq!(chosen("198.51.100.1", &tablette).as_deref(), Some("192.0.2.27"));
        // iPad : le VPN s'appelle « utun », le Wi-Fi « en0 ».
        let ipad = [("utun3", "198.51.100.1"), ("pdp_ip0", "198.51.100.77"), ("en0", "192.0.2.27")];
        assert_eq!(chosen("198.51.100.1", &ipad).as_deref(), Some("192.0.2.27"));
        // Télé reliée par câble ; et le Wi-Fi passe devant un réseau inconnu.
        assert_eq!(chosen("198.51.100.1", &[("tun0", "198.51.100.1"), ("eth0", "192.0.2.30")]).as_deref(), Some("192.0.2.30"));
        assert_eq!(chosen("198.51.100.1", &[("dummy0", "203.0.113.5"), ("wlan0", "192.0.2.27")]).as_deref(), Some("192.0.2.27"));
    }

    #[test]
    fn sans_vpn_l_adresse_de_sortie_ne_change_pas() {
        // Câble et Wi-Fi à la fois : celui qui sert vraiment.
        let deux = [("wlan0", "192.0.2.27"), ("eth0", "192.0.2.30")];
        assert_eq!(chosen("192.0.2.30", &deux).as_deref(), Some("192.0.2.30"));
        // Réseaux illisibles, ou rien d'autre que le VPN : l'adresse de sortie, faute de mieux.
        assert_eq!(chosen("192.0.2.30", &[]).as_deref(), Some("192.0.2.30"));
        assert_eq!(chosen("198.51.100.1", &[("tun0", "198.51.100.1"), ("wlan0", "fe80::1"), ("wlan0", "169.254.3.4")]).as_deref(), Some("198.51.100.1"));
        assert_eq!(chosen("", &[("lo", "127.0.0.1")]), None);
        // Un Wi-Fi sans Internet suffit : le téléphone est sur le même.
        assert_eq!(chosen("", &[("wlan0", "192.0.2.27")]).as_deref(), Some("192.0.2.27"));
    }

    #[test]
    fn rien_hors_de_l_adresse_secrete() {
        let s = shared(false);
        for path in ["/", "/status", "/code", "/journal", "/tmdb", "/autre/status", "/secret12", "/secret1234", "/secret123/../x", "/SECRET123"] {
            for method in ["GET", "POST"] {
                let (code, _, content, event) = route(method, path, "MAKU-INVITE:x", &s);
                assert_eq!(code, "404 Not Found", "{method} {path}");
                assert!(event.is_none() && !content.contains("page") && !content.contains("tmdb"), "{method} {path}");
            }
        }
        // Rien n'a été pris pour un envoi : l'écran attend toujours.
        assert_eq!(*s.status.lock().unwrap(), WAITING);
    }

    #[test]
    fn invitation_recue_et_transmise() {
        let s = shared(false);
        assert_eq!(route("GET", "/secret123", "", &s).2, "<html>page</html>");
        assert_eq!(route("GET", "/secret123/status", "", &s).2, WAITING);
        let (code, _, _, event) = route("POST", "/secret123/code", "  MAKU-INVITE:abc \n", &s);
        assert_eq!((code, event), ("200 OK", Some(("relay-code", "MAKU-INVITE:abc".to_string()))));
        assert_eq!(route("GET", "/secret123/status", "", &s).2, RECEIVED);
        // La page de connexion n'existe pas sur ce relais, la clé TMDB si.
        assert_eq!(route("POST", "/secret123/login", "x", &s).0, "404 Not Found");
        assert_eq!(route("GET", "/secret123/tmdb", "", &s).2, "<html>tmdb</html>");
        let (_, _, _, event) = route("POST", "/secret123/tmdb", "cle", &s);
        assert_eq!(event, Some(("relay-tmdb", "cle".to_string())));
        assert_eq!(route("GET", "/secret123/tmdb/status", "", &s).2, RECEIVED);
    }

    #[test]
    fn compte_du_serveur_recu_seulement_quand_maku_le_demande() {
        let s = shared(false);
        let compte = r#"{"username":"moi","password":" secret "}"#;
        // Avant que l'invitation soit acceptée, pendant la connexion, et une fois finie : rien n'est reçu.
        for status in [WAITING, RECEIVED, r#"{"step":"running"}"#, r#"{"step":"done"}"#, r#"{"step":"error","error":"login"}"#] {
            *s.status.lock().unwrap() = status.into();
            let (code, _, _, event) = route("POST", "/secret123/account", compte, &s);
            assert_eq!((code, event), ("404 Not Found", None), "{status}");
            assert_eq!(*s.status.lock().unwrap(), status);
        }
        *s.status.lock().unwrap() = r#"{"step":"login","server":"Emby"}"#.into();
        assert_eq!(route("POST", "/autre/account", compte, &s).0, "404 Not Found");
        let (code, _, _, event) = route("POST", "/secret123/account", compte, &s);
        assert_eq!((code, event), ("200 OK", Some(("relay-account", compte.to_string()))));
        // Envoyé une fois : un second envoi attend que Maku redemande. Le mot de passe ne se relit nulle part.
        assert_eq!(route("GET", "/secret123/status", "", &s).2, RECEIVED);
        assert_eq!(route("POST", "/secret123/account", compte, &s).0, "404 Not Found");
        // Relais de connexion d'un téléviseur : il n'a pas cette adresse.
        let s = shared(true);
        *s.status.lock().unwrap() = r#"{"step":"login"}"#.into();
        assert_eq!(route("POST", "/secret123/account", compte, &s).0, "404 Not Found");
    }

    #[test]
    fn connexion_d_un_televiseur_sans_page_tmdb() {
        let s = shared(true);
        let (code, _, _, event) = route("POST", "/secret123/login", "{\"u\":\"a\"}", &s);
        assert_eq!((code, event.map(|e| e.0)), ("200 OK", Some("relay-login")));
        // Ni l'invitation ni la clé TMDB sur le relais de connexion.
        for (method, path) in [("POST", "/secret123/code"), ("GET", "/secret123/tmdb"), ("POST", "/secret123/tmdb"), ("GET", "/secret123/tmdb/status")] {
            assert_eq!(route(method, path, "x", &s).0, "404 Not Found", "{method} {path}");
        }
    }

    #[test]
    fn journal_servi_seulement_une_fois_depose() {
        let s = shared(false);
        assert_eq!(route("GET", "/secret123/journal", "", &s).0, "404 Not Found");
        *s.journal.lock().unwrap() = Some("lignes du journal".into());
        let (code, kind, content, _) = route("GET", "/secret123/journal", "", &s);
        assert_eq!((code, kind, content.as_str()), ("200 OK", "text/plain; charset=utf-8", "lignes du journal"));
        assert_eq!(route("GET", "/autre/journal", "", &s).0, "404 Not Found");
        assert_eq!(route("POST", "/secret123/journal", "", &s).0, "404 Not Found");
    }

    #[test]
    fn js_text_stays_in_its_string() {
        assert_eq!(super::js_text("Emby"), "Emby");
        assert_eq!(super::js_text("a\"b</script>"), "a\\\"b\\u003c/script>");
    }
}
