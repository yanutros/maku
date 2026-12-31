//! Maku Server : relais Seerr, Tracearr et Kavita, installé à côté d'un serveur Plex, Jellyfin ou Emby.
//!
//! Seerr et Tracearr restent sur le réseau local ; seul ce relais est joignable, et il ne laisse passer
//! que les utilisateurs du serveur multimédia : chaque appel porte le jeton de l'utilisateur
//! (`X-Maku-Token`), vérifié auprès du serveur. Il transmet ensuite l'appel tel quel (cookies de
//! session compris) : Seerr et Tracearr voient le compte de l'utilisateur, avec ses droits.
//!
//! - `GET /maku/info` : ce que le relais propose (sans jeton), pour que Maku le reconnaisse. Avec `MAKU_KEY`,
//!   il y prouve aussi son identité : Maku lui envoie un nombre au hasard, qu'il signe (voir `proof`).
//! - `/seerr/api/v1/…` et `/tracearr/api/v1/…` : l'API de chacun, et rien d'autre (ni leur site web).
//! - `/maku/kavita…` et `/kavita/api/…` : un compte Kavita par utilisateur, et l'API de Kavita (voir `kavita`).
//! - `GET /maku/calendar` : les sorties attendues par Radarr et Sonarr, en lecture seule (voir `calendar`).
//! - `/maku/remote/…` : la musique d'un appareil pilotée depuis un autre du même compte (voir `remote`).

mod auth;
mod calendar;
mod kavita;
mod proof;
mod proxy;
mod remote;
mod who;

use anyhow::{bail, Context, Result};
use axum::extract::{Query, State};
use axum::extract::DefaultBodyLimit;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

const VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Plex,
    Jellyfin,
    Emby,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Kind::Plex => "plex",
            Kind::Jellyfin => "jellyfin",
            Kind::Emby => "emby",
        }
    }
}

pub struct Config {
    pub kind: Kind,
    /// Adresse du serveur multimédia, vue depuis le relais.
    pub media: String,
    pub seerr: Option<String>,
    pub tracearr: Option<String>,
    /// Kavita, et la clé d'API de son administrateur (`KAVITA_URL`, `KAVITA_KEY`).
    pub kavita: Option<(String, String)>,
    /// Radarr et Sonarr, chacun avec sa clé d'API (`RADARR_URL` et `RADARR_KEY`, `SONARR_URL` et `SONARR_KEY`) :
    /// le calendrier des sorties. Les clés ne sortent jamais du relais.
    pub radarr: Option<(String, String)>,
    pub sonarr: Option<(String, String)>,
    /// Dossier où le relais garde les comptes Kavita (`MAKU_DATA`, par défaut `/data`).
    pub data: PathBuf,
    /// plex.tv, qui dit à qui appartient un jeton Plex (remplacé dans les tests).
    pub plextv: String,
    pub listen: SocketAddr,
    /// Graine de la clé du relais, tirée de `MAKU_KEY` (voir `proof`). Sans elle, le relais ne prouve rien.
    pub key: Option<[u8; 32]>,
}

