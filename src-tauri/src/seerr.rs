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
        Ok(Seerr { http, cookies, base, plex_token, plugin })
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
        SeerrMedia {
            tmdb_id: r.id,
            title: r.title.or(r.name).unwrap_or_default(),
            year: date.map(|d| d[..4].to_string()),
            overview: r.overview.filter(|o| !o.is_empty()),
            poster: r.poster_path.map(|p| format!("{TMDB_IMAGES}/w342{p}")),
            backdrop: r.backdrop_path.map(|p| format!("{TMDB_IMAGES}/w1280{p}")),
            rating: r.vote_average,
            status: r.media_info.and_then(|i| i.status).unwrap_or(0),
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
        let info = tv.media_info.unwrap_or_default();
        let season_status = |n: u32| -> u8 {
            if let Some(s) = info.seasons.iter().find(|s| s.season_number == n) {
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
        Ok(tv
            .seasons
            .into_iter()
            .map(|s| SeerrSeason {
                status: season_status(s.season_number),
                name: s.name.unwrap_or_else(|| crate::i18n::tr_with("seerr.season", &[("number", &s.season_number.to_string())])),
                episode_count: s.episode_count.unwrap_or(0),
                season_number: s.season_number,
            })
            .collect())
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
    pub genres: Vec<String>,
    pub release_date: Option<String>,
    pub original_title: Option<String>,
    /// Statut TMDB (« Released », « Ended »…), traduit côté interface.
    pub production_status: Option<String>,
    pub original_language: Option<String>,
    pub countries: Vec<String>,
    /// Studios (films) ou chaînes (séries).
    pub studios: Vec<String>,
    pub budget: Option<u64>,
    pub revenue: Option<u64>,
    pub seasons: Option<u64>,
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

fn image(path: Option<&str>, size: &str) -> Option<String> {
    path.filter(|p| !p.is_empty()).map(|p| format!("{TMDB_IMAGES}/{size}{p}"))
}

fn strings(v: &Value, key: &str) -> Vec<String> {
    v.as_array()
        .map(|a| a.iter().filter_map(|x| x[key].as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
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

impl Seerr {
    async fn json(&self, path: &str) -> Result<Value> {
        Ok(self.request(Method::GET, path, None).await?.json().await?)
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
                list.iter()
                    .filter_map(|p| {
                        Some(Provider {
                            name: p["name"].as_str()?.to_owned(),
                            logo: image(p["logoPath"].as_str(), "w92")?,
                        })
                    })
                    .collect()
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
        };
        let rating_key = &d["mediaInfo"]["ratingKey"];
        Ok(SeerrDetail {
            tagline: d["tagline"].as_str().filter(|s| !s.is_empty()).map(str::to_owned),
            runtime: d["runtime"].as_u64().or_else(|| d["episodeRunTime"][0].as_u64()).filter(|r| *r > 0),
            certification: certification(&d),
            genres: strings(&d["genres"], "name"),
            release_date: date.map(str::to_owned),
            original_title: d["originalTitle"].as_str().or(d["originalName"].as_str()).map(str::to_owned),
            production_status: d["status"].as_str().map(str::to_owned),
            original_language: d["originalLanguage"].as_str().map(str::to_owned),
            countries: strings(&d["productionCountries"], "name"),
            studios: if movie { strings(&d["productionCompanies"], "name") } else { strings(&d["networks"], "name") },
            budget: d["budget"].as_u64().filter(|b| *b > 0),
            revenue: d["revenue"].as_u64().filter(|b| *b > 0),
            seasons: d["numberOfSeasons"].as_u64(),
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
            Slider::PopularMovies => ("/discover/movies", Some("movie")),
            Slider::UpcomingMovies => ("/discover/movies/upcoming", Some("movie")),
            Slider::PopularTv => ("/discover/tv", Some("tv")),
            Slider::UpcomingTv => ("/discover/tv/upcoming", Some("tv")),
        };
        let raw = self.json(&format!("{path}?page={page}&language={}", crate::i18n::language())).await?;
        Ok(with_kind(&raw["results"], kind).into_iter().map(Self::to_media).collect())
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

#[cfg(test)]
mod tests {
    use super::*;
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
