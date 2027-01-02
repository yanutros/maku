//! Statistiques personnelles depuis Tracearr.
//!
//! Tracearr ouvre ses sessions lui-même avec un code PIN Plex (son serveur
//! interroge plex.tv) : on lance la demande, l'utilisateur valide dans son
//! navigateur, puis la session tient dans des cookies valables 30 jours,
//! conservés dans la configuration.

use crate::config::SavedServer;
use crate::media::MediaServer;
use anyhow::{anyhow, bail, Result};
use reqwest::cookie::{CookieStore, Jar};
use reqwest::{Client, Method, RequestBuilder, StatusCode, Url};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const DAY_MS: u64 = 24 * 60 * 60 * 1000;

pub struct Tracearr {
    http: Client,
    cookies: Arc<Jar>,
    base: Url,
}

/// L'adresse où valider la connexion à Tracearr : une page `https` de Plex, ou de Tracearr lui-même. Tout le reste
/// est refusé (fichier, chemin réseau, autre protocole, autre site) : un faux Tracearr, reçu par une invitation,
/// ferait sinon ouvrir par le système l'adresse de son choix.
fn safe_auth_url(url: &str, tracearr: &Url) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let host = url.host_str().unwrap_or_default();
    url.scheme() == "https" && (host == "plex.tv" || host.ends_with(".plex.tv") || Some(host) == tracearr.host_str())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginStart {
    pub handle: String,
    pub auth_url: String,
}

/// État d'une connexion en attente de validation dans le navigateur.
#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LoginState {
    Waiting,
    Done,
    Expired,
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Totals {
    pub watch_ms: u64,
    pub listen_ms: u64,
    pub plays: u64,
    pub titles: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TopTitle {
    pub rank: u64,
    pub title: String,
    pub year: Option<u64>,
    pub kind: String,
    pub poster: Option<String>,
    /// Élément Plex correspondant, pour ouvrir sa fiche.
    pub rating_key: Option<String>,
    pub plays: u64,
    pub watch_ms: u64,
    pub episodes: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Dashboard {
    pub username: Option<String>,
    /// 30 derniers jours, et les 30 précédents pour comparer.
    pub month: Totals,
    pub previous: Totals,
    pub top_titles: Vec<TopTitle>,
    /// Statistiques de tous les temps (`/stats/me`), transmises telles quelles.
    pub all_time: Value,
    /// Images Plex du plus gros marathon et de la première lecture, pour illustrer leurs cartes.
    pub binge_art: Option<Art>,
    pub first_play_art: Option<Art>,
    /// Compte fusionné dans Tracearr : les lectures de tous ses comptes, pas seulement du serveur ouvert.
    pub merged: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Art {
    pub rating_key: String,
    pub poster: Option<String>,
    pub backdrop: Option<String>,
}

/// Une lecture de l'année, réduite à ce que la rétrospective compte.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YearPlay {
    /// « movie », « episode » ou « track ».
    pub kind: String,
    pub title: String,
    /// La série d'un épisode.
    pub show: Option<String>,
    pub artist: Option<String>,
    /// Début de la lecture (ISO 8601).
    pub at: String,
    pub ms: u64,
    /// Son image dans `Year::images` : un album y est une fois, pas une fois par écoute.
    pub image: Option<usize>,
}

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct YearImage {
    pub poster: String,
    pub rating_key: Option<String>,
}

#[derive(Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Year {
    pub plays: Vec<YearPlay>,
    pub images: Vec<YearImage>,
}

/// Un titre dont la rétrospective veut l'image : « movie », « show » ou « artist ».
#[derive(Deserialize)]
pub struct Wanted {
    pub kind: String,
    pub title: String,
}

/// L'image d'un titre précis de la bibliothèque ouverte : même nature et même nom, sinon rien (le portrait d'un autre
/// artiste serait pire que pas de portrait).
async fn exact_art(media: &MediaServer, wanted: &Wanted) -> Option<Art> {
    let found = media.search(&wanted.title).await.ok()?;
    let title = wanted.title.to_lowercase();
    let item = found.into_iter().find(|i| i.kind == wanted.kind && i.title.to_lowercase() == title)?;
    Some(Art { rating_key: item.rating_key, poster: item.poster, backdrop: item.backdrop })
}

pub async fn year_art(media: Option<&MediaServer>, wanted: &[Wanted]) -> Vec<Option<Art>> {
    let Some(media) = media else { return wanted.iter().map(|_| None).collect() };
    futures::future::join_all(wanted.iter().take(12).map(|w| exact_art(media, w))).await
}

/// L'adresse d'une image sur le serveur ouvert. Tracearr renvoie parfois celle de son propre proxy : on remonte au
/// chemin d'origine.
fn server_image(media: Option<&MediaServer>, path: &str) -> Option<String> {
    let server_path = match path.find("url=") {
        Some(i) => urlencoding::decode(path[i + 4..].split('&').next()?).ok()?.into_owned(),
        None => path.to_owned(),
    };
    if !server_path.starts_with('/') {
        return None;
    }
    match media? {
        MediaServer::Unified(_) => None,
        MediaServer::Plex(p) => Some(p.image_url(&server_path, 300, 450)),
        MediaServer::Jellyfin(j) => {
            let sep = if server_path.contains('?') { '&' } else { '?' };
            Some(format!("{}{server_path}{sep}maxWidth=400&quality=90", j.base))
        }
    }
}

/// Cherche un titre dans la bibliothèque Plex pour en récupérer les images.
async fn find_art(media: Option<&MediaServer>, title: Option<&str>) -> Option<Art> {
    let (media, title) = (media?, title?);
    let found = media.search(title).await.ok()?;
    let wanted = title.to_lowercase();
    let item = found
        .iter()
        .filter(|i| matches!(i.kind.as_str(), "movie" | "show"))
        .find(|i| i.title.to_lowercase() == wanted)
        .or_else(|| found.iter().find(|i| matches!(i.kind.as_str(), "movie" | "show")))?;
    Some(Art { rating_key: item.rating_key.clone(), poster: item.poster.clone(), backdrop: item.backdrop.clone() })
}

/// Le serveur de Tracearr qui correspond au serveur de Maku : même identifiant (machineIdentifier), sinon même
/// type et même nom. Tracearr peut en suivre plusieurs pour une même personne (Plex et Jellyfin, par exemple).
fn tracearr_server_id(servers: &Value, server: &SavedServer) -> Option<String> {
    let list = servers["data"].as_array().or(servers.as_array())?;
    let kind = if server.kind.is_empty() { "plex" } else { server.kind.as_str() };
    let by_id = list.iter().find(|s| {
        s["machineIdentifier"].as_str().is_some_and(|m| !m.is_empty() && m.eq_ignore_ascii_case(&server.machine_id))
    });
    let by_name = || {
        list.iter().find(|s| {
            s["type"].as_str() == Some(kind) && s["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(server.name.trim()))
        })
    };
    by_id.or_else(by_name)?["id"].as_str().map(str::to_owned)
}

/// Dans la liste des utilisateurs de Tracearr (`/users`), les serveurs où la personne `user_id` garde un compte :
/// archivés compris (leurs comptes restent), retirés exclus (Tracearr ne les compte plus dans ses statistiques).
fn roster_servers(roster: &Value, user_id: &str) -> Option<Vec<String>> {
    let row = roster["data"].as_array()?.iter().find(|r| r["userId"].as_str() == Some(user_id))?;
    let accounts = row["identityServers"].as_array()?;
    Some(accounts.iter().filter(|a| a["removedAt"].is_null()).filter_map(|a| a["id"].as_str().map(str::to_owned)).collect())
}

/// Les comptes de la personne `user_id` sur chacun de ses serveurs, d'après la liste des utilisateurs (retirés exclus).
fn roster_accounts(roster: &Value, user_id: &str) -> Vec<String> {
    let row = roster["data"].as_array().into_iter().flatten().find(|r| r["userId"].as_str() == Some(user_id));
    let accounts = row.and_then(|r| r["identityServers"].as_array()).into_iter().flatten();
    accounts.filter(|a| a["removedAt"].is_null()).filter_map(|a| a["serverUserId"].as_str().map(str::to_owned)).collect()
}

/// Le compte est-il fusionné ? Dans Tracearr, une personne dont les comptes sont sur plusieurs serveurs (badge
/// « Fusionné ») : ses statistiques les additionnent. Il faut que le serveur ouvert dans Maku en soit un.
fn merged_on(own_servers: &[String], server_id: &str) -> bool {
    own_servers.iter().any(|s| s == server_id) && own_servers.iter().any(|s| s != server_id)
}

/// Le serveur d'une adresse d'image du proxy de Tracearr (« /api/v1/images/proxy?server=…&url=… »).
fn proxy_server(path: &str) -> Option<&str> {
    let query = path.split_once('?')?.1;
    query.split('&').find_map(|p| p.strip_prefix("server=")).filter(|s| !s.is_empty())
}

/// La personne connectée à Tracearr, vue depuis le serveur ouvert dans Maku.
struct View {
    me: Value,
    server_id: Option<String>,
    merged: bool,
}

impl View {
    /// Le filtre des lectures : le serveur ouvert seul, sauf pour un compte fusionné ou un serveur inconnu de Tracearr.
    fn only(&self) -> String {
        match (&self.server_id, self.merged) {
            (Some(id), false) => format!("&serverId={}", urlencoding::encode(id)),
            _ => String::new(),
        }
    }

    /// Une image d'un autre serveur ne se charge pas sur celui de Maku.
    fn foreign(&self, other: Option<&str>) -> bool {
        self.merged && other.is_some_and(|o| Some(o) != self.server_id.as_deref())
    }
}

/// Les serveurs de Tracearr d'un type (`jellyfin`, `emby`) ouverts à la connexion des membres.
fn member_servers<'a>(status: &'a Value, kind: &str) -> Vec<&'a Value> {
    status["memberLoginServers"].as_array().into_iter().flatten().filter(|s| s["type"].as_str() == Some(kind)).collect()
}

