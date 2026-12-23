//! Règles réseau communes aux clients HTTP de Maku.

use reqwest::redirect::{Attempt, Policy};
use std::time::Duration;

/// Nombre maximal de redirections suivies, comme le réglage par défaut de reqwest.
const MAX_REDIRECTS: usize = 10;

/// Serveurs (Plex, Jellyfin, Seerr, Tracearr) : une redirection n'est suivie que vers la même machine
/// (`http` → `https` compris, pour un serveur derrière un proxy inverse). Un serveur ne peut donc pas
/// renvoyer Maku, avec ses jetons, vers une autre adresse (réseau local, métadonnées du cloud…).
///
/// Jamais de `https` vers `http` : les jetons, donnés en en-tête, repartiraient en clair.
pub fn same_host() -> Policy {
    Policy::custom(|attempt| {
        let same = attempt.previous().last().is_some_and(|from| same_machine(from, attempt.url()));
        follow_if(attempt, same)
    })
}

/// Client des requêtes aux serveurs. Il demande des réponses compressées (gzip) et les décompresse : les listes
/// d'une grande bibliothèque pèsent plusieurs mégaoctets en JSON, et bien moins une fois compressées.
pub fn api_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().timeout(Duration::from_secs(30)).redirect(same_host()).build()
}

/// Client des téléchargements pour le hors-ligne : pas de délai total (un film est long à venir), et pas de
/// compression, pour que le serveur annonce la taille du fichier et accepte les reprises.
pub fn download_client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).read_timeout(Duration::from_secs(90)).redirect(same_host()).no_gzip().build()
}

/// La redirection de `from` vers `to` reste-t-elle sur la même machine, sans quitter `https` ?
fn same_machine(from: &reqwest::Url, to: &reqwest::Url) -> bool {
    from.host_str().is_some() && from.host_str() == to.host_str() && !(from.scheme() == "https" && to.scheme() != "https")
}

/// Mises à jour : GitHub redirige le téléchargement des paquets vers son stockage ; seuls ses domaines
/// sont acceptés.
pub fn github_only() -> Policy {
    Policy::custom(|attempt| {
        let github = is_github(attempt.url());
        follow_if(attempt, github)
    })
}

/// Une adresse de GitHub ou de son stockage, en `https`.
fn is_github(url: &reqwest::Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (host == "github.com" || host.ends_with(".github.com") || host.ends_with(".githubusercontent.com"))
}

/// Message d'erreur sans ce qui ne doit ni s'afficher ni s'enregistrer : les paramètres des adresses qu'il cite
/// (une erreur réseau donne l'adresse appelée, et les jetons de Plex ou de Jellyfin y sont en paramètre), et la
/// valeur d'un jeton écrit hors d'une adresse.
pub fn redact(message: &str) -> String {
    let mut out = String::with_capacity(message.len());
    let mut rest = message;
    while let Some(start) = ["http://", "https://"].iter().filter_map(|s| rest.find(s)).min() {
        let (before, url) = rest.split_at(start);
        out.push_str(before);
        let end = url.find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '<' | '>')).unwrap_or(url.len());
        let (url, after) = url.split_at(end);
        out.push_str(url.split(['?', '#']).next().unwrap_or(url));
        rest = after;
    }
    out.push_str(rest);
    for key in ["x-plex-token=", "api_key=", "apikey=", "access_token="] {
        let mut from = 0;
        while let Some(at) = out[from..].to_ascii_lowercase().find(key) {
            let value = from + at + key.len();
            let end = out[value..].find(|c: char| c.is_whitespace() || matches!(c, '&' | ')' | '"' | '\'' | ',' | ';')).map_or(out.len(), |e| value + e);
            out.replace_range(value..end, "…");
            from = value + "…".len();
        }
    }
    out
}

fn follow_if(attempt: Attempt, allowed: bool) -> reqwest::redirect::Action {
    if !allowed {
        attempt.stop()
    } else if attempt.previous().len() > MAX_REDIRECTS {
        attempt.error("too many redirects")
    } else {
        attempt.follow()
    }
}

