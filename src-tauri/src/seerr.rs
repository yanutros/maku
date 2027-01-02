use anyhow::{anyhow, bail, Result};
use reqwest::cookie::{CookieStore, Jar};
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

const TMDB_IMAGES: &str = "https://image.tmdb.org/t/p";

/// Statut Seerr « demandé » (2) ; les autres : 3 en cours, 4 partiel, 5 disponible.
const STATUS_PENDING: u8 = 2;

/// Client Seerr. La session est ouverte avec le compte de l'utilisateur (jeton Plex, ou
/// identifiant Jellyfin dont seuls les cookies de session sont gardés) : les demandes sont
/// faites à son nom, avec ses quotas et ses droits.
pub struct Seerr {
    http: Client,
    cookies: Arc<Jar>,
    base: String,
    /// Pour rouvrir la session Plex quand elle expire ; sans lui (Jellyfin), il faut se reconnecter.
    plex_token: Option<String>,
    /// Par le plugin Maku de Jellyfin : pas de session, le plugin agit sous le compte Seerr de l'utilisateur.
    plugin: bool,
    pace: std::sync::Mutex<Pace>,
}

/// Rythme des lectures. Un proxy protégé (CrowdSec, règle « http-crawl-non_statics ») bannit pour des heures l'adresse
/// qui ouvre d'affilée plus de 40 pages de noms différents, moins deux par seconde. Seerr n'ayant qu'une adresse par
/// titre, Découvrir puis quelques fiches y suffisaient. Maku tient le même compte et attend avant d'y arriver ; la marge
/// sert à ce qui passe par le même domaine (Tracearr, Kavita, images).
#[derive(Default)]
struct Pace {
    level: f64,
    last: Option<std::time::Instant>,
    seen: std::collections::HashSet<String>,
}

const PACE_BURST: f64 = 30.0;
const PACE_PER_SECOND: f64 = 2.0;