/// Le serveur de Tracearr ouvert à la connexion des membres : celui du même nom, ou le seul. `off` : le message
/// quand il n'y en a aucun.
fn pick_member_server<'a>(servers: &[&'a Value], name: &str, off: &str) -> Result<&'a Value> {
    if servers.is_empty() {
        bail!(crate::i18n::tr(off));
    }
    let named = servers.iter().find(|s| s["name"].as_str().is_some_and(|n| n.eq_ignore_ascii_case(name.trim())));
    match (named, servers.len()) {
        (Some(s), _) => Ok(s),
        (None, 1) => Ok(servers[0]),
        _ => bail!(crate::i18n::tr_with("tracearr.memberLoginServer", &[("server", name)])),
    }
}

/// Quick Connect est-il ouvert sur ce serveur ? `codeSignIn` depuis Tracearr 3.3 (un code à valider sur le serveur,
/// Quick Connect chez Jellyfin), `quickConnect` avant.
fn quick_connect_on(server: &Value) -> bool {
    server["codeSignIn"].as_bool() == Some(true) || server["quickConnect"].as_bool() == Some(true)
}

impl Tracearr {
    pub fn new(base: &str, saved_cookies: Option<&str>, relay: Option<crate::maku_server::Relay>) -> Result<Self> {
        let base = Url::parse(base.trim_end_matches('/')).map_err(|_| anyhow!(crate::i18n::tr_with("tracearr.invalidUrl", &[("url", base)])))?;
        let cookies = Arc::new(Jar::default());
        for pair in saved_cookies.unwrap_or_default().split("; ").filter(|p| p.contains('=')) {
            cookies.add_cookie_str(&format!("{pair}; Path=/"), &base);
        }
        let http = Client::builder()
            .cookie_provider(cookies.clone())
            .default_headers(crate::maku_server::relay_headers(relay))
            .timeout(Duration::from_secs(20))
            .redirect(crate::net::same_host())
            .build()?;
        Ok(Tracearr { http, cookies, base })
    }