/// L'adresse `url` est-elle sur le serveur `base` : même schéma, même machine, même port, et sous son chemin (un
/// serveur derrière un proxy inverse, `https://exemple/jellyfin`) ? Seules ces images sont chargées par Maku à la
/// place de la page (`fetch_server_image`) : la page ne peut pas s'en servir pour joindre une autre adresse.
pub fn on_server(base: &str, url: &str) -> bool {
    let (Ok(base), Ok(url)) = (reqwest::Url::parse(base), reqwest::Url::parse(url)) else { return false };
    let prefix = base.path().trim_end_matches('/');
    matches!(url.scheme(), "http" | "https")
        && url.scheme() == base.scheme()
        && url.host_str().is_some()
        && url.host_str() == base.host_str()
        && url.port_or_known_default() == base.port_or_known_default()
        && (url.path() == prefix || url.path().starts_with(&format!("{prefix}/")))
}

/// Taille maximale d'une image chargée par Maku à la place de la page (une affiche, un fond).
const MAX_IMAGE: usize = 20 * 1024 * 1024;

/// Image du serveur `base`, chargée par Maku quand la page n'y arrive pas. La WebView d'Android a sa propre liste
/// d'autorités de certificats (celle du système, figée sur les vieux téléviseurs) et son propre réseau : elle peut
/// échouer là où Maku réussit. Refusée si l'adresse n'est pas sur ce serveur, ou si ce n'est pas une image.
pub async fn fetch_server_image(http: &reqwest::Client, base: &str, url: &str) -> anyhow::Result<(String, Vec<u8>)> {
    if !on_server(base, url) {
        anyhow::bail!(crate::i18n::tr("app.imageNotServer"));
    }
    let resp = http.get(url).timeout(std::time::Duration::from_secs(20)).send().await?.error_for_status()?;
    let mime = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or_default().to_ascii_lowercase();
    if !raster(&mime) {
        anyhow::bail!(crate::i18n::tr("app.imageNotImage"));
    }
    if resp.content_length().is_some_and(|n| n as usize > MAX_IMAGE) {
        anyhow::bail!(crate::i18n::tr("app.imageTooLarge"));
    }
    let bytes = resp.bytes().await?;
    if bytes.len() > MAX_IMAGE {
        anyhow::bail!(crate::i18n::tr("app.imageTooLarge"));
    }
    Ok((mime, bytes.to_vec()))
}

/// Image matricielle ? Les seuls formats que Maku recharge pour la page : un SVG peut porter du script, et il serait
/// servi depuis une origine locale de l'application.
fn raster(mime: &str) -> bool {
    matches!(mime.split(';').next().unwrap_or_default().trim(), "image/jpeg" | "image/jpg" | "image/png" | "image/webp" | "image/gif" | "image/avif")
}

/// La fenêtre peut-elle aller à cette adresse ? Jamais vers un protocole local qui sert du contenu venu d'un serveur
/// (`makuimg`, `asset`) ni vers un fichier : une page ouverte depuis une de ces origines compterait comme une page
/// de l'application, avec ses commandes. Ces protocoles ne servent qu'à des images et des vidéos dans la page.
pub fn may_navigate(url: &reqwest::Url) -> bool {
    let local = |name: &str| url.scheme() == name || url.host_str().is_some_and(|h| h.eq_ignore_ascii_case(&format!("{name}.localhost")));
    !(local("makuimg") || local("asset") || url.scheme() == "file")
}

/// Adresse d'origine d'une image demandée par le protocole `makuimg` : le chemin, sans sa barre, est l'adresse
/// encodée (`convertFileSrc(adresse, "makuimg")` côté page).
pub fn rescued_target(path: &str) -> Option<String> {
    urlencoding::decode(path.trim_start_matches('/')).ok().map(|s| s.into_owned()).filter(|s| s.starts_with("http://") || s.starts_with("https://"))
}