impl Config {
    /// Lue dans l'environnement : `PLEX_URL`, `JELLYFIN_URL` ou `EMBY_URL` (un seul), `SEERR_URL`,
    /// `TRACEARR_URL`, `KAVITA_URL` et `KAVITA_KEY`, `RADARR_URL` et `RADARR_KEY`, `SONARR_URL` et `SONARR_KEY`,
    /// `MAKU_DATA` (par défaut `/data`), `MAKU_LISTEN` (par défaut `0.0.0.0:32700`) et `MAKU_KEY` (phrase secrète,
    /// facultative).
    pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<Self> {
        let url = |key: &str| -> Result<Option<String>> {
            let Some(v) = get(key).map(|v| v.trim().trim_end_matches('/').to_owned()).filter(|v| !v.is_empty()) else {
                return Ok(None);
            };
            let parsed = reqwest::Url::parse(&v).with_context(|| format!("{key} : adresse invalide ({v})"))?;
            if !matches!(parsed.scheme(), "http" | "https") {
                bail!("{key} : l'adresse doit commencer par http:// ou https://");
            }
            Ok(Some(v))
        };
        let servers: Vec<(Kind, String)> = [(Kind::Plex, "PLEX_URL"), (Kind::Jellyfin, "JELLYFIN_URL"), (Kind::Emby, "EMBY_URL")]
            .into_iter()
            .filter_map(|(k, key)| url(key).transpose().map(|v| v.map(|v| (k, v))))
            .collect::<Result<_>>()?;
        let (kind, media) = match servers.len() {
            1 => servers.into_iter().next().unwrap(),
            0 => bail!("indiquez l'adresse du serveur : PLEX_URL, JELLYFIN_URL ou EMBY_URL"),
            _ => bail!("un seul serveur à la fois : PLEX_URL, JELLYFIN_URL ou EMBY_URL"),
        };
        let seerr = url("SEERR_URL")?;
        let tracearr = url("TRACEARR_URL")?;
        // Un service que le relais interroge avec une clé d'API : son adresse et sa clé vont ensemble.
        let keyed = |url_key: &str, key_key: &str, whose: &str| -> Result<Option<(String, String)>> {
            let key = get(key_key).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty());
            Ok(match (url(url_key)?, key) {
                (Some(u), Some(k)) if k.len() <= 256 && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') => Some((u, k)),
                (Some(_), Some(_)) => bail!("{key_key} : clé invalide (lettres, chiffres et tirets)"),
                (Some(_), None) => bail!("{key_key} : indiquez la clé d'API {whose}"),
                (None, Some(_)) => bail!("{url_key} : indiquez l'adresse {whose}"),
                (None, None) => None,
            })
        };
        let kavita = keyed("KAVITA_URL", "KAVITA_KEY", "de l'administrateur de Kavita")?;
        let radarr = keyed("RADARR_URL", "RADARR_KEY", "de Radarr")?;
        let sonarr = keyed("SONARR_URL", "SONARR_KEY", "de Sonarr")?;
        if seerr.is_none() && tracearr.is_none() && kavita.is_none() && radarr.is_none() && sonarr.is_none() {
            bail!("rien à relayer : indiquez SEERR_URL, TRACEARR_URL, KAVITA_URL, RADARR_URL ou SONARR_URL");
        }
        let data = PathBuf::from(get("MAKU_DATA").map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()).unwrap_or_else(|| "/data".into()));
        let listen = get("MAKU_LISTEN").unwrap_or_else(|| "0.0.0.0:32700".into());
        let listen = listen.parse().with_context(|| format!("MAKU_LISTEN : adresse invalide ({listen})"))?;
        let key = match get("MAKU_KEY").map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
            Some(phrase) if phrase.chars().count() < proof::MIN_PHRASE => {
                bail!("MAKU_KEY : au moins {} caractères, tirés au hasard (par exemple avec « openssl rand -hex 24 »)", proof::MIN_PHRASE)
            }
            Some(phrase) => Some(proof::seed(&phrase)),
            None => None,
        };
        Ok(Config { kind, media, seerr, tracearr, kavita, radarr, sonarr, data, plextv: "https://plex.tv".into(), listen, key })
    }
}

pub struct App {
    pub cfg: Config,
    pub http: reqwest::Client,
    pub auth: auth::Cache,
    /// Clé du relais, s'il en a une (`MAKU_KEY`).
    pub signer: Option<proof::Signer>,
    /// Kavita, s'il est relayé : ses comptes par utilisateur.
    pub kavita: Option<kavita::Kavita>,
    /// Calendrier des sorties : les dernières réponses de Radarr et Sonarr.
    pub calendar: calendar::Cache,
    /// À qui sont les jetons déjà vus.
    pub who: who::Cache,
    /// Musique entre appareils : ceux qui sont là, et ce qu'ils jouent.
    pub remote: remote::Hub,
}

pub type Shared = Arc<App>;