impl Pace {
    /// Temps à attendre avant de lire ce chemin.
    fn wait(&mut self, path: &str, now: std::time::Instant) -> Duration {
        if let Some(last) = self.last {
            self.level = (self.level - now.duration_since(last).as_secs_f64() * PACE_PER_SECOND).max(0.0);
        }
        self.last = Some(now);
        if self.level == 0.0 {
            self.seen.clear();
        }
        let name = path.split('?').next().unwrap_or_default().rsplit('/').next().unwrap_or_default();
        // Le même nom ne compte qu'une fois : les pages d'une grille, un titre revu.
        if !self.seen.insert(name.to_owned()) {
            return Duration::ZERO;
        }
        self.level += 1.0;
        Duration::from_secs_f64((self.level - PACE_BURST).max(0.0) / PACE_PER_SECOND)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawResult {
    id: u64,
    media_type: String,
    title: Option<String>,
    name: Option<String>,
    poster_path: Option<String>,
    backdrop_path: Option<String>,
    release_date: Option<String>,
    first_air_date: Option<String>,
    overview: Option<String>,
    vote_average: Option<f32>,
    media_info: Option<RawMediaInfo>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RawMediaInfo {
    status: Option<u8>,
    seasons: Vec<RawSeasonStatus>,
    requests: Vec<RawRequest>,
    /// Ce que Radarr ou Sonarr télécharge pour ce titre (et sa version 4K).
    #[serde(rename = "downloadStatus")]
    download_status: Value,
    #[serde(rename = "downloadStatus4k")]
    download_status4k: Value,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSeasonStatus {
    season_number: u32,
    status: u8,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct RawRequest {
    /// 1 = en attente d'approbation, 2 = approuvée, 3 = refusée.
    status: u8,
    seasons: Vec<RawRequestSeason>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRequestSeason {
    season_number: u32,
}

#[derive(Deserialize)]
struct RawPage {
    results: Vec<RawResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTv {
    #[serde(default)]
    seasons: Vec<RawSeason>,
    media_info: Option<RawMediaInfo>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSeason {
    season_number: u32,
    name: Option<String>,
    episode_count: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrMedia {
    pub tmdb_id: u64,
    pub media_type: String,
    pub title: String,
    pub year: Option<String>,
    pub overview: Option<String>,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
    pub rating: Option<f32>,
    /// 0 = inconnu de Seerr, 2 demandé, 3 en cours, 4 partiel, 5 disponible.
    pub status: u8,
    /// Téléchargements en cours de Radarr ou de Sonarr (un par épisode), que Seerr relit chaque minute.
    pub downloads: Vec<Download>,
}

/// Un téléchargement de Radarr ou de Sonarr. Les épisodes d'une saison complète partagent le même `id`.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Download {
    pub id: String,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub is4k: bool,
    pub size: u64,
    pub size_left: u64,
    /// État donné par Radarr ou Sonarr : « downloading », « queued », « paused », « completed », « warning »…
    pub status: String,
    /// Heure de fin estimée, quand elle est connue.
    pub eta: Option<String>,
}

/// Téléchargements d'un titre, version ordinaire puis version 4K.
fn downloads(normal: &Value, uhd: &Value) -> Vec<Download> {
    let bytes = |v: &Value| v.as_f64().unwrap_or(0.0).max(0.0) as u64;
    let number = |v: &Value| v.as_u64().map(|n| n as u32);
    [(normal, false), (uhd, true)]
        .into_iter()
        .flat_map(|(list, is4k)| list.as_array().into_iter().flatten().map(move |d| (d, is4k)))
        .map(|(d, is4k)| Download {
            id: d["downloadId"].as_str().unwrap_or_default().to_owned(),
            season: number(&d["episode"]["seasonNumber"]),
            episode: number(&d["episode"]["episodeNumber"]),
            is4k,
            size: bytes(&d["size"]),
            size_left: bytes(&d["sizeLeft"]),
            status: d["status"].as_str().unwrap_or_default().to_lowercase(),
            eta: d["estimatedCompletionTime"].as_str().map(str::to_owned),
        })
        .collect()
}

/// Où en est un titre demandé : son état, et ce qui se télécharge.
#[derive(Serialize)]
pub struct Progress {
    pub status: u8,
    pub downloads: Vec<Download>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrSeason {
    pub season_number: u32,
    pub name: String,
    pub episode_count: u32,
    pub status: u8,
}

/// Les réglages publics viennent-ils d'un Seerr ? Il dit toujours s'il est configuré (`initialized`) ; une autre
/// application (un serveur Jellyfin, par exemple, à l'adresse saisie par erreur) ne répond pas, ou pas cela.
fn is_seerr(public: &Value) -> bool {
    public.get("initialized").is_some_and(Value::is_boolean)
}

/// Ce moyen de connexion (`localLogin` : par mot de passe ; `mediaServerLogin` : avec le compte du serveur) est-il
/// ouvert ? Un Seerr qui n'en dit rien (version d'avant) est réputé l'accepter.
fn login_allowed(public: &Value, method: &str) -> bool {
    public[method].as_bool().unwrap_or(true)
}

impl Seerr {
    fn new(base: &str, plex_token: Option<String>, saved_cookies: Option<&str>, relay: Option<crate::maku_server::Relay>) -> Result<Self> {
        let plugin = relay.as_ref().is_some_and(|r| r.is_plugin());
        let base = base.trim_end_matches('/').to_string();
        let cookies = Arc::new(Jar::default());
        if let Ok(url) = Url::parse(&base) {
            for pair in saved_cookies.unwrap_or_default().split("; ").filter(|p| p.contains('=')) {
                cookies.add_cookie_str(&format!("{pair}; Path=/"), &url);
            }
        }
        let http = Client::builder()
            .cookie_provider(cookies.clone())
            .default_headers(crate::maku_server::relay_headers(relay))
            .timeout(Duration::from_secs(20))
            .redirect(crate::net::same_host())
            .build()?;
        Ok(Seerr { http, cookies, base, plex_token, plugin, pace: Default::default() })
    }

    /// Session enregistrée (compte Jellyfin) si elle existe, sinon connexion avec le jeton Plex. Par le plugin Maku de
    /// Jellyfin, ni l'un ni l'autre : le plugin agit sous le compte Seerr de l'utilisateur.
    pub async fn connect(base: &str, plex_token: Option<String>, saved_cookies: Option<&str>, relay: Option<crate::maku_server::Relay>) -> Result<Self> {
        if relay.as_ref().is_some_and(|r| r.is_plugin()) {
            let seerr = Self::new(base, None, None, relay)?;
            // Vérifie tout de suite que le compte est reconnu (sinon l'erreur viendrait à la première demande).
            seerr.request(Method::GET, "/auth/me", None).await?;
            return Ok(seerr);
        }
        if saved_cookies.is_some() {
            return Self::new(base, plex_token, saved_cookies, relay);
        }
        if plex_token.is_none() {
            bail!(crate::i18n::tr("seerr.plexRequired"));
        }
        let seerr = Self::new(base, plex_token, None, relay)?;
        seerr.login().await?;
        Ok(seerr)
    }

    /// Connexion à l'adresse d'une invitation. `passwords` : le serveur de l'utilisateur est un Jellyfin ou un Emby, dont
    /// Seerr demande l'identifiant et le mot de passe. Renvoie alors `None`, sauf par le plugin Maku, ou si un jeton
    /// Plex, gardé d'une autre connexion, suffit à ce Seerr.
    pub async fn connect_invited(base: &str, plex_token: Option<String>, passwords: bool, relay: Option<crate::maku_server::Relay>) -> Result<Option<Self>> {
        let plugin = relay.as_ref().is_some_and(|r| r.is_plugin());
        if plugin || !passwords {
            return Self::connect(base, plex_token, None, relay).await.map(Some);
        }
        if plex_token.is_none() {
            return Ok(None);
        }
        Ok(Self::connect(base, plex_token, None, relay).await.ok())
    }

    /// Connexion sans Plex (compte Jellyfin, ou compte local de Seerr) : le mot de passe sert une fois, la session est gardée
    /// (`saved_cookies`).
    pub async fn connect_jellyfin(base: &str, username: &str, password: &str, relay: Option<crate::maku_server::Relay>) -> Result<Self> {
        let seerr = Self::new(base, None, None, relay)?;
        let public = seerr.prepare().await?;
        if !is_seerr(&public) {
            bail!(crate::i18n::tr("seerr.notSeerr"));
        }
        // Seerr ne gère qu'un type de serveur : 2 Jellyfin, 3 Emby. Un Seerr prévu pour Plex
        // accepte encore ses comptes locaux (adresse e-mail et mot de passe).
        let media_server = matches!(public["mediaServerType"].as_u64(), Some(2 | 3)) && login_allowed(&public, "mediaServerLogin");
        let (path, body) = if media_server {
            ("/auth/jellyfin", json!({ "username": username, "password": password }))
        } else if login_allowed(&public, "localLogin") {
            ("/auth/local", json!({ "email": username, "password": password }))
        } else {
            // L'administrateur a fermé la connexion par mot de passe : inutile d'accuser l'identifiant.
            bail!(crate::i18n::tr("seerr.passwordLoginOff"));
        };
        let resp = seerr.builder(Method::POST, path).json(&body).send().await?;
        if !resp.status().is_success() {
            bail!(crate::i18n::tr_with("seerr.loginRefusedAccount", &[("status", &resp.status().to_string())]));
        }
        Ok(seerr)
    }

    /// Cookies de session à conserver (« nom=valeur; … »).
    pub fn saved_cookies(&self) -> Option<String> {
        let url = Url::parse(&self.base).ok()?;
        self.cookies.cookies(&url).and_then(|h| h.to_str().ok().map(str::to_owned))
    }

    /// Avec la protection CSRF de Seerr, une première requête dépose le jeton à renvoyer.
    /// Renvoie les réglages publics de Seerr.
    async fn prepare(&self) -> Result<Value> {
        let resp = self
            .builder(Method::GET, "/settings/public")
            .send()
            .await
            .map_err(|e| anyhow!(crate::i18n::tr_with("seerr.unreachable", &[("error", &e.to_string())])))?;
        Ok(resp.json().await.unwrap_or_default())
    }

    async fn login(&self) -> Result<()> {
        let Some(token) = &self.plex_token else { bail!(crate::i18n::tr("seerr.sessionExpired")) };
        let public = self.prepare().await?;
        if !is_seerr(&public) {
            bail!(crate::i18n::tr("seerr.notSeerr"));
        }
        if !login_allowed(&public, "mediaServerLogin") {
            bail!(crate::i18n::tr("seerr.mediaLoginOff"));
        }
        let resp = self
            .builder(Method::POST, "/auth/plex")
            .json(&json!({ "authToken": token }))
            .send()
            .await?;
        if !resp.status().is_success() {
            bail!(crate::i18n::tr_with("seerr.loginRefused", &[("status", &resp.status().to_string())]));
        }
        Ok(())
    }

    /// Valeur du cookie XSRF-TOKEN, à renvoyer en en-tête sur les requêtes qui modifient.
    fn csrf_token(&self) -> Option<String> {
        let url = Url::parse(&self.base).ok()?;
        let header = self.cookies.cookies(&url)?;
        header
            .to_str()
            .ok()?
            .split("; ")
            .find_map(|c| c.strip_prefix("XSRF-TOKEN="))
            .map(str::to_owned)
    }

    fn builder(&self, method: Method, path: &str) -> RequestBuilder {
        let write = method != Method::GET;
        let rb = self
            .http
            .request(method, format!("{}/api/v1{}", self.base, path))
            .header("Accept", "application/json");
        match self.csrf_token().filter(|_| write) {
            Some(token) => rb.header("X-XSRF-TOKEN", urlencoding::decode(&token).map(|t| t.into_owned()).unwrap_or(token)),
            None => rb,
        }
    }

    /// La session est-elle ouverte ? (`/auth/me` ne demande aucun droit.)
    async fn signed_in(&self) -> bool {
        self.builder(Method::GET, "/auth/me").send().await.is_ok_and(|r| r.status().is_success())
    }

    /// Envoie une requête et rouvre la session une fois si elle a expiré.
    async fn request(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Response> {
        let mut relogged = false;
        if method == Method::GET {
            let wait = self.pace.lock().unwrap().wait(path, std::time::Instant::now());
            if !wait.is_zero() {
                tokio::time::sleep(wait).await;
            }
        }
        loop {
            let mut rb = self.builder(method.clone(), path);
            if let Some(b) = body {
                rb = rb.json(b);
            }
            let resp = rb.send().await?;
            let status = resp.status();
            // Par le plugin, pas de session à rouvrir : le refus est définitif (compte Seerr introuvable…).
            if (status == StatusCode::UNAUTHORIZED || status == StatusCode::FORBIDDEN) && !relogged && !self.plugin {
                // Seerr répond 403 sans session comme sans le droit requis. Session encore ouverte : c'est un
                // droit qui manque, et la rouvrir n'y changerait rien (ou dirait à tort qu'elle a expiré).
                if status == StatusCode::FORBIDDEN && self.signed_in().await {
                    bail!(crate::i18n::tr("seerr.forbidden"));
                }
                relogged = true;
                self.login().await?;
                continue;
            }
            if !status.is_success() {
                let text = resp.text().await.unwrap_or_default();
                let json = serde_json::from_str::<Value>(&text).ok();
                // Le plugin Maku répond {"error": …} ; Seerr, {"message": …}.
                if self.plugin && json.as_ref().and_then(|v| v["error"].as_str()) == Some("no seerr account for this user") {
                    bail!(crate::i18n::tr("seerr.pluginNoAccount"));
                }
                let message = json
                    .and_then(|v| v["message"].as_str().or(v["error"].as_str()).map(str::to_owned))
                    .unwrap_or(text);
                bail!(crate::i18n::tr_with("seerr.replied", &[("status", &status.to_string()), ("message", &message)]));
            }
            return Ok(resp);
        }
    }

    fn to_media(r: RawResult) -> SeerrMedia {
        let date = r.release_date.or(r.first_air_date).filter(|d| d.len() >= 4);
        let info = r.media_info.unwrap_or_default();
        SeerrMedia {
            tmdb_id: r.id,
            title: r.title.or(r.name).unwrap_or_default(),
            year: date.map(|d| d[..4].to_string()),
            overview: r.overview.filter(|o| !o.is_empty()),
            poster: r.poster_path.map(|p| format!("{TMDB_IMAGES}/w342{p}")),
            backdrop: r.backdrop_path.map(|p| format!("{TMDB_IMAGES}/w1280{p}")),
            rating: r.vote_average,
            status: info.status.unwrap_or(0),
            downloads: downloads(&info.download_status, &info.download_status4k),
            media_type: r.media_type,
        }
    }

    async fn media_list(&self, path: &str) -> Result<Vec<SeerrMedia>> {
        let page: RawPage = self.request(Method::GET, path, None).await?.json().await?;
        Ok(page
            .results
            .into_iter()
            .filter(|r| r.media_type == "movie" || r.media_type == "tv")
            .map(Self::to_media)
            .collect())
    }

    pub async fn search(&self, query: &str, page: u32) -> Result<Vec<SeerrMedia>> {
        // Seerr exige des espaces encodés en %20 (et non « + »).
        self.media_list(&format!(
            "/search?query={}&page={page}&language={}",
            urlencoding::encode(query),
            crate::i18n::language()
        ))
        .await
    }

    pub async fn trending(&self, page: u32) -> Result<Vec<SeerrMedia>> {
        self.media_list(&format!("/discover/trending?page={page}&language={}", crate::i18n::language())).await
    }

    pub async fn tv_seasons(&self, tmdb_id: u64) -> Result<Vec<SeerrSeason>> {
        let tv: RawTv = self
            .request(Method::GET, &format!("/tv/{tmdb_id}?language={}", crate::i18n::language()), None)
            .await?
            .json()
            .await?;
        Ok(seasons_of(tv))
    }

    pub async fn create_request(&self, media_type: &str, tmdb_id: u64, seasons: Option<Vec<u32>>, options: RequestOptions) -> Result<()> {
        let body = request_body(media_type, tmdb_id, seasons, options)?;
        self.request(Method::POST, "/request", Some(&body)).await?;
        Ok(())
    }
}

/// « Options avancées » d'une nouvelle demande : ce que la personne a changé, et rien d'autre. Ce qui reste nul est
/// laissé au choix de Seerr (serveur et profil par défaut, règles de l'administrateur, profil des animés).
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct RequestOptions {
    pub server_id: Option<u64>,
    pub profile_id: Option<u64>,
    pub root_folder: Option<String>,
}

/// Corps d'une nouvelle demande. Seerr ne retient un serveur que si la demande dit aussi sa qualité (`is4k`), et
/// écarte alors le profil et le dossier avec lui : Maku ne demande pas en 4K, d'où `is4k: false`.
fn request_body(media_type: &str, tmdb_id: u64, seasons: Option<Vec<u32>>, options: RequestOptions) -> Result<Value> {
    let mut body = json!({ "mediaType": media_type, "mediaId": tmdb_id });
    if media_type == "tv" {
        let seasons = seasons.filter(|s| !s.is_empty()).ok_or_else(|| anyhow!(crate::i18n::tr("seerr.chooseSeason")))?;
        body["seasons"] = json!(seasons);
    }
    if let Some(id) = options.server_id {
        body["serverId"] = json!(id);
        body["is4k"] = json!(false);
    }
    if let Some(id) = options.profile_id {
        body["profileId"] = json!(id);
    }
    if let Some(folder) = options.root_folder {
        body["rootFolder"] = json!(folder);
    }
    Ok(body)
}

// ---------- Fiche détaillée et rangées de découverte ----------

#[derive(Serialize)]
pub struct Person {
    /// Identifiant TMDB (casting seulement) : ouvre ses autres films et séries.
    pub id: Option<u64>,
    pub name: String,
    /// Personnage (casting) ou fonction (équipe).
    pub role: Option<String>,
    pub photo: Option<String>,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Ratings {
    pub rt_critics: Option<u64>,
    pub rt_audience: Option<u64>,
    pub rt_url: Option<String>,
    pub imdb: Option<f64>,
    pub imdb_url: Option<String>,
    pub tmdb: Option<f64>,
}

#[derive(Serialize)]
pub struct Provider {
    pub name: String,
    pub logo: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrDetail {
    #[serde(flatten)]
    pub media: SeerrMedia,
    pub tagline: Option<String>,
    pub runtime: Option<u64>,
    pub certification: Option<String>,
    pub genres: Vec<Named>,
    pub release_date: Option<String>,
    pub original_title: Option<String>,
    /// Statut TMDB (« Released », « Ended »…), traduit côté interface.
    pub production_status: Option<String>,
    pub original_language: Option<String>,
    pub countries: Vec<String>,
    /// Studios (films) ou chaînes (séries).
    pub studios: Vec<Named>,
    pub budget: Option<u64>,
    pub revenue: Option<u64>,
    pub seasons: Option<u64>,
    /// Chaque saison et son état (séries).
    pub season_list: Vec<SeerrSeason>,
    pub episodes: Option<u64>,
    pub crew: Vec<Person>,
    pub cast: Vec<Person>,
    pub trailer: Option<String>,
    pub ratings: Ratings,
    pub collection: Option<String>,
    pub providers: Vec<Provider>,
    pub keywords: Vec<String>,
    /// Élément Plex quand le titre est disponible, pour le lire directement.
    pub plex_rating_key: Option<String>,
    pub tmdb_url: String,
}

/// Rangées de la page Découvrir, dans l'ordre de Seerr.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum Slider {
    Trending,
    PopularMovies,
    UpcomingMovies,
    PopularTv,
    UpcomingTv,
}

/// Un genre, un studio ou une chaîne, avec son identifiant TMDB (pour ouvrir ses titres).
#[derive(Serialize, Debug, PartialEq)]
pub struct Named {
    pub id: u64,
    pub name: String,
}

/// Ordre des titres d'une grille de Découvrir.
#[derive(Deserialize, Clone, Copy, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum DiscoverSort {
    #[default]
    Popularity,
    Newest,
    Oldest,
    Rating,
    Title,
}

/// Tri et filtres d'une grille de Découvrir (tous facultatifs).
#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct DiscoverQuery {
    pub sort: DiscoverSort,
    pub genre: Option<u32>,
    /// Studio (films) ou chaîne (séries).
    pub company: Option<u64>,
    /// Dates de sortie, « 2026-12-31 ».
    pub from: Option<String>,
    pub to: Option<String>,
    /// Note TMDB minimale.
    pub rating: Option<u8>,
    pub runtime_min: Option<u32>,
    pub runtime_max: Option<u32>,
    /// Langue d'origine (« fr »).
    pub language: Option<String>,
    /// Plateforme où le titre est disponible, dans ce pays (« FR »).
    pub provider: Option<u32>,
    pub region: Option<String>,
}

#[derive(Serialize)]
pub struct DiscoverPage {
    pub results: Vec<SeerrMedia>,
    pub total: u64,
    pub pages: u32,
}

/// Genre de la page Découvrir, avec une image d'un de ses titres.
#[derive(Serialize)]
pub struct DiscoverGenre {
    pub id: u64,
    pub name: String,
    pub backdrop: Option<String>,
}

/// Studio, chaîne ou plateforme, avec son logo.
#[derive(Serialize)]
pub struct Company {
    pub id: u64,
    pub name: String,
    pub logo: Option<String>,
}

/// Studios et chaînes de l'accueil de Seerr, dans le même ordre : identifiant TMDB, nom et logo, écrits ici comme dans son
/// code. Les lui demander faisait 33 adresses différentes d'affilée : un proxy protégé (CrowdSec…) y voyait un robot, et
/// bloquait l'utilisateur.
type KnownCompany = (u64, &'static str, &'static str);
const STUDIOS: &[KnownCompany] = &[
    (2, "Disney", "wdrCwmRnLFJhEoH8GSfymY85KHT"),
    (127928, "20th Century Studios", "h0rjX5vjW5r8yEnUBStFarjcLT4"),
    (34, "Sony Pictures", "GagSvqWlyPdkFHMfQ3pNq6ix9P"),
    (174, "Warner Bros. Pictures", "ky0xOc5OrhzkZ1N6KyUxacfQsCk"),
    (33, "Universal", "8lvHyhjr8oUKOOy2dKXoALWKdp0"),
    (4, "Paramount", "fycMZt242LVjagMByZOLUGbCvv3"),
    (3, "Pixar", "1TjvGVDMYsj6JBxOAkUHpPEwLf7"),
    (521, "Dreamworks", "kP7t6RwGz2AvvTkvnI1uteEwHet"),
    (420, "Marvel Studios", "hUzeosd33nzE5MCNsZxCGEKTXaQ"),
    (9993, "DC", "2Tc1P3Ac8M479naPp1kYT3izLS5"),
    (41077, "A24", "1ZXsGaFPgrgS6ZZGS37AqD5uU12"),
];
const NETWORKS: &[KnownCompany] = &[
    (213, "Netflix", "wwemzKWzjKYJFfCeiB57q3r4Bcm"),
    (2739, "Disney+", "gJ8VX6JSu3ciXHuC2dDGAo2lvwM"),
    (1024, "Prime Video", "ifhbNuuVnlwYy5oXA5VIb2YR8AZ"),
    (2552, "Apple TV+", "4KAy34EHvRM25Ih8wb82AuGU7zJ"),
    (453, "Hulu", "pqUTCleNUiTLAVlelGxUgWn1ELh"),
    (49, "HBO", "tuomPhY2UtuPTqqFnKMVHvSb724"),
    (4353, "Discovery+", "1D1bS3Dyw4ScYnFWTlBOvJXC3nb"),
    (2, "ABC", "ndAvF4JLsliGreX87jAc9GdjmJY"),
    (19, "FOX", "1DSpHrWyOORkL9N2QHX7Adt31mQ"),
    (359, "Cinemax", "6mSHSquNpfLgDdv6VnOOvC5Uz2h"),
    (174, "AMC", "pmvRmATOCaDykE6JrVoeYxlFHw3"),
    (67, "Showtime", "Allse9kbjiP6ExaQrnSpIhkurEi"),
    (318, "Starz", "8GJjw3HHsAJYwIWKIPBPfqMxlEa"),
    (71, "The CW", "ge9hzeaU7nMtQ4PjkFlc68dGAJ9"),
    (6, "NBC", "o3OedEP0f9mfZr33jz2BfXOUK5"),
    (16, "CBS", "nm8d7P7MJNiBLdgIzUK0gkuEA4r"),
    (4330, "Paramount+", "fi83B1oztoS47xxcemFdPMhIzK"),
    (4, "BBC One", "mVn7xESaTNmjBUyUtGNvDQd3CT1"),
    (56, "Cartoon Network", "c5OC6oVCg6QP4eqzW6XIq17CQjI"),
    (80, "Adult Swim", "9AKyspxVzywuaMuZ1Bvilu8sXly"),
    (13, "Nickelodeon", "ikZXxg6GnwpzqiZbRPhJGaZapqB"),
    (3353, "Peacock", "gIAcGTjKKr0KOHL5s4O36roJ8p7"),
];

/// Studios (films) ou chaînes (séries) de la page Découvrir, logo blanc (TMDB le recolore) lisible sur fond sombre.
pub fn discover_companies(media_type: &str) -> Vec<Company> {
    let known = if media_type == "tv" { NETWORKS } else { STUDIOS };
    let logo = |path| format!("{TMDB_IMAGES}/w500_filter(duotone,ffffff,bababa)/{path}.png");
    known.iter().map(|&(id, name, path)| Company { id, name: name.to_owned(), logo: Some(logo(path)) }).collect()
}

/// Votes demandés quand la note compte : un titre noté 10 par deux personnes passerait sinon devant tous les autres.
const MIN_VOTES: u32 = 100;

/// Adresse d'une grille de Découvrir. « language » n'y est que la langue d'origine des titres (un filtre) : celle des
/// textes est réglée dans le compte Seerr.
fn discover_path(movie: bool, q: &DiscoverQuery, page: u32) -> String {
    let date = if movie { "primaryReleaseDate" } else { "firstAirDate" };
    let sort = match (q.sort, movie) {
        (DiscoverSort::Popularity, _) => "popularity.desc",
        (DiscoverSort::Newest, true) => "primary_release_date.desc",
        (DiscoverSort::Newest, false) => "first_air_date.desc",
        (DiscoverSort::Oldest, true) => "primary_release_date.asc",
        (DiscoverSort::Oldest, false) => "first_air_date.asc",
        (DiscoverSort::Rating, _) => "vote_average.desc",
        (DiscoverSort::Title, true) => "original_title.asc",
        (DiscoverSort::Title, false) => "original_name.asc",
    };
    let mut path = format!("/discover/{}?page={page}&sortBy={sort}", if movie { "movies" } else { "tv" });
    let mut add = |key: &str, value: Option<String>| {
        if let Some(v) = value.filter(|v| !v.is_empty()) {
            path.push_str(&format!("&{key}={}", urlencoding::encode(&v)));
        }
    };
    add("genre", q.genre.map(|v| v.to_string()));
    add(if movie { "studio" } else { "network" }, q.company.map(|v| v.to_string()));
    add(&format!("{date}Gte"), q.from.clone());
    add(&format!("{date}Lte"), q.to.clone());
    add("voteAverageGte", q.rating.map(|v| v.to_string()));
    add("voteCountGte", (q.rating.is_some() || q.sort == DiscoverSort::Rating).then(|| MIN_VOTES.to_string()));
    add("withRuntimeGte", q.runtime_min.map(|v| v.to_string()));
    add("withRuntimeLte", q.runtime_max.map(|v| v.to_string()));
    add("language", q.language.clone());
    if q.provider.is_some() && q.region.is_some() {
        add("watchProviders", q.provider.map(|v| v.to_string()));
        add("watchRegion", q.region.clone());
    }
    path
}

/// Les genres, studios ou chaînes d'une fiche, sans doublon : TMDB cite parfois deux fois le même.
fn named(v: &Value) -> Vec<Named> {
    let mut out: Vec<Named> = Vec::new();
    for x in v.as_array().into_iter().flatten() {
        let (Some(id), Some(name)) = (x["id"].as_u64(), x["name"].as_str()) else { continue };
        if !out.iter().any(|n| n.name == name) {
            out.push(Named { id, name: name.to_owned() });
        }
    }
    out
}

fn image(path: Option<&str>, size: &str) -> Option<String> {
    path.filter(|p| !p.is_empty()).map(|p| format!("{TMDB_IMAGES}/{size}{p}"))
}

/// Les noms d'une liste, sans doublon : TMDB cite parfois deux fois le même studio.
fn strings(v: &Value, key: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for name in v.as_array().into_iter().flatten().filter_map(|x| x[key].as_str()) {
        if !out.iter().any(|n| n == name) {
            out.push(name.to_owned());
        }
    }
    out
}

/// Certification française, sinon américaine (films : `releases`, séries : `contentRatings`).
fn certification(d: &Value) -> Option<String> {
    let pick = |country: &str| -> Option<String> {
        if let Some(list) = d["releases"]["results"].as_array() {
            let r = list.iter().find(|r| r["iso_3166_1"] == country)?;
            return r["release_dates"]
                .as_array()?
                .iter()
                .filter_map(|x| x["certification"].as_str())
                .find(|c| !c.is_empty())
                .map(str::to_owned);
        }
        d["contentRatings"]["results"]
            .as_array()?
            .iter()
            .find(|r| r["iso_3166_1"] == country)?["rating"]
            .as_str()
            .filter(|c| !c.is_empty())
            .map(str::to_owned)
    };
    pick("FR").or_else(|| pick("US"))
}

/// Ajoute le type aux résultats qui ne le précisent pas (listes de films ou de séries).
fn with_kind(results: &Value, kind: Option<&str>) -> Vec<RawResult> {
    results
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let mut r = r.clone();
            if r["mediaType"].is_null() {
                r["mediaType"] = json!(kind?);
            }
            serde_json::from_value::<RawResult>(r).ok()
        })
        .filter(|r| r.media_type == "movie" || r.media_type == "tv")
        .collect()
}

/// Les saisons d'une série et leur état : celui du serveur, sinon celui d'une demande en cours.
fn seasons_of(tv: RawTv) -> Vec<SeerrSeason> {
    let info = tv.media_info.unwrap_or_default();
    let season_status = |n: u32| -> u8 {
        // Un état inconnu ou « supprimée » ne dit rien : la saison n'est pas là, et peut être (re)demandée.
        if let Some(s) = info.seasons.iter().find(|s| s.season_number == n && (2..=5).contains(&s.status)) {
            return s.status;
        }
        let requested = info
            .requests
            .iter()
            .filter(|r| r.status == 1 || r.status == 2)
            .any(|r| r.seasons.iter().any(|s| s.season_number == n));
        if requested {
            STATUS_PENDING
        } else {
            0
        }
    };
    tv.seasons
        .into_iter()
        .map(|s| SeerrSeason {
            status: season_status(s.season_number),
            name: s.name.unwrap_or_else(|| crate::i18n::tr_with("seerr.season", &[("number", &s.season_number.to_string())])),
            episode_count: s.episode_count.unwrap_or(0),
            season_number: s.season_number,
        })
        .collect()
}

impl Seerr {
    async fn json(&self, path: &str) -> Result<Value> {
        Ok(self.request(Method::GET, path, None).await?.json().await?)
    }

    /// Une saison et ses épisodes, sortis ou non, tels que TMDB les donne.
    pub async fn tv_season(&self, tmdb_id: u64, season: u32) -> Result<Value> {
        self.json(&format!("/tv/{tmdb_id}/season/{season}?language={}", crate::i18n::language())).await
    }

    /// Fiche complète d'un film ou d'une série, avec les notes Rotten Tomatoes / IMDb.
    pub async fn details(&self, media_type: &str, tmdb_id: u64) -> Result<SeerrDetail> {
        let kind = if media_type == "tv" { "tv" } else { "movie" };
        let detail_path = format!("/{kind}/{tmdb_id}?language={}", crate::i18n::language());
        let ratings_path = if kind == "tv" {
            format!("/tv/{tmdb_id}/ratings")
        } else {
            format!("/movie/{tmdb_id}/ratingscombined")
        };
        let (d, ratings) = tokio::join!(self.json(&detail_path), self.json(&ratings_path));
        let d = d?;
        let ratings = ratings.unwrap_or_default();
        // Notes : les films renvoient { rt, imdb }, les séries directement les données RT.
        let rt = if ratings["rt"].is_object() { &ratings["rt"] } else { &ratings };

        let movie = kind == "movie";
        let crew: Vec<Person> = if movie {
            const JOBS: &[(&str, &str)] = &[
                ("Director", "seerr.jobs.director"),
                ("Screenplay", "seerr.jobs.screenplay"),
                ("Writer", "seerr.jobs.screenplay"),
                ("Novel", "seerr.jobs.novel"),
                ("Producer", "seerr.jobs.producer"),
            ];
            let all = d["credits"]["crew"].as_array().cloned().unwrap_or_default();
            JOBS.iter()
                .flat_map(|(job, label)| {
                    all.iter().filter(move |c| c["job"] == *job).map(move |c| Person {
                        id: None,
                        name: c["name"].as_str().unwrap_or_default().to_owned(),
                        role: Some(crate::i18n::tr(label)),
                        photo: None,
                    })
                })
                .take(6)
                .collect()
        } else {
            d["createdBy"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|c| Person {
                    id: None,
                    name: c["name"].as_str().unwrap_or_default().to_owned(),
                    role: Some(crate::i18n::tr("seerr.creator")),
                    photo: None,
                })
                .collect()
        };
        let cast = d["credits"]["cast"]
            .as_array()
            .into_iter()
            .flatten()
            .take(20)
            .map(|c| Person {
                id: c["id"].as_u64(),
                name: c["name"].as_str().unwrap_or_default().to_owned(),
                role: c["character"].as_str().filter(|s| !s.is_empty()).map(str::to_owned),
                photo: image(c["profilePath"].as_str(), "w185"),
            })
            .collect();
        let trailer = d["relatedVideos"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| v["type"] == "Trailer" && v["site"] == "YouTube")
            .and_then(|v| v["url"].as_str().map(str::to_owned));
        let providers = d["watchProviders"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|p| p["iso_3166_1"] == "FR")
            .and_then(|p| p["flatrate"].as_array())
            .map(|list| {
                let mut out: Vec<Provider> = Vec::new();
                for p in list {
                    let (Some(name), Some(logo)) = (p["name"].as_str(), image(p["logoPath"].as_str(), "w92")) else { continue };
                    if !out.iter().any(|o| o.name == name) {
                        out.push(Provider { name: name.to_owned(), logo });
                    }
                }
                out
            })
            .unwrap_or_default();
        let date = d["releaseDate"].as_str().or(d["firstAirDate"].as_str()).filter(|s| !s.is_empty());
        let media = SeerrMedia {
            tmdb_id,
            media_type: kind.to_owned(),
            title: d["title"].as_str().or(d["name"].as_str()).unwrap_or_default().to_owned(),
            year: date.filter(|s| s.len() >= 4).map(|s| s[..4].to_owned()),
            overview: d["overview"].as_str().filter(|s| !s.is_empty()).map(str::to_owned),
            poster: image(d["posterPath"].as_str(), "w500"),
            backdrop: image(d["backdropPath"].as_str(), "w1280"),
            rating: d["voteAverage"].as_f64().map(|v| v as f32),
            status: d["mediaInfo"]["status"].as_u64().unwrap_or(0) as u8,
            downloads: downloads(&d["mediaInfo"]["downloadStatus"], &d["mediaInfo"]["downloadStatus4k"]),
        };
        let rating_key = &d["mediaInfo"]["ratingKey"];
        Ok(SeerrDetail {
            tagline: d["tagline"].as_str().filter(|s| !s.is_empty()).map(str::to_owned),
            runtime: d["runtime"].as_u64().or_else(|| d["episodeRunTime"][0].as_u64()).filter(|r| *r > 0),
            certification: certification(&d),
            genres: named(&d["genres"]),
            release_date: date.map(str::to_owned),
            original_title: d["originalTitle"].as_str().or(d["originalName"].as_str()).map(str::to_owned),
            production_status: d["status"].as_str().map(str::to_owned),
            original_language: d["originalLanguage"].as_str().map(str::to_owned),
            countries: strings(&d["productionCountries"], "name"),
            studios: named(if movie { &d["productionCompanies"] } else { &d["networks"] }),
            budget: d["budget"].as_u64().filter(|b| *b > 0),
            revenue: d["revenue"].as_u64().filter(|b| *b > 0),
            seasons: d["numberOfSeasons"].as_u64(),
            season_list: if movie { Vec::new() } else { RawTv::deserialize(&d).map(seasons_of).unwrap_or_default() },
            episodes: d["numberOfEpisodes"].as_u64(),
            crew,
            cast,
            trailer,
            ratings: Ratings {
                rt_critics: rt["criticsScore"].as_u64(),
                rt_audience: rt["audienceScore"].as_u64(),
                rt_url: rt["url"].as_str().map(str::to_owned),
                imdb: ratings["imdb"]["criticsScore"].as_f64(),
                imdb_url: ratings["imdb"]["url"].as_str().map(str::to_owned),
                tmdb: d["voteAverage"].as_f64().filter(|v| *v > 0.0),
            },
            collection: d["collection"]["name"].as_str().map(str::to_owned),
            providers,
            keywords: strings(&d["keywords"], "name").into_iter().take(16).collect(),
            plex_rating_key: rating_key.as_str().map(str::to_owned).or_else(|| rating_key.as_u64().map(|k| k.to_string())),
            tmdb_url: format!("https://www.themoviedb.org/{kind}/{tmdb_id}"),
            media,
        })
    }

    /// `relation` : « recommendations » ou « similar ».
    pub async fn related(&self, media_type: &str, tmdb_id: u64, relation: &str) -> Result<Vec<SeerrMedia>> {
        let kind = if media_type == "tv" { "tv" } else { "movie" };
        let relation = if relation == "similar" { "similar" } else { "recommendations" };
        let raw = self.json(&format!("/{kind}/{tmdb_id}/{relation}?page=1&language={}", crate::i18n::language())).await?;
        Ok(with_kind(&raw["results"], Some(kind)).into_iter().map(Self::to_media).collect())
    }

    /// Films et séries d'un acteur (TMDB, par Seerr), les plus connus d'abord, sans doublon.
    pub async fn person_credits(&self, person_id: u64) -> Result<Vec<SeerrMedia>> {
        let raw = self.json(&format!("/person/{person_id}/combined_credits?language={}", crate::i18n::language())).await?;
        let mut cast = raw["cast"].as_array().cloned().unwrap_or_default();
        cast.sort_by(|a, b| b["popularity"].as_f64().unwrap_or(0.0).total_cmp(&a["popularity"].as_f64().unwrap_or(0.0)));
        let mut seen = std::collections::HashSet::new();
        Ok(with_kind(&Value::Array(cast), None)
            .into_iter()
            .filter(|r| seen.insert((r.media_type.clone(), r.id)))
            .take(60)
            .map(Self::to_media)
            .collect())
    }

    pub async fn slider(&self, slider: Slider, page: u32) -> Result<Vec<SeerrMedia>> {
        let (path, kind) = match slider {
            Slider::Trending => ("/discover/trending", None),
            // Pas de « language » pour ces deux-là : Seerr y lit la langue d'origine, et ne rendrait que des titres français.
            Slider::PopularMovies => return Ok(self.discover("movie", &DiscoverQuery::default(), page).await?.results),
            Slider::UpcomingMovies => ("/discover/movies/upcoming", Some("movie")),
            Slider::PopularTv => return Ok(self.discover("tv", &DiscoverQuery::default(), page).await?.results),
            Slider::UpcomingTv => ("/discover/tv/upcoming", Some("tv")),
        };
        let raw = self.json(&format!("{path}?page={page}&language={}", crate::i18n::language())).await?;
        Ok(with_kind(&raw["results"], kind).into_iter().map(Self::to_media).collect())
    }

    /// Une page d'une grille de Découvrir : tous les films ou toutes les séries, triés et filtrés.
    pub async fn discover(&self, media_type: &str, query: &DiscoverQuery, page: u32) -> Result<DiscoverPage> {
        let movie = media_type != "tv";
        let raw = self.json(&discover_path(movie, query, page)).await?;
        Ok(DiscoverPage {
            results: with_kind(&raw["results"], Some(if movie { "movie" } else { "tv" })).into_iter().map(Self::to_media).collect(),
            total: raw["totalResults"].as_u64().unwrap_or(0),
            pages: raw["totalPages"].as_u64().unwrap_or(0) as u32,
        })
    }

    /// Genres des films ou des séries, chacun avec l'image d'un titre différent : le même est souvent en tête de plusieurs.
    pub async fn discover_genres(&self, media_type: &str) -> Result<Vec<DiscoverGenre>> {
        let kind = if media_type == "tv" { "tv" } else { "movie" };
        let raw = self.json(&format!("/discover/genreslider/{kind}?language={}", crate::i18n::language())).await?;
        let mut used = std::collections::HashSet::new();
        Ok(raw
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|g| {
                let images: Vec<&str> = g["backdrops"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
                let pick = images.iter().find(|i| !used.contains(**i)).or(images.first()).copied();
                used.extend(pick.map(str::to_owned));
                Some(DiscoverGenre { id: g["id"].as_u64()?, name: g["name"].as_str()?.to_owned(), backdrop: image(pick, "w780") })
            })
            .collect())
    }

    /// Plateformes d'un pays, les plus courantes d'abord.
    pub async fn discover_providers(&self, media_type: &str, region: &str) -> Result<Vec<Company>> {
        let kind = if media_type == "tv" { "tv" } else { "movies" };
        let raw = self.json(&format!("/watchproviders/{kind}?watchRegion={}", urlencoding::encode(region))).await?;
        let mut list: Vec<&Value> = raw.as_array().into_iter().flatten().collect();
        list.sort_by_key(|p| p["displayPriority"].as_u64().unwrap_or(u64::MAX));
        Ok(list
            .into_iter()
            .filter_map(|p| Some(Company { id: p["id"].as_u64()?, name: p["name"].as_str()?.to_owned(), logo: image(p["logoPath"].as_str(), "w92") }))
            .take(40)
            .collect())
    }

    /// Carte d'un titre connu seulement par son identifiant TMDB.
    async fn card(&self, kind: &str, tmdb_id: u64) -> Option<SeerrMedia> {
        let mut d = self.json(&format!("/{kind}/{tmdb_id}?language={}", crate::i18n::language())).await.ok()?;
        d["mediaType"] = json!(kind);
        serde_json::from_value::<RawResult>(d).ok().map(Self::to_media)
    }

    async fn cards(&self, ids: Vec<(String, u64)>) -> Vec<SeerrMedia> {
        futures::future::join_all(ids.iter().map(|(k, id)| self.card(k, *id)))
            .await
            .into_iter()
            .flatten()
            .collect()
    }

    /// État et téléchargements d'un titre, pour suivre son avancement sans recharger la page.
    pub async fn progress(&self, media_type: &str, tmdb_id: u64) -> Result<Progress> {
        let info = self.title(media_type, tmdb_id).await?["mediaInfo"].take();
        Ok(Progress {
            status: info["status"].as_u64().unwrap_or(0) as u8,
            downloads: downloads(&info["downloadStatus"], &info["downloadStatus4k"]),
        })
    }

    /// Fiche brute d'un titre ; `mediaInfo` dit ce que Seerr en sait (absent s'il ne le connaît pas).
    async fn title(&self, media_type: &str, tmdb_id: u64) -> Result<Value> {
        let kind = if media_type == "tv" { "tv" } else { "movie" };
        self.json(&format!("/{kind}/{tmdb_id}?language={}", crate::i18n::language())).await
    }

    /// Dernières demandes, comme sur l'accueil de Seerr.
    pub async fn recent_requests(&self) -> Result<Vec<SeerrMedia>> {
        let raw = self.json("/request?take=12&skip=0&sort=added&filter=all").await?;
        let mut seen = std::collections::HashSet::new();
        let ids = raw["results"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let kind = r["media"]["mediaType"].as_str()?.to_owned();
                let id = r["media"]["tmdbId"].as_u64()?;
                seen.insert((kind.clone(), id)).then_some((kind, id))
            })
            .collect();
        Ok(self.cards(ids).await)
    }

    /// Liste de suivi Plex de l'utilisateur, telle que Seerr la voit.
    pub async fn watchlist(&self) -> Result<Vec<SeerrMedia>> {
        let raw = self.json("/discover/watchlist?page=1").await?;
        let ids = raw["results"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| Some((r["mediaType"].as_str()?.to_owned(), r["tmdbId"].as_u64()?)))
            .take(20)
            .collect();
        Ok(self.cards(ids).await)
    }
}

// ---------- Gestion des demandes (administrateur de Seerr) ----------

/// Droits de Seerr qui ouvrent la gestion des demandes : ADMIN (2) ou MANAGE_REQUESTS (16).
const MANAGE_REQUESTS: u64 = 2 | 16;
/// Droits qui ouvrent les « Options avancées » d'une demande : ceux-là, ou REQUEST_ADVANCED (8192). Seerr ignore le
/// serveur, le profil et le dossier envoyés par un compte qui n'en a aucun.
const REQUEST_ADVANCED: u64 = MANAGE_REQUESTS | 8192;

/// Le compte décrit par `/auth/me` a droit aux « Options avancées ».
fn advanced(me: &Value) -> bool {
    me["permissions"].as_u64().unwrap_or(0) & REQUEST_ADVANCED != 0
}

#[derive(Serialize)]
pub struct SeerrUser {
    pub id: u64,
    pub name: String,
    pub avatar: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrRequest {
    pub id: u64,
    /// 1 en attente, 2 validée, 3 refusée, 4 échec, 5 terminée.
    pub status: u8,
    /// Le titre demandé ; son `status` est celui du média (5 disponible, 4 partiel…).
    pub media: SeerrMedia,
    /// Saisons demandées (séries).
    pub seasons: Vec<u32>,
    pub requested_by: SeerrUser,
    pub modified_by: Option<SeerrUser>,
    pub created_at: String,
    pub updated_at: String,
    pub is4k: bool,
    pub server_id: Option<u64>,
    pub profile_id: Option<u64>,
    pub profile_name: Option<String>,
    pub root_folder: Option<String>,
    pub language_profile_id: Option<u64>,
    /// Étiquettes Radarr / Sonarr de la demande, renvoyées telles quelles à la modification.
    pub tags: Value,
}

#[derive(Serialize)]
pub struct RequestPage {
    pub results: Vec<SeerrRequest>,
    pub total: u64,
}

#[derive(Serialize, Deserialize, Default)]
pub struct RequestCounts {
    #[serde(default)]
    pub pending: u64,
    #[serde(default)]
    pub processing: u64,
    #[serde(default)]
    pub available: u64,
    #[serde(default)]
    pub total: u64,
}

/// Serveur Radarr ou Sonarr déclaré dans Seerr.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArrServer {
    pub id: u64,
    pub name: String,
    pub is4k: bool,
    pub is_default: bool,
}

#[derive(Serialize)]
pub struct ArrProfile {
    pub id: u64,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArrFolder {
    pub path: String,
    pub free_space: Option<u64>,
}

/// Profils de qualité et dossiers d'un serveur Radarr / Sonarr, avec ceux qu'il prend par défaut.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ArrOptions {
    pub profiles: Vec<ArrProfile>,
    pub root_folders: Vec<ArrFolder>,
    pub active_profile_id: Option<u64>,
    pub active_directory: Option<String>,
}

/// Nouveaux réglages d'une demande en attente.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestChanges {
    pub media_type: String,
    pub server_id: Option<u64>,
    pub profile_id: Option<u64>,
    pub root_folder: Option<String>,
    pub language_profile_id: Option<u64>,
    #[serde(default)]
    pub seasons: Vec<u32>,
    #[serde(default)]
    pub tags: Value,
}

fn seerr_user(base: &str, u: &Value) -> Option<SeerrUser> {
    let id = u["id"].as_u64()?;
    let name = ["displayName", "username", "plexUsername", "jellyfinUsername"]
        .iter()
        .find_map(|k| u[*k].as_str().filter(|s| !s.is_empty()))
        .unwrap_or_default()
        .to_string();
    // Avatar : adresse complète (plex.tv, Gravatar) ou chemin de Seerr (« /avatarproxy/… »).
    let avatar = u["avatar"].as_str().filter(|a| !a.is_empty()).map(|a| {
        if a.starts_with('/') {
            format!("{base}{a}")
        } else {
            a.to_string()
        }
    });
    Some(SeerrUser { id, name, avatar })
}

fn arr_kind(media_type: &str) -> &'static str {
    if media_type == "tv" {
        "sonarr"
    } else {
        "radarr"
    }
}

impl Seerr {
    /// Le compte connecté peut gérer les demandes de tout le monde (administrateur de Seerr).
    pub async fn can_manage(&self) -> Result<bool> {
        let me = self.json("/auth/me").await?;
        Ok(me["permissions"].as_u64().unwrap_or(0) & MANAGE_REQUESTS != 0)
    }

    /// Le compte connecté choisit le serveur, le profil de qualité et le dossier de ses demandes.
    pub async fn can_advanced(&self) -> Result<bool> {
        Ok(advanced(&self.json("/auth/me").await?))
    }

    /// Demandes de tous les utilisateurs, les plus récentes d'abord. `filter` : pending, processing, available,
    /// failed ou all.
    pub async fn requests(&self, filter: &str, skip: u32, take: u32) -> Result<RequestPage> {
        let raw = self
            .json(&format!("/request?take={take}&skip={skip}&filter={filter}&sort=added&sortDirection=desc"))
            .await?;
        let list: Vec<Value> = raw["results"].as_array().cloned().unwrap_or_default();
        // Le titre, l'affiche et l'année viennent de la fiche TMDB de chaque demande.
        let cards = futures::future::join_all(list.iter().map(|r| async move {
            let kind = r["media"]["mediaType"].as_str().unwrap_or("movie");
            match r["media"]["tmdbId"].as_u64() {
                Some(id) => self.card(kind, id).await,
                None => None,
            }
        }))
        .await;
        let results = list
            .iter()
            .zip(cards)
            .filter_map(|(r, card)| {
                let kind = r["media"]["mediaType"].as_str().unwrap_or("movie").to_string();
                let mut media = card.unwrap_or(SeerrMedia {
                    tmdb_id: r["media"]["tmdbId"].as_u64().unwrap_or(0),
                    media_type: kind.clone(),
                    title: String::new(),
                    year: None,
                    overview: None,
                    poster: None,
                    backdrop: None,
                    rating: None,
                    status: 0,
                    downloads: Vec::new(),
                });
                media.status = r["media"]["status"].as_u64().unwrap_or(0) as u8;
                media.media_type = kind;
                Some(SeerrRequest {
                    id: r["id"].as_u64()?,
                    status: r["status"].as_u64().unwrap_or(0) as u8,
                    media,
                    seasons: r["seasons"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|s| s["seasonNumber"].as_u64().map(|n| n as u32))
                        .collect(),
                    requested_by: seerr_user(&self.base, &r["requestedBy"])?,
                    modified_by: seerr_user(&self.base, &r["modifiedBy"]),
                    created_at: r["createdAt"].as_str().unwrap_or_default().to_string(),
                    updated_at: r["updatedAt"].as_str().unwrap_or_default().to_string(),
                    is4k: r["is4k"].as_bool().unwrap_or(false),
                    server_id: r["serverId"].as_u64(),
                    profile_id: r["profileId"].as_u64(),
                    profile_name: r["profileName"].as_str().map(str::to_owned),
                    root_folder: r["rootFolder"].as_str().filter(|f| !f.is_empty()).map(str::to_owned),
                    language_profile_id: r["languageProfileId"].as_u64(),
                    tags: r["tags"].clone(),
                })
            })
            .collect();
        Ok(RequestPage { results, total: raw["pageInfo"]["results"].as_u64().unwrap_or(0) })
    }

    pub async fn request_counts(&self) -> Result<RequestCounts> {
        Ok(serde_json::from_value(self.json("/request/count").await?).unwrap_or_default())
    }

    /// Valide (`approve`) ou refuse (`decline`) une demande en attente.
    pub async fn set_request_status(&self, id: u64, approve: bool) -> Result<()> {
        let status = if approve { "approve" } else { "decline" };
        self.request(Method::POST, &format!("/request/{id}/{status}"), None).await?;
        Ok(())
    }

    /// Renvoie à Radarr / Sonarr une demande dont l'envoi a échoué.
    pub async fn retry_request(&self, id: u64) -> Result<()> {
        self.request(Method::POST, &format!("/request/{id}/retry"), None).await?;
        Ok(())
    }

    pub async fn delete_request(&self, id: u64) -> Result<()> {
        self.request(Method::DELETE, &format!("/request/{id}"), None).await?;
        Ok(())
    }

    /// Change le serveur, le profil de qualité et le dossier d'une demande en attente (Seerr refuse les autres).
    pub async fn update_request(&self, id: u64, changes: RequestChanges) -> Result<()> {
        let mut body = json!({
            "mediaType": changes.media_type,
            "serverId": changes.server_id,
            "profileId": changes.profile_id,
            "rootFolder": changes.root_folder,
        });
        if !changes.tags.is_null() {
            body["tags"] = changes.tags;
        }
        if changes.media_type == "tv" {
            body["seasons"] = json!(changes.seasons);
            body["languageProfileId"] = json!(changes.language_profile_id);
        }
        self.request(Method::PUT, &format!("/request/{id}"), Some(&body)).await?;
        Ok(())
    }

    /// Serveurs Radarr (films) ou Sonarr (séries) déclarés dans Seerr.
    pub async fn arr_servers(&self, media_type: &str) -> Result<Vec<ArrServer>> {
        let raw = self.json(&format!("/service/{}", arr_kind(media_type))).await?;
        Ok(raw
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| {
                Some(ArrServer {
                    id: s["id"].as_u64()?,
                    name: s["name"].as_str().unwrap_or_default().to_string(),
                    is4k: s["is4k"].as_bool().unwrap_or(false),
                    is_default: s["isDefault"].as_bool().unwrap_or(false),
                })
            })
            .collect())
    }

    pub async fn arr_options(&self, media_type: &str, server_id: u64) -> Result<ArrOptions> {
        let raw = self.json(&format!("/service/{}/{server_id}", arr_kind(media_type))).await?;
        Ok(ArrOptions {
            profiles: raw["profiles"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some(ArrProfile { id: p["id"].as_u64()?, name: p["name"].as_str()?.to_string() }))
                .collect(),
            root_folders: raw["rootFolders"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|f| Some(ArrFolder { path: f["path"].as_str()?.to_string(), free_space: f["freeSpace"].as_u64() }))
                .collect(),
            active_profile_id: raw["server"]["activeProfileId"].as_u64(),
            active_directory: raw["server"]["activeDirectory"].as_str().map(str::to_owned),
        })
    }
}

// ---------- Signalements (« Issues » de Seerr) ----------

/// Droits de Seerr : gérer les signalements, les voir tous, en faire. L'administrateur (2) les a tous.
const MANAGE_ISSUES: u64 = 2 | 1_048_576;
const VIEW_ISSUES: u64 = MANAGE_ISSUES | 2_097_152;
const CREATE_ISSUES: u64 = MANAGE_ISSUES | 4_194_304;

/// Ce que le compte connecté peut faire des signalements.
#[derive(Serialize, Debug, PartialEq)]
pub struct IssueRights {
    pub create: bool,
    pub manage: bool,
}

fn issue_rights(me: &Value) -> IssueRights {
    let p = me["permissions"].as_u64().unwrap_or(0);
    IssueRights { create: p & CREATE_ISSUES != 0, manage: p & MANAGE_ISSUES != 0 }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueComment {
    pub id: u64,
    pub user: Option<SeerrUser>,
    pub message: String,
    pub created_at: String,
    /// Le compte connecté en est l'auteur : Seerr ne laisse personne d'autre changer le texte.
    pub editable: bool,
    /// Réponse que le compte peut supprimer ; le message du signalement ne part qu'avec lui.
    pub deletable: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrIssue {
    pub id: u64,
    /// 1 image, 2 son, 3 sous-titres, 4 autre.
    pub kind: u8,
    pub resolved: bool,
    pub media: Option<SeerrMedia>,
    /// Saison et épisode visés ; sans eux, tout le titre.
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub created_by: Option<SeerrUser>,
    pub created_at: String,
    /// Le premier est le message du signalement, les suivants les réponses.
    pub comments: Vec<IssueComment>,
    /// Le compte peut le supprimer : il gère les signalements, ou c'est le sien et personne n'y a répondu.
    pub deletable: bool,
}

#[derive(Serialize)]
pub struct IssuePage {
    pub results: Vec<SeerrIssue>,
    pub total: u64,
}

/// Un nouveau signalement.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewIssue {
    pub media_type: String,
    pub tmdb_id: u64,
    pub kind: u8,
    pub season: Option<u32>,
    pub episode: Option<u32>,
    pub message: String,
}

/// `me` : le compte connecté (`/auth/me`), pour ce qu'il peut modifier ou supprimer (règles de Seerr).
fn to_issue(base: &str, v: &Value, media: Option<SeerrMedia>, me: &Value) -> Option<SeerrIssue> {
    let rights = issue_rights(me);
    let mine = |user: &Value| rights.create && me["id"].is_u64() && user["id"] == me["id"];
    // Seerr écrit 0 pour « toute la série » et « toute la saison ».
    let part = |v: &Value| v.as_u64().filter(|n| *n > 0).map(|n| n as u32);
    Some(SeerrIssue {
        id: v["id"].as_u64()?,
        kind: v["issueType"].as_u64().unwrap_or(4) as u8,
        resolved: v["status"] == 2,
        media,
        season: part(&v["problemSeason"]),
        episode: part(&v["problemEpisode"]),
        created_by: seerr_user(base, &v["createdBy"]),
        created_at: v["createdAt"].as_str().unwrap_or_default().to_owned(),
        comments: v["comments"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .filter_map(|(n, c)| {
                let own = mine(&c["user"]);
                Some(IssueComment {
                    editable: own,
                    deletable: n > 0 && (own || rights.manage),
                    id: c["id"].as_u64()?,
                    user: seerr_user(base, &c["user"]),
                    message: c["message"].as_str().unwrap_or_default().to_owned(),
                    created_at: c["createdAt"].as_str().unwrap_or_default().to_owned(),
                })
            })
            .collect(),
        deletable: rights.manage || (mine(&v["createdBy"]) && v["comments"].as_array().is_none_or(|c| c.len() <= 1)),
    })
}

impl Seerr {
    pub async fn issue_rights(&self) -> Result<IssueRights> {
        Ok(issue_rights(&self.json("/auth/me").await?))
    }

    /// Signalements, les plus récents d'abord. `filter` : open ou resolved.
    pub async fn issues(&self, filter: &str, skip: u32, take: u32) -> Result<IssuePage> {
        let list = format!("/issue?take={take}&skip={skip}&filter={filter}&sort=added");
        let (raw, me) = tokio::join!(self.json(&list), self.json("/auth/me"));
        let (raw, me) = (raw?, &me?);
        let list: Vec<Value> = raw["results"].as_array().cloned().unwrap_or_default();
        // La liste ne dit pas qui a écrit chaque réponse : seule la fiche du signalement le donne.
        let results = futures::future::join_all(list.iter().map(|i| async move {
            let kind = i["media"]["mediaType"].as_str().unwrap_or("movie");
            let path = format!("/issue/{}", i["id"].as_u64()?);
            let card = async {
                match i["media"]["tmdbId"].as_u64() {
                    Some(id) => self.card(kind, id).await,
                    None => None,
                }
            };
            let (full, media) = tokio::join!(self.json(&path), card);
            to_issue(&self.base, full.as_ref().unwrap_or(i), media, me)
        }))
        .await
        .into_iter()
        .flatten()
        .collect();
        Ok(IssuePage { results, total: raw["pageInfo"]["results"].as_u64().unwrap_or(0) })
    }

    /// Signalements encore ouverts, tous utilisateurs confondus.
    pub async fn open_issues(&self) -> Result<u64> {
        Ok(self.json("/issue/count").await?["open"].as_u64().unwrap_or(0))
    }

    /// Signalements d'un titre que le compte a le droit de lire : les siens, ou tous s'il les gère.
    pub async fn title_issues(&self, media_type: &str, tmdb_id: u64) -> Result<Vec<SeerrIssue>> {
        let (title, me) = tokio::join!(self.title(media_type, tmdb_id), self.json("/auth/me"));
        let (title, me) = (title?, me?);
        let all = me["permissions"].as_u64().unwrap_or(0) & VIEW_ISSUES != 0;
        let ids: Vec<u64> = title["mediaInfo"]["issues"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|i| all || (me["id"].is_u64() && i["createdBy"]["id"] == me["id"]))
            .filter_map(|i| i["id"].as_u64())
            .collect();
        let me = &me;
        let mut list: Vec<SeerrIssue> = futures::future::join_all(ids.iter().map(|id| async move {
            let full = self.json(&format!("/issue/{id}")).await.ok()?;
            to_issue(&self.base, &full, None, me)
        }))
        .await
        .into_iter()
        .flatten()
        .collect();
        list.sort_by_key(|i| (i.resolved, std::cmp::Reverse(i.id)));
        Ok(list)
    }

    pub async fn create_issue(&self, issue: NewIssue) -> Result<()> {
        let title = self.title(&issue.media_type, issue.tmdb_id).await?;
        // Seerr ne suit un titre qu'une fois demandé, ou vu dans la bibliothèque du serveur.
        let Some(media) = title["mediaInfo"]["id"].as_u64() else { bail!(crate::i18n::tr("seerr.titleUnknown")) };
        let body = json!({
            "issueType": issue.kind,
            "message": issue.message,
            "mediaId": media,
            "problemSeason": issue.season.unwrap_or(0),
            "problemEpisode": issue.episode.unwrap_or(0),
        });
        self.request(Method::POST, "/issue", Some(&body)).await?;
        Ok(())
    }

    pub async fn comment_issue(&self, id: u64, message: &str) -> Result<()> {
        self.request(Method::POST, &format!("/issue/{id}/comment"), Some(&json!({ "message": message }))).await?;
        Ok(())
    }

    /// Change le texte d'un message : celui du signalement, ou une réponse.
    pub async fn edit_issue_comment(&self, id: u64, message: &str) -> Result<()> {
        self.request(Method::PUT, &format!("/issueComment/{id}"), Some(&json!({ "message": message }))).await?;
        Ok(())
    }

    pub async fn delete_issue_comment(&self, id: u64) -> Result<()> {
        self.request(Method::DELETE, &format!("/issueComment/{id}"), None).await?;
        Ok(())
    }

    /// Supprime un signalement, avec toutes ses réponses.
    pub async fn delete_issue(&self, id: u64) -> Result<()> {
        self.request(Method::DELETE, &format!("/issue/{id}"), None).await?;
        Ok(())
    }

    /// Clôt un signalement, ou le rouvre.
    pub async fn set_issue_resolved(&self, id: u64, resolved: bool) -> Result<()> {
        let status = if resolved { "resolved" } else { "open" };
        self.request(Method::POST, &format!("/issue/{id}/{status}"), None).await?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn un_nom_cite_deux_fois_ne_sort_qu_une_fois() {
        let v = json!([{ "name": "Studio A" }, { "name": "Studio B" }, { "name": "Studio A" }, { "id": 3 }]);
        assert_eq!(strings(&v, "name"), ["Studio A", "Studio B"]);
        assert!(strings(&Value::Null, "name").is_empty());
    }
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Faux serveur : `settings/public` répond `public` (ou 404 s'il est nul), `auth/jellyfin` accepte « moi » /
    /// « secret ».
    async fn fake(public: Value) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 16384];
                let mut n = 0;
                loop {
                    let m = s.read(&mut buf[n..]).await.unwrap_or(0);
                    n += m;
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    let Some(end) = text.find("\r\n\r\n") else {
                        if m == 0 {
                            break;
                        }
                        continue;
                    };
                    let length = text
                        .lines()
                        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if n >= end + 4 + length || m == 0 {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let body = text.split("\r\n\r\n").nth(1).unwrap_or_default();
                let (code, extra, reply) = if text.starts_with("GET /api/v1/settings/public") {
                    if public.is_null() {
                        ("404 Not Found", "", "Introuvable".to_owned())
                    } else {
                        ("200 OK", "", public.to_string())
                    }
                } else if text.starts_with("POST /api/v1/auth/jellyfin") {
                    let v: Value = serde_json::from_str(body).unwrap_or_default();
                    if v["username"] == "moi" && v["password"] == "secret" {
                        ("200 OK", "Set-Cookie: connect.sid=abc; Path=/; HttpOnly\r\n", "{}".to_owned())
                    } else {
                        ("401 Unauthorized", "", r#"{"message":"Unauthorized"}"#.to_owned())
                    }
                } else if text.starts_with("POST /api/v1/auth/plex") {
                    ("200 OK", "Set-Cookie: connect.sid=abc; Path=/; HttpOnly\r\n", "{}".to_owned())
                } else if text.starts_with("GET /api/v1/auth/me") || text.starts_with("GET /api/v1/discover") {
                    // Ouvert à toute session, sans droit particulier.
                    if text.contains("connect.sid=abc") {
                        ("200 OK", "", r#"{"results":[]}"#.to_owned())
                    } else {
                        ("403 Forbidden", "", r#"{"message":"You do not have permission to access this endpoint"}"#.to_owned())
                    }
                } else if text.starts_with("GET /api/v1/user") {
                    // Réservé à un droit que ce compte n'a pas : le même refus que sans session.
                    ("403 Forbidden", "", r#"{"message":"You do not have permission to access this endpoint"}"#.to_owned())
                } else {
                    ("404 Not Found", "", "{}".to_owned())
                };
                let resp = format!("HTTP/1.1 {code}\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        base
    }

    #[test]
    fn corps_d_une_demande() {
        let body = |kind: &str, seasons: Option<Vec<u32>>, o: RequestOptions| request_body(kind, 42, seasons, o).map_err(|e| e.to_string());
        // Rien de choisi : la demande d'avant, que Seerr range seul.
        assert_eq!(body("movie", None, RequestOptions::default()), Ok(json!({ "mediaType": "movie", "mediaId": 42 })));
        // Un profil ou un dossier seuls partent seuls ; un serveur part avec sa qualité, sans quoi Seerr l'écarte.
        let profile = RequestOptions { profile_id: Some(7), ..Default::default() };
        assert_eq!(body("movie", None, profile), Ok(json!({ "mediaType": "movie", "mediaId": 42, "profileId": 7 })));
        let all = RequestOptions { server_id: Some(0), profile_id: Some(7), root_folder: Some("/data/films".into()) };
        assert_eq!(
            body("tv", Some(vec![1, 2]), all),
            Ok(json!({ "mediaType": "tv", "mediaId": 42, "seasons": [1, 2], "serverId": 0, "is4k": false, "profileId": 7, "rootFolder": "/data/films" }))
        );
        assert!(body("tv", Some(vec![]), RequestOptions::default()).is_err());
    }

    #[test]
    fn options_avancees_selon_les_droits() {
        // Demander (32) ne suffit pas ; gérer les demandes (16), administrateur (2) ou demande avancée (8192), oui.
        let rights = [(32, false), (32 | 16, true), (2, true), (32 | 8192, true), (32 | 4096, false)];
        for (permissions, expected) in rights {
            assert_eq!(advanced(&json!({ "id": 1, "permissions": permissions })), expected, "droits {permissions}");
        }
        assert!(!advanced(&json!({ "id": 1 })));
    }

    #[test]
    fn droits_sur_les_signalements() {
        let rights = |p: u64| issue_rights(&json!({ "id": 1, "permissions": p }));
        assert_eq!(rights(32), IssueRights { create: false, manage: false });
        assert_eq!(rights(32 | 4_194_304), IssueRights { create: true, manage: false });
        // Voir ceux des autres (2097152) ne permet ni d'en faire, ni de les clore.
        assert_eq!(rights(2_097_152), IssueRights { create: false, manage: false });
        assert_eq!(rights(1_048_576), IssueRights { create: true, manage: true });
        assert_eq!(rights(2), IssueRights { create: true, manage: true });
        assert_eq!(issue_rights(&Value::Null), IssueRights { create: false, manage: false });
    }

    #[test]
    fn telechargements_d_un_titre() {
        let card = |info: Value| {
            let raw = json!({ "id": 9, "mediaType": "tv", "name": "Archipel", "mediaInfo": info });
            Seerr::to_media(serde_json::from_value::<RawResult>(raw).unwrap())
        };
        let m = card(json!({
            "status": 3,
            "downloadStatus": [{
                "downloadId": "abc", "size": 1000.0, "sizeLeft": 380, "status": "Downloading",
                "estimatedCompletionTime": "2026-11-08T19:12:00.000Z", "timeLeft": "00:12:00",
                "episode": { "seasonNumber": 2, "episodeNumber": 4 }
            }],
            // Date inconnue de Radarr ou Sonarr : Seerr la rend nulle.
            "downloadStatus4k": [{ "downloadId": "def", "size": 0, "sizeLeft": 0, "status": "queued", "estimatedCompletionTime": null }]
        }));
        assert_eq!(m.status, 3);
        assert_eq!(
            m.downloads,
            vec![
                Download {
                    id: "abc".into(),
                    season: Some(2),
                    episode: Some(4),
                    is4k: false,
                    size: 1000,
                    size_left: 380,
                    status: "downloading".into(),
                    eta: Some("2026-11-08T19:12:00.000Z".into()),
                },
                Download { id: "def".into(), season: None, episode: None, is4k: true, size: 0, size_left: 0, status: "queued".into(), eta: None },
            ]
        );
        // Un Seerr qui n'en dit rien, ou qui répond nul : aucun téléchargement, et la carte reste lisible.
        assert!(card(json!({ "status": 2 })).downloads.is_empty());
        assert!(card(json!({ "status": 2, "downloadStatus": null })).downloads.is_empty());
    }

    /// Faux Seerr des signalements : le titre 9 en a deux (de « moi », 7, et d'un autre, 8), le titre 10 lui est
    /// inconnu. Rend aussi les envois reçus.
    async fn fake_issues(permissions: u64) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let sent = Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = sent.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut text = String::new();
                let mut buf = vec![0u8; 8192];
                loop {
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    text.push_str(&String::from_utf8_lossy(&buf[..n]));
                    let length = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok()));
                    if n == 0 || text.find("\r\n\r\n").is_some_and(|end| text.len() >= end + 4 + length.unwrap_or(0)) {
                        break;
                    }
                }
                let line = text.lines().next().unwrap_or_default().to_owned();
                let path = line.split(' ').nth(1).unwrap_or_default().trim_start_matches("/api/v1").split('?').next().unwrap_or_default().to_owned();
                let issue = |id: u64, by: u64, status: u8| {
                    json!({
                        "id": id, "issueType": 3, "status": status, "problemSeason": 2, "problemEpisode": 0,
                        "createdAt": "2026-11-08T10:00:00.000Z", "createdBy": { "id": by, "displayName": "Camille" },
                        "media": { "tmdbId": 9, "mediaType": "tv" },
                        "comments": [{ "id": 1, "message": "Décalés", "createdAt": "2026-11-08T10:00:00.000Z", "user": { "id": by, "displayName": "Camille" } }]
                    })
                };
                let reply = if line.starts_with("PUT") || line.starts_with("DELETE") {
                    let method = line.split(' ').next().unwrap_or_default();
                    log.lock().unwrap().push(format!("{method} {path} {}", text.split("\r\n\r\n").nth(1).unwrap_or_default()));
                    json!({})
                } else if line.starts_with("POST") {
                    log.lock().unwrap().push(format!("{path} {}", text.split("\r\n\r\n").nth(1).unwrap_or_default()));
                    json!({})
                } else {
                    match path.as_str() {
                        "/auth/me" => json!({ "id": 7, "permissions": permissions }),
                        "/tv/9" => json!({ "id": 9, "name": "Archipel", "mediaInfo": { "id": 55, "status": 5, "issues": [
                            { "id": 1, "createdBy": { "id": 7 } }, { "id": 2, "createdBy": { "id": 8 } }, { "id": 3, "createdBy": { "id": 7 } }
                        ] } }),
                        "/issue/1" => issue(1, 7, 1),
                        "/issue/2" => issue(2, 8, 1),
                        "/issue/3" => issue(3, 7, 2),
                        "/issue/count" => json!({ "total": 3, "open": 2, "closed": 1 }),
                        "/issue" => json!({ "pageInfo": { "results": 3 }, "results": [issue(2, 8, 1)] }),
                        _ => json!({ "id": 10, "title": "Inconnu" }),
                    }
                }
                .to_string();
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (base, sent)
    }

    #[tokio::test]
    async fn signalements_lus_selon_les_droits() {
        // Simple utilisateur : les siens seulement, l'ouvert avant le clos.
        let (base, _) = fake_issues(32 | 4_194_304).await;
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        let mine = seerr.title_issues("tv", 9).await.unwrap();
        assert_eq!(mine.iter().map(|i| (i.id, i.resolved)).collect::<Vec<_>>(), [(1, false), (3, true)]);
        // Saison 2, sans épisode précis ; l'auteur et le message sont là.
        assert_eq!((mine[0].kind, mine[0].season, mine[0].episode), (3, Some(2), None));
        assert_eq!(mine[0].comments[0].message, "Décalés");
        assert_eq!(mine[0].comments[0].user.as_ref().unwrap().name, "Camille");
        // Administrateur : tous.
        let (base, _) = fake_issues(2).await;
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        assert_eq!(seerr.title_issues("tv", 9).await.unwrap().iter().map(|i| i.id).collect::<Vec<_>>(), [2, 1, 3]);
        let page = seerr.issues("open", 0, 20).await.unwrap();
        assert_eq!((page.total, page.results.len()), (3, 1));
        assert_eq!(page.results[0].media.as_ref().unwrap().title, "Archipel");
        assert_eq!(seerr.open_issues().await.unwrap(), 2);
        // Celui d'un autre : l'administrateur le supprime, sans pouvoir en changer le texte.
        assert!(page.results[0].deletable && !page.results[0].comments[0].editable);
    }

    #[test]
    fn signalement_modifiable_et_supprimable() {
        let said = |by: u64| json!({ "id": by, "message": "…", "user": { "id": by, "displayName": "Camille" } });
        // (signalement supprimable, puis chaque message : modifiable, supprimable)
        let rights = |permissions: u64, by: u64, authors: &[u64]| {
            let v = json!({ "id": 1, "createdBy": { "id": by }, "comments": authors.iter().map(|a| said(*a)).collect::<Vec<_>>() });
            let i = to_issue("", &v, None, &json!({ "id": 7, "permissions": permissions })).unwrap();
            (i.deletable, i.comments.iter().map(|c| (c.editable, c.deletable)).collect::<Vec<_>>())
        };
        let (user, admin) = (4_194_304, 2);
        // Le sien, sans réponse ; puis avec une réponse : il reste, seul son texte se change encore.
        assert_eq!(rights(user, 7, &[7]), (true, vec![(true, false)]));
        assert_eq!(rights(user, 7, &[7, 8, 7]), (false, vec![(true, false), (false, false), (true, true)]));
        // Celui d'un autre ; sans le droit de signaler, rien non plus.
        assert_eq!(rights(user, 8, &[8]), (false, vec![(false, false)]));
        assert_eq!(rights(32, 7, &[7]), (false, vec![(false, false)]));
        // L'administrateur supprime tout, mais n'écrit pas à la place des autres.
        assert_eq!(rights(admin, 8, &[8, 7, 8]), (true, vec![(false, false), (true, true), (false, true)]));
    }

    #[tokio::test]
    async fn signalement_envoye_repondu_et_clos() {
        let (base, sent) = fake_issues(2).await;
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        let new = |tmdb_id, season| NewIssue { media_type: "tv".into(), tmdb_id, kind: 2, season, episode: None, message: "Son coupé".into() };
        seerr.create_issue(new(9, Some(2))).await.unwrap();
        // L'identifiant envoyé est celui du titre dans Seerr (55), pas celui de TMDB (9).
        let (path, body) = sent.lock().unwrap()[0].split_once(' ').map(|(p, b)| (p.to_owned(), b.to_owned())).unwrap();
        assert_eq!(path, "/issue");
        assert_eq!(
            serde_json::from_str::<Value>(&body).unwrap(),
            json!({ "issueType": 2, "message": "Son coupé", "mediaId": 55, "problemSeason": 2, "problemEpisode": 0 })
        );
        // Titre que Seerr ne suit pas : dit tel quel, rien n'est envoyé.
        let unknown = seerr.create_issue(new(10, None)).await.err().unwrap().to_string();
        assert_eq!(unknown, crate::i18n::tr("seerr.titleUnknown"));
        assert_eq!(sent.lock().unwrap().len(), 1);
        seerr.comment_issue(1, "Corrigé").await.unwrap();
        seerr.set_issue_resolved(1, true).await.unwrap();
        seerr.set_issue_resolved(1, false).await.unwrap();
        seerr.edit_issue_comment(12, "Son coupé à 45 min").await.unwrap();
        seerr.delete_issue_comment(13).await.unwrap();
        seerr.delete_issue(1).await.unwrap();
        let log = sent.lock().unwrap()[1..].iter().map(|l| l.trim().to_owned()).collect::<Vec<_>>();
        assert_eq!(log, [r#"/issue/1/comment {"message":"Corrigé"}"#, "/issue/1/resolved", "/issue/1/open", r#"PUT /issueComment/12 {"message":"Son coupé à 45 min"}"#, "DELETE /issueComment/13", "DELETE /issue/1"]);
    }

    #[test]
    fn adresse_d_une_grille_de_decouvrir() {
        // Sans filtre : pas de « language », que Seerr prendrait pour la langue d'origine des titres.
        assert_eq!(discover_path(true, &DiscoverQuery::default(), 1), "/discover/movies?page=1&sortBy=popularity.desc");
        assert_eq!(discover_path(false, &DiscoverQuery::default(), 3), "/discover/tv?page=3&sortBy=popularity.desc");
        let q: DiscoverQuery = serde_json::from_value(json!({
            "sort": "newest", "genre": 18, "company": 41077, "from": "2020-01-01", "to": "2026-12-31", "rating": 7,
            "runtimeMin": 90, "runtimeMax": 120, "language": "ja", "provider": 8, "region": "FR"
        }))
        .unwrap();
        let rest = "voteAverageGte=7&voteCountGte=100&withRuntimeGte=90&withRuntimeLte=120&language=ja&watchProviders=8&watchRegion=FR";
        assert_eq!(
            discover_path(true, &q, 2),
            format!("/discover/movies?page=2&sortBy=primary_release_date.desc&genre=18&studio=41077&primaryReleaseDateGte=2020-01-01&primaryReleaseDateLte=2026-12-31&{rest}")
        );
        assert_eq!(
            discover_path(false, &q, 2),
            format!("/discover/tv?page=2&sortBy=first_air_date.desc&genre=18&network=41077&firstAirDateGte=2020-01-01&firstAirDateLte=2026-12-31&{rest}")
        );
        // Mieux notés : il faut assez de votes. Une plateforme sans pays ne veut rien dire ; une valeur est échappée.
        let q = DiscoverQuery { sort: DiscoverSort::Rating, provider: Some(8), language: Some("a&b".into()), ..Default::default() };
        assert_eq!(discover_path(true, &q, 1), "/discover/movies?page=1&sortBy=vote_average.desc&voteCountGte=100&language=a%26b");
    }

    /// Un Seerr qui répond à la page Découvrir, et les adresses qu'il a reçues.
    #[test]
    fn etat_de_chaque_saison() {
        let season = |n: u32| json!({ "seasonNumber": n, "name": format!("Saison {n}"), "episodeCount": 8 });
        let tv = json!({
            "seasons": [season(1), season(2), season(3), season(4), season(5), season(6)],
            "mediaInfo": {
                "status": 4,
                "seasons": [{ "seasonNumber": 1, "status": 5 }, { "seasonNumber": 2, "status": 4 }, { "seasonNumber": 3, "status": 1 }, { "seasonNumber": 5, "status": 7 }],
                "requests": [{ "status": 1, "seasons": [{ "seasonNumber": 3 }, { "seasonNumber": 4 }] }, { "status": 3, "seasons": [{ "seasonNumber": 6 }] }]
            }
        });
        let found = |v: &Value| RawTv::deserialize(v).map(seasons_of).unwrap().iter().map(|s| (s.season_number, s.status)).collect::<Vec<_>>();
        // Disponible, partielle, demandée (état inconnu ou absent) ; supprimée du serveur ou refusée : à demander.
        assert_eq!(found(&tv), [(1, 5), (2, 4), (3, 2), (4, 2), (5, 0), (6, 0)]);
        // Série inconnue de Seerr.
        assert_eq!(found(&json!({ "seasons": [season(1)] })), [(1, 0)]);
    }

    async fn fake_discover() -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                let url = text.split(' ').nth(1).unwrap_or_default().trim_start_matches("/api/v1").to_owned();
                log.lock().unwrap().push(url.clone());
                let path = url.split('?').next().unwrap_or_default();
                let reply = match path {
                    "/discover/movies" | "/discover/tv" => Some(json!({ "page": 1, "totalPages": 4, "totalResults": 71, "results": [
                        { "id": 1, "title": "Brume", "releaseDate": "2026-05-01", "mediaInfo": { "status": 5 } }
                    ] })),
                    "/discover/genreslider/movie" => Some(json!([
                        { "id": 28, "name": "Action", "backdrops": ["/a.jpg", "/b.jpg"] },
                        { "id": 12, "name": "Aventure", "backdrops": ["/a.jpg", "/c.jpg"] },
                        { "id": 99, "name": "Documentaire", "backdrops": [] }
                    ])),
                    "/watchproviders/movies" => Some(json!([
                        { "id": 2, "name": "B", "displayPriority": 9, "logoPath": "/b.png" },
                        { "id": 1, "name": "A", "displayPriority": 1, "logoPath": null }
                    ])),
                    _ => None,
                };
                let status = if reply.is_some() { "200 OK" } else { "500 Internal Server Error" };
                let body = reply.unwrap_or(json!({ "message": "non" })).to_string();
                let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (base, seen)
    }

    #[tokio::test]
    async fn page_decouvrir() {
        let (base, seen) = fake_discover().await;
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        // Rangées « populaires » : aucune langue d'origine imposée.
        let popular = seerr.slider(Slider::PopularMovies, 1).await.unwrap();
        assert_eq!((popular[0].title.as_str(), popular[0].media_type.as_str(), popular[0].status), ("Brume", "movie", 5));
        assert_eq!(seerr.slider(Slider::PopularTv, 1).await.unwrap()[0].media_type, "tv");
        assert!(seen.lock().unwrap().iter().all(|u| !u.contains("language=")), "{:?}", seen.lock().unwrap());
        let page = seerr.discover("movie", &DiscoverQuery::default(), 1).await.unwrap();
        assert_eq!((page.results.len(), page.total, page.pages), (1, 71, 4));
        // Deux genres menés par le même film : une image différente chacun.
        let genres = seerr.discover_genres("movie").await.unwrap();
        let images: Vec<_> = genres.iter().map(|g| g.backdrop.as_deref().and_then(|b| b.rsplit('/').next())).collect();
        assert_eq!(images, [Some("a.jpg"), Some("c.jpg"), None]);
        let providers = seerr.discover_providers("movie", "FR").await.unwrap();
        assert_eq!(providers.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["A", "B"]);
        assert!(seen.lock().unwrap().iter().any(|u| u == "/watchproviders/movies?watchRegion=FR"));
    }

    #[test]
    fn rythme_sous_la_limite_des_protections() {
        let start = std::time::Instant::now();
        let mut pace = Pace::default();
        // Une page Découvrir part d'un coup ; au-delà, deux lectures par seconde.
        for id in 0..30 {
            assert_eq!(pace.wait(&format!("/movie/{id}?language=fr"), start), Duration::ZERO);
        }
        assert_eq!(pace.wait("/tv/900", start), Duration::from_millis(500));
        assert_eq!(pace.wait("/tv/901", start), Duration::from_secs(1));
        // Déjà lu : rien de plus à compter.
        assert_eq!(pace.wait("/movie/3?language=fr", start), Duration::ZERO);
        // Le compte se vide avec le temps, et les noms déjà lus comptent de nouveau.
        let later = start + Duration::from_secs(16);
        for id in 0..30 {
            assert_eq!(pace.wait(&format!("/movie/{id}"), later), Duration::ZERO);
        }
        assert_eq!(pace.wait("/movie/30", later), Duration::from_millis(500));
    }

    #[tokio::test]
    async fn lectures_en_rafale_retenues() {
        let (base, seen) = fake_discover().await;
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        let start = std::time::Instant::now();
        let paths: Vec<String> = (0..32).map(|id| format!("/movie/{id}")).collect();
        futures::future::join_all(paths.iter().map(|p| seerr.json(p))).await;
        assert_eq!(seen.lock().unwrap().len(), 32);
        assert!(start.elapsed() >= Duration::from_millis(900), "{:?}", start.elapsed());
    }

    #[test]
    fn studios_et_chaines_sans_rien_demander() {
        for (kind, first, n) in [("movie", 2, 11), ("tv", 213, 22)] {
            let list = discover_companies(kind);
            assert_eq!((list.len(), list[0].id), (n, first));
            let ids: std::collections::HashSet<u64> = list.iter().map(|c| c.id).collect();
            assert_eq!(ids.len(), n);
            assert!(list.iter().all(|c| c.logo.as_deref().is_some_and(|l| l.starts_with(TMDB_IMAGES) && l.ends_with(".png"))));
        }
    }

    #[test]
    fn genres_et_studios_d_une_fiche() {
        let v = json!([{ "id": 1, "name": "A" }, { "id": 2, "name": "B" }, { "id": 3, "name": "A" }, { "name": "sans identifiant" }]);
        assert_eq!(named(&v), [Named { id: 1, name: "A".into() }, Named { id: 2, name: "B".into() }]);
    }

    #[test]
    fn reglages_publics_d_un_seerr() {
        assert!(is_seerr(&json!({ "initialized": true, "mediaServerType": 3 })));
        assert!(is_seerr(&json!({ "initialized": false })));
        assert!(!is_seerr(&json!({ "ServerName": "Salon", "Version": "12.4.0" })));
        assert!(!is_seerr(&Value::Null));
    }

    #[tokio::test]
    async fn connexion_jellyfin_ou_emby() {
        let seerr = fake(json!({ "initialized": true, "mediaServerType": 3 })).await;
        // Bons identifiants : la session est gardée.
        let ok = Seerr::connect_jellyfin(&seerr, "moi", "secret", None).await.unwrap();
        assert_eq!(ok.saved_cookies().as_deref(), Some("connect.sid=abc"));
        // Refusés : le message parle du compte, pas de Plex.
        let refused = Seerr::connect_jellyfin(&seerr, "moi", "faux", None).await.err().unwrap().to_string();
        assert_eq!(refused, crate::i18n::tr_with("seerr.loginRefusedAccount", &[("status", "401 Unauthorized")]));
        assert!(!refused.contains("Plex"), "{refused}");
        // Une adresse où ne répond pas un Seerr (un serveur Jellyfin, par exemple) : dit tel quel.
        let other = fake(Value::Null).await;
        let wrong = Seerr::connect_jellyfin(&other, "moi", "secret", None).await.err().unwrap().to_string();
        assert_eq!(wrong, crate::i18n::tr("seerr.notSeerr"));
        let other = fake(json!({ "ServerName": "Salon", "Version": "12.4.0" })).await;
        assert_eq!(Seerr::connect_jellyfin(&other, "moi", "secret", None).await.err().unwrap().to_string(), crate::i18n::tr("seerr.notSeerr"));
    }

    /// Invitation acceptée : l'identifiant et le mot de passe ne sont demandés que si rien d'autre ne suffit.
    #[tokio::test]
    async fn invitation_connectee_ou_mot_de_passe_demande() {
        let token = || Some("jeton".to_owned());
        let emby = fake(json!({ "initialized": true, "mediaServerType": 3, "mediaServerLogin": false })).await;
        // Emby, ou Jellyfin sans le plugin, avec ou sans Maku Server : un mot de passe à demander, pas une erreur.
        assert!(Seerr::connect_invited(&emby, None, true, None).await.unwrap().is_none());
        let relay = crate::maku_server::Relay::Server("jeton-emby".into());
        assert!(Seerr::connect_invited(&emby, None, true, Some(relay)).await.unwrap().is_none());
        // Un jeton Plex gardé d'une autre connexion, que ce Seerr refuse : le mot de passe, là aussi.
        assert!(Seerr::connect_invited(&emby, token(), true, None).await.unwrap().is_none());
        // Compte Plex : connecté, ou l'erreur de Seerr telle quelle.
        let plex = fake(json!({ "initialized": true, "mediaServerType": 1 })).await;
        let seerr = Seerr::connect_invited(&plex, token(), false, None).await.unwrap().unwrap();
        assert_eq!(seerr.saved_cookies().as_deref(), Some("connect.sid=abc"));
        assert_eq!(Seerr::connect_invited(&emby, token(), false, None).await.err().unwrap().to_string(), crate::i18n::tr("seerr.mediaLoginOff"));
        // Ce Seerr accepte le jeton Plex gardé par un compte Jellyfin : rien à saisir.
        assert!(Seerr::connect_invited(&plex, token(), true, None).await.unwrap().is_some());
        // Plugin Maku : connecté sous le compte de l'utilisateur, ou son erreur ; jamais de mot de passe.
        let plugin = || Some(crate::maku_server::Relay::Plugin("MediaBrowser".into()));
        assert!(Seerr::connect_invited(&plex, None, true, plugin()).await.is_err());
    }

    #[tokio::test]
    async fn refus_de_droit_distingue_d_une_session_expiree() {
        let base = fake(json!({ "initialized": true, "mediaServerType": 1 })).await;
        // Session ouverte, droit manquant : dit tel quel, sans parler de session expirée ni se reconnecter.
        let seerr = Seerr::new(&base, None, Some("connect.sid=abc"), None).unwrap();
        let denied = seerr.request(Method::GET, "/user", None).await.err().unwrap().to_string();
        assert_eq!(denied, crate::i18n::tr("seerr.forbidden"));
        // Session expirée, compte Plex : rouverte, et l'appel repris.
        let seerr = Seerr::new(&base, Some("jeton".into()), None, None).unwrap();
        assert!(seerr.request(Method::GET, "/discover/trending", None).await.is_ok());
        assert_eq!(seerr.saved_cookies().as_deref(), Some("connect.sid=abc"));
        // Session expirée, sans compte Plex : à rouvrir dans les réglages.
        let seerr = Seerr::new(&base, None, None, None).unwrap();
        let expired = seerr.request(Method::GET, "/discover/trending", None).await.err().unwrap().to_string();
        assert_eq!(expired, crate::i18n::tr("seerr.sessionExpired"));
    }

    #[tokio::test]
    async fn moyen_de_connexion_ferme_par_l_administrateur() {
        // Seerr pour Plex, connexion par mot de passe fermée : dit tel quel, sans accuser l'identifiant.
        let closed = fake(json!({ "initialized": true, "mediaServerType": 1, "localLogin": false })).await;
        assert_eq!(Seerr::connect_jellyfin(&closed, "moi", "secret", None).await.err().unwrap().to_string(), crate::i18n::tr("seerr.passwordLoginOff"));
        // Seerr pour Emby, connexion par le serveur fermée : le compte local de Seerr est essayé à la place.
        let local = fake(json!({ "initialized": true, "mediaServerType": 3, "mediaServerLogin": false, "localLogin": true })).await;
        let refused = Seerr::connect_jellyfin(&local, "moi", "secret", None).await.err().unwrap().to_string();
        assert_eq!(refused, crate::i18n::tr_with("seerr.loginRefusedAccount", &[("status", "404 Not Found")]));
        // Les deux fermées : rien à essayer.
        let none = fake(json!({ "initialized": true, "mediaServerType": 3, "mediaServerLogin": false, "localLogin": false })).await;
        assert_eq!(Seerr::connect_jellyfin(&none, "moi", "secret", None).await.err().unwrap().to_string(), crate::i18n::tr("seerr.passwordLoginOff"));
        // Compte Plex, connexion par le serveur fermée.
        let seerr = Seerr::new(&none, Some("jeton".into()), None, None).unwrap();
        assert_eq!(seerr.login().await.err().unwrap().to_string(), crate::i18n::tr("seerr.mediaLoginOff"));
        // Un Seerr qui n'en dit rien les accepte.
        assert!(login_allowed(&json!({ "initialized": true }), "localLogin"));
    }
}