/// L'adresse du serveur en cours, décrite pour le journal de diagnostic sans rien de personnel : schéma, genre
/// d'adresse (locale ou publique, IP, `plex.direct` ou nom de domaine) et port. Ni l'hôte, ni le chemin.
pub fn describe_route(uri: &str) -> String {
    let Ok(url) = reqwest::Url::parse(uri) else { return "adresse illisible".into() };
    let where_ = |local: bool| if local { "locale" } else { "publique" };
    let host = url.host_str().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    let kind = match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => format!("IP {}", where_(is_local_v4(ip))),
        Ok(std::net::IpAddr::V6(ip)) => {
            let first = ip.segments()[0];
            format!("IPv6 {}", where_(ip.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80))
        }
        Err(_) if host.is_empty() => "sans hôte".into(),
        // `10-0-0-2.<id>.plex.direct` : l'adresse IP est écrite dans le nom.
        Err(_) => match host.strip_suffix(".plex.direct").map(|rest| rest.split('.').next().unwrap_or_default().replace('-', ".").parse::<std::net::Ipv4Addr>()) {
            Some(Ok(ip)) => format!("plex.direct, IP {}", where_(is_local_v4(ip))),
            Some(Err(_)) => "plex.direct".into(),
            None => "nom de domaine".into(),
        },
    };
    let port = url.port_or_known_default().map(|p| format!(", port {p}")).unwrap_or_default();
    format!("{} · {kind}{port}", url.scheme())
}

/// L'hôte est-il sur le réseau local (ou la machine elle-même) ? Une adresse IP locale, un nom `plex.direct` qui en
/// écrit une, ou un nom sans domaine public (`nas`, `nas.local`). Un nom de domaine ordinaire ne l'est pas : rien ne
/// dit où il mène.
pub fn local_host(host: &str) -> bool {
    let host = host.trim_start_matches('[').trim_end_matches(']').to_ascii_lowercase();
    match host.parse::<std::net::IpAddr>() {
        Ok(std::net::IpAddr::V4(ip)) => is_local_v4(ip),
        Ok(std::net::IpAddr::V6(ip)) => match ip.to_ipv4_mapped() {
            Some(v4) => is_local_v4(v4),
            None => ip.is_loopback() || (ip.segments()[0] & 0xfe00) == 0xfc00 || (ip.segments()[0] & 0xffc0) == 0xfe80,
        },
        Err(_) => match host.strip_suffix(".plex.direct") {
            Some(rest) => rest.split('.').next().unwrap_or_default().replace('-', ".").parse().is_ok_and(is_local_v4),
            None => !host.is_empty() && (!host.contains('.') || [".local", ".lan", ".home.arpa", ".internal", ".localhost"].iter().any(|end| host.ends_with(end))),
        },
    }
}

/// La route jusqu'au serveur, telle qu'on peut la montrer : ni adresse ni port.
#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    /// Aller-retour d'une petite demande, la connexion étant déjà ouverte ; rien si le serveur ne répond pas.
    pub latency_ms: Option<u64>,
    /// Le serveur est sur le réseau local.
    pub local: bool,
}

/// Mesure la route jusqu'à `base` avec la petite demande `ask`.
pub async fn link(base: &str, ask: impl Fn() -> reqwest::RequestBuilder) -> Link {
    let send = || async { ask().timeout(Duration::from_secs(3)).send().await.ok() };
    // La première demande ouvre la connexion (nom, TCP, TLS) : elle ne compte pas.
    let mut times = vec![];
    if send().await.is_some() {
        for _ in 0..3 {
            let started = std::time::Instant::now();
            if send().await.is_some() {
                times.push(started.elapsed().as_millis() as u64);
            }
        }
    }
    times.sort_unstable();
    Link { latency_ms: times.get(times.len() / 2).copied(), local: is_local(base).await }
}

/// Un nom de domaine ordinaire peut mener au réseau local : on regarde alors l'adresse qu'il donne.
async fn is_local(base: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(base) else { return false };
    let Some(host) = url.host_str() else { return false };
    if local_host(host) {
        return true;
    }
    let to = (host.to_owned(), url.port_or_known_default().unwrap_or(443));
    let lookup = tokio::net::lookup_host(to);
    match tokio::time::timeout(Duration::from_secs(2), lookup).await {
        Ok(Ok(mut found)) => found.next().is_some_and(|a| local_host(&a.ip().to_string())),
        _ => false,
    }
}