pub fn app(cfg: Config) -> Result<Router> {
    let http = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        // Les redirections sont rendues à Maku telles quelles.
        .redirect(reqwest::redirect::Policy::none())
        .build()?;
    let signer = cfg.key.as_ref().map(proof::Signer::new).transpose()?;
    let kavita = cfg.kavita.clone().map(|(url, key)| kavita::Kavita::open(url, key, cfg.data.clone())).transpose()?;
    let state = Arc::new(App { cfg, http, auth: auth::Cache::default(), signer, kavita, calendar: calendar::Cache::default(), who: who::Cache::default(), remote: remote::Hub::default() });
    Ok(Router::new()
        .route("/", get(|| async { format!("Maku Server {VERSION}\n") }))
        .route("/maku/info", get(info))
        .route("/maku/calendar", get(calendar::list))
        .route("/maku/kavita", get(kavita::session))
        .route("/maku/kavita/admin", get(kavita::admin_list))
        .route("/maku/kavita/admin/users/{id}", put(kavita::admin_set))
        .route("/maku/remote/state", post(remote::state).layer(DefaultBodyLimit::max(remote::MAX_BODY)))
        .route("/maku/remote/wait", get(remote::wait))
        .route("/maku/remote/command", post(remote::send).layer(DefaultBodyLimit::max(remote::MAX_BODY)))
        .fallback(proxy::forward)
        .with_state(state))
}

/// Ce que propose le relais, et l'identité du serveur multimédia (pour que Maku vérifie qu'il est
/// bien celui de son serveur).
///
/// L'identifiant du serveur est public : le donner ne prouve rien. Avec `MAKU_KEY`, le relais annonce donc sa clé
/// publique (`key`) et signe le nombre au hasard que Maku lui envoie (`?challenge=`, réponse dans `proof`). Maku
/// retient la clé à la première rencontre, et n'envoie ensuite son jeton qu'à qui sait signer avec elle.
async fn info(State(app): State<Shared>, Query(q): Query<HashMap<String, String>>) -> Json<Value> {
    let id = auth::server_id(&app).await;
    let mut out = json!({
        "app": "maku-server",
        "version": VERSION,
        "server": app.cfg.kind.name(),
        "id": id,
        "seerr": app.cfg.seerr.is_some(),
        "tracearr": app.cfg.tracearr.is_some(),
        "kavita": app.cfg.kavita.is_some(),
        "calendar": app.cfg.radarr.is_some() || app.cfg.sonarr.is_some(),
        "remote": true,
    });
    if let Some(signer) = &app.signer {
        out["key"] = json!(signer.public());
        if let Some(challenge) = q.get("challenge").and_then(|c| proof::challenge(c)) {
            out["proof"] = json!(signer.sign(app.cfg.kind.name(), id.as_deref().unwrap_or(""), &challenge));
        }
    }
    Json(out)
}

#[tokio::main]
async fn main() {
    let cfg = match Config::from_env(|k| std::env::var(k).ok()) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Maku Server : {e:#}");
            std::process::exit(2);
        }
    };
    let listen = cfg.listen;
    println!(
        "Maku Server {VERSION} : {} {} ; Seerr {} ; Tracearr {} ; Kavita {} ; Radarr {} ; Sonarr {} ; écoute sur {listen}",
        cfg.kind.name(),
        cfg.media,
        cfg.seerr.as_deref().unwrap_or("non"),
        cfg.tracearr.as_deref().unwrap_or("non"),
        cfg.kavita.as_ref().map(|(u, _)| u.as_str()).unwrap_or("non"),
        cfg.radarr.as_ref().map(|(u, _)| u.as_str()).unwrap_or("non"),
        cfg.sonarr.as_ref().map(|(u, _)| u.as_str()).unwrap_or("non"),
    );
    if cfg.key.is_none() {
        println!("Maku Server : sans MAKU_KEY, le relais ne prouve pas son identité à Maku (voir le README).");
    }
    let router = match app(cfg) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Maku Server : {e:#}");
            std::process::exit(1);
        }
    };
    let listener = match tokio::net::TcpListener::bind(listen).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Maku Server : impossible d'écouter sur {listen} : {e}");
            if e.kind() == std::io::ErrorKind::AddrInUse {
                eprintln!("Maku Server : ce port est déjà pris par un autre programme ; choisissez-en un autre avec MAKU_LISTEN (par exemple 0.0.0.0:32701).");
            }
            std::process::exit(1);
        }
    };
    let server = axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).with_graceful_shutdown(shutdown());
    if let Err(e) = server.await {
        eprintln!("Maku Server : {e}");
        std::process::exit(1);
    }
}

/// Arrêt propre sur Ctrl+C, ou sur SIGTERM (`docker stop`).
async fn shutdown() {
    let ctrl_c = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    #[cfg(unix)]
    let term = async {
        if let Ok(mut s) = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod tests_calendar;
#[cfg(test)]
mod tests_kavita;
#[cfg(test)]
mod tests_remote;