    /// Cookies de session à conserver (« nom=valeur; … »).
    pub fn saved_cookies(&self) -> Option<String> {
        self.cookies.cookies(&self.base).and_then(|h| h.to_str().ok().map(str::to_owned))
    }

    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base.as_str().trim_end_matches('/'), path)
    }

    fn builder(&self, method: Method, path: &str) -> RequestBuilder {
        // Tracearr vérifie l'origine des requêtes qui ouvrent une session.
        let origin = self.base.origin().ascii_serialization();
        self.http
            .request(method, self.url(&format!("/api/v1{path}")))
            .header("Accept", "application/json")
            .header("Origin", origin)
    }

    pub async fn start_login(&self) -> Result<LoginStart> {
        let resp = self
            .builder(Method::POST, "/auth/plex/initiate")
            .json(&json!({}))
            .send()
            .await
            .map_err(|e| anyhow!(crate::i18n::tr_with("tracearr.unreachable", &[("error", &e.to_string())])))?;
        if !resp.status().is_success() {
            if self.sso_only().await {
                bail!(crate::i18n::tr("tracearr.ssoOnly"));
            }
            bail!(crate::i18n::tr_with("tracearr.loginRefused", &[("status", &resp.status().to_string())]));
        }
        let login: LoginStart = resp.json().await?;
        // Cette adresse est ouverte par le système, ou montrée en QR code : elle vient du serveur, donc elle est contrôlée.
        if !safe_auth_url(&login.auth_url, &self.base) {
            bail!(crate::i18n::tr_with("app.urlRefused", &[("url", &login.auth_url)]));
        }
        Ok(login)
    }

    /// Connexion d'un compte Jellyfin, sans mot de passe ni navigateur : Tracearr demande un code Quick Connect au
    /// serveur, Maku le valide avec la session Jellyfin de l'utilisateur, puis Tracearr ouvre la sienne.
    /// `server_name` : nom du serveur Jellyfin, pour le retrouver parmi ceux de Tracearr.
    pub async fn jellyfin_login(&self, server_name: &str, jellyfin: &crate::jellyfin::JellyfinServer) -> Result<()> {
        let status = self.member_status("jellyfin").await?;
        let server = pick_member_server(&member_servers(&status, "jellyfin"), server_name, "tracearr.memberLoginOff")?;
        if !quick_connect_on(server) {
            bail!(crate::i18n::tr("tracearr.quickConnectOff"));
        }
        let server_id = server["id"].as_str().unwrap_or_default();
        let started = self
            .post_or_get(Method::POST, "/auth/jellyfin/quick-connect/initiate", Some(json!({ "serverId": server_id })))
            .await?;
        let (Some(handle), Some(code)) = (started["handle"].as_str(), started["code"].as_str()) else {
            bail!(crate::i18n::tr("tracearr.refused"));
        };
        jellyfin.authorize_quick_connect(code).await?;
        // Le code vient d'être validé : Tracearr le voit à la première vérification, ou peu après.
        for attempt in 0..10 {
            if attempt > 0 {
                tokio::time::sleep(Duration::from_millis(800)).await;
            }
            let check = self.post_or_get(Method::POST, "/auth/jellyfin/quick-connect/check", Some(json!({ "handle": handle }))).await?;
            if check["authorized"].as_bool() == Some(true) {
                return Ok(());
            }
            if check["expired"].as_bool() == Some(true) {
                break;
            }
        }
        bail!(crate::i18n::tr("tracearr.refused"))
    }

    /// Connexion d'un compte Emby (la route existe depuis Tracearr 2.8 ; `passwordSignIn`, qui dit si elle est
    /// ouverte, depuis la 3.3) : par son identifiant et son mot de passe, envoyés à
    /// Tracearr qui les vérifie auprès du serveur Emby. Maku ne les garde pas : seule la session de Tracearr l'est.
    /// `server_name` : nom du serveur Emby, pour le retrouver parmi ceux de Tracearr.
    pub async fn emby_login(&self, server_name: &str, username: &str, password: &str) -> Result<()> {
        let status = self.member_status("emby").await?;
        let server = pick_member_server(&member_servers(&status, "emby"), server_name, "tracearr.memberLoginOffEmby")?;
        if server["passwordSignIn"].as_bool() == Some(false) {
            bail!(crate::i18n::tr("tracearr.memberLoginOffEmby"));
        }
        let server_id = server["id"].as_str().unwrap_or_default();
        self.post_or_get(Method::POST, "/auth/emby/sign-in", Some(json!({ "serverId": server_id, "username": username.trim(), "password": password })))
            .await?;
        Ok(())
    }

    /// Ce que Tracearr propose pour se connecter, tous serveurs compris (`?all`). Aucun serveur de ce type : si
    /// c'est parce que Tracearr n'accepte que la connexion unique, le dire, plutôt que d'envoyer l'administrateur
    /// activer une connexion des membres qui n'y changerait rien.
    async fn member_status(&self, kind: &str) -> Result<Value> {
        let status = self.post_or_get(Method::GET, "/setup/status?all=true", None).await?;
        if member_servers(&status, kind).is_empty() && self.sso_only().await {
            bail!(crate::i18n::tr("tracearr.ssoOnly"));
        }
        Ok(status)
    }

    /// Tracearr n'accepte-t-il que la connexion unique (SSO) ? Il ne le dit que sans `?all`, qui montre les autres
    /// moyens à un administrateur dont le fournisseur d'identité est en panne.
    async fn sso_only(&self) -> bool {
        self.post_or_get(Method::GET, "/setup/status", None).await.is_ok_and(|s| s["authMethods"]["ssoOnly"].as_bool() == Some(true))
    }

    /// Appel de connexion : la réponse en JSON, ou le message d'erreur de Tracearr.
    async fn post_or_get(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        let mut rb = self.builder(method, path);
        if let Some(b) = body {
            rb = rb.json(&b);
        }
        let resp = rb
            .send()
            .await
            .map_err(|e| anyhow!(crate::i18n::tr_with("tracearr.unreachable", &[("error", &e.to_string())])))?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or_default();
        if !status.is_success() {
            let message = body["message"].as_str().or(body["error"].as_str()).map(str::to_owned).unwrap_or_else(|| crate::i18n::tr("tracearr.refused"));
            bail!(crate::i18n::tr_with("tracearr.error", &[("message", &message)]));
        }
        Ok(body)
    }

    pub async fn check_login(&self, handle: &str) -> Result<LoginState> {
        let resp = self
            .builder(Method::POST, "/auth/plex/check-pin")
            .json(&json!({ "handle": handle }))
            .send()
            .await?;
        let status = resp.status();
        let body: Value = resp.json().await.unwrap_or_default();
        if !status.is_success() {
            let message = body["message"].as_str().map(str::to_owned).unwrap_or_else(|| crate::i18n::tr("tracearr.refused"));
            bail!(crate::i18n::tr_with("tracearr.error", &[("message", &message)]));
        }
        if body["authorized"].as_bool() == Some(true) {
            if body["needsServerSelection"].as_bool() == Some(true) {
                bail!(crate::i18n::tr("tracearr.notSetUp"));
            }
            return Ok(LoginState::Done);
        }
        Ok(if body["expired"].as_bool() == Some(true) { LoginState::Expired } else { LoginState::Waiting })
    }

    async fn get(&self, path: &str) -> Result<Value> {
        let resp = self.builder(Method::GET, path).send().await?;
        match resp.status() {
            StatusCode::UNAUTHORIZED => bail!("SESSION_EXPIRED"),
            s if !s.is_success() => bail!(crate::i18n::tr_with("tracearr.replied", &[("status", &s.to_string()), ("path", path.split('?').next().unwrap_or(path))])),
            _ => Ok(resp.json().await?),
        }
    }

    pub async fn logout(&self) {
        let _ = self.builder(Method::POST, "/auth/sign-out").json(&json!({})).send().await;
    }

    /// Les serveurs de Tracearr où la personne connectée garde un compte, d'après `/auth/me` (`me`). Un membre les
    /// y trouve (`serverIds`) ; pour le propriétaire et un administrateur, `serverIds` les donne tous, et leurs
    /// comptes se lisent dans la liste des utilisateurs. `None` si Tracearr ne le dit pas (versions plus anciennes).
    async fn own_servers(&self, me: &Value) -> Option<Vec<String>> {
        let me = if me["user"].is_object() { &me["user"] } else { me };
        match me["role"].as_str()? {
            "member" => me["serverIds"].as_array().map(|ids| ids.iter().filter_map(|i| i.as_str().map(str::to_owned)).collect()),
            role @ ("owner" | "admin") => {
                let user_id = me["userId"].as_str().or(me["id"].as_str())?;
                let roster = self.get(&format!("/users?role={role}&pageSize=100")).await.ok()?;
                roster_servers(&roster, user_id)
            }
            _ => None,
        }
    }

    /// De quoi ne demander que les lectures de la personne connectée. L'historique de Tracearr rend celles d'un membre
    /// seul, mais **toutes** celles du serveur au propriétaire et à un administrateur, sans tenir compte de `self` : on
    /// y nomme donc leurs comptes. Quand on ne les connaît pas, c'est une erreur, jamais l'historique des autres.
    async fn own_history(&self, me: &Value) -> Result<String> {
        let me = if me["user"].is_object() { &me["user"] } else { me };
        match me["role"].as_str() {
            Some("member") => Ok(String::new()),
            Some(role @ ("owner" | "admin")) => {
                let user_id = me["userId"].as_str().or(me["id"].as_str()).unwrap_or_default();
                let roster = self.get(&format!("/users?role={role}&pageSize=100")).await?;
                let accounts = roster_accounts(&roster, user_id);
                if accounts.is_empty() {
                    bail!(crate::i18n::tr("tracearr.yearAccount"));
                }
                Ok(format!("&serverUserIds={}", urlencoding::encode(&accounts.join(","))))
            }
            _ => bail!(crate::i18n::tr("tracearr.yearAccount")),
        }
    }

    /// Les lectures d'une période, page après page (100 au plus chacune).
    async fn history(&self, from: u64, to: u64, filter: &str) -> Result<Vec<Value>> {
        let base = format!(
            "/sessions/history?startDate={}&endDate={}&mediaTypes=movie,episode,track&excludeShortSessions=true&pageSize=100{filter}",
            iso(from),
            iso(to)
        );
        let mut all = Vec::new();
        let mut cursor: Option<String> = None;
        // Garde-fou : 20 000 lectures par période.
        for _ in 0..200 {
            let path = match &cursor {
                Some(c) => format!("{base}&cursor={}", urlencoding::encode(c)),
                None => base.clone(),
            };
            let mut page = self.get(&path).await?;
            if let Some(list) = page["data"].as_array_mut() {
                all.append(list);
            }
            let next = page["nextCursor"].as_str().filter(|_| page["hasMore"].as_bool() == Some(true)).map(str::to_owned);
            if next.is_none() || next == cursor {
                break;
            }
            cursor = next;
        }
        Ok(all)
    }

    /// Les lectures de la personne connectée pendant une année. `months` : le début de chacun de ses mois, puis la fin
    /// du dernier (13 instants, à l'heure de l'appareil) ; les mois se lisent quatre à la fois. Même portée que le
    /// tableau de bord : le serveur ouvert, ou tous les comptes d'une personne fusionnée.
    pub async fn year(&self, media: Option<&MediaServer>, server: Option<&SavedServer>, months: &[u64]) -> Result<Year> {
        use futures::{StreamExt, TryStreamExt};
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64;
        let view = self.view(server).await?;
        let filter = format!("{}{}", self.own_history(&view.me).await?, view.only());
        let windows: Vec<(u64, u64)> = months.windows(2).map(|w| (w[0], w[1])).filter(|(from, to)| from < to && *from < now).collect();
        let pages: Vec<Vec<Value>> =
            futures::stream::iter(windows).map(|(from, to)| self.history(from, to, &filter)).buffered(4).try_collect().await?;

        let mut year = Year::default();
        let mut images = std::collections::HashMap::<String, Option<usize>>::new();
        // Une lecture reprise après le changement de mois est dans les deux : elle compte une fois, avec tout son temps.
        let mut seen = std::collections::HashMap::<String, usize>::new();
        for row in pages.iter().flatten() {
            let ms = row["durationMs"].as_u64().unwrap_or(0);
            let id = row["id"].as_str().unwrap_or_default();
            if let Some(&i) = seen.get(id) {
                year.plays[i].ms += ms;
                continue;
            }
            let (Some(at), Some(title)) = (row["startedAt"].as_str(), row["mediaTitle"].as_str()) else { continue };
            let image = row["thumbPath"].as_str().filter(|_| !view.foreign(row["serverId"].as_str())).and_then(|path| {
                *images.entry(path.to_owned()).or_insert_with(|| {
                    let poster = server_image(media, path)?;
                    year.images.push(YearImage { poster, rating_key: rating_key_of(path) });
                    Some(year.images.len() - 1)
                })
            });
            if !id.is_empty() {
                seen.insert(id.to_owned(), year.plays.len());
            }
            let text = |key: &str| row[key].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
            let kind = row["mediaType"].as_str().unwrap_or_default().to_owned();
            let parent = text("grandparentTitle");
            let (show, artist) = if kind == "track" { (None, text("artistName").or(parent)) } else { (parent, None) };
            year.plays.push(YearPlay { kind, title: title.to_owned(), show, artist, at: at.to_owned(), ms, image });
        }
        Ok(year)
    }

    /// Le compte connecté, et le serveur ouvert dans Maku tel que Tracearr le connaît.
    async fn view(&self, server: Option<&SavedServer>) -> Result<View> {
        let (me, servers) = tokio::join!(self.get("/auth/me"), async {
            match server {
                Some(_) => self.get("/servers").await.ok(),
                None => None,
            }
        });
        let me = me?;
        let server_id = server.zip(servers.as_ref()).and_then(|(s, list)| tracearr_server_id(list, s));
        let merged = match &server_id {
            Some(id) => self.own_servers(&me).await.is_some_and(|own| merged_on(&own, id)),
            None => false,
        };
        Ok(View { me, server_id, merged })
    }

    /// Tableau de bord personnel : lecture en cours, 30 derniers jours, top titres, tous les temps.
    /// `media` et `server` : le serveur ouvert dans Maku. Les lectures en cours, les 30 derniers jours et le top 10
    /// ne comptent que celles de ce serveur (Tracearr peut en suivre d'autres), sauf pour un compte fusionné dans
    /// Tracearr : alors celles de tous ses comptes, serveur archivé compris, comme sur sa fiche Tracearr.
    pub async fn dashboard(&self, media: Option<&MediaServer>, server: Option<&SavedServer>, timezone: &str) -> Result<Dashboard> {
        let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis() as u64;
        let tz = urlencoding::encode(timezone);
        let view = self.view(server).await?;
        let (me, merged, only) = (&view.me, view.merged, view.only());
        let window = |from: u64, to: u64| {
            format!("/sessions/history/aggregates?self=true&startDate={}&endDate={}{only}", iso(from), iso(to))
        };
        let month_path = window(now - 30 * DAY_MS, now);
        let previous_path = window(now - 60 * DAY_MS, now - 30 * DAY_MS);
        let titles_path = format!("/stats/me/titles?period=month&timezone={tz}{only}");
        let stats_path = format!("/stats/me?timezone={tz}");
        let (month, previous, titles, stats) = tokio::join!(
            self.get(&month_path),
            self.get(&previous_path),
            self.get(&titles_path),
            self.get(&stats_path),
        );
        let totals = |v: Result<Value>| -> Totals {
            let v = v.unwrap_or_default();
            Totals {
                watch_ms: v["totalWatchTimeMs"].as_u64().unwrap_or(0),
                listen_ms: v["listenTimeMs"].as_u64().unwrap_or(0),
                plays: v["playCount"].as_u64().unwrap_or(0),
                titles: v["uniqueContent"].as_u64().unwrap_or(0),
            }
        };

        let mut top_titles: Vec<TopTitle> = titles
            .unwrap_or_default()
            .get("data")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .map(|t| {
                        let poster_path = t["posterUrl"].as_str().filter(|p| !view.foreign(proxy_server(p)));
                        TopTitle {
                            rank: t["rank"].as_u64().unwrap_or(0),
                            title: t["title"].as_str().unwrap_or_default().to_owned(),
                            year: t["year"].as_u64(),
                            kind: t["mediaType"].as_str().unwrap_or_default().to_owned(),
                            poster: poster_path.and_then(|p| server_image(media, p)),
                            rating_key: poster_path.and_then(rating_key_of),
                            plays: t["plays"].as_u64().unwrap_or(0),
                            watch_ms: t["watchTimeMs"].as_u64().unwrap_or(0),
                            episodes: t["episodes"].as_u64(),
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();
        // Affiche d'un autre serveur (compte fusionné) : le même titre dans la bibliothèque ouverte, s'il y est.
        let missing: Vec<usize> = top_titles.iter().enumerate().filter(|(_, t)| merged && t.poster.is_none()).map(|(i, _)| i).collect();
        let found = futures::future::join_all(missing.iter().map(|&i| find_art(media, Some(top_titles[i].title.as_str())))).await;
        for (i, art) in missing.into_iter().zip(found) {
            if let Some(art) = art {
                top_titles[i].poster = art.poster;
                top_titles[i].rating_key = Some(art.rating_key);
            }
        }

        let all_time = stats.unwrap_or_default();
        let first = &all_time["firstPlay"];
        let (binge_art, first_play_art) = tokio::join!(
            find_art(media, all_time["biggestBinge"]["showTitle"].as_str()),
            find_art(media, first["grandparentTitle"].as_str().or(first["mediaTitle"].as_str())),
        );

        Ok(Dashboard {
            username: me["user"]["username"].as_str().or(me["username"].as_str()).map(str::to_owned),
            month: totals(month),
            previous: totals(previous),
            top_titles,
            all_time,
            binge_art,
            first_play_art,
            merged,
        })
    }
}

/// « /library/metadata/27205/thumb/… » (éventuellement encodé dans une adresse de proxy) → « 27205 ».
fn rating_key_of(path: &str) -> Option<String> {
    let decoded = urlencoding::decode(path).ok()?;
    let rest = decoded.split("/library/metadata/").nth(1)?;
    let key: String = rest.chars().take_while(char::is_ascii_digit).collect();
    (!key.is_empty()).then_some(key)
}

/// Horodatage en millisecondes → ISO 8601 UTC (« 2026-10-31T01:02:03.000Z »).
fn iso(ms: u64) -> String {
    let secs = ms / 1000;
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Algorithme « civil from days » (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.{:03}Z",
        rem / 3600,
        rem % 3600 / 60,
        rem % 60,
        ms % 1000
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serveur_de_maku_dans_tracearr() {
        let servers = json!({ "data": [
            { "id": "p", "name": "maison", "type": "plex", "machineIdentifier": "abc123" },
            { "id": "j", "name": "Maison", "type": "jellyfin", "machineIdentifier": "0f1e2d3c4b5a69788796a5b4c3d2e1f0" },
            { "id": "e", "name": "Salon", "type": "emby", "machineIdentifier": null }
        ]});
        let saved = |kind: &str, id: &str, name: &str| SavedServer {
            name: name.into(), machine_id: id.into(), uri: String::new(), token: String::new(), kind: kind.into(), ..Default::default()
        };
        // Par l'identifiant, même quand les noms se ressemblent.
        assert_eq!(tracearr_server_id(&servers, &saved("jellyfin", "0F1E2D3C4B5A69788796A5B4C3D2E1F0", "Maison")).as_deref(), Some("j"));
        assert_eq!(tracearr_server_id(&servers, &saved("", "abc123", "maison")).as_deref(), Some("p"));
        // Sans identifiant connu de Tracearr : par le type et le nom.
        assert_eq!(tracearr_server_id(&servers, &saved("emby", "zzz", "salon")).as_deref(), Some("e"));
        // Inconnu : pas de filtre (tout le compte).
        assert_eq!(tracearr_server_id(&servers, &saved("jellyfin", "zzz", "Autre")), None);
        // Tracearr peut aussi rendre une simple liste.
        assert_eq!(tracearr_server_id(&json!([{ "id": "x", "name": "N", "type": "plex", "machineIdentifier": "m" }]), &saved("", "m", "")).as_deref(), Some("x"));
    }

    #[test]
    fn adresse_d_autorisation_controlee() {
        let tracearr = Url::parse("https://stats.exemple.test:8443/").unwrap();
        // La page de Plex, ou une page de Tracearr lui-même, en https.
        assert!(safe_auth_url("https://app.plex.tv/auth#?clientID=abc&code=xyz", &tracearr));
        assert!(safe_auth_url("https://plex.tv/link", &tracearr));
        assert!(safe_auth_url("https://stats.exemple.test:8443/login", &tracearr));
        // En clair, un autre site, un site qui imite Plex, un fichier, un chemin réseau, un autre protocole, rien.
        for refused in [
            "http://app.plex.tv/auth",
            "https://ailleurs.test/auth",
            "https://app.plex.tv.ailleurs.test/auth",
            "https://fauxplex.tv/auth",
            "file:///C:/Windows/System32/calc.exe",
            "\\\\ailleurs.test\\partage\\outil.exe",
            "ms-settings:privacy",
            "javascript:alert(1)",
            "",
        ] {
            assert!(!safe_auth_url(refused, &tracearr), "{refused}");
        }
        // Un Tracearr joint en clair ne rend pas pour autant acceptable une adresse en clair.
        assert!(!safe_auth_url("http://stats.exemple.test/login", &Url::parse("http://stats.exemple.test/").unwrap()));
    }

    #[tokio::test]
    async fn connexion_plex_refusee_si_l_adresse_n_est_pas_sure() {
        let reply = |auth: &'static str| async move {
            let base = fake_http(move |_, _| ("200 OK", String::new(), json!({ "handle": "h", "authUrl": auth }).to_string())).await;
            Tracearr::new(&base, None, None).unwrap().start_login().await
        };
        assert_eq!(reply("https://app.plex.tv/auth#?code=xyz").await.unwrap().handle, "h");
        let error = reply("file:///C:/Windows/System32/calc.exe").await.err().unwrap().to_string();
        assert!(error.contains("calc.exe"), "{error}");
    }

    #[test]
    fn serveur_jellyfin_de_tracearr() {
        let a = json!({ "id": "a", "name": "Maison", "type": "jellyfin", "quickConnect": true });
        let b = json!({ "id": "b", "name": "Salon", "type": "jellyfin", "quickConnect": false });
        // Celui du même nom (sans tenir compte de la casse), sinon le seul.
        let off = "tracearr.memberLoginOff";
        assert_eq!(pick_member_server(&[&a, &b], "maison", off).unwrap()["id"], "a");
        assert_eq!(pick_member_server(&[&b], "Autre", off).unwrap()["id"], "b");
        // Plusieurs sans le bon nom, ou aucun : refusé, avec la raison.
        assert!(pick_member_server(&[&a, &b], "Autre", off).is_err());
        assert!(pick_member_server(&[], "Maison", off).is_err());
        // Les serveurs d'un seul type.
        let status = json!({ "memberLoginServers": [a, b, { "id": "c", "name": "Maison", "type": "emby" }] });
        assert_eq!(member_servers(&status, "emby").iter().map(|s| s["id"].as_str().unwrap()).collect::<Vec<_>>(), ["c"]);
        assert_eq!(member_servers(&status, "jellyfin").len(), 2);
        assert!(member_servers(&json!({}), "emby").is_empty());
    }

    /// Réponse d'un faux serveur : statut, en-têtes en plus, corps.
    type Reply = (&'static str, String, String);

    /// Petit serveur HTTP : `answer` reçoit la requête (en-tête et corps) et rend la réponse. Renvoie son adresse.
    async fn fake_http(answer: impl Fn(&str, &str) -> Reply + Send + 'static) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 16384];
                let mut n = 0;
                // L'en-tête, puis le corps annoncé.
                loop {
                    let m = s.read(&mut buf[n..]).await.unwrap_or(0);
                    n += m;
                    let text = String::from_utf8_lossy(&buf[..n]).to_string();
                    let Some(end) = text.find("\r\n\r\n") else {
                        if m == 0 { break } else { continue }
                    };
                    let length = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0))).unwrap_or(0);
                    if n >= end + 4 + length || m == 0 {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                let body = text.split("\r\n\r\n").nth(1).unwrap_or_default();
                let (code, extra, reply) = answer(&text, body);
                let resp = format!("HTTP/1.1 {code}\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        base
    }

    /// Faux Tracearr : `setup/status` donne `status`, `auth/emby/sign-in` ouvre une session si l'identifiant et le mot de
    /// passe sont « moi » / « secret ». Renvoie son adresse et les corps des connexions reçues.
    async fn fake_tracearr(status: Value) -> (String, Arc<std::sync::Mutex<Vec<Value>>>) {
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = seen.clone();
        let base = fake_http(move |text, body| {
            if text.starts_with("GET /api/v1/setup/status") {
                ("200 OK", String::new(), status.to_string())
            } else if text.starts_with("POST /api/v1/auth/emby/sign-in") {
                let v: Value = serde_json::from_str(body).unwrap_or_default();
                log.lock().unwrap().push(v.clone());
                if v["username"] == "moi" && v["password"] == "secret" {
                    ("200 OK", "Set-Cookie: tracearr.session=abc; Path=/; HttpOnly\r\n".to_owned(), r#"{"user":{"id":"u"}}"#.to_owned())
                } else {
                    ("401 Unauthorized", String::new(), r#"{"message":"Invalid username or password"}"#.to_owned())
                }
            } else {
                ("404 Not Found", String::new(), "{}".to_owned())
            }
        })
        .await;
        (base, seen)
    }

    /// Faux Tracearr qui compte les lectures comme le vrai : celles de tous les comptes de la personne connectée,
    /// sauf avec `serverId`. Ses comptes : 10 lectures sur « j » (Jellyfin, en service), 5 sur « e » (Emby, archivé).
    /// `me` : la réponse de `/auth/me`, `roster` : celle de `/users`. Il répond aussi en serveur Jellyfin (`/Users/…`) :
    /// « Titre B » s'y trouve. Renvoie son adresse et les chemins demandés.
    async fn fake_tracearr_stats(me: Value, roster: Value) -> (String, Arc<std::sync::Mutex<Vec<String>>>) {
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = seen.clone();
        let ok = |v: Value| ("200 OK", String::new(), v.to_string());
        let base = fake_http(move |text, _| {
            let path = text.split(' ').nth(1).unwrap_or_default().to_owned();
            log.lock().unwrap().push(path.clone());
            let only = |id: &str| path.contains(&format!("serverId={id}"));
            let (on_j, on_e) = (!only("e"), !only("j"));
            let poster = |server: &str, item: &str| format!("/api/v1/images/proxy?server={server}&url=%2FItems%2F{item}%2FImages%2FPrimary&width=360");
            if path.starts_with("/api/v1/auth/me") {
                ok(me.clone())
            } else if path.starts_with("/api/v1/servers") {
                ok(json!({ "data": [
                    { "id": "j", "name": "Salon", "type": "jellyfin", "machineIdentifier": "mj", "historicalAt": null },
                    { "id": "e", "name": "Salon", "type": "emby", "machineIdentifier": "me", "historicalAt": "2026-11-01T00:00:00.000Z" },
                ] }))
            } else if path.starts_with("/api/v1/users") {
                ok(roster.clone())
            } else if path.starts_with("/api/v1/sessions/history/aggregates") {
                let plays = if on_j { 10 } else { 0 } + if on_e { 5 } else { 0 };
                ok(json!({ "playCount": plays, "totalWatchTimeMs": plays * 60_000, "listenTimeMs": 0, "uniqueContent": plays }))
            } else if path.starts_with("/api/v1/sessions/history?") {
                let row = |id: &str, server: &str, kind: &str, title: &str, ms: u64| json!({
                    "id": id, "serverId": server, "mediaType": kind, "mediaTitle": title, "startedAt": "2026-01-31T22:00:00.000Z", "durationMs": ms,
                    "grandparentTitle": if kind == "movie" { Value::Null } else { json!("Parent") }, "artistName": if kind == "track" { json!("Artiste A") } else { Value::Null },
                    "thumbPath": format!("/Items/{server}-{kind}/Images/Primary"),
                });
                // Janvier : deux pages ; février : la fin du film commencé fin janvier, et une lecture de l'autre serveur.
                if path.contains("startDate=2026-01-01") && !path.contains("cursor=") {
                    ok(json!({ "data": [row("1", "j", "track", "Morceau", 1000), row("2", "j", "track", "Morceau", 1000)], "hasMore": true, "nextCursor": "9_2" }))
                } else if path.contains("startDate=2026-01-01") {
                    ok(json!({ "data": [row("3", "j", "movie", "Titre A", 5000)], "hasMore": false }))
                } else {
                    ok(json!({ "data": [row("3", "j", "movie", "Titre A", 700), row("4", "e", "episode", "Pilote", 10)], "hasMore": false }))
                }
            } else if path.starts_with("/api/v1/stats/me/titles") {
                let mut titles = vec![json!({ "rank": 1, "title": "Titre A", "mediaType": "movie", "posterUrl": poster("j", "a"), "plays": 3, "watchTimeMs": 1 })];
                if on_e {
                    titles.push(json!({ "rank": 2, "title": "Titre B", "mediaType": "movie", "posterUrl": poster("e", "vieux"), "plays": 2, "watchTimeMs": 1 }));
                }
                ok(json!({ "data": titles }))
            } else if path.starts_with("/api/v1/stats/me") {
                ok(json!({ "totalWatchTimeMs": 900_000 }))
            } else if path.starts_with("/Users/u/Items?searchTerm=Titre%20B") {
                ok(json!({ "Items": [{ "Id": "b1", "Name": "Titre B", "Type": "Movie", "ImageTags": { "Primary": "t" } }] }))
            } else {
                ("404 Not Found", String::new(), "{}".to_owned())
            }
        })
        .await;
        (base, seen)
    }

    /// Le tableau de bord du serveur Jellyfin « Salon » de Maku, servi par le faux Tracearr (qui sert aussi de Jellyfin).
    /// `machine_id` : « mj » pour celui que Tracearr suit, un autre pour un serveur qu'il ne connaît pas.
    async fn stats_dashboard(me: Value, roster: Value, machine_id: &str) -> (Dashboard, Vec<String>) {
        let (t, media, saved, seen) = stats_client(me, roster, machine_id).await;
        let d = t.dashboard(Some(&media), Some(&saved), "Europe/Paris").await.unwrap();
        let paths = seen.lock().unwrap().clone();
        (d, paths)
    }

    async fn stats_client(me: Value, roster: Value, machine_id: &str) -> (Tracearr, MediaServer, SavedServer, Arc<std::sync::Mutex<Vec<String>>>) {
        let (base, seen) = fake_tracearr_stats(me, roster).await;
        let t = Tracearr::new(&base, None, None).unwrap();
        let jellyfin = crate::jellyfin::JellyfinServer {
            http: reqwest::Client::new(), base: base.clone(), token: "t".into(), user_id: "u".into(), client_id: "c".into(), tracks: Default::default(),
        };
        let name = if machine_id == "mj" { "Salon" } else { "Grenier" };
        let saved = SavedServer { name: name.into(), machine_id: machine_id.into(), uri: base, token: String::new(), kind: "jellyfin".into(), ..Default::default() };
        (t, MediaServer::Jellyfin(jellyfin), saved, seen)
    }

    /// Janvier et février 2026. Rend l'année et les demandes d'historique.
    async fn stats_year(me: Value, roster: Value) -> (Result<Year>, Vec<String>) {
        let (t, media, saved, seen) = stats_client(me, roster, "mj").await;
        let year = t.year(Some(&media), Some(&saved), &[1_767_225_600_000, 1_769_904_000_000, 1_772_323_200_000]).await;
        let paths = seen.lock().unwrap().iter().filter(|p| p.contains("/sessions/history")).cloned().collect();
        (year, paths)
    }

    #[tokio::test]
    async fn annee_page_apres_page_sans_compter_deux_fois() {
        let me = json!({ "userId": "u", "role": "member", "serverIds": ["j", "e"] });
        let (year, paths) = stats_year(me, json!({})).await;
        let year = year.unwrap();
        assert_eq!(paths.len(), 3, "{paths:?}");
        assert!(paths.iter().any(|p| p.contains("cursor=9_2")), "{paths:?}");
        // Un membre n'a que ses lectures : rien à nommer.
        assert!(!paths.iter().any(|p| p.contains("serverUserIds")), "{paths:?}");
        let plays: Vec<_> = year.plays.iter().map(|p| (p.kind.as_str(), p.title.as_str(), p.ms)).collect();
        assert_eq!(plays, [("track", "Morceau", 1000), ("track", "Morceau", 1000), ("movie", "Titre A", 5700), ("episode", "Pilote", 10)]);
        assert_eq!((year.plays[0].artist.as_deref(), year.plays[0].show.as_deref()), (Some("Artiste A"), None));
        assert_eq!((year.plays[3].artist.as_deref(), year.plays[3].show.as_deref()), (None, Some("Parent")));
        // La pochette une fois pour les deux écoutes ; aucune image de l'autre serveur.
        assert_eq!(year.plays.iter().map(|p| p.image).collect::<Vec<_>>(), [Some(0), Some(0), Some(1), None]);
        assert_eq!(year.images.len(), 2);
    }

    #[tokio::test]
    async fn annee_du_proprietaire_jamais_celle_des_autres() {
        let me = |role: &str| json!({ "userId": "u", "role": role, "serverIds": ["j", "e"] });
        let roster = json!({ "data": [
            { "userId": "autre", "identityServers": [{ "id": "j", "serverUserId": "compte-autre", "removedAt": null }] },
            { "userId": "u", "identityServers": [
                { "id": "j", "serverUserId": "compte-j", "removedAt": null }, { "id": "e", "serverUserId": "vieux", "removedAt": "2026-10-01T00:00:00.000Z" },
            ] },
        ] });
        for role in ["owner", "admin"] {
            let (year, paths) = stats_year(me(role), roster.clone()).await;
            assert!(year.is_ok());
            assert!(!paths.is_empty() && paths.iter().all(|p| p.contains("&serverUserIds=compte-j&serverId=j")), "{paths:?}");
        }
        // Comptes inconnus (Tracearr plus ancien, rôle absent) : une erreur, et pas une seule demande d'historique.
        let nameless = json!({ "data": [{ "userId": "u", "identityServers": [{ "id": "j", "removedAt": null }] }] });
        for (me, roster) in [(me("owner"), nameless), (me("owner"), json!({})), (json!({ "userId": "u" }), roster)] {
            let (year, paths) = stats_year(me, roster).await;
            assert!(year.is_err());
            assert!(paths.is_empty(), "{paths:?}");
        }
    }

    #[tokio::test]
    async fn image_du_bon_titre_ou_aucune() {
        let (_, media, _, _) = stats_client(json!({}), json!({}), "mj").await;
        let want = |kind: &str, title: &str| Wanted { kind: kind.into(), title: title.into() };
        let art = year_art(Some(&media), &[want("movie", "Titre B"), want("artist", "Titre B"), want("show", "Absent")]).await;
        assert_eq!(art.iter().map(|a| a.as_ref().map(|a| a.rating_key.as_str())).collect::<Vec<_>>(), [Some("b1"), None, None]);
    }

    /// Les chemins des lectures filtrées par serveur (30 jours, top 10, en cours).
    fn filtered(paths: &[String]) -> Vec<&String> {
        paths.iter().filter(|p| p.contains("serverId=")).collect()
    }

    #[tokio::test]
    async fn membre_fusionne_toutes_ses_lectures() {
        // Un membre dont les comptes Jellyfin et Emby (archivé) sont fusionnés : Tracearr les donne dans `serverIds`.
        let me = json!({ "userId": "u", "username": "Camille", "role": "member", "serverIds": ["j", "e"] });
        let (d, paths) = stats_dashboard(me, json!({}), "mj").await;
        assert!(d.merged);
        assert_eq!((d.month.plays, d.previous.plays), (15, 15));
        assert!(filtered(&paths).is_empty(), "{paths:?}");
        // Pas de liste des utilisateurs pour un membre (Tracearr la lui refuse).
        assert!(!paths.iter().any(|p| p.starts_with("/api/v1/users")));
        // Le titre vu sur l'ancien serveur compte ; son affiche vient de la bibliothèque ouverte, pas du serveur archivé.
        assert_eq!(d.top_titles.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["Titre A", "Titre B"]);
        let b = &d.top_titles[1];
        assert_eq!(b.rating_key.as_deref(), Some("b1"));
        assert!(b.poster.as_deref().is_some_and(|p| p.contains("/Items/b1/Images/Primary")), "{:?}", b.poster);
        // Celle d'un titre du serveur ouvert reste la sienne.
        assert!(d.top_titles[0].poster.as_deref().is_some_and(|p| p.contains("/Items/a/Images/Primary")), "{:?}", d.top_titles[0].poster);
        // Les lectures en cours ne sont plus demandées : elles sont au tableau de bord de l'administrateur.
        assert!(!paths.iter().any(|p| p.contains("/sessions/active")), "{paths:?}");
        assert_eq!(d.username.as_deref(), Some("Camille"));
    }

    #[tokio::test]
    async fn membre_non_fusionne_seulement_le_serveur_ouvert() {
        let me = json!({ "userId": "u", "username": "Camille", "role": "member", "serverIds": ["j"] });
        let (d, paths) = stats_dashboard(me, json!({}), "mj").await;
        assert!(!d.merged);
        assert_eq!((d.month.plays, d.previous.plays), (10, 10));
        assert_eq!(d.top_titles.len(), 1);
        // 30 derniers jours (deux fenêtres) et top 10 : filtrés sur le serveur ouvert.
        assert_eq!(filtered(&paths).len(), 3, "{paths:?}");
        assert!(filtered(&paths).iter().all(|p| p.contains("serverId=j")));
    }

    #[tokio::test]
    async fn proprietaire_fusionne_d_apres_sa_fiche() {
        // Le propriétaire voit tous les serveurs dans `serverIds` : ses comptes se lisent dans la liste des utilisateurs.
        let me = json!({ "userId": "u", "username": "Camille", "role": "owner", "serverIds": ["j", "e", "p"] });
        let roster = json!({ "data": [
            { "userId": "autre", "identityServers": [{ "id": "j", "removedAt": null }] },
            { "userId": "u", "identityServers": [{ "id": "j", "removedAt": null }, { "id": "e", "removedAt": null }] },
        ] });
        let (d, paths) = stats_dashboard(me, roster, "mj").await;
        assert!(d.merged);
        assert_eq!(d.month.plays, 15);
        assert!(paths.iter().any(|p| p == "/api/v1/users?role=owner&pageSize=100"), "{paths:?}");
        assert!(filtered(&paths).is_empty(), "{paths:?}");
    }

    #[tokio::test]
    async fn proprietaire_non_fusionne_malgre_tous_les_serveurs() {
        // Tous les serveurs dans `serverIds`, et un compte Emby retiré : pas une fusion.
        let me = json!({ "userId": "u", "username": "Camille", "role": "owner", "serverIds": ["j", "e", "p"] });
        let roster = json!({ "data": [
            { "userId": "autre", "identityServers": [{ "id": "j", "removedAt": null }, { "id": "e", "removedAt": null }] },
            { "userId": "u", "identityServers": [{ "id": "j", "removedAt": null }, { "id": "e", "removedAt": "2026-10-01T00:00:00.000Z" }] },
        ] });
        let (d, paths) = stats_dashboard(me, roster, "mj").await;
        assert!(!d.merged);
        assert_eq!(d.month.plays, 10);
        assert_eq!(filtered(&paths).len(), 3, "{paths:?}");
    }

    #[tokio::test]
    async fn serveur_inconnu_de_tracearr_tout_le_compte() {
        // Serveur ouvert que Tracearr ne suit pas : comme avant, tout le compte, sans filtre, affiches comprises.
        let me = json!({ "userId": "u", "username": "Camille", "role": "member", "serverIds": ["j", "e"] });
        let (d, paths) = stats_dashboard(me, json!({}), "inconnu").await;
        assert!(!d.merged);
        assert!(filtered(&paths).is_empty(), "{paths:?}");
        assert_eq!(d.month.plays, 15);
        assert!(d.top_titles.iter().all(|t| t.poster.is_some()));
    }

    #[test]
    fn fusion_seulement_avec_le_serveur_ouvert() {
        let own = |ids: &[&str]| ids.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert!(merged_on(&own(&["j", "e"]), "j"));
        // Un seul serveur, ou des comptes fusionnés ailleurs que sur le serveur ouvert : pas de fusion à suivre.
        assert!(!merged_on(&own(&["j"]), "j"));
        assert!(!merged_on(&own(&["j", "j"]), "j"));
        assert!(!merged_on(&own(&["a", "b"]), "j"));
        // Les comptes d'une personne dans la liste des utilisateurs, sans les retirés.
        let roster = json!({ "data": [{ "userId": "u", "identityServers": [
            { "id": "j", "removedAt": null }, { "id": "e", "removedAt": null }, { "id": "x", "removedAt": "2026-01-01T00:00:00Z" },
        ] }] });
        assert_eq!(roster_servers(&roster, "u"), Some(own(&["j", "e"])));
        assert_eq!(roster_servers(&roster, "v"), None);
        assert_eq!(roster_servers(&json!({ "data": [{ "userId": "u" }] }), "u"), None);
        // Le serveur d'une image du proxy de Tracearr.
        assert_eq!(proxy_server("/api/v1/images/proxy?server=e&url=%2FItems%2Fx&width=360"), Some("e"));
        assert_eq!(proxy_server("/api/v1/images/proxy?url=%2Fx&server=j"), Some("j"));
        assert_eq!(proxy_server("/Items/x/Images/Primary"), None);
        assert_eq!(proxy_server("/api/v1/images/proxy?server=&url=x"), None);
    }

    #[tokio::test]
    async fn connexion_emby_par_mot_de_passe() {
        let status = json!({ "memberLoginServers": [
            { "id": "j1", "name": "Salon", "type": "jellyfin", "codeSignIn": true, "passwordSignIn": true },
            { "id": "e1", "name": "Salon", "type": "emby", "codeSignIn": false, "passwordSignIn": true },
        ] });
        let (base, seen) = fake_tracearr(status).await;
        let t = Tracearr::new(&base, None, None).unwrap();
        t.emby_login("salon", " moi ", "secret").await.unwrap();
        // Le serveur Emby de Tracearr, l'identifiant sans espaces, et la session gardée.
        assert_eq!(seen.lock().unwrap()[0], json!({ "serverId": "e1", "username": "moi", "password": "secret" }));
        assert_eq!(t.saved_cookies().as_deref(), Some("tracearr.session=abc"));
        // Mauvais mot de passe : le message de Tracearr, et pas de session.
        let t = Tracearr::new(&base, None, None).unwrap();
        let err = t.emby_login("Salon", "moi", "faux").await.unwrap_err().to_string();
        assert!(err.contains("Invalid username or password"), "{err}");
        assert_eq!(t.saved_cookies(), None);
    }

    #[tokio::test]
    async fn connexion_emby_fermee_dans_tracearr() {
        // Tracearr d'avant la 3.3 : aucun serveur Emby parmi ceux des membres.
        let (base, seen) = fake_tracearr(json!({ "memberLoginServers": [{ "id": "j1", "name": "Salon", "type": "jellyfin", "quickConnect": true }] })).await;
        let t = Tracearr::new(&base, None, None).unwrap();
        assert_eq!(t.emby_login("Salon", "moi", "secret").await.unwrap_err().to_string(), crate::i18n::tr("tracearr.memberLoginOffEmby"));
        // Serveur Emby fermé à la connexion par mot de passe.
        let (base2, seen2) = fake_tracearr(json!({ "memberLoginServers": [{ "id": "e1", "name": "Salon", "type": "emby", "passwordSignIn": false }] })).await;
        let t = Tracearr::new(&base2, None, None).unwrap();
        assert_eq!(t.emby_login("Salon", "moi", "secret").await.unwrap_err().to_string(), crate::i18n::tr("tracearr.memberLoginOffEmby"));
        // Le mot de passe n'est jamais parti.
        assert!(seen.lock().unwrap().is_empty() && seen2.lock().unwrap().is_empty());
    }

    #[test]
    fn quick_connect_ouvert_avant_et_depuis_tracearr_3_3() {
        // Tracearr 3.3 et suivants.
        assert!(quick_connect_on(&json!({ "type": "jellyfin", "codeSignIn": true, "passwordSignIn": true })));
        assert!(!quick_connect_on(&json!({ "type": "jellyfin", "codeSignIn": false, "passwordSignIn": true })));
        // Avant.
        assert!(quick_connect_on(&json!({ "type": "jellyfin", "quickConnect": true })));
        assert!(!quick_connect_on(&json!({ "type": "jellyfin", "quickConnect": false })));
        assert!(!quick_connect_on(&json!({ "type": "jellyfin" })));
    }

    #[test]
    fn iso_dates() {
        assert_eq!(iso(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(iso(1_793_407_044_192), "2026-10-31T00:37:24.192Z");
    }

    #[test]
    fn rating_keys() {
        assert_eq!(
            rating_key_of("/api/v1/images/proxy?server=x&url=%2Flibrary%2Fmetadata%2F27205%2Fthumb%2F1&width=360").as_deref(),
            Some("27205")
        );
        assert_eq!(rating_key_of("/library/metadata/12/thumb").as_deref(), Some("12"));
        assert_eq!(rating_key_of("https://image.tmdb.org/x.jpg"), None);
    }

    #[tokio::test]
    async fn connexion_unique_imposee() {
        // Sans « ?all », Tracearr dit qu'il n'accepte que la connexion unique ; avec, il ne propose aucun serveur.
        let sso = |only: bool| {
            fake_http(move |text, _| {
                if text.starts_with("GET /api/v1/setup/status?all=true") {
                    ("200 OK", String::new(), json!({ "memberLoginServers": [] }).to_string())
                } else if text.starts_with("GET /api/v1/setup/status ") {
                    ("200 OK", String::new(), json!({ "authMethods": { "ssoOnly": only } }).to_string())
                } else {
                    ("403 Forbidden", String::new(), "{}".to_owned())
                }
            })
        };
        let t = Tracearr::new(&sso(true).await, None, None).unwrap();
        let only = crate::i18n::tr("tracearr.ssoOnly");
        assert_eq!(t.emby_login("Salon", "moi", "secret").await.err().unwrap().to_string(), only);
        assert_eq!(t.member_status("jellyfin").await.err().unwrap().to_string(), only);
        assert_eq!(t.start_login().await.err().unwrap().to_string(), only);
        // Connexion des membres simplement fermée : les messages d'avant.
        let t = Tracearr::new(&sso(false).await, None, None).unwrap();
        assert_eq!(t.emby_login("Salon", "moi", "secret").await.err().unwrap().to_string(), crate::i18n::tr("tracearr.memberLoginOffEmby"));
        assert!(t.member_status("jellyfin").await.is_ok());
        assert_eq!(t.start_login().await.err().unwrap().to_string(), crate::i18n::tr_with("tracearr.loginRefused", &[("status", "403 Forbidden")]));
    }
}