/// Adresse IPv4 d'un réseau local (privée, partagée des opérateurs, de la machine, ou attribuée sans serveur DHCP).
fn is_local_v4(ip: std::net::Ipv4Addr) -> bool {
    let [a, b, ..] = ip.octets();
    ip.is_private() || ip.is_loopback() || ip.is_link_local() || (a == 100 && (64..128).contains(&b))
}

/// Dernier échec d'une connexion que plusieurs demandes attendaient ensemble : celles déjà en attente le partagent, au
/// lieu de réessayer (et d'attendre) chacune à son tour. Une demande faite après lui réessaie.
#[derive(Default)]
pub struct SharedFailure(std::sync::Mutex<Option<(std::time::Instant, String)>>);

impl SharedFailure {
    pub fn note(&self, error: &anyhow::Error) {
        *self.0.lock().unwrap() = Some((std::time::Instant::now(), format!("{error:#}")));
    }

    /// Le message, si l'échec est arrivé après `asked`.
    pub fn since(&self, asked: std::time::Instant) -> Option<String> {
        self.0.lock().unwrap().as_ref().filter(|(at, _)| *at >= asked).map(|(_, message)| message.clone())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn mesure_de_la_route() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let n = count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf).await;
                // L'ouverture est lente, les suivantes non : seules celles-ci sont mesurées.
                tokio::time::sleep(Duration::from_millis(if n == 0 { 900 } else { 30 })).await;
                let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            }
        });
        let http = reqwest::Client::new();
        let found = link(&base, || http.get(&base)).await;
        assert!(found.local);
        assert!(found.latency_ms.is_some_and(|ms| (25..700).contains(&ms)), "{found:?}");
        assert_eq!(seen.load(std::sync::atomic::Ordering::SeqCst), 4);

        // Plus personne à cette adresse : pas de mesure, et pas d'attente de plus.
        let gone = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
        let gone = format!("http://{gone}");
        assert_eq!(link(&gone, || http.get(&gone)).await, Link { latency_ms: None, local: true });
        // Une adresse publique, écrite telle quelle : aucun nom à chercher.
        assert!(!is_local("https://203.0.113.5:8443").await);
        assert!(!is_local("pas une adresse").await);
    }

    #[test]
    fn images_du_seul_serveur_en_cours() {
        let base = "https://10-0-0-2.abc.plex.direct:32400";
        assert!(on_server(base, "https://10-0-0-2.abc.plex.direct:32400/photo/:/transcode?width=300&url=%2Flibrary&X-Plex-Token=t"));
        // Autre schéma, autre port, autre machine (même au nom voisin) : refusé.
        assert!(!on_server(base, "http://10-0-0-2.abc.plex.direct:32400/photo"));
        assert!(!on_server(base, "https://10-0-0-2.abc.plex.direct:8443/photo"));
        assert!(!on_server(base, "https://10-0-0-2.abc.plex.direct.attaquant.invalid:32400/photo"));
        assert!(!on_server(base, "https://169.254.169.254:32400/latest/meta-data/"));
        assert!(!on_server(base, "file:///etc/passwd"));
        assert!(!on_server(base, "pas une adresse"));
        // Port par défaut écrit ou non : le même.
        assert!(on_server("https://media.example", "https://media.example:443/Items/1/Images/Primary"));
        // Derrière un proxy inverse : seulement sous le chemin du serveur.
        let proxied = "https://media.example/jellyfin/";
        assert!(on_server(proxied, "https://media.example/jellyfin/Items/1/Images/Primary?api_key=k"));
        assert!(!on_server(proxied, "https://media.example/autre/image.png"));
        assert!(!on_server(proxied, "https://media.example/jellyfinx/image.png"));
    }

    #[tokio::test]
    async fn image_chargee_par_maku() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let (kind, body): (&str, &[u8]) = if text.starts_with("GET /photo") {
                    ("image/jpeg", b"\xff\xd8\xff image")
                } else if text.starts_with("GET /dessin") {
                    ("image/svg+xml", b"<svg onload=\"x()\"/>")
                } else if text.starts_with("GET /png") {
                    ("image/png; charset=binary", b"png")
                } else {
                    ("text/html", b"<html>")
                };
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all(head.as_bytes()).await;
                let _ = s.write_all(body).await;
            }
        });
        let http = reqwest::Client::new();
        let (mime, bytes) = fetch_server_image(&http, &base, &format!("{base}/photo/:/transcode?url=x")).await.unwrap();
        assert_eq!((mime.as_str(), bytes.as_slice()), ("image/jpeg", b"\xff\xd8\xff image".as_slice()));
        // Une page, pas une image : refusée.
        let page = fetch_server_image(&http, &base, &format!("{base}/web/index.html")).await.err().unwrap().to_string();
        assert_eq!(page, crate::i18n::tr("app.imageNotImage"));
        // Un dessin vectoriel peut porter du script : refusé lui aussi. Un format photo suivi d'un paramètre passe.
        let drawing = fetch_server_image(&http, &base, &format!("{base}/dessin.svg")).await.err().unwrap().to_string();
        assert_eq!(drawing, crate::i18n::tr("app.imageNotImage"));
        assert!(fetch_server_image(&http, &base, &format!("{base}/png")).await.is_ok());
        // Hors du serveur : refusée sans rien demander.
        let away = fetch_server_image(&http, &base, "http://127.0.0.2:1/photo").await.err().unwrap().to_string();
        assert_eq!(away, crate::i18n::tr("app.imageNotServer"));
    }

    #[test]
    fn hote_du_reseau_local() {
        for local in ["192.168.1.20", "10.0.0.2", "172.16.4.4", "127.0.0.1", "169.254.3.3", "100.100.1.1", "[fe80::1]", "fd00::2", "::1", "::ffff:10.0.0.4", "10-0-0-2.abc.plex.direct", "nas", "NAS.local", "serveur.lan", "localhost"] {
            assert!(local_host(local), "{local}");
        }
        for away in ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2001:db8::1", "::ffff:8.8.8.8", "8-8-8-8.abc.plex.direct", "abc.plex.direct", "exemple.fr", "nas.exemple.fr", "local.exemple.fr", "10.0.0.2.exemple.fr", ""] {
            assert!(!local_host(away), "{away}");
        }
    }

    #[test]
    fn pas_de_navigation_vers_les_protocoles_locaux() {
        let go = |u: &str| may_navigate(&reqwest::Url::parse(u).unwrap());
        // L'application elle-même, et le web (bande-annonce dans son cadre).
        for ok in ["tauri://localhost/", "http://tauri.localhost/index.html", "https://tauri.localhost/", "http://localhost:1420/", "https://www.youtube-nocookie.com/embed/x", "about:blank"] {
            assert!(go(ok), "{ok}");
        }
        // Contenu venu d'un serveur, servi par un protocole local (les deux formes, selon le système), et fichiers.
        for no in ["makuimg://localhost/https%3A%2F%2Fs%2Fa.svg", "http://makuimg.localhost/x", "https://MAKUIMG.localhost/x", "asset://localhost/C%3A/x.html", "http://asset.localhost/x.html", "file:///C:/x.html"] {
            assert!(!go(no), "{no}");
        }
    }

    #[test]
    fn adresse_d_origine_du_protocole_makuimg() {
        let url = "https://10-0-0-2.abc.plex.direct:32400/photo/:/transcode?width=300&url=%2Flibrary%2Fmetadata%2F7%2Fthumb&X-Plex-Token=t";
        let path = format!("/{}", urlencoding::encode(url));
        assert_eq!(rescued_target(&path).as_deref(), Some(url));
        assert_eq!(rescued_target("/file%3A%2F%2F%2Fetc%2Fpasswd"), None);
        assert_eq!(rescued_target("/"), None);
    }

    #[test]
    fn adresse_du_serveur_decrite_sans_l_hote() {
        assert_eq!(describe_route("https://10-0-0-2.0123456789abcdef.plex.direct:32400"), "https · plex.direct, IP locale, port 32400");
        assert_eq!(describe_route("https://203-0-113-7.0123456789abcdef.plex.direct:32400"), "https · plex.direct, IP publique, port 32400");
        assert_eq!(describe_route("http://192.168.1.20:32400"), "http · IP locale, port 32400");
        assert_eq!(describe_route("http://100.80.1.2:8096"), "http · IP locale, port 8096");
        assert_eq!(describe_route("http://203.0.113.7:32400"), "http · IP publique, port 32400");
        assert_eq!(describe_route("https://media.example/jellyfin"), "https · nom de domaine, port 443");
        assert_eq!(describe_route("http://[fd00::2]:8096"), "http · IPv6 locale, port 8096");
        for uri in ["https://10-0-0-2.0123456789abcdef.plex.direct:32400", "https://media.example/jellyfin"] {
            let line = describe_route(uri);
            assert!(!line.contains("0123456789abcdef") && !line.contains("media.example") && !line.contains("jellyfin"), "{line}");
        }
    }

    async fn redirect(policy: Policy, from: &str, to: &str) -> bool {
        // Petit serveur local qui répond une redirection vers `to`.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let to = to.to_owned();
        tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 1024];
            let _ = s.read(&mut buf).await;
            let resp = format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
            let _ = s.write_all(resp.as_bytes()).await;
        });
        let client = reqwest::Client::builder().redirect(policy).build().unwrap();
        let url = from.replace("PORT", &port.to_string());
        let resp = client.get(url).send().await;
        // Redirection non suivie : la réponse 302 revient telle quelle.
        !matches!(resp, Ok(r) if r.status() == 302)
    }

    /// Petit serveur local : rend ce que le client a envoyé, et lui répond un corps compressé en gzip.
    async fn asked_gzip(client: reqwest::Client) -> (String, reqwest::Result<serde_json::Value>) {
        // {"titre":"Marées","annee":2021}, compressé.
        const BODY: [u8; 52] = [
            31, 139, 8, 0, 0, 0, 0, 0, 0, 10, 171, 86, 42, 201, 44, 41, 74, 85, 178, 82, 242, 77, 44, 58, 188, 50, 181, 88, 73, 71, 41, 49, 47, 47, 53, 85, 201, 202, 200, 192, 200,
            176, 22, 0, 96, 47, 236, 68, 32, 0, 0, 0,
        ];
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = tokio::spawn(async move {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            let (mut s, _) = listener.accept().await.unwrap();
            let mut buf = [0u8; 2048];
            let n = s.read(&mut buf).await.unwrap();
            let head = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", BODY.len());
            let _ = s.write_all(head.as_bytes()).await;
            let _ = s.write_all(&BODY).await;
            String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase()
        });
        let resp = client.get(format!("http://127.0.0.1:{port}/liste")).send().await.unwrap();
        let json = resp.json::<serde_json::Value>().await;
        (seen.await.unwrap(), json)
    }

    #[tokio::test]
    async fn les_reponses_des_serveurs_sont_demandees_compressees() {
        let (request, json) = asked_gzip(api_client().unwrap()).await;
        assert!(request.contains("accept-encoding: gzip"), "{request}");
        assert_eq!(json.unwrap()["titre"], "Marées");
    }

    #[tokio::test]
    async fn les_telechargements_ne_demandent_pas_de_compression() {
        let (request, json) = asked_gzip(download_client().unwrap()).await;
        assert!(!request.contains("accept-encoding"), "{request}");
        // Le corps n'est pas décompressé : le fichier est écrit tel que le serveur l'envoie.
        assert!(json.is_err());
    }

    #[test]
    fn redact_removes_tokens_from_errors() {
        // Erreur de reqwest : l'adresse appelée, avec le jeton en paramètre.
        let e = "error sending request for url (http://10.0.0.2:32400/library/parts/1/file.mkv?download=1&X-Plex-Token=SECRET): connection closed";
        assert_eq!(redact(e), "error sending request for url (http://10.0.0.2:32400/library/parts/1/file.mkv): connection closed");
        assert_eq!(redact("HTTP 404 pour https://j.example/Videos/a/stream?api_key=SECRET&Static=true"), "HTTP 404 pour https://j.example/Videos/a/stream");
        // Deux adresses, et un jeton hors d'une adresse.
        let two = redact("de http://a/x?t=SECRET vers https://b/y?u=SECRET ; X-Plex-Token=SECRET, fin");
        assert_eq!(two, "de http://a/x vers https://b/y ; X-Plex-Token=…, fin");
        assert!(!redact("api_key=SECRET").contains("SECRET"));
        // Rien à retirer : le message reste tel quel.
        assert_eq!(redact("Serveur injoignable (délai dépassé)"), "Serveur injoignable (délai dépassé)");
    }

    #[tokio::test]
    async fn reqwest_error_is_redacted() {
        // Port fermé : l'erreur de reqwest cite l'adresse, jeton compris.
        let e = reqwest::Client::new().get("http://127.0.0.1:9/file?X-Plex-Token=SECRET").send().await.unwrap_err();
        let shown = redact(&format!("{:#}", anyhow::Error::from(e)));
        assert!(shown.contains("http://127.0.0.1:9/file"), "{shown}");
        assert!(!shown.contains("SECRET"), "{shown}");
    }

    #[test]
    fn same_machine_rules() {
        let url = |s: &str| reqwest::Url::parse(s).unwrap();
        // Même machine : de http vers https (proxy inverse), un autre chemin, un autre port.
        assert!(same_machine(&url("http://serveur.example/a"), &url("https://serveur.example/a")));
        assert!(same_machine(&url("https://serveur.example/a"), &url("https://serveur.example/b?x=1")));
        assert!(same_machine(&url("http://10.0.0.2:32400/"), &url("http://10.0.0.2:8443/")));
        // Jamais de https vers http : le jeton repartirait en clair.
        assert!(!same_machine(&url("https://serveur.example/a"), &url("http://serveur.example/a")));
        // Jamais vers une autre machine, même au nom voisin.
        assert!(!same_machine(&url("https://serveur.example/"), &url("https://autre.example/")));
        assert!(!same_machine(&url("https://serveur.example/"), &url("https://serveur.example.attaquant.invalid/")));
        assert!(!same_machine(&url("https://serveur.example/"), &url("https://sous.serveur.example/")));
        assert!(!same_machine(&url("http://10.0.0.2/"), &url("http://169.254.169.254/latest/meta-data/")));
    }

    #[test]
    fn github_rules() {
        let url = |s: &str| reqwest::Url::parse(s).unwrap();
        for ok in ["https://github.com/yanutros/maku/releases", "https://api.github.com/repos/x", "https://objects.githubusercontent.com/a", "https://release-assets.githubusercontent.com/a"] {
            assert!(is_github(&url(ok)), "{ok}");
        }
        // Pas en http, ni sur un domaine qui ressemble à GitHub.
        for refused in ["http://github.com/x", "https://github.com.attaquant.invalid/x", "https://fauxgithub.com/x", "https://githubusercontent.com.attaquant.invalid/x", "https://attaquant.invalid/github.com", "https://10.0.0.2/"] {
            assert!(!is_github(&url(refused)), "{refused}");
        }
    }

    #[tokio::test]
    async fn same_host_stops_other_hosts() {
        assert!(!redirect(same_host(), "http://127.0.0.1:PORT/", "http://169.254.169.254/latest/meta-data/").await);
        assert!(!redirect(same_host(), "http://127.0.0.1:PORT/", "http://localhost:9/").await);
    }

    #[tokio::test]
    async fn same_host_follows_same_machine() {
        // Même machine, autre port (fermé) : la redirection est tentée, donc la requête échoue.
        assert!(redirect(same_host(), "http://127.0.0.1:PORT/", "http://127.0.0.1:9/").await);
    }

    #[tokio::test]
    async fn github_only_stops_elsewhere() {
        assert!(!redirect(github_only(), "http://127.0.0.1:PORT/", "http://127.0.0.1:9/").await);
    }

    #[test]
    fn echec_partage_par_ceux_qui_attendaient() {
        let failure = SharedFailure::default();
        let waiting = std::time::Instant::now();
        assert_eq!(failure.since(waiting), None);
        std::thread::sleep(std::time::Duration::from_millis(5));
        failure.note(&anyhow::anyhow!("injoignable"));
        assert_eq!(failure.since(waiting).as_deref(), Some("injoignable"));
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Demandé après l'échec : on réessaie.
        assert_eq!(failure.since(std::time::Instant::now()), None);
    }
}
