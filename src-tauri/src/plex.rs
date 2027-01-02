use crate::playlist_search::{Names, Wanted};
use anyhow::{anyhow, bail, Result};
use futures::future::join_all;
use reqwest::{Client, RequestBuilder};
use serde::{Deserialize, Serialize};
use std::time::Duration;

pub const PRODUCT: &str = "Maku";
/// Titres demandés d'un coup, au plus : au-delà de 1 000, ou sans taille indiquée, Plex avertit qu'il refusera la demande
/// dans une prochaine version (erreur 400).
const MAX_PAGE: usize = 1000;
pub(crate) const PLEX_TV: &str = "https://plex.tv/api/v2";

/// En-têtes attendus par plex.tv et par les serveurs Plex.
pub fn with_plex_headers(rb: RequestBuilder, client_id: &str, token: Option<&str>) -> RequestBuilder {
    let rb = rb
        .header("Accept", "application/json")
        .header("X-Plex-Product", PRODUCT)
        .header("X-Plex-Version", env!("CARGO_PKG_VERSION"))
        .header("X-Plex-Client-Identifier", client_id)
        .header("X-Plex-Platform", crate::device::platform())
        .header("X-Plex-Model", crate::device::current().model())
        .header("X-Plex-Device", crate::device::current().model())
        .header("X-Plex-Device-Name", crate::device::current().name())
        // Titres des rangées (« Musique lue récemment »…) en français.
        // Titres des rangées, genres… dans la langue de l'interface.
        .header("X-Plex-Language", crate::i18n::language());
    let rb = match &crate::device::current().version {
        Some(version) => rb.header("X-Plex-Platform-Version", version),
        None => rb,
    };
    match token {
        Some(t) => rb.header("X-Plex-Token", t),
        None => rb,
    }
}

// ---------- plex.tv : authentification par code PIN ----------

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Pin {
    id: u64,
    code: String,
    auth_token: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginPin {
    pub pin_id: u64,
    pub auth_url: String,
    /// Code à saisir sur plex.tv/link (connexion depuis un autre appareil).
    pub code: String,
}

/// `link` : code court à 4 caractères, saisi sur plex.tv/link depuis un téléphone ou un ordinateur
/// (pour les téléviseurs) ; sinon code long validé dans le navigateur de l'appareil.
pub async fn create_pin(http: &Client, client_id: &str, link: bool) -> Result<LoginPin> {
    let pin: Pin = with_plex_headers(http.post(format!("{PLEX_TV}/pins?strong={}", !link)), client_id, None)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let auth_url = format!(
        "https://app.plex.tv/auth#?clientID={}&code={}&context%5Bdevice%5D%5Bproduct%5D={}",
        urlencoding::encode(client_id),
        urlencoding::encode(&pin.code),
        PRODUCT
    );
    Ok(LoginPin { pin_id: pin.id, auth_url, code: pin.code })
}

/// Renvoie le jeton une fois que l'utilisateur a validé le code dans son navigateur.
pub async fn check_pin(http: &Client, client_id: &str, pin_id: u64) -> Result<Option<String>> {
    let pin: Pin = with_plex_headers(http.get(format!("{PLEX_TV}/pins/{pin_id}")), client_id, None)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(pin.auth_token.filter(|t| !t.is_empty()))
}

// ---------- plex.tv : découverte des serveurs ----------

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    pub name: String,
    pub client_identifier: String,
    #[serde(default)]
    pub provides: String,
    pub access_token: Option<String>,
    #[serde(default)]
    pub owned: bool,
    /// Propriétaire d'un serveur partagé (identifiant plex.tv et nom).
    pub owner_id: Option<u64>,
    pub source_title: Option<String>,
    #[serde(default)]
    pub connections: Vec<Connection>,
}

/// Logo d'un film ou d'une série sur le service de métadonnées de Plex, quand le serveur n'en a
/// pas (ses métadonnées sont plus anciennes ou moins complètes). Adresse publique de l'image.
/// Titre d'épisode générique (« Épisode 6 », « Episode #1.6 »…) : il répète le code « S1 E6 ».
fn generic_episode_title(title: &str) -> bool {
    let t = title.trim().to_lowercase();
    let rest = ["épisode", "episode", "episodio", "folge", "aflevering", "ep.", "ep", "e"]
        .iter()
        .find_map(|p| t.strip_prefix(p))
        .map(|r| r.trim_start().trim_start_matches('#').trim());
    matches!(rest, Some(r) if !r.is_empty() && r.chars().all(|c| c.is_ascii_digit() || c == '.' || c == 'x'))
}

/// « S1 · E6 — Titre », ou « S1 · E6 » seul quand le titre n'apprend rien.
pub(crate) fn episode_line(season: u32, episode: u32, title: &str) -> String {
    let code = [("season", season.to_string()), ("episode", episode.to_string())];
    if generic_episode_title(title) {
        format!("S{season} · E{episode}")
    } else {
        crate::i18n::tr_with(
            "plex.episodeLine",
            &[("season", code[0].1.as_str()), ("episode", code[1].1.as_str()), ("title", title)],
        )
    }
}

/// Booléen que Plex envoie tantôt tel quel (playlists), tantôt en texte « 1 » / « 0 » (collections).
fn flag<'de, D: serde::Deserializer<'de>>(d: D) -> std::result::Result<bool, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Flag {
        Bool(bool),
        Num(i64),
        Text(String),
    }
    Ok(match Option::<Flag>::deserialize(d)? {
        Some(Flag::Bool(b)) => b,
        Some(Flag::Num(n)) => n != 0,
        Some(Flag::Text(t)) => t == "1" || t.eq_ignore_ascii_case("true"),
        None => false,
    })
}

/// Logo d'un titre, cherché en ligne : sur le service de Plex, puis — en dernier recours, sans aucun
/// logo chez Plex — sur TMDB si l'utilisateur a donné sa clé. `fallback` : à défaut de logo dans la langue de l'interface, celui en anglais (souvent
/// le seul, comme sur Jellyfin) ; sans `fallback`, seulement un logo traduit (pour remplacer celui du
/// serveur, souvent en anglais).
pub async fn remote_logo(
    http: &Client,
    client_id: &str,
    token: &str,
    guid: &str,
    fallback: bool,
    tmdb_key: Option<&str>,
) -> Result<Option<String>> {
    let id = guid.rsplit('/').next().unwrap_or_default();
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Ok(None);
    }
    let ui = crate::i18n::language();
    let mut langs = vec![];
    if ui != "en" {
        langs.push(ui);
    }
    if fallback {
        langs.push("en");
    }
    let mut tmdb_id = None;
    for lang in &langs {
        // Sans `includeImages`, le service ne renvoie pas la liste des images (logos compris).
        let v: serde_json::Value = http
            .get(format!("https://metadata.provider.plex.tv/library/metadata/{id}?includeImages=1"))
            .header("Accept", "application/json")
            .header("X-Plex-Product", PRODUCT)
            .header("X-Plex-Client-Identifier", client_id)
            .header("X-Plex-Language", *lang)
            .header("X-Plex-Token", token)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let meta = &v["MediaContainer"]["Metadata"][0];
        tmdb_id = tmdb_id.or_else(|| {
            meta["Guid"].as_array()?.iter().find_map(|g| g["id"].as_str()?.strip_prefix("tmdb://").map(str::to_owned))
        });
        let images = meta["Image"].as_array().cloned().unwrap_or_default();
        // Logo normal, sinon sa version large (c'est parfois la seule traduite, chez Fanart.tv).
        let logo = ["clearLogo", "clearLogoWide"]
            .iter()
            .find_map(|kind| images.iter().find(|i| i["type"] == *kind).and_then(|i| i["url"].as_str()))
            .map(|u| u.replacen("http://assets.fanart.tv/", "https://assets.fanart.tv/", 1))
            .filter(|u| u.starts_with("https://"));
        if logo.is_some() {
            return Ok(logo);
        }
    }
    // En dernier recours, quand Plex n'a aucun logo : TMDB (langue de l'interface, anglais, sans texte).
    if let (true, Some(key), Some(tid)) = (fallback, tmdb_key, tmdb_id.as_deref()) {
        let kind = if guid.contains("/show/") { "tv" } else { "movie" };
        return Ok(tmdb_logo(http, key, kind, tid, ui, true).await);
    }
    Ok(None)
}

/// Titre (clé Plex) auquel appartient un logo du serveur, d'après son adresse (voir `PlexServer::logo`).
fn logo_owner<'a>(base: &str, url: &'a str) -> Option<&'a str> {
    let query = url.strip_prefix(base)?.strip_prefix("/photo/:/transcode?")?;
    let path = query.split('&').find_map(|p| p.strip_prefix("url="))?;
    let key = path.strip_prefix("%2Flibrary%2Fmetadata%2F")?.split('%').next()?;
    (!key.is_empty() && key.bytes().all(|b| b.is_ascii_digit())).then_some(key)
}

/// Le logo de cette fiche a-t-il été choisi par l'administrateur du serveur ? Plex verrouille alors le champ.
fn logo_chosen(metadata: &serde_json::Value) -> bool {
    metadata["Field"].as_array().is_some_and(|f| f.iter().any(|f| f["name"] == "clearLogo" && f["locked"] == true))
}

/// Requête TMDB avec la clé de l'utilisateur : clé d'API (v3) ou jeton d'accès en lecture (v4).
pub(crate) fn tmdb_get(http: &Client, key: &str, path: &str) -> RequestBuilder {
    let url = format!("https://api.themoviedb.org/3{path}");
    if key.contains('.') {
        http.get(url).bearer_auth(key)
    } else {
        let sep = if path.contains('?') { '&' } else { '?' };
        http.get(format!("{url}{sep}api_key={key}"))
    }
}

/// Vérifie une clé TMDB (avant de l'enregistrer).
pub async fn tmdb_check(http: &Client, key: &str) -> Result<()> {
    tmdb_get(http, key, "/configuration").send().await?.error_for_status()?;
    Ok(())
}

/// Bandes-annonces YouTube d'un film (`movie`) ou d'une série (`tv`) sur TMDB, dans la langue de
/// l'interface et en anglais : `(identifiant, dans la langue de l'interface)`, la meilleure d'abord
/// (langue de l'interface, puis bande-annonce plutôt que teaser, puis officielle).
pub async fn tmdb_trailers(http: &Client, key: &str, kind: &str, id: &str, lang: &str) -> Vec<(String, bool)> {
    let path = format!("/{kind}/{id}/videos?language={lang}&include_video_language={lang},en");
    let Ok(resp) = tmdb_get(http, key, &path).send().await else { return Vec::new() };
    let Ok(v) = resp.error_for_status() else { return Vec::new() };
    let Ok(v) = v.json::<serde_json::Value>().await else { return Vec::new() };
    let mut videos: Vec<&serde_json::Value> = v["results"]
        .as_array()
        .map(|a| a.iter().filter(|t| t["site"] == "YouTube" && (t["type"] == "Trailer" || t["type"] == "Teaser")).collect())
        .unwrap_or_default();
    let score = |t: &serde_json::Value| {
        (t["iso_639_1"] == lang) as u8 * 4 + (t["type"] == "Trailer") as u8 * 2 + t["official"].as_bool().unwrap_or(false) as u8
    };
    videos.sort_by_key(|t| std::cmp::Reverse(score(t)));
    videos
        .iter()
        .filter_map(|t| Some((t["key"].as_str()?.to_string(), t["iso_639_1"] == lang)))
        .collect()
}

/// Logo d'un film (`movie`) ou d'une série (`tv`) sur TMDB : dans la langue de l'interface, sinon
/// (avec `any`) en anglais ou sans texte.
async fn tmdb_logo(http: &Client, key: &str, kind: &str, id: &str, ui: &str, any: bool) -> Option<String> {
    let v: serde_json::Value = tmdb_get(http, key, &format!("/{kind}/{id}/images?include_image_language={ui},en,null"))
        .send()
        .await
        .ok()?
        .error_for_status()
        .ok()?
        .json()
        .await
        .ok()?;
    let logos = v["logos"].as_array()?;
    let pick = |lang: Option<&str>| {
        logos.iter().find(|l| l["iso_639_1"].as_str() == lang && l["file_path"].as_str().is_some_and(|p| !p.ends_with(".svg")))
    };
    let logo = pick(Some(ui)).or_else(|| if any { pick(Some("en")).or_else(|| pick(None)) } else { None })?;
    Some(format!("https://image.tmdb.org/t/p/w500{}", logo["file_path"].as_str()?))
}

/// Identifiant du service en ligne de Plex (« plex://movie/5d77… » → « 5d77… »).
fn discover_id(guid: &str) -> Option<&str> {
    let id = guid.rsplit('/').next()?;
    (!id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric())).then_some(id)
}

/// Le titre est-il dans la liste de visionnage du compte ?
pub async fn watchlisted(http: &Client, client_id: &str, token: &str, guid: &str) -> Result<bool> {
    let Some(id) = discover_id(guid) else { return Ok(false) };
    let v: serde_json::Value = with_plex_headers(
        http.get(format!("https://discover.provider.plex.tv/library/metadata/{id}/userState")),
        client_id,
        Some(token),
    )
    .send()
    .await?
    .error_for_status()?
    .json()
    .await?;
    let state = &v["MediaContainer"]["UserState"];
    let state = if state.is_array() { &state[0] } else { state };
    Ok(state["watchlistedAt"].is_number() || state["watchlistedAt"].is_string())
}

/// Ajoute le titre à la liste de visionnage du compte, ou l'en retire.
pub async fn set_watchlist(http: &Client, client_id: &str, token: &str, guid: &str, on: bool) -> Result<()> {
    let id = discover_id(guid).ok_or_else(|| anyhow!("guid"))?;
    let action = if on { "addToWatchlist" } else { "removeFromWatchlist" };
    with_plex_headers(
        http.put(format!("https://discover.provider.plex.tv/actions/{action}?ratingKey={id}")),
        client_id,
        Some(token),
    )
    .send()
    .await?
    .error_for_status()?;
    Ok(())
}

/// Profil d'un Plex Home : l'administrateur, les comptes complets et les profils gérés (enfants…).
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct HomeUser {
    pub uuid: String,
    pub title: String,
    pub thumb: Option<String>,
    /// Administrateur du Plex Home.
    pub admin: bool,
    /// Profil géré : contenu filtré par le serveur, sans réglages.
    pub restricted: bool,
    /// Protégé par un code PIN.
    pub protected: bool,
}

/// Profils du Plex Home du compte, et celui du compte lui-même. Hors Plex Home : un seul profil.
pub async fn home_users(http: &Client, client_id: &str, token: &str) -> Result<(Vec<HomeUser>, Option<String>)> {
    let get = |url: String| with_plex_headers(http.get(url), client_id, Some(token)).send();
    let (users, me) = futures::join!(get(format!("{PLEX_TV}/home/users")), get(format!("{PLEX_TV}/user")));
    let me: serde_json::Value = me?.error_for_status()?.json().await?;
    let current = me["uuid"].as_str().map(str::to_owned);
    // Compte hors Plex Home : plex.tv répond par une erreur, il n'y a rien à choisir.
    let Ok(users) = users?.error_for_status() else { return Ok((Vec::new(), current)) };
    let users: serde_json::Value = users.json().await?;
    let list = users["users"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter(|u| !u["guest"].as_bool().unwrap_or(false))
                .filter_map(|u| {
                    Some(HomeUser {
                        uuid: u["uuid"].as_str()?.to_owned(),
                        title: u["title"].as_str().or_else(|| u["friendlyName"].as_str()).unwrap_or_default().to_owned(),
                        thumb: u["thumb"].as_str().map(str::to_owned),
                        admin: u["admin"].as_bool().unwrap_or(false),
                        restricted: u["restricted"].as_bool().unwrap_or(false),
                        protected: u["protected"].as_bool().unwrap_or(false),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    Ok((list, current))
}

/// Passe sur un autre profil du Plex Home, avec son code PIN s'il en a un : renvoie le jeton
/// plex.tv de ce profil (celui des serveurs s'obtient ensuite par `servers`).
pub async fn switch_home_user(http: &Client, client_id: &str, token: &str, uuid: &str, pin: Option<&str>) -> Result<String> {
    let mut url = format!("{PLEX_TV}/home/users/{}/switch", urlencoding::encode(uuid));
    if let Some(pin) = pin.filter(|p| !p.is_empty()) {
        url.push_str(&format!("?pin={}", urlencoding::encode(pin)));
    }
    let r = with_plex_headers(http.post(url), client_id, Some(token)).send().await?;
    if matches!(r.status().as_u16(), 401 | 403 | 422) {
        bail!(crate::i18n::tr("plex.wrongPin"));
    }
    let v: serde_json::Value = r.error_for_status()?.json().await?;
    v["authToken"]
        .as_str()
        .or_else(|| v["authenticationToken"].as_str())
        .map(str::to_owned)
        .ok_or_else(|| anyhow!(crate::i18n::tr("plex.wrongPin")))
}

/// Photos des comptes Plex : celle de l'utilisateur et celles de ses amis (propriétaires des
/// serveurs partagés), par identifiant. Facultatif : en cas d'échec, pas de photo.
pub async fn avatars(http: &Client, client_id: &str, token: &str) -> (Option<String>, Vec<(u64, String)>) {
    let get = |url: &'static str| async move {
        with_plex_headers(http.get(url), client_id, Some(token)).send().await.ok()?.error_for_status().ok()?.text().await.ok()
    };
    let (me, users) = futures::join!(get("https://plex.tv/api/v2/user"), get("https://plex.tv/api/users"));
    let own = me
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v["thumb"].as_str().map(str::to_owned));
    // Ancienne API en XML (la liste d'amis en JSON n'existe plus) : un <User …/> par ami.
    let friends = users
        .unwrap_or_default()
        .split("<User ")
        .skip(1)
        .filter_map(|tag| {
            // L'espace retirée par le découpage précède le premier attribut.
            let tag = format!(" {}", &tag[..tag.find('>').unwrap_or(tag.len())]);
            Some((xml_attr(&tag, "id")?.parse().ok()?, xml_attr(&tag, "thumb")?))
        })
        .collect();
    (own, friends)
}

/// Valeur d'un attribut dans une balise XML (`nom="valeur"`), entités courantes décodées.
fn xml_attr(tag: &str, name: &str) -> Option<String> {
    let start = tag.find(&format!(" {name}=\""))? + name.len() + 3;
    let end = start + tag[start..].find('"')?;
    let value = tag[start..end].replace("&amp;", "&").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">");
    (!value.is_empty()).then_some(value)
}

#[derive(Deserialize, Clone)]
pub struct Connection {
    pub uri: String,
    #[serde(default)]
    pub local: bool,
    #[serde(default)]
    pub relay: bool,
    #[serde(default)]
    pub address: String,
    #[serde(default)]
    pub port: u16,
}

pub async fn servers(http: &Client, client_id: &str, token: &str) -> Result<Vec<Resource>> {
    let all: Vec<Resource> = with_plex_headers(
        http.get(format!("{PLEX_TV}/resources?includeHttps=1&includeRelay=1")),
        client_id,
        Some(token),
    )
    .send()
    .await?
    .error_for_status()?
    .json()
    .await?;
    Ok(all
        .into_iter()
        .filter(|r| r.provides.split(',').any(|p| p == "server"))
        .collect())
}

/// Styles de musique : les plus fournis d'abord, puis par nom. Des fichiers mal étiquetés en laissent qui n'en sont pas
/// (« (None) », « Unknown ») : ils sont retirés.
pub(crate) fn order_styles(styles: &mut Vec<Genre>) {
    styles.retain(|g| {
        let name = g.title.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
        !matches!(name.as_str(), "" | "none" | "unknown" | "unknown genre")
    });
    styles.sort_by_cached_key(|g| (std::cmp::Reverse(g.count), crate::book_art::simplify(&g.title)));
}

/// Demandes simultanées pour remplir les genres d'une bibliothèque (affiches et nombre de titres de chacun).
pub(crate) const GENRES_AT_ONCE: usize = 6;

/// La réponse à `/identity` est-elle celle du serveur d'identifiant `machine_id` ?
fn is_server(identity: &serde_json::Value, machine_id: &str) -> bool {
    !machine_id.is_empty() && identity["MediaContainer"]["machineIdentifier"].as_str() == Some(machine_id)
}

/// Le serveur d'identifiant `machine_id` répond-il à l'adresse `uri` ? La question (`/identity`) part sans jeton :
/// sur un autre réseau, la même adresse peut être celle d'une autre machine, qui ne doit ni recevoir le jeton ni
/// être prise pour le serveur.
pub async fn answers_as(http: &Client, client_id: &str, uri: &str, machine_id: &str, timeout: Duration) -> bool {
    match with_plex_headers(http.get(format!("{uri}/identity")), client_id, None).timeout(timeout).send().await {
        Ok(r) if r.status().is_success() => r.json::<serde_json::Value>().await.is_ok_and(|v| is_server(&v, machine_id)),
        _ => false,
    }
}

/// Teste toutes les adresses du serveur en parallèle et garde la meilleure joignable : locale
/// d'abord, puis distante, le relais Plex en dernier recours.
///
/// Les adresses locales sécurisées de Plex (`10-0-0-2.<id>.plex.direct`) sont bloquées par les
/// routeurs et DNS qui protègent du « DNS rebinding » : comme Plex Web, on essaie alors l'adresse IP
/// locale directement (`http://10.0.0.2:32400`), plutôt que de faire le tour par l'adresse publique
/// (que la boucle du routeur, le « NAT hairpin », rend souvent capricieuse).
///
/// La question (`/identity`) part sans jeton, et une adresse n'est retenue que si c'est bien ce serveur qui y
/// répond : sur un autre réseau, la même adresse locale peut être celle d'une autre machine, qui ne doit ni
/// recevoir le jeton ni être prise pour le serveur.
/// Demandes de fiche en cours, par serveur, compte et titre (voir `raw_metadata`).
type RawCell = std::sync::Arc<tokio::sync::OnceCell<std::result::Result<RawMetadata, String>>>;
static RAW_IN_FLIGHT: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, RawCell>>> = std::sync::LazyLock::new(Default::default);

pub async fn pick_connection(http: &Client, client_id: &str, res: &Resource) -> Result<String> {
    let mut candidates: Vec<(u8, String)> = Vec::new();
    for c in &res.connections {
        if c.relay {
            candidates.push((3, c.uri.clone()));
        } else if c.local {
            candidates.push((0, c.uri.clone()));
            if !c.address.is_empty() && c.port != 0 {
                candidates.push((1, format!("http://{}:{}", c.address, c.port)));
            }
        } else {
            candidates.push((2, c.uri.clone()));
        }
    }
    candidates.sort();
    candidates.dedup_by(|a, b| a.1 == b.1);
    // Toutes les adresses sont essayées en même temps, et la meilleure est retenue dès qu'elle est connue : sans
    // attendre une adresse moins bonne qui ne répond pas (distante ou relais, jusqu'à 4 s).
    use futures::stream::{FuturesUnordered, StreamExt};
    let mut checks: FuturesUnordered<_> = candidates
        .iter()
        .enumerate()
        .map(|(i, (_, uri))| async move { (i, answers_as(http, client_id, uri, &res.client_identifier, Duration::from_secs(4)).await) })
        .collect();
    let mut answers: Vec<Option<bool>> = vec![None; candidates.len()];
    while let Some((i, ok)) = checks.next().await {
        answers[i] = Some(ok);
        if let Some(best) = best_answer(&answers) {
            return Ok(candidates[best].1.clone());
        }
    }
    Err(anyhow!(crate::i18n::tr_with("plex.noReachableAddress", &[("name", &res.name)])))
}

/// Adresse à retenir parmi celles essayées, de la meilleure à la moins bonne (`None` : pas encore de réponse) : la
/// première qui répond, une fois que toutes celles d'avant ont dit non. Rien tant qu'une meilleure peut encore répondre.
fn best_answer(answers: &[Option<bool>]) -> Option<usize> {
    for (i, answer) in answers.iter().enumerate() {
        match answer {
            Some(true) => return Some(i),
            Some(false) => {}
            None => return None,
        }
    }
    None
}

// ---------- Format JSON des serveurs Plex ----------

#[derive(Deserialize, Clone)]
struct Envelope {
    #[serde(rename = "MediaContainer")]
    media_container: MediaContainer,
}

/// Lecture arrêtée par l'administrateur : son message (vide s'il n'en a pas mis), d'après la réponse à la progression.
fn termination(answer: &serde_json::Value) -> Option<String> {
    let c = &answer["MediaContainer"];
    let text = c["terminationText"].as_str().map(str::trim).unwrap_or_default();
    (!text.is_empty() || !c["terminationCode"].is_null()).then(|| text.to_owned())
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct MediaContainer {
    #[serde(rename = "Directory")]
    directory: Vec<RawDirectory>,
    #[serde(rename = "Metadata")]
    metadata: Vec<RawMetadata>,
    #[serde(rename = "Hub")]
    hub: Vec<RawHub>,
    #[serde(rename = "totalSize")]
    total_size: Option<u32>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawDirectory {
    key: String,
    title: String,
    #[serde(rename = "type")]
    kind: String,
    /// Nombre de titres (liste des premières lettres d'une bibliothèque).
    size: u32,
    /// Dernier changement de son contenu, dernière mise à jour et dernière analyse (liste des bibliothèques) : comparés
    /// seulement, quelle que soit leur forme.
    #[serde(rename = "contentChangedAt")]
    content_changed_at: serde_json::Value,
    #[serde(rename = "updatedAt")]
    updated_at: serde_json::Value,
    #[serde(rename = "scannedAt")]
    scanned_at: serde_json::Value,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
#[serde(rename_all = "camelCase")]
struct RawHub {
    title: String,
    /// Identifiant indépendant de la langue (« movie.inprogress.1 », « music.recent.added.3 »…).
    hub_identifier: String,
    #[serde(rename = "Metadata")]
    metadata: Vec<RawMetadata>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct RawMetadata {
    rating_key: String,
    #[serde(rename = "type")]
    kind: String,
    title: String,
    /// Titre de tri (« Rose, La »), seulement quand il diffère du titre.
    title_sort: Option<String>,
    year: Option<i32>,
    summary: Option<String>,
    thumb: Option<String>,
    /// Mosaïque de pochettes d'une playlist.
    composite: Option<String>,
    art: Option<String>,
    parent_thumb: Option<String>,
    grandparent_thumb: Option<String>,
    parent_title: Option<String>,
    grandparent_title: Option<String>,
    /// Artiste d'un titre lorsqu'il diffère de celui de l'album (compilations).
    original_title: Option<String>,
    parent_rating_key: Option<String>,
    grandparent_rating_key: Option<String>,
    /// Identifiants Plex universels (« plex://movie/… ») du titre, de sa saison, de sa série.
    guid: Option<String>,
    parent_guid: Option<String>,
    grandparent_guid: Option<String>,
    index: Option<u32>,
    parent_index: Option<u32>,
    duration: Option<u64>,
    view_offset: Option<u64>,
    view_count: Option<u32>,
    /// Dernière lecture (secondes depuis 1970).
    last_viewed_at: Option<u64>,
    /// Ajout à la bibliothèque (secondes depuis 1970).
    added_at: Option<u64>,
    leaf_count: Option<u32>,
    viewed_leaf_count: Option<u32>,
    /// Nombre d'éléments d'une collection.
    child_count: Option<u32>,
    content_rating: Option<String>,
    /// Playlist intelligente (générée par Plex selon des règles).
    #[serde(deserialize_with = "flag")]
    smart: bool,
    /// Titre d'une playlist : sa place dans celle-ci (un même titre peut y être deux fois), pour l'en retirer.
    #[serde(rename = "playlistItemID")]
    playlist_item_id: Option<u64>,
    /// Collection intelligente : sa recherche (« /library/sections/1/all?type=1&genre=… »).
    content: Option<String>,
    /// Ordre d'une collection : 0 date de sortie, 1 alphabétique, 2 personnalisé (texte ou nombre selon Plex).
    #[serde(rename = "collectionSort")]
    collection_sort: Option<serde_json::Value>,
    /// Bibliothèque de l'élément (ses collections y sont rangées).
    #[serde(rename = "librarySectionID")]
    library_section_id: Option<u64>,
    audience_rating: Option<f32>,
    /// Note donnée par l'utilisateur (0 à 10).
    user_rating: Option<f32>,
    tagline: Option<String>,
    studio: Option<String>,
    originally_available_at: Option<String>,
    #[serde(rename = "Media")]
    media: Vec<RawMedia>,
    #[serde(rename = "Genre")]
    genre: Vec<RawTag>,
    /// Album : « Single », « EP »… et « Live », « Compilation »…
    #[serde(rename = "Format")]
    format: Vec<RawTag>,
    #[serde(rename = "Subformat")]
    subformat: Vec<RawTag>,
    /// Titre d'un artiste : le nombre d'écoutes dans le monde, d'où Plex tire ses titres populaires.
    rating_count: Option<u64>,
    #[serde(rename = "Director")]
    director: Vec<RawTag>,
    #[serde(rename = "Writer")]
    writer: Vec<RawTag>,
    #[serde(rename = "Role")]
    role: Vec<RawRole>,
    /// Images associées (affiche, fond, logo du titre…) ; pour un épisode, celles de sa série.
    #[serde(rename = "Image")]
    images: Vec<RawImage>,
    /// Identifiants externes (« tmdb://… », « imdb://… »).
    #[serde(rename = "Guid")]
    guids: Vec<RawGuid>,
    /// Notes des sites (IMDb, Rotten Tomatoes, TMDB), quand l'agent de Plex les a récupérées.
    #[serde(rename = "Rating")]
    site_ratings: Vec<RawRating>,
    /// Repères détectés par le serveur : intro, générique (« credits »).
    #[serde(rename = "Marker")]
    marker: Vec<RawMarker>,
    /// Bandes-annonces et autres extras.
    #[serde(rename = "Extras")]
    extras: Option<RawExtras>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawRating {
    /// « imdb://image.rating », « rottentomatoes://image.rating.ripe », « themoviedb://image.rating »…
    image: String,
    value: f32,
    /// « critic » (presse) ou « audience » (public).
    #[serde(rename = "type")]
    kind: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawGuid {
    id: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct RawMarker {
    #[serde(rename = "type")]
    kind: String,
    start_time_offset: u64,
    end_time_offset: u64,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawExtras {
    #[serde(rename = "Metadata")]
    metadata: Vec<RawExtra>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct RawExtra {
    rating_key: String,
    subtype: String,
    title: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawImage {
    #[serde(rename = "type")]
    kind: String,
    url: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct RawMedia {
    video_resolution: Option<String>,
    video_codec: Option<String>,
    /// Débit moyen du fichier, en kb/s.
    bitrate: Option<u64>,
    #[serde(rename = "Part")]
    part: Vec<RawPart>,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawPart {
    id: u64,
    key: String,
    /// Chemin du fichier sur le serveur : son nom est le texte proposé pour chercher des sous-titres.
    file: Option<String>,
    /// « sd » quand le serveur a généré les miniatures d'aperçu du fichier.
    indexes: Option<String>,
    #[serde(rename = "Stream")]
    stream: Vec<RawStream>,
}

/// Piste d'un fichier : 1 = vidéo, 2 = audio, 3 = sous-titres.
/// Une piste avec `key` est un sous-titre externe servi à part par Plex.
#[derive(Deserialize, Default, Clone)]
#[serde(default, rename_all = "camelCase")]
struct RawStream {
    id: u64,
    stream_type: u8,
    display_title: Option<String>,
    extended_display_title: Option<String>,
    selected: bool,
    /// Sous-titres « forcés » : seulement les passages dans une autre langue que celle du son.
    forced: bool,
    key: Option<String>,
    /// Format d'un sous-titre externe (« srt », « ass », « vtt »…), pour le lecteur Android.
    codec: Option<String>,
    language_code: Option<String>,
    /// Sous-titre que le serveur sait caler sur les voix du film.
    #[serde(deserialize_with = "flag")]
    can_auto_sync: bool,
}

impl RawStream {
    /// Sous-titre externe que le serveur sait caler sur les voix : un sous-titre intégré reste dans le fichier, lu tel quel.
    fn syncable(&self) -> bool {
        self.can_auto_sync && self.stream_type == 3 && self.key.is_some()
    }
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawTag {
    tag: String,
}

#[derive(Deserialize, Default, Clone)]
#[serde(default)]
struct RawRole {
    /// Identifiant de la personne sur le serveur (filtre « actor=… »).
    id: Option<u64>,
    tag: String,
    role: Option<String>,
    thumb: Option<String>,
}

// ---------- Modèles envoyés à l'interface ----------

#[derive(Serialize, Clone)]
pub struct Section {
    pub key: String,
    pub title: String,
    pub kind: String,
}

/// De quoi reconnaître le même titre sur plusieurs serveurs et ranger ensemble leurs listes (mode unifié, voir
/// `unified`). L'interface n'en a pas besoin.
#[derive(Clone, Default, Debug)]
pub struct Link {
    /// Identifiants externes du titre (« imdb://tt… », « tmdb://… », « tvdb://… », « plex://movie/… »).
    pub ids: Vec<String>,
    /// Ceux de sa série, pour une saison ou un épisode.
    pub show_ids: Vec<String>,
    /// Titre de tri du serveur, s'il diffère du titre.
    pub sort_title: Option<String>,
    /// Ajout à la bibliothèque (millisecondes depuis 1970).
    pub added_at: Option<u64>,
    /// Date de sortie (« 2024-05-17 »).
    pub released: Option<String>,
    pub view_count: u32,
    /// Nombre d'épisodes d'une série ou d'une saison.
    pub leaves: Option<u32>,
}

/// Mode unifié : le serveur d'où vient un titre.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Origin {
    /// Marque du serveur dans les identifiants (voir `unified::tag_of`).
    pub id: String,
    pub name: String,
    /// « plex » ou « jellyfin » (Emby compris), comme `Session::server_kind`.
    pub kind: &'static str,
    /// L'utilisateur possède ce serveur Plex : il peut en modifier les fiches.
    pub manage: bool,
}

/// Identifiant externe ramené à une forme commune, celles des anciens agents de Plex comprises
/// (« com.plexapp.agents.imdb://tt0000001?lang=fr » → « imdb://tt0000001 »). Rien pour un titre que Plex n'a pas
/// identifié (« local://… ») : deux serveurs donneraient le même à des titres différents.
pub(crate) fn external_id(raw: &str) -> Option<String> {
    let (scheme, rest) = raw.split_once("://")?;
    let scheme = match scheme.strip_prefix("com.plexapp.agents.").unwrap_or(scheme) {
        "imdb" => "imdb",
        "tmdb" | "themoviedb" => "tmdb",
        "tvdb" | "thetvdb" => "tvdb",
        "mbid" => "mbid",
        "plex" => "plex",
        _ => return None,
    };
    let id = rest.split('?').next().unwrap_or_default().to_ascii_lowercase();
    // « thetvdb://81189/1/2 » : un épisode désigné par sa série, sans identifiant à lui.
    if id.is_empty() || (scheme != "plex" && id.contains('/')) {
        return None;
    }
    Some(format!("{scheme}://{id}"))
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    pub rating_key: String,
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub year: Option<i32>,
    pub summary: Option<String>,
    /// Affiche verticale (pour un épisode : celle de la série).
    pub poster: Option<String>,
    /// Logo officiel du titre (« clear logo », PNG transparent), quand Plex en a un.
    pub logo: Option<String>,
    /// Sans logo sur le serveur : identifiant Plex (film ou série) pour le chercher en ligne.
    pub logo_guid: Option<String>,
    /// Vignette propre à l'élément (image d'épisode en 16:9).
    pub thumb: Option<String>,
    pub backdrop: Option<String>,
    pub index: Option<u32>,
    /// Numéro de saison d'un épisode.
    pub parent_index: Option<u32>,
    /// Série d'un épisode ou d'une saison.
    pub show_title: Option<String>,
    pub show_key: Option<String>,
    /// Saison d'un épisode : la fiche de l'épisode y ramène (liste des épisodes de la saison).
    pub season_key: Option<String>,
    /// Album d'un titre.
    pub album_title: Option<String>,
    pub album_key: Option<String>,
    pub duration_ms: Option<u64>,
    pub view_offset_ms: Option<u64>,
    pub watched: bool,
    pub unwatched_count: Option<u32>,
    pub content_rating: Option<String>,
    pub rating: Option<f32>,
    /// Note de l'utilisateur, de 0 à 10 (5 étoiles = 10).
    pub user_rating: Option<f32>,
    pub genres: Vec<String>,
    pub resolution: Option<String>,
    pub playable: bool,
    /// Collection intelligente (remplie par Plex selon des filtres).
    pub smart: bool,
    /// Dernière lecture sur le serveur (millisecondes depuis 1970), pour trier les playlists.
    pub last_played: Option<u64>,
    /// Titre lu dans une playlist qu'on peut modifier : son entrée dans celle-ci, pour l'en retirer.
    pub playlist_item_id: Option<String>,
    /// Album qui n'en est pas un au sens propre : « single » (ou EP), « live », « compilation ».
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release: Option<&'static str>,
    /// Mode unifié : le serveur d'où vient le titre (absent sinon).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub origin: Option<Origin>,
    #[serde(skip)]
    pub link: Link,
}

/// Page d'un artiste, en plus de ses albums (`children`).
#[derive(Serialize, Default)]
pub struct ArtistExtras {
    /// Ses titres, du plus écouté au moins écouté.
    pub popular: Vec<Item>,
    /// `popular` suit la popularité connue du serveur ; sinon, l'ordre vient des écoutes du compte.
    pub ranked: bool,
    /// Artistes de la bibliothèque qui lui ressemblent, puis ceux dont le son est proche (analyse de Plex).
    pub similar: Vec<Item>,
    pub nearby: Vec<Item>,
}

/// Le son d'un fichier, pour en juger la qualité (note de l'administrateur dans les listes de titres).
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioFormat {
    pub codec: Option<String>,
    /// Débit du son seul quand le serveur le connaît : celui du fichier compte aussi la pochette qu'il contient.
    pub bitrate_kbps: Option<u64>,
    pub channels: Option<u64>,
    pub sampling_rate: Option<u64>,
    pub bit_depth: Option<u64>,
}

/// Le son d'une fiche de Plex.
fn audio_format(m: &serde_json::Value) -> AudioFormat {
    let media = &m["Media"][0];
    let streams = media["Part"][0]["Stream"].as_array().map(Vec::as_slice).unwrap_or_default();
    let of_audio = || streams.iter().filter(|s| s["streamType"] == 2);
    let none = serde_json::Value::Null;
    let audio = of_audio().find(|s| s["selected"] == true).or_else(|| of_audio().next()).unwrap_or(&none);
    AudioFormat {
        codec: media["audioCodec"].as_str().or_else(|| audio["codec"].as_str()).map(str::to_owned),
        bitrate_kbps: audio["bitrate"].as_u64().or_else(|| media["bitrate"].as_u64()),
        channels: media["audioChannels"].as_u64().or_else(|| audio["channels"].as_u64()),
        sampling_rate: audio["samplingRate"].as_u64(),
        bit_depth: audio["bitDepth"].as_u64(),
    }
}

/// Titres gardés pour `ArtistExtras::popular`.
pub const POPULAR: usize = 20;

/// Nature d'un album d'après ses étiquettes, ou d'après le nom d'une rangée de Plex (« artist.albums.singles »).
fn release_kind<'a>(words: impl Iterator<Item = &'a str>) -> Option<&'static str> {
    let words = words.collect::<Vec<_>>().join(" ").to_lowercase();
    let has = |list: &[&str]| words.split(|c: char| !c.is_alphanumeric()).any(|w| list.contains(&w));
    if has(&["compilation", "compilations"]) {
        Some("compilation")
    } else if has(&["live"]) {
        Some("live")
    } else if has(&["single", "singles", "ep", "eps"]) {
        Some("single")
    } else {
        None
    }
}

#[derive(Serialize)]
pub struct Page {
    pub items: Vec<Item>,
    pub total: u32,
}

/// Nombre de titres d'une bibliothèque qui commencent par une lettre (« # » pour les chiffres et symboles).
#[derive(Serialize)]
pub struct LetterCount {
    pub letter: String,
    pub size: u32,
}

/// Fiche complète : l'élément et ses informations détaillées.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ItemDetail {
    #[serde(flatten)]
    pub item: Item,
    pub tagline: Option<String>,
    /// Titre d'origine, s'il diffère du titre affiché (« Practical Magic » sous « Les Ensorceleuses »).
    pub original_title: Option<String>,
    /// Fond en haute définition, pour le bandeau plein écran de la fiche.
    pub backdrop_hd: Option<String>,
    /// Le même fond en 1920 × 1080 : sur un écran qui n'en montre pas plus (téléviseur, fenêtre 1080p), il arrive
    /// plus vite et se décode plus vite, pour la même image à l'écran.
    pub backdrop_1080: Option<String>,
    pub studio: Option<String>,
    pub release_date: Option<String>,
    pub directors: Vec<String>,
    pub writers: Vec<String>,
    pub cast: Vec<CastMember>,
    /// Ex. « 1080p (HEVC) ».
    pub video: Option<String>,
    pub audio_tracks: Vec<Track>,
    pub subtitle_tracks: Vec<Track>,
    /// Versions du même titre (4K, 1080p…), dans l'ordre du serveur ; la première est celle des
    /// champs ci-dessus. Une seule version : pas de choix à proposer.
    pub versions: Vec<Version>,
    /// Notes des sites d'évaluation connues du serveur.
    pub site_ratings: Vec<SiteRating>,
    /// Identifiant IMDb (« tt0322259 ») d'un film ou d'une série, pour chercher sa note Allociné.
    pub imdb_id: Option<String>,
}

/// Note d'un site d'évaluation, sur 10.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SiteRating {
    /// `imdb`, `rtCritic` (tomate), `rtAudience` (pop-corn), `tmdb`, `community` (Jellyfin, Emby),
    /// `allocinePress`, `allocineUsers`.
    pub source: &'static str,
    pub value: f32,
    /// Rotten Tomatoes : tomate fraîche ou pop-corn debout (sinon tomate pourrie ou pop-corn renversé).
    pub good: bool,
}

/// Notes des sites d'après le champ `Rating` de Plex.
fn site_ratings(raw: &[RawRating]) -> Vec<SiteRating> {
    raw.iter()
        .filter_map(|r| {
            let source = match (r.image.split("://").next()?, r.kind.as_str()) {
                ("imdb", _) => "imdb",
                ("rottentomatoes", "critic") => "rtCritic",
                ("rottentomatoes", _) => "rtAudience",
                ("themoviedb", _) => "tmdb",
                _ => return None,
            };
            let good = !(r.image.ends_with(".rotten") || r.image.ends_with(".spilled"));
            (r.value > 0.0).then_some(SiteRating { source, value: r.value, good })
        })
        .collect()
}

/// Identifiant IMDb parmi les identifiants externes d'un titre.
fn imdb_of(guids: &[RawGuid]) -> Option<String> {
    guids.iter().find_map(|g| g.id.strip_prefix("imdb://")).map(str::to_owned)
}

/// Une version d'un titre : un fichier, sa définition et ses pistes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    /// Ex. « 4K (HEVC) · 16,3 Mb/s ».
    pub label: String,
    pub video: Option<String>,
    pub audio_tracks: Vec<Track>,
    pub subtitle_tracks: Vec<Track>,
}

/// Fichier d'un titre et son format, pour « Voir les informations ».
#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaInfo {
    pub container: Option<String>,
    pub codec: Option<String>,
    pub bitrate_kbps: Option<u64>,
    pub channels: Option<u64>,
    /// En Hz.
    pub sampling_rate: Option<u64>,
    pub bit_depth: Option<u64>,
    pub size_bytes: Option<u64>,
    pub duration_ms: Option<u64>,
    /// Chemin du fichier sur le serveur (affiché à l'administrateur seulement).
    pub file: Option<String>,
    /// Ajout à la bibliothèque (millisecondes depuis 1970).
    pub added_at: Option<u64>,
    pub play_count: Option<u64>,
    /// Vidéo : la piste d'image (« 4K DoVi/HDR10+ (HEVC Main 10) ») et sa cadence (« 24p »).
    pub video: Option<String>,
    pub frame_rate: Option<String>,
    /// Vidéo : la piste son par défaut (« Français (DTS 5.1) ») et le nombre de pistes de sous-titres.
    pub audio: Option<String>,
    pub subtitles: Option<u64>,
}

/// « 16,3 Mb/s » (virgule sauf en anglais), d'après un débit en kb/s.
pub fn bitrate_label(kbps: u64) -> String {
    let mbps = format!("{:.1}", kbps as f64 / 1000.0);
    let mbps = if crate::i18n::language() == "en" { mbps } else { mbps.replace('.', ",") };
    format!("{mbps} Mb/s")
}

#[derive(Serialize)]
pub struct CastMember {
    /// Identifiant de la personne sur le serveur (nombre chez Plex, texte chez Jellyfin).
    pub id: Option<String>,
    pub name: String,
    pub role: Option<String>,
    pub photo: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct Track {
    pub id: u64,
    pub label: String,
    pub selected: bool,
}

/// Rangée d'une page de bibliothèque (« Ajoutés récemment », « Écoutés récemment »…).
#[derive(Serialize)]
pub struct Hub {
    pub title: String,
    pub identifier: String,
    pub items: Vec<Item>,
}

/// Épisodes voisins d'un épisode dans l'ordre de la série (saisons enchaînées).
#[derive(Serialize, Default)]
pub struct Adjacent {
    pub prev: Option<String>,
    pub next: Option<String>,
}

/// Filtres et tris proposés pour une bibliothèque (menus « Tout » et « Par … » de l'onglet Bibliothèque).
#[derive(Serialize, Default)]
pub struct SectionFilters {
    pub filters: Vec<FilterField>,
    pub sorts: Vec<SortField>,
    /// Filtres avancés (Plex seulement) : leurs champs, et les opérateurs de chaque type de champ.
    pub fields: Vec<AdvancedField>,
    pub operators: Vec<OperatorSet>,
}

/// Un filtre : à cocher (`boolean` : non vus, en cours, HDR…) ou à choisir parmi des valeurs (genre, année…).
#[derive(Serialize)]
pub struct FilterField {
    pub id: String,
    pub title: String,
    pub boolean: bool,
}

/// Un ordre de tri, et s'il se fait d'abord du plus grand au plus petit (année, date d'ajout…).
#[derive(Serialize)]
pub struct SortField {
    pub key: String,
    pub title: String,
    pub desc: bool,
}

#[derive(Serialize)]
pub struct FilterValue {
    pub id: String,
    pub title: String,
}

/// Filtre avancé : un champ (titre, année, genre…) et son type (« string », « integer », « tag »,
/// « date », « boolean »), qui donne ses opérateurs.
#[derive(Serialize)]
pub struct AdvancedField {
    pub key: String,
    pub title: String,
    pub kind: String,
}

/// Opérateurs d'un type de champ (« contient », « est », « est après »…). `key` : tel qu'il s'écrit
/// dans la recherche, entre le champ et la valeur (« title!=nuit », « year>>=2000 »).
#[derive(Serialize)]
pub struct OperatorSet {
    pub kind: String,
    pub ops: Vec<Operator>,
}

#[derive(Serialize)]
pub struct Operator {
    pub key: String,
    pub title: String,
}

/// Collection intelligente : sa bibliothèque et sa recherche (`content`, vide pour une collection ordinaire).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartCollection {
    pub section_key: String,
    pub title: String,
    pub content: String,
    /// Collection intelligente (remplie par Plex selon ses filtres).
    pub smart: bool,
    /// Ordre d'une collection ordinaire : 0 date de sortie, 1 alphabétique, 2 personnalisé.
    pub sort: u32,
}

fn default_fields() -> Vec<AdvancedField> {
    [
        ("title", "Title", "string"),
        ("year", "Year", "integer"),
        ("genre", "Genre", "tag"),
        ("collection", "Collection", "tag"),
        ("actor", "Actor", "tag"),
        ("director", "Director", "tag"),
        ("studio", "Studio", "string"),
        ("contentRating", "Content Rating", "tag"),
        ("addedAt", "Date Added", "date"),
        ("unwatched", "Unwatched", "boolean"),
    ]
    .into_iter()
    .map(|(key, title, kind)| AdvancedField { key: key.into(), title: title.into(), kind: kind.into() })
    .collect()
}

fn default_operators() -> Vec<OperatorSet> {
    let set = |kind: &str, ops: &[(&str, &str)]| OperatorSet {
        kind: kind.into(),
        ops: ops.iter().map(|(key, title)| Operator { key: (*key).into(), title: (*title).into() }).collect(),
    };
    vec![
        set("string", &[("=", "contains"), ("!=", "does not contain"), ("==", "is"), ("!==", "is not"), ("<=", "begins with"), (">=", "ends with")]),
        set("integer", &[("=", "is"), ("!=", "is not"), (">>=", "is greater than"), ("<<=", "is less than")]),
        set("tag", &[("=", "is"), ("!=", "is not")]),
        set("date", &[("<<=", "is before"), (">>=", "is after")]),
        set("boolean", &[("=", "is true"), ("!=", "is false")]),
    ]
}

/// Adresses des titres de l'acteur `name`, dans la réponse à une recherche (`/hubs/search`) : une par bibliothèque.
/// Seulement celles d'une bibliothèque du serveur, filtrée sur un acteur.
fn actor_paths(v: &serde_json::Value, name: &str) -> Vec<String> {
    let wanted = crate::book_art::simplify(name);
    v["MediaContainer"]["Hub"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|h| h["type"] == "actor")
        .flat_map(|h| h["Directory"].as_array().into_iter().flatten())
        .filter(|d| d["tag"].as_str().is_some_and(|t| crate::book_art::simplify(t) == wanted))
        .filter_map(|d| d["key"].as_str())
        .filter(|k| k.starts_with("/library/sections/") && k.contains("actor="))
        .map(str::to_owned)
        .collect()
}

/// Opérateur d'un filtre avancé connu (voir `OperatorSet`).
fn operator_ok(op: &str) -> bool {
    matches!(op, "=" | "!=" | "==" | "!==" | "<=" | ">=" | "<<=" | ">>=")
}

/// Nom d'un filtre dans la recherche, avec son opérateur éventuel (« title! » pour « title!=… »,
/// « year>> » pour « year>>=… ») ; `push`, `or` et `pop` regroupent des filtres (« l'un des »).
pub(crate) fn query_name_ok(name: &str) -> bool {
    let base = name.trim_end_matches(['!', '<', '>', '=']);
    filter_name_ok(base) && operator_ok(&format!("{}=", &name[base.len()..]))
}

/// Les filtres choisis, à la suite d'une recherche (« &unwatched=1&push=1&title=x&or=1&title=y&pop=1 »).
fn filter_query(filters: &[(String, String)]) -> String {
    filters
        .iter()
        .filter(|(n, _)| query_name_ok(n))
        .map(|(name, value)| format!("&{name}={}", urlencoding::encode(value)))
        .collect()
}

/// Titres envoyés à la fois à une collection.
const COLLECTION_BATCH: usize = 200;

/// Adresse de plusieurs titres (« …/library/metadata/12,34,56 »), au format des collections de Plex.
fn metadata_uri(machine: &str, keys: &[String]) -> Result<String> {
    if keys.iter().any(|k| k.is_empty() || !k.chars().all(|c| c.is_ascii_digit())) {
        bail!("élément inconnu");
    }
    Ok(urlencoding::encode(&format!("server://{machine}/com.plexapp.plugins.library/library/metadata/{}", keys.join(","))).into_owned())
}

/// Nom de filtre ou de tri sûr à placer dans une adresse (lettres, chiffres, point).
pub(crate) fn filter_name_ok(name: &str) -> bool {
    !name.is_empty() && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '.')
}

/// Type Plex des titres d'une bibliothèque : 1 films, 2 séries, 9 albums.
fn plex_type(kind: &str) -> u32 {
    match kind {
        "show" => 2,
        "album" => 9,
        _ => 1,
    }
}

/// Ce que cherche la recherche d'une bibliothèque de cette nature : le type des titres, et son numéro chez Plex.
pub(crate) fn section_kinds(kind: &str) -> &'static [(&'static str, u32)] {
    match kind {
        "artist" => &[("artist", 8), ("album", 9), ("track", 10)],
        "show" => &[("show", 2)],
        _ => &[("movie", 1)],
    }
}

/// Genre d'une bibliothèque, avec quelques affiches pour l'illustrer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Genre {
    pub id: String,
    pub title: String,
    pub count: u32,
    pub posters: Vec<String>,
    pub backdrop: Option<String>,
}

/// Titre d'une file de lecture musicale.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct QueueTrack {
    pub rating_key: String,
    pub title: String,
    pub artist: Option<String>,
    pub artist_key: Option<String>,
    pub album: Option<String>,
    pub album_key: Option<String>,
    pub cover: Option<String>,
    pub duration_ms: u64,
    /// Fichier audio, lu directement par le lecteur intégré sur mobile.
    pub url: String,
}

/// Vidéo prête pour le lecteur intégré (mobile, TV) : flux HLS converti par le serveur Plex.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebStream {
    pub session: String,
    pub url: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub offset_ms: u64,
    pub duration_ms: u64,
}

#[derive(Clone)]
pub struct PlayInfo {
    pub url: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub offset_ms: u64,
    pub duration_ms: u64,
    /// Numéro de piste mpv (`--aid`), sinon choix par défaut de mpv.
    pub aid: Option<usize>,
    /// Valeur de `--sid` : numéro de piste ou « no ».
    pub sid: String,
    /// Sous-titres externes à charger, dans l'ordre (leurs numéros suivent les pistes intégrées).
    pub sub_files: Vec<String>,
    /// Les mêmes, avec leur format et leur langue (lecteur natif d'Android).
    pub sub_tracks: Vec<SubFile>,
}

/// Miniatures d'aperçu d'une vidéo, pour la barre de progression du lecteur.
/// `frame` : une image par instant, `url` contient `{ms}` (Plex) ;
/// `tiles` : des planches de `columns` × `rows` vignettes, `url` contient `{index}` (Jellyfin).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Previews {
    pub kind: &'static str,
    pub url: String,
    pub interval_ms: u64,
    pub width: u32,
    pub height: u32,
    pub columns: u32,
    pub rows: u32,
    pub count: u32,
}

/// Débit d'une conversion quand aucune qualité n'est choisie (kb/s).
pub const DEFAULT_KBPS: u32 = 12000;

/// Définition maximale d'une conversion selon son débit, comme dans les applications Plex :
/// 1080p à partir de 8 Mb/s, 720p à partir de 2 Mb/s, 480p en dessous.
pub fn resolution_for(kbps: u32) -> (u32, u32) {
    match kbps {
        8000.. => (1920, 1080),
        2000.. => (1280, 720),
        _ => (854, 480),
    }
}

/// Repère d'un épisode : `intro` ou `credits` (générique), en millisecondes.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Marker {
    pub kind: String,
    pub start_ms: u64,
    pub end_ms: u64,
}

/// Bande-annonce : un élément du serveur (lisible comme un titre) ou une vidéo YouTube.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Trailer {
    pub rating_key: Option<String>,
    pub youtube: Option<String>,
}

/// Ce que le serveur sait d'une bande-annonce, et de quoi la chercher sur TMDB sinon.
pub struct TrailerSource {
    /// Bandes-annonces du serveur, avec leur titre (qui dit souvent la langue : « French Trailer »).
    pub local: Vec<(String, String)>,
    /// Lien YouTube donné par le serveur (Jellyfin).
    pub youtube: Option<String>,
    /// « movie » ou « tv ».
    pub tmdb_kind: Option<&'static str>,
    pub tmdb_id: Option<String>,
}

/// Identifiant d'une vidéo YouTube dans une adresse (`watch?v=`, `youtu.be/`, `/embed/`, ou
/// `videoid=` des adresses Kodi que Jellyfin reprend).
pub(crate) fn youtube_id(url: &str) -> Option<String> {
    let rest = ["v=", "videoid=", "youtu.be/", "/embed/", "/shorts/"].iter().find_map(|m| url.split(m).nth(1))?;
    let id: String = rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect();
    (id.len() == 11).then_some(id)
}

/// Sous-titre externe servi par Plex.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubFile {
    pub url: String,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
}

fn is_music(kind: &str) -> bool {
    matches!(kind, "artist" | "album" | "track" | "playlist")
}

// ---------- Client d'un serveur Plex ----------

#[derive(Clone)]
pub struct PlexServer {
    pub http: Client,
    pub base: String,
    pub token: String,
    pub client_id: String,
    /// Son et sous-titres préférés de l'utilisateur (voir `tracks`).
    pub tracks: std::sync::Arc<crate::tracks::Prefs>,
}

impl PlexServer {
    pub(crate) fn get(&self, path: &str) -> RequestBuilder {
        with_plex_headers(self.http.get(format!("{}{}", self.base, path)), &self.client_id, Some(&self.token))
    }

    pub(crate) fn request(&self, method: reqwest::Method, path: &str) -> RequestBuilder {
        with_plex_headers(
            self.http.request(method, format!("{}{}", self.base, path)),
            &self.client_id,
            Some(&self.token),
        )
    }

    /// Droit de télécharger pour la lecture hors ligne : « Autoriser les téléchargements », que l'administrateur
    /// règle pour chaque ami partagé ; le serveur l'indique à la racine (`allowSync`), pour le compte en cours.
    pub async fn can_download(&self) -> Result<bool> {
        let v: serde_json::Value = self.get("/").send().await?.error_for_status()?.json().await?;
        let a = &v["MediaContainer"]["allowSync"];
        Ok(a.as_bool().unwrap_or(false) || a.as_str() == Some("1") || a.as_u64() == Some(1))
    }

    // ---------- Sous-titres cherchés en ligne (voir `subtitles`) ----------

    /// Pour chercher des sous-titres, le texte proposé : le nom du fichier de la version lue, comme dans Plex. Et les
    /// sous-titres de ce fichier, dans l'ordre du lecteur (voir `play_info`), avec ceux que le serveur sait caler.
    pub async fn subtitle_info(&self, rating_key: &str, media: Option<usize>) -> Result<(Option<String>, Vec<crate::subtitles::SyncTrack>)> {
        let m = self.raw_metadata(rating_key).await?;
        let Some(part) = m.media.get(media.unwrap_or(0)).or_else(|| m.media.first()).and_then(|x| x.part.first()) else {
            return Ok(Default::default());
        };
        let subs = || part.stream.iter().filter(|s| s.stream_type == 3);
        let tracks = subs()
            .filter(|s| s.key.is_none())
            .chain(subs().filter(|s| s.key.is_some()))
            .map(|s| crate::subtitles::SyncTrack { id: s.id, auto_sync: s.syncable() })
            .collect();
        Ok((part.file.as_deref().and_then(crate::subtitles::file_name), tracks))
    }

    /// Adresse d'un sous-titre externe calé par le serveur sur les voix : `autoAdjustSubtitle=1`.
    fn synced_url(&self, key: &str) -> String {
        let sep = if key.contains('?') { '&' } else { '?' };
        self.file_url(&format!("{key}{sep}autoAdjustSubtitle=1"))
    }

    /// Le serveur donne-t-il ce sous-titre calé ? Il peut devoir l'analyser : `wait` au plus.
    async fn fetch_synced(&self, key: &str, wait: std::time::Duration) -> Result<()> {
        let answer = self.http.get(self.synced_url(key)).timeout(wait).send().await.map_err(reqwest::Error::without_url)?;
        let text = crate::subtitles::checked(answer)?.bytes().await.map_err(reqwest::Error::without_url)?;
        if text.is_empty() {
            bail!(crate::i18n::tr("subtitles.notSynced"));
        }
        Ok(())
    }

    /// Voir `subtitle_sync_check` (commands/subtitles.rs).
    pub async fn check_subtitle_sync(&self, rating_key: &str, media: Option<usize>, stream: u64) -> Result<()> {
        let m = self.raw_metadata(rating_key).await?;
        let part = m.media.get(media.unwrap_or(0)).or_else(|| m.media.first()).and_then(|x| x.part.first());
        let found = part.and_then(|p| p.stream.iter().find(|s| s.id == stream && s.syncable()));
        let key = found.and_then(|s| s.key.as_deref()).ok_or_else(|| anyhow!(crate::i18n::tr("subtitles.notSynced")))?;
        self.fetch_synced(key, std::time::Duration::from_secs(60)).await
    }

    /// Sous-titres trouvés par le serveur (OpenSubtitles, interrogé par Plex), dans l'ordre où il les donne :
    /// `GET /library/metadata/{id}/subtitles`, la langue en deux lettres, et le texte cherché s'il y en a un.
    pub async fn search_subtitles(&self, rating_key: &str, language: &str, query: Option<&str>) -> Result<Vec<crate::subtitles::RemoteSubtitle>> {
        let mut path = format!(
            "/library/metadata/{}/subtitles?language={}&hearingImpaired=0&forced=0",
            urlencoding::encode(rating_key),
            urlencoding::encode(language)
        );
        if let Some(q) = query.map(str::trim).filter(|q| !q.is_empty()) {
            path.push_str(&format!("&title={}", urlencoding::encode(q)));
        }
        let v: serde_json::Value = crate::subtitles::checked(self.get(&path).send().await?)?.json().await?;
        Ok(plex_subtitles(&v, language))
    }

    /// Ajoute au titre le sous-titre trouvé (`key` du résultat) : `PUT /library/metadata/{id}/subtitles?key=…`. Plex le
    /// télécharge ensuite de son côté : la piste n'apparaît dans la fiche qu'un peu plus tard.
    pub async fn add_subtitle(&self, rating_key: &str, key: &str) -> Result<()> {
        let path = format!("/library/metadata/{}/subtitles?key={}", urlencoding::encode(rating_key), urlencoding::encode(key));
        crate::subtitles::checked(self.request(reqwest::Method::PUT, &path).send().await?)?;
        Ok(())
    }

    async fn container(&self, path: &str) -> Result<MediaContainer> {
        let env: Envelope = self.get(path).send().await?.error_for_status()?.json().await?;
        Ok(env.media_container)
    }

    /// Adresse d'un fichier servi par le serveur, avec le jeton : les clés des extras (bandes-annonces
    /// de plex.tv) portent déjà des paramètres, le jeton s'ajoute alors avec `&`.
    pub(crate) fn file_url(&self, key: &str) -> String {
        let sep = if key.contains('?') { '&' } else { '?' };
        format!("{}{}{sep}X-Plex-Token={}", self.base, key, self.token)
    }

    /// Un acteur de la distribution. Sa photo est demandée réduite au serveur : celle d'origine fait souvent plus
    /// de 2 000 pixels de côté pour un rond de 148, et une quinzaine de ces photos à décoder figent un téléviseur.
    fn cast_member(&self, r: RawRole) -> CastMember {
        CastMember { id: r.id.map(|i| i.to_string()), name: r.tag, role: r.role, photo: r.thumb.map(|t| self.image(&t, 300, 300)) }
    }

    /// Fond de la fiche, en grande taille et en 1920 × 1080 (voir `ItemDetail::backdrop_1080`).
    fn hero_backdrops(&self, art: Option<&str>) -> (Option<String>, Option<String>) {
        (art.map(|p| self.image(p, 2560, 1440)), art.map(|p| self.image(p, 1920, 1080)))
    }

    pub(crate) fn image(&self, path: &str, width: u32, height: u32) -> String {
        format!(
            "{}/photo/:/transcode?width={width}&height={height}&minSize=1&upscale=1&url={}&X-Plex-Token={}",
            self.base,
            urlencoding::encode(path),
            self.token
        )
    }

    /// Logo d'un titre : réduit sans être recadré, en PNG pour garder la transparence.
    pub(crate) fn logo(&self, path: &str) -> String {
        format!(
            "{}/photo/:/transcode?width=800&height=320&format=png&url={}&X-Plex-Token={}",
            self.base,
            urlencoding::encode(path),
            self.token
        )
    }

    /// Faut-il garder ce logo du serveur (adresse donnée par `logo`) plutôt qu'en chercher un en ligne dans la langue
    /// `ui` ? Oui quand sa bibliothèque est dans cette langue : Plex y a mis le logo traduit, ou l'administrateur en a
    /// choisi un autre. Oui aussi quand il est verrouillé, mais Plex ne montre le verrou qu'à l'administrateur.
    pub async fn keeps_logo(&self, url: &str, ui: &str) -> Result<bool> {
        let Some(key) = logo_owner(&self.base, url) else { return Ok(false) };
        let languages = self.library_languages().await?;
        if !languages.is_empty() && languages.values().all(|l| l == ui) {
            return Ok(true);
        }
        let v: serde_json::Value = self.get(&format!("/library/metadata/{key}")).send().await?.error_for_status()?.json().await?;
        let m = &v["MediaContainer"]["Metadata"][0];
        let section = m["librarySectionID"].as_u64().or_else(|| v["MediaContainer"]["librarySectionID"].as_u64());
        Ok(logo_chosen(m) || section.is_some_and(|s| languages.get(&s).is_some_and(|l| l == ui)))
    }

    /// Langue (« fr ») de chaque bibliothèque de films ou de séries, par numéro ; demandée une fois par serveur.
    async fn library_languages(&self) -> Result<std::collections::HashMap<u64, String>> {
        type Languages = std::collections::HashMap<u64, String>;
        static KNOWN: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, Languages>>> = std::sync::LazyLock::new(Default::default);
        let server = format!("{}|{}", self.base, self.token);
        if let Some(known) = KNOWN.lock().unwrap().get(&server) {
            return Ok(known.clone());
        }
        let v: serde_json::Value = self.get("/library/sections").send().await?.error_for_status()?.json().await?;
        let languages: Languages = v["MediaContainer"]["Directory"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|d| d["type"] == "movie" || d["type"] == "show")
            .filter_map(|d| Some((d["key"].as_str()?.parse().ok()?, d["language"].as_str()?.split('-').next()?.to_owned())))
            .collect();
        KNOWN.lock().unwrap().insert(server, languages.clone());
        Ok(languages)
    }

    /// Image du serveur (chemin Plex « /library/metadata/… »), redimensionnée.
    pub fn image_url(&self, path: &str, width: u32, height: u32) -> String {
        self.image(path, width, height)
    }

    fn to_item(&self, m: RawMetadata) -> Item {
        let music = is_music(&m.kind);
        let poster_path = match m.kind.as_str() {
            "episode" => m.grandparent_thumb.as_ref().or(m.parent_thumb.as_ref()).or(m.thumb.as_ref()),
            "season" | "album" => m.thumb.as_ref().or(m.parent_thumb.as_ref()),
            "track" => m.parent_thumb.as_ref().or(m.grandparent_thumb.as_ref()).or(m.thumb.as_ref()),
            "playlist" => m.thumb.as_ref().or(m.composite.as_ref()),
            _ => m.thumb.as_ref(),
        };
        let subtitle = match m.kind.as_str() {
            "episode" => Some(format!(
                "{} · S{}E{}",
                m.grandparent_title.as_deref().unwrap_or_default(),
                m.parent_index.unwrap_or(0),
                m.index.unwrap_or(0)
            )),
            "season" | "album" => m.parent_title.clone(),
            "track" => m.original_title.clone().or_else(|| m.grandparent_title.clone()),
            "collection" => m.child_count.map(|n| {
                let key = if n == 1 { "plex.itemCount_one" } else { "plex.itemCount_other" };
                crate::i18n::tr_with(key, &[("count", &n.to_string())])
            }),
            "playlist" => m.leaf_count.map(|n| {
                // Singulier pour 1 (et pour 0 en français, comme avant).
                let one = n == 1 || (n == 0 && crate::i18n::language() == "fr");
                let key = if one { "plex.trackCount_one" } else { "plex.trackCount_other" };
                crate::i18n::tr_with(key, &[("count", &n.to_string())])
            }),
            _ => None,
        };
        let watched = match m.kind.as_str() {
            _ if music => false,
            "show" | "season" => m.leaf_count.is_some() && m.leaf_count == m.viewed_leaf_count,
            _ => m.view_count.unwrap_or(0) > 0,
        };
        let unwatched_count = m.leaf_count.filter(|_| !music && m.kind != "collection").map(|l| l.saturating_sub(m.viewed_leaf_count.unwrap_or(0)));
        let (show_title, show_key) = match m.kind.as_str() {
            "episode" => (m.grandparent_title.clone(), m.grandparent_rating_key.clone()),
            "season" | "album" => (m.parent_title.clone(), m.parent_rating_key.clone()),
            "track" => (m.grandparent_title.clone(), m.grandparent_rating_key.clone()),
            _ => (None, None),
        };
        let (album_title, album_key) = match m.kind.as_str() {
            "track" => (m.parent_title.clone(), m.parent_rating_key.clone()),
            _ => (None, None),
        };
        let media = m.media.first();
        let show_guid = match m.kind.as_str() {
            "episode" => m.grandparent_guid.as_deref(),
            "season" => m.parent_guid.as_deref(),
            _ => None,
        };
        let link = Link {
            ids: m.guid.as_deref().into_iter().chain(m.guids.iter().map(|g| g.id.as_str())).filter_map(external_id).collect(),
            show_ids: show_guid.and_then(external_id).into_iter().collect(),
            sort_title: m.title_sort.clone().filter(|s| !s.trim().is_empty()),
            added_at: m.added_at.map(|t| t * 1000),
            released: m.originally_available_at.clone(),
            view_count: m.view_count.unwrap_or(0),
            leaves: m.leaf_count,
        };
        Item {
            origin: None,
            link,
            last_played: m.last_viewed_at.map(|t| t * 1000),
            playlist_item_id: m.playlist_item_id.map(|id| id.to_string()),
            release: release_kind(m.format.iter().chain(&m.subformat).map(|t| t.tag.as_str())).filter(|_| m.kind == "album"),
            show_title,
            show_key,
            season_key: m.parent_rating_key.clone().filter(|_| m.kind == "episode"),
            album_title,
            album_key,
            parent_index: m.parent_index,
            // Les pochettes de musique sont carrées.
            poster: poster_path.map(|p| if music { self.image(p, 400, 400) } else { self.image(p, 300, 450) }),
            thumb: m.thumb.as_ref().map(|p| self.image(p, 480, 270)),
            backdrop: m.art.as_ref().map(|p| self.image(p, 1600, 900)),
            logo: m.images.iter().find(|i| i.kind == "clearLogo").map(|i| self.logo(&i.url)),
            logo_guid: match m.kind.as_str() {
                "episode" => m.grandparent_guid.clone(),
                "season" => m.parent_guid.clone(),
                "movie" | "show" => m.guid.clone(),
                _ => None,
            }
            .filter(|g| g.starts_with("plex://")),
            playable: matches!(m.kind.as_str(), "movie" | "episode" | "track"),
            smart: m.smart && m.kind == "collection",
            resolution: media.and_then(|x| x.video_resolution.clone()),
            genres: m.genre.into_iter().map(|g| g.tag).collect(),
            subtitle,
            watched,
            unwatched_count,
            rating_key: m.rating_key,
            kind: m.kind,
            title: m.title,
            year: m.year,
            summary: m.summary,
            index: m.index,
            duration_ms: m.duration,
            view_offset_ms: m.view_offset,
            content_rating: m.content_rating,
            rating: m.audience_rating,
            user_rating: m.user_rating,
        }
    }

    fn to_items(&self, list: Vec<RawMetadata>) -> Vec<Item> {
        list.into_iter().map(|m| self.to_item(m)).collect()
    }

    /// Albums sans pochette (fichiers que Plex n'a pas identifiés) : celle du premier de leurs morceaux qui en a une,
    /// image souvent intégrée au fichier, plutôt qu'une case vide. Une demande par album concerné, 24 au plus.
    async fn fill_album_posters(&self, items: &mut [Item]) {
        let missing: Vec<usize> = items
            .iter()
            .enumerate()
            .filter(|(_, i)| i.kind == "album" && i.poster.is_none())
            .map(|(n, _)| n)
            .take(24)
            .collect();
        if missing.is_empty() {
            return;
        }
        let found = join_all(missing.iter().map(|&n| self.track_poster(&items[n].rating_key))).await;
        for (n, poster) in missing.into_iter().zip(found) {
            items[n].poster = poster;
        }
    }

    /// Pochette du premier morceau illustré d'un album.
    async fn track_poster(&self, album: &str) -> Option<String> {
        let c = self.container(&format!("/library/metadata/{album}/children")).await.ok()?;
        c.metadata.iter().find_map(|t| t.thumb.as_ref()).map(|p| self.image(p, 400, 400))
    }

    pub async fn sections(&self) -> Result<Vec<Section>> {
        let c = self.container("/library/sections").await?;
        Ok(c.directory
            .into_iter()
            .filter(|d| matches!(d.kind.as_str(), "movie" | "show" | "artist"))
            .map(|d| Section { key: d.key, title: d.title, kind: d.kind })
            .collect())
    }

    /// Une marque par bibliothèque, qui change quand son contenu change : un titre ajouté, retiré ou complété.
    pub async fn library_marks(&self) -> Result<std::collections::HashMap<String, String>> {
        let c = self.container("/library/sections").await?;
        Ok(c.directory.into_iter().map(|d| (d.key, format!("{} {} {}", d.content_changed_at, d.updated_at, d.scanned_at))).collect())
    }

    /// Contenu d'une bibliothèque. `kind` filtre le type (9 = albums dans une bibliothèque musicale),
    /// `genre` l'identifiant d'un genre, `sort` l'ordre Plex (par ex. « addedAt:desc », titre par défaut),
    /// `filters` les filtres choisis (« unwatched » = « 1 », « year » = « 1999 »…, voir `section_filters`).
    pub async fn section_items(
        &self,
        key: &str,
        start: u32,
        size: u32,
        kind: Option<u32>,
        genre: Option<&str>,
        sort: Option<&str>,
        filters: &[(String, String)],
    ) -> Result<Page> {
        let mut page = self.list_page(key, start, size, kind, genre, sort, filters, "").await?;
        self.fill_album_posters(&mut page.items).await;
        Ok(page)
    }

    /// Une page d'une bibliothèque avec les identifiants externes de chaque titre, pour rapprocher les bibliothèques
    /// de plusieurs serveurs (mode unifié).
    pub async fn catalog_page(&self, key: &str, start: u32, size: u32, kind: Option<u32>) -> Result<Page> {
        self.list_page(key, start, size, kind, None, None, &[], "&includeGuids=1").await
    }

    async fn list_page(
        &self,
        key: &str,
        start: u32,
        size: u32,
        kind: Option<u32>,
        genre: Option<&str>,
        sort: Option<&str>,
        filters: &[(String, String)],
        extra: &str,
    ) -> Result<Page> {
        let sort = sort.filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric() || c == ':')).unwrap_or("titleSort");
        let mut filter = kind.map(|k| format!("&type={k}")).unwrap_or_default();
        if let Some(g) = genre {
            filter.push_str(&format!("&genre={}", urlencoding::encode(g)));
        }
        filter.push_str(&filter_query(filters));
        let c = self
            .container(&format!(
                "/library/sections/{key}/all?sort={sort}{filter}{extra}&X-Plex-Container-Start={start}&X-Plex-Container-Size={size}"
            ))
            .await?;
        let total = c.total_size.unwrap_or(c.metadata.len() as u32);
        Ok(Page { items: self.to_items(c.metadata), total })
    }

    /// Titres d'une bibliothèque par première lettre de leur titre de tri, dans l'ordre alphabétique, avec le même
    /// genre et les mêmes filtres que `section_items` : le bandeau des lettres en tire la place de chaque lettre
    /// dans la liste, comme dans Plex Web. `kind` : celui de `section_items` (morceaux, artistes ou albums).
    pub async fn first_characters(&self, key: &str, kind: Option<u32>, genre: Option<&str>, filters: &[(String, String)]) -> Result<Vec<LetterCount>> {
        let mut filter = kind.map(|k| format!("&type={k}")).unwrap_or_default();
        if let Some(g) = genre {
            filter.push_str(&format!("&genre={}", urlencoding::encode(g)));
        }
        filter.push_str(&filter_query(filters));
        // Pour les albums et les morceaux, Plex compte par l'initiale de l'artiste, alors que leur liste suit leur titre.
        if matches!(kind, Some(9 | 10)) {
            return self.title_letters(key, &filter).await;
        }
        let c = self.container(&format!("/library/sections/{key}/firstCharacter?{}", filter.trim_start_matches('&'))).await?;
        Ok(c.directory
            .into_iter()
            .filter(|d| d.size > 0)
            .map(|d| LetterCount { letter: if d.title.is_empty() { d.key } else { d.title }, size: d.size })
            .collect())
    }

    /// Suites de titres de même initiale, dans l'ordre de la liste : elle est lue réduite aux titres de tri.
    async fn title_letters(&self, key: &str, filter: &str) -> Result<Vec<LetterCount>> {
        let mut names: Vec<String> = Vec::new();
        loop {
            let start = names.len();
            let v: serde_json::Value = self
                .get(&format!(
                    "/library/sections/{key}/all?sort=titleSort{filter}&includeFields=title,titleSort&excludeElements=Media,Image,Genre,Mood,Guid&X-Plex-Container-Start={start}&X-Plex-Container-Size={MAX_PAGE}"
                ))
                .send()
                .await?
                .error_for_status()?
                .json()
                .await?;
            let c = &v["MediaContainer"];
            let page = c["Metadata"].as_array().map(Vec::as_slice).unwrap_or_default();
            names.extend(page.iter().map(|m| m["titleSort"].as_str().or(m["title"].as_str()).unwrap_or_default().to_owned()));
            if page.is_empty() || names.len() as u64 >= c["totalSize"].as_u64().unwrap_or(0) {
                break;
            }
        }
        Ok(crate::jellyfin::letter_runs(names.iter().map(String::as_str)))
    }

    /// Filtres et tris d'une bibliothèque de films ou de séries, tels que le serveur les propose
    /// (ceux de Plex Web : non vus, en cours, HDR…, genre, année, acteur…, et les ordres possibles).
    pub async fn section_filters(&self, key: &str, kind: &str) -> Result<SectionFilters> {
        let ty = plex_type(kind);
        let v: serde_json::Value = self
            .get(&format!("/library/sections/{key}/all?type={ty}&includeMeta=1&X-Plex-Container-Start=0&X-Plex-Container-Size=0"))
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let types = v["MediaContainer"]["Meta"]["Type"].as_array().cloned().unwrap_or_default();
        let meta = types.iter().find(|t| t["type"].as_str() == Some(kind)).or(types.first()).cloned().unwrap_or_default();
        let text = |v: &serde_json::Value| v.as_str().unwrap_or_default().to_string();
        let filters = meta["Filter"]
            .as_array()
            .map(|l| {
                l.iter()
                    .filter(|f| filter_name_ok(f["filter"].as_str().unwrap_or_default()))
                    .map(|f| FilterField { id: text(&f["filter"]), title: text(&f["title"]), boolean: f["filterType"].as_str() == Some("boolean") })
                    .collect()
            })
            .unwrap_or_default();
        let sorts = meta["Sort"]
            .as_array()
            .map(|l| {
                l.iter()
                    .filter(|s| filter_name_ok(s["key"].as_str().unwrap_or_default()))
                    .map(|s| SortField {
                        key: text(&s["key"]),
                        title: text(&s["title"]),
                        desc: s["defaultDirection"].as_str().or(s["default"].as_str()) == Some("desc"),
                    })
                    .collect()
            })
            .unwrap_or_default();
        let mut fields: Vec<AdvancedField> = meta["Field"]
            .as_array()
            .map(|l| {
                l.iter()
                    .filter(|f| filter_name_ok(f["key"].as_str().unwrap_or_default()))
                    .map(|f| AdvancedField { key: text(&f["key"]), title: text(&f["title"]), kind: text(&f["type"]) })
                    .collect()
            })
            .unwrap_or_default();
        let mut operators: Vec<OperatorSet> = v["MediaContainer"]["Meta"]["FieldType"]
            .as_array()
            .map(|l| {
                l.iter()
                    .map(|t| OperatorSet {
                        kind: text(&t["type"]),
                        ops: t["Operator"]
                            .as_array()
                            .map(|o| o.iter().filter(|o| operator_ok(o["key"].as_str().unwrap_or_default())).map(|o| Operator { key: text(&o["key"]), title: text(&o["title"]) }).collect())
                            .unwrap_or_default(),
                    })
                    .collect()
            })
            .unwrap_or_default();
        // Serveur qui ne décrit pas ses filtres avancés : ceux, connus, de Plex Web.
        if fields.is_empty() {
            fields = default_fields();
        }
        if operators.is_empty() {
            operators = default_operators();
        }
        Ok(SectionFilters { filters, sorts, fields, operators })
    }

    /// Nouvelle collection intelligente : Plex la remplit (et la tient à jour) avec les titres de la
    /// bibliothèque qui répondent aux filtres. Rend son identifiant.
    pub async fn create_smart_collection(&self, key: &str, kind: &str, title: &str, filters: &[(String, String)], sort: Option<&str>) -> Result<String> {
        let ty = plex_type(kind);
        let uri = self.search_uri(key, kind, filters, sort).await?;
        let v: serde_json::Value = self
            .request(
                reqwest::Method::POST,
                &format!("/library/collections?type={ty}&smart=1&sectionId={key}&title={}&uri={uri}", urlencoding::encode(title)),
            )
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(v["MediaContainer"]["Metadata"][0]["ratingKey"].as_str().unwrap_or_default().to_string())
    }

    /// Nouveaux filtres d'une collection intelligente.
    pub async fn update_smart_collection(&self, rating_key: &str, key: &str, kind: &str, filters: &[(String, String)], sort: Option<&str>) -> Result<()> {
        let uri = self.search_uri(key, kind, filters, sort).await?;
        self.request(reqwest::Method::PUT, &format!("/library/collections/{rating_key}/items?uri={uri}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Filtres d'une collection intelligente, et sa bibliothèque.
    pub async fn smart_collection(&self, rating_key: &str) -> Result<SmartCollection> {
        let m = self.raw_metadata(rating_key).await?;
        Ok(SmartCollection {
            section_key: m.library_section_id.map(|s| s.to_string()).unwrap_or_default(),
            title: m.title,
            content: m.content.filter(|_| m.smart).unwrap_or_default(),
            smart: m.smart,
            sort: m
                .collection_sort
                .and_then(|v| v.as_u64().or_else(|| v.as_str().and_then(|s| s.parse().ok())))
                .unwrap_or(0) as u32,
        })
    }

    /// Recherche d'une bibliothèque, au format attendu par les collections de Plex.
    async fn search_uri(&self, key: &str, kind: &str, filters: &[(String, String)], sort: Option<&str>) -> Result<String> {
        if !filter_name_ok(key) {
            bail!("bibliothèque inconnue");
        }
        let v: serde_json::Value = self.get("/identity").send().await?.error_for_status()?.json().await?;
        let machine = v["MediaContainer"]["machineIdentifier"].as_str().unwrap_or_default();
        let sort = sort.filter(|s| s.chars().all(|c| c.is_ascii_alphanumeric() || c == ':')).map(|s| format!("&sort={s}")).unwrap_or_default();
        let search = format!("/library/sections/{key}/all?type={}{sort}{}", plex_type(kind), filter_query(filters));
        Ok(urlencoding::encode(&format!("server://{machine}/com.plexapp.plugins.library{search}")).into_owned())
    }

    /// Valeurs possibles d'un filtre (les genres, les années, les acteurs… présents dans la bibliothèque).
    pub async fn filter_values(&self, key: &str, kind: &str, filter: &str) -> Result<Vec<FilterValue>> {
        if !filter_name_ok(filter) {
            bail!("filtre inconnu");
        }
        let c = self.container(&format!("/library/sections/{key}/{filter}?type={}", plex_type(kind))).await?;
        Ok(c.directory.into_iter().map(|d| FilterValue { id: d.key, title: d.title }).collect())
    }

    /// Films et séries d'une personne (acteur) dans toutes les bibliothèques vidéo du serveur.
    pub async fn person_items(&self, id: &str) -> Result<Vec<Item>> {
        let sections = self.sections().await?;
        let lists = join_all(
            sections
                .iter()
                .filter(|s| s.kind == "movie" || s.kind == "show")
                .map(|s| self.container_owned(format!("/library/sections/{}/all?actor={id}&sort=year:desc", s.key))),
        )
        .await;
        let mut items: Vec<Item> = lists.into_iter().filter_map(Result::ok).flat_map(|c| self.to_items(c.metadata)).collect();
        items.sort_by_key(|i| std::cmp::Reverse(i.year));
        Ok(items)
    }

    /// Films et séries d'une personne connue seulement par son nom (mode unifié : son identifiant change d'un serveur
    /// à l'autre). La recherche du serveur donne, pour un acteur, une adresse par bibliothèque où il apparaît.
    pub async fn person_named(&self, name: &str) -> Result<Vec<Item>> {
        let v: serde_json::Value = self.get(&format!("/hubs/search?query={}&limit=20", urlencoding::encode(name))).send().await?.error_for_status()?.json().await?;
        let lists = join_all(actor_paths(&v, name).into_iter().map(|path| self.container_owned(path))).await;
        Ok(lists.into_iter().filter_map(Result::ok).flat_map(|c| self.to_items(c.metadata)).filter(|i| i.kind == "movie" || i.kind == "show").collect())
    }

    async fn container_owned(&self, path: String) -> Result<MediaContainer> {
        self.container(&path).await
    }

    pub async fn on_deck(&self) -> Result<Vec<Item>> {
        let c = self.container("/library/onDeck").await?;
        Ok(self.to_items(c.metadata))
    }

    /// Derniers films et séries ajoutés ; la musique a sa propre page.
    pub async fn recently_added(&self) -> Result<Vec<Item>> {
        let c = self
            .container("/library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=60")
            .await?;
        let videos = c.metadata.into_iter().filter(|m| !is_music(&m.kind)).take(30).collect();
        Ok(self.to_items(videos))
    }

    /// Genres d'une bibliothèque, chacun avec ses affiches les mieux notées et son nombre de titres. `kind` : 9 pour les
    /// styles de musique, qui sont ceux des albums (sans lui, Plex donne ceux des artistes).
    pub async fn genres(&self, key: &str, kind: Option<u32>) -> Result<Vec<Genre>> {
        let of = kind.map(|k| format!("type={k}")).unwrap_or_default();
        let list = self.container(&format!("/library/sections/{key}/genre?{of}")).await?.directory;
        let of = &if of.is_empty() { of } else { format!("&{of}") };
        // Une pochette est carrée, une affiche haute.
        let (w, h) = if kind == Some(9) { (300, 300) } else { (300, 450) };
        // Six demandes à la fois : une bibliothèque de 200 genres en lançait 200 d'un coup.
        use futures::stream::StreamExt;
        let filled: Vec<Option<Genre>> = futures::stream::iter(list.into_iter().map(|g| async move {
            let path = format!(
                "/library/sections/{key}/all?genre={}{of}&sort=audienceRating:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=4",
                urlencoding::encode(&g.key)
            );
            let c = self.container(&path).await.ok()?;
            let count = c.total_size.unwrap_or(c.metadata.len() as u32);
            (count > 0).then(|| Genre {
                posters: c.metadata.iter().filter_map(|m| m.thumb.as_deref()).map(|p| self.image(p, w, h)).collect(),
                backdrop: c.metadata.iter().find_map(|m| m.art.as_deref()).map(|p| self.image(p, 960, 540)),
                id: g.key,
                title: g.title,
                count,
            })
        }))
        .buffered(GENRES_AT_ONCE)
        .collect()
        .await;
        let mut genres = filled.into_iter().flatten().collect();
        if kind == Some(9) {
            order_styles(&mut genres);
        }
        Ok(genres)
    }

    /// Rangées de la page d'accueil d'une bibliothèque (écoutés / ajoutés récemment, playlists…).
    pub async fn section_hubs(&self, key: &str) -> Result<Vec<Hub>> {
        let hubs_path = format!("/hubs/sections/{key}?count=24");
        let (c, playlists) = tokio::join!(self.container(&hubs_path), self.playlists(key));
        let mut hubs: Vec<Hub> = c?
            .hub
            .into_iter()
            .filter_map(|h| {
                let items: Vec<RawMetadata> = h
                    .metadata
                    .into_iter()
                    .filter(|m| is_music(&m.kind) || matches!(m.kind.as_str(), "movie" | "show" | "season" | "episode"))
                    .collect();
                (!items.is_empty()).then(|| Hub { title: h.title, identifier: h.hub_identifier, items: self.to_items(items) })
            })
            .collect();
        join_all(hubs.iter_mut().map(|h| self.fill_album_posters(&mut h.items))).await;
        // Les playlists ne font pas partie des rangées du serveur : on les place en troisième, comme Plex.
        if let Ok(items) = playlists {
            if !items.is_empty() {
                hubs.insert(hubs.len().min(2), Hub { title: crate::i18n::tr("plex.playlists"), identifier: "plexr.playlists".into(), items });
            }
        }
        Ok(hubs)
    }

    /// Playlists audio d'une bibliothèque : celles créées à la main d'abord, puis les intelligentes.
    pub async fn playlists(&self, section: &str) -> Result<Vec<Item>> {
        let mut list = self
            .container(&format!("/playlists?playlistType=audio&sectionID={section}"))
            .await?
            .metadata;
        list.sort_by_key(|m| m.smart);
        Ok(self.to_items(list))
    }

    /// Playlists de la bibliothèque où figure un artiste ou un morceau cherché (voir `playlist_search`).
    pub async fn playlists_with(&self, section: &str, query: &str) -> Result<Vec<Item>> {
        if !filter_name_ok(section) {
            bail!("bibliothèque inconnue");
        }
        self.holding(self.playlists(section).await?, Wanted::Text(query)).await
    }

    /// Toutes les playlists audio où figure cet artiste.
    pub async fn artist_playlists(&self, name: &str) -> Result<Vec<Item>> {
        let mut list = self.container("/playlists?playlistType=audio").await?.metadata;
        list.sort_by_key(|m| m.smart);
        self.holding(self.to_items(list), Wanted::Artist(name)).await
    }

    async fn holding(&self, playlists: Vec<Item>, wanted: Wanted<'_>) -> Result<Vec<Item>> {
        let account = format!("{} {}", self.base, self.token);
        // Sans les fichiers ni les images : une playlist de milliers de titres pèserait sinon plusieurs mégaoctets.
        let load = |id: String| async move {
            let list = self
                .container(&format!("/playlists/{id}/items?includeFields=title,grandparentTitle,originalTitle&excludeElements=Media,Image,Genre,Mood,Guid"))
                .await?
                .metadata;
            let mut names = Names::default();
            for m in list {
                names.titles.push(m.title);
                names.artists.extend([m.grandparent_title, m.original_title].into_iter().flatten());
            }
            Ok(names)
        };
        Ok(crate::playlist_search::holding(&account, wanted, playlists, load).await)
    }

    // ---------- Collections : « Ajouter à la collection » ----------

    /// Collections de la bibliothèque d'un titre, parmi lesquelles le ranger.
    pub async fn collection_choices(&self, rating_key: &str) -> Result<Vec<Item>> {
        let m = self.raw_metadata(rating_key).await?;
        match m.library_section_id {
            Some(section) => self.collections(&section.to_string()).await,
            None => Ok(Vec::new()),
        }
    }

    /// Adresse d'un élément de la bibliothèque, au format attendu par les collections de Plex.
    async fn library_uri(&self, rating_key: &str) -> Result<String> {
        let v: serde_json::Value = self.get("/identity").send().await?.error_for_status()?.json().await?;
        let machine = v["MediaContainer"]["machineIdentifier"].as_str().unwrap_or_default();
        Ok(urlencoding::encode(&format!("server://{machine}/com.plexapp.plugins.library/library/metadata/{rating_key}")).into_owned())
    }

    pub async fn add_to_collection(&self, rating_key: &str, collection: &str) -> Result<()> {
        let uri = self.library_uri(rating_key).await?;
        self.request(reqwest::Method::PUT, &format!("/library/collections/{collection}/items?uri={uri}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Plusieurs titres d'un coup dans une collection (ceux qu'affiche la bibliothèque filtrée), par lots
    /// pour garder des adresses de taille raisonnable.
    pub async fn add_many_to_collection(&self, keys: &[String], collection: &str) -> Result<()> {
        let machine = self.machine_id().await?;
        for chunk in keys.chunks(COLLECTION_BATCH) {
            let uri = metadata_uri(&machine, chunk)?;
            self.request(reqwest::Method::PUT, &format!("/library/collections/{collection}/items?uri={uri}"))
                .send()
                .await?
                .error_for_status()?;
        }
        Ok(())
    }

    /// Nouvelle collection ordinaire dans une bibliothèque, avec ces titres. Rend son identifiant.
    pub async fn create_collection_with(&self, key: &str, kind: &str, title: &str, keys: &[String]) -> Result<String> {
        if !filter_name_ok(key) || keys.is_empty() {
            bail!("collection vide");
        }
        let machine = self.machine_id().await?;
        let (first, rest) = keys.split_at(keys.len().min(COLLECTION_BATCH));
        let uri = metadata_uri(&machine, first)?;
        let v: serde_json::Value = self
            .request(
                reqwest::Method::POST,
                &format!("/library/collections?type={}&smart=0&sectionId={key}&title={}&uri={uri}", plex_type(kind), urlencoding::encode(title)),
            )
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        let id = v["MediaContainer"]["Metadata"][0]["ratingKey"].as_str().unwrap_or_default().to_string();
        if !rest.is_empty() && !id.is_empty() {
            self.add_many_to_collection(rest, &id).await?;
        }
        Ok(id)
    }

    async fn machine_id(&self) -> Result<String> {
        let v: serde_json::Value = self.get("/identity").send().await?.error_for_status()?.json().await?;
        Ok(v["MediaContainer"]["machineIdentifier"].as_str().unwrap_or_default().to_string())
    }

    /// Nouvelle collection dans la bibliothèque du titre, qui en est le premier élément.
    pub async fn create_collection(&self, rating_key: &str, title: &str) -> Result<()> {
        let m = self.raw_metadata(rating_key).await?;
        let section = m.library_section_id.ok_or_else(|| anyhow!(crate::i18n::tr_with("plex.notFound", &[("id", rating_key)])))?;
        // Types Plex : 1 film, 2 série, 3 saison, 4 épisode.
        let kind = match m.kind.as_str() {
            "show" => 2,
            "season" => 3,
            "episode" => 4,
            _ => 1,
        };
        let uri = self.library_uri(rating_key).await?;
        self.request(
            reqwest::Method::POST,
            &format!("/library/collections?type={kind}&smart=0&sectionId={section}&title={}&uri={uri}", urlencoding::encode(title)),
        )
        .send()
        .await?
        .error_for_status()?;
        Ok(())
    }

    // ---------- Playlists : « Ajouter à une playlist » ----------

    /// Playlists de musique du compte où ranger des titres : chaque utilisateur a les siennes, ami partagé
    /// compris. Les playlists intelligentes, que Plex remplit selon leurs règles, sont écartées.
    pub async fn playlist_choices(&self) -> Result<Vec<Item>> {
        let list = self.container("/playlists?playlistType=audio").await?.metadata;
        Ok(self.to_items(list.into_iter().filter(|m| !m.smart).collect()))
    }

    /// Ajoute un titre, un album ou un artiste (tous ses titres) à une playlist.
    pub async fn add_to_playlist(&self, rating_key: &str, playlist: &str) -> Result<()> {
        if playlist.is_empty() || !playlist.chars().all(|c| c.is_ascii_digit()) {
            bail!(crate::i18n::tr_with("plex.notFound", &[("id", playlist)]));
        }
        let uri = self.library_uri(rating_key).await?;
        self.request(reqwest::Method::PUT, &format!("/playlists/{playlist}/items?uri={uri}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Retire un titre d'une playlist. `entry` : son entrée dans la playlist (`Item::playlist_item_id`), et non le
    /// titre lui-même, qui peut y être deux fois.
    pub async fn remove_from_playlist(&self, playlist: &str, entry: &str) -> Result<()> {
        for id in [playlist, entry] {
            if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
                bail!(crate::i18n::tr_with("plex.notFound", &[("id", id)]));
            }
        }
        self.request(reqwest::Method::DELETE, &format!("/playlists/{playlist}/items/{entry}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Change un titre de place dans une playlist. `after` : l'entrée qui le précédera (aucune : il passe en tête).
    /// `index`, sa nouvelle place, ne sert qu'à Jellyfin et Emby.
    pub async fn move_in_playlist(&self, playlist: &str, entry: &str, after: Option<&str>, _index: usize) -> Result<()> {
        for id in [playlist, entry].into_iter().chain(after) {
            if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
                bail!(crate::i18n::tr_with("plex.notFound", &[("id", id)]));
            }
        }
        let after = after.map(|a| format!("?after={a}")).unwrap_or_default();
        self.request(reqwest::Method::PUT, &format!("/playlists/{playlist}/items/{entry}/move{after}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn create_playlist(&self, rating_key: &str, title: &str) -> Result<()> {
        let uri = self.library_uri(rating_key).await?;
        self.request(
            reqwest::Method::POST,
            &format!("/playlists?type=audio&smart=0&title={}&uri={uri}", urlencoding::encode(title)),
        )
        .send()
        .await?
        .error_for_status()?;
        Ok(())
    }

    /// « Voir les informations » d'un titre : son fichier et son format.
    /// La route jusqu'au serveur, mesurée sans jeton.
    pub async fn playback_link(&self, _rating_key: &str) -> Result<crate::net::Link> {
        let url = format!("{}/identity", self.base);
        Ok(crate::net::link(&self.base, || with_plex_headers(self.http.get(&url), &self.client_id, None)).await)
    }

    /// Le son de plusieurs titres, en une demande. Un titre que le serveur ne rend pas est absent.
    pub async fn audio_formats(&self, keys: &[String]) -> Result<std::collections::HashMap<String, AudioFormat>> {
        let ids: Vec<&str> = keys.iter().map(String::as_str).filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit())).collect();
        if ids.is_empty() {
            return Ok(Default::default());
        }
        let v: serde_json::Value = self.get(&format!("/library/metadata/{}", ids.join(","))).send().await?.error_for_status()?.json().await?;
        let list = v["MediaContainer"]["Metadata"].as_array().map(Vec::as_slice).unwrap_or_default();
        Ok(list.iter().filter_map(|m| Some((m["ratingKey"].as_str()?.to_owned(), audio_format(m)))).collect())
    }

    pub async fn media_info(&self, rating_key: &str) -> Result<MediaInfo> {
        let v: serde_json::Value = self.get(&format!("/library/metadata/{rating_key}")).send().await?.error_for_status()?.json().await?;
        let m = &v["MediaContainer"]["Metadata"][0];
        let media = &m["Media"][0];
        let part = &media["Part"][0];
        let streams = part["Stream"].as_array().cloned().unwrap_or_default();
        let of = |kind: u64| streams.iter().filter(move |s| s["streamType"] == kind);
        let audio = of(2).find(|s| s["selected"] == true).or_else(|| of(2).next()).cloned().unwrap_or_default();
        let video = of(1).next().cloned().unwrap_or_default();
        let text = |v: &serde_json::Value| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let title = |s: &serde_json::Value| text(&s["extendedDisplayTitle"]).or_else(|| text(&s["displayTitle"]));
        let is_video = !video.is_null();
        Ok(MediaInfo {
            container: text(&media["container"]).or_else(|| text(&part["container"])),
            codec: text(&media["audioCodec"]).or_else(|| text(&audio["codec"])),
            bitrate_kbps: media["bitrate"].as_u64().or_else(|| audio["bitrate"].as_u64()),
            channels: media["audioChannels"].as_u64().or_else(|| audio["channels"].as_u64()),
            sampling_rate: audio["samplingRate"].as_u64(),
            bit_depth: audio["bitDepth"].as_u64(),
            size_bytes: part["size"].as_u64(),
            duration_ms: m["duration"].as_u64().or_else(|| media["duration"].as_u64()),
            file: text(&part["file"]),
            added_at: m["addedAt"].as_u64().map(|s| s * 1000),
            play_count: m["viewCount"].as_u64(),
            video: title(&video),
            frame_rate: text(&media["videoFrameRate"]),
            audio: if is_video { title(&audio) } else { None },
            subtitles: is_video.then(|| of(3).count() as u64),
        })
    }

    /// La fiche brute d'un titre. Au lancement d'une lecture, cinq parties la veulent en même temps (le fichier, les
    /// épisodes voisins, les repères, les aperçus, les pistes) : elles partagent la même demande au serveur. Rien
    /// n'est gardé ensuite : la demande suivante relit le serveur (état « vu », reprise).
    async fn raw_metadata(&self, rating_key: &str) -> Result<RawMetadata> {
        let id = format!("{}|{}|{rating_key}", self.base, self.token);
        let cell = RAW_IN_FLIGHT.lock().unwrap().entry(id.clone()).or_default().clone();
        let found = cell.get_or_init(|| async { self.fetch_raw_metadata(rating_key).await.map_err(|e| format!("{e:#}")) }).await.clone();
        {
            let mut map = RAW_IN_FLIGHT.lock().unwrap();
            if map.get(&id).is_some_and(|c| std::sync::Arc::ptr_eq(c, &cell)) {
                map.remove(&id);
            }
        }
        let mut found = found.map_err(|e| anyhow!(e))?;
        self.prefer_tracks(&mut found);
        Ok(found)
    }

    /// Clé sous laquelle le choix du son et des sous-titres est retenu : la série pour un épisode, sinon le titre.
    fn track_key(m: &RawMetadata) -> String {
        m.grandparent_rating_key.clone().filter(|_| m.kind == "episode").unwrap_or_else(|| m.rating_key.clone())
    }

    /// Déplace la marque « piste choisie » du serveur vers le son et les sous-titres que l'utilisateur préfère : la
    /// fiche, le lecteur et la conversion lisent tous cette marque.
    fn prefer_tracks(&self, m: &mut RawMetadata) {
        if self.tracks.is_empty() {
            return;
        }
        let key = Self::track_key(m);
        for part in m.media.iter_mut().flat_map(|x| x.part.iter_mut()) {
            let of = |kind: u8| -> Vec<crate::tracks::Stream> {
                part.stream
                    .iter()
                    .filter(|s| s.stream_type == kind)
                    .map(|s| crate::tracks::Stream { id: s.id, lang: s.language_code.as_deref().and_then(crate::tracks::lang), forced: s.forced, selected: s.selected })
                    .collect()
            };
            let choice = self.tracks.choose(&key, &of(2), &of(3));
            if let Some(audio) = choice.audio {
                part.stream.iter_mut().filter(|s| s.stream_type == 2).for_each(|s| s.selected = s.id == audio);
            }
            if let Some(subtitle) = choice.subtitle {
                part.stream.iter_mut().filter(|s| s.stream_type == 3).for_each(|s| s.selected = Some(s.id) == subtitle);
            }
        }
    }

    /// Pour retenir un choix : la clé du titre (voir `track_key`) et la langue de la piste `stream`.
    pub async fn track_ref(&self, rating_key: &str, stream: Option<u64>) -> Result<(String, Option<String>)> {
        let m = self.fetch_raw_metadata(rating_key).await?;
        let lang = stream
            .and_then(|id| m.media.iter().flat_map(|x| &x.part).flat_map(|p| &p.stream).find(|s| s.id == id))
            .and_then(|s| s.language_code.as_deref())
            .and_then(crate::tracks::lang);
        Ok((Self::track_key(&m), lang))
    }

    async fn fetch_raw_metadata(&self, rating_key: &str) -> Result<RawMetadata> {
        // Avec les repères (intro, générique) et les extras (bande-annonce).
        let found = match self.container(&format!("/library/metadata/{rating_key}?includeMarkers=1&includeExtras=1")).await {
            Ok(c) => c.metadata.into_iter().next(),
            // Le serveur n'a pas répondu (injoignable, délai dépassé) : c'est cette erreur qu'il faut montrer, et non
            // « introuvable » après un second essai parmi les playlists.
            Err(e) if e.downcast_ref::<reqwest::Error>().is_some_and(|e| e.status().is_none()) => return Err(e),
            Err(_) => None,
        };
        // Les playlists ne sont pas des éléments de bibliothèque.
        let found = match found {
            Some(m) => Some(m),
            None => self.container(&format!("/playlists/{rating_key}")).await?.metadata.into_iter().next(),
        };
        found.ok_or_else(|| anyhow!(crate::i18n::tr_with("plex.notFound", &[("id", rating_key)])))
    }

    /// Épisode précédent et suivant ; rien pour un film.
    pub async fn adjacent(&self, rating_key: &str) -> Result<Adjacent> {
        let m = self.raw_metadata(rating_key).await?;
        let Some(show) = m.grandparent_rating_key.filter(|_| m.kind == "episode") else {
            return Ok(Adjacent::default());
        };
        let all = self.container(&format!("/library/metadata/{show}/allLeaves")).await?.metadata;
        let Some(i) = all.iter().position(|e| e.rating_key == rating_key) else {
            return Ok(Adjacent::default());
        };
        Ok(Adjacent {
            prev: i.checked_sub(1).map(|j| all[j].rating_key.clone()),
            next: all.get(i + 1).map(|e| e.rating_key.clone()),
        })
    }

    /// Titres d'un artiste, d'un album, d'une playlist, ou le titre lui-même.
    async fn raw_tracks(&self, rating_key: &str) -> Result<Vec<RawMetadata>> {
        let m = self.raw_metadata(rating_key).await?;
        let path = match m.kind.as_str() {
            "track" => return Ok(vec![m]),
            "album" => format!("/library/metadata/{rating_key}/children"),
            "artist" => format!("/library/metadata/{rating_key}/allLeaves"),
            "playlist" => format!("/playlists/{rating_key}/items"),
            _ => return Err(anyhow!(crate::i18n::tr_with("plex.noMusic", &[("title", &m.title)]))),
        };
        let mut tracks: Vec<RawMetadata> = self.container(&path).await?.metadata.into_iter().filter(|t| t.kind == "track").collect();
        // Une playlist intelligente se remplit seule, d'après ses règles : aucun titre ne s'en retire.
        if m.smart {
            tracks.iter_mut().for_each(|t| t.playlist_item_id = None);
        }
        Ok(tracks)
    }

    pub async fn tracks(&self, rating_key: &str) -> Result<Vec<Item>> {
        Ok(self.to_items(self.raw_tracks(rating_key).await?))
    }

    /// File de lecture prête pour mpv : chaque titre avec l'adresse de son fichier.
    pub async fn queue(&self, rating_key: &str) -> Result<Vec<QueueTrack>> {
        Ok(self.queue_tracks(self.raw_tracks(rating_key).await?))
    }

    /// Des titres précis, demandés cent par cent. Ceux que le serveur n'a plus manquent.
    pub async fn tracks_of(&self, keys: &[String]) -> Result<Vec<QueueTrack>> {
        let ids: Vec<&str> = keys.iter().map(String::as_str).filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_digit())).collect();
        let paths: Vec<String> = ids.chunks(100).map(|some| format!("/library/metadata/{}", some.join(","))).collect();
        let lists = futures::future::try_join_all(paths.iter().map(|p| self.container(p))).await?;
        Ok(self.queue_tracks(lists.into_iter().flat_map(|c| c.metadata).filter(|t| t.kind == "track").collect()))
    }

    /// Radio d'un artiste, comme dans Plex : ses titres mêlés à ceux d'artistes proches, choisis par le serveur.
    /// Plex la livre par une file de lecture de dix titres à la fois : plusieurs files, sans les doublons, font
    /// une radio de quelques dizaines de titres.
    pub async fn radio(&self, rating_key: &str) -> Result<Vec<QueueTrack>> {
        let v: serde_json::Value = self.get(&format!("/library/metadata/{rating_key}?includeStations=1")).send().await?.error_for_status()?.json().await?;
        let station = v["MediaContainer"]["Metadata"][0]["Stations"]["Metadata"][0]["key"]
            .as_str()
            .map(str::to_owned)
            .ok_or_else(|| anyhow!(crate::i18n::tr("plex.noRadio")))?;
        let id: serde_json::Value = self.get("/identity").send().await?.error_for_status()?.json().await?;
        let machine = id["MediaContainer"]["machineIdentifier"].as_str().unwrap_or_default().to_owned();
        let uri = format!("server://{machine}/com.plexapp.plugins.library{station}");
        let path = format!("/playQueues?type=audio&shuffle=0&repeat=0&includeChapters=0&uri={}", urlencoding::encode(&uri));
        let batches = futures::future::join_all((0..6).map(|_| async {
            let env: Envelope = self.request(reqwest::Method::POST, &path).send().await?.error_for_status()?.json().await?;
            anyhow::Ok(env.media_container.metadata)
        }))
        .await;
        let mut seen = std::collections::HashSet::new();
        let raw: Vec<RawMetadata> = batches.into_iter().filter_map(Result::ok).flatten().filter(|t| seen.insert(t.rating_key.clone())).collect();
        if raw.is_empty() {
            return Err(anyhow!(crate::i18n::tr("plex.noRadio")));
        }
        Ok(self.queue_tracks(raw))
    }

    fn queue_tracks(&self, raw: Vec<RawMetadata>) -> Vec<QueueTrack> {
        raw.into_iter()
            .filter_map(|t| {
                let part = t.media.first().and_then(|x| x.part.first())?;
                let url = self.file_url(&part.key);
                let cover = t.parent_thumb.as_ref().or(t.grandparent_thumb.as_ref()).or(t.thumb.as_ref());
                Some(QueueTrack {
                    url,
                    cover: cover.map(|p| self.image(p, 600, 600)),
                    artist: t.original_title.or(t.grandparent_title),
                    artist_key: t.grandparent_rating_key,
                    album: t.parent_title,
                    album_key: t.parent_rating_key,
                    duration_ms: t.duration.unwrap_or(0),
                    rating_key: t.rating_key,
                    title: t.title,
                })
            })
            .collect()
    }

    pub async fn metadata(&self, rating_key: &str) -> Result<ItemDetail> {
        let mut m = self.raw_metadata(rating_key).await?;
        let video_of = |media: &RawMedia| {
            media.video_resolution.as_ref().map(|res| {
                let res = if res.chars().all(|c| c.is_ascii_digit()) { format!("{res}p") } else { res.to_uppercase() };
                match media.video_codec.as_ref() {
                    Some(codec) => format!("{res} ({})", codec.to_uppercase()),
                    None => res,
                }
            })
        };
        let tracks = |media: &RawMedia, kind: u8| -> Vec<Track> {
            let streams: &[RawStream] = media.part.first().map_or(&[], |p| &p.stream);
            streams
                .iter()
                .filter(|s| s.stream_type == kind)
                .map(|s| Track {
                    id: s.id,
                    label: s
                        .extended_display_title
                        .clone()
                        .or_else(|| s.display_title.clone())
                        .unwrap_or_else(|| crate::i18n::tr_with("plex.track", &[("id", &s.id.to_string())])),
                    selected: s.selected,
                })
                .collect()
        };
        let versions: Vec<Version> = m
            .media
            .iter()
            .map(|media| {
                let video = video_of(media);
                let label = [video.clone(), media.bitrate.map(bitrate_label)].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                Version { label, video, audio_tracks: tracks(media, 2), subtitle_tracks: tracks(media, 3) }
            })
            .collect();
        let video = m.media.first().and_then(video_of);
        let audio_tracks = m.media.first().map(|x| tracks(x, 2)).unwrap_or_default();
        let subtitle_tracks = m.media.first().map(|x| tracks(x, 3)).unwrap_or_default();
        let cast = std::mem::take(&mut m.role)
            .into_iter()
            .take(30)
            .map(|r| self.cast_member(r))
            .collect();
        let original_title = m.original_title.take().filter(|o| !o.trim().is_empty() && *o != m.title);
        let (backdrop_hd, backdrop_1080) = self.hero_backdrops(m.art.as_deref());
        let site_ratings = site_ratings(&m.site_ratings);
        let imdb_id = imdb_of(&m.guids);
        let mut detail = ItemDetail {
            site_ratings,
            imdb_id,
            tagline: m.tagline.take(),
            original_title,
            backdrop_hd,
            backdrop_1080,
            studio: m.studio.take(),
            release_date: m.originally_available_at.take(),
            directors: std::mem::take(&mut m.director).into_iter().map(|t| t.tag).collect(),
            writers: std::mem::take(&mut m.writer).into_iter().map(|t| t.tag).collect(),
            cast,
            video,
            audio_tracks,
            subtitle_tracks,
            versions,
            item: self.to_item(m),
        };
        // Album sans pochette : celle d'un de ses morceaux (voir `fill_album_posters`).
        self.fill_album_posters(std::slice::from_mut(&mut detail.item)).await;
        Ok(detail)
    }

    /// Collections d'une bibliothèque (« 28 … plus tard », « Batman »…), par titre.
    pub async fn collections(&self, key: &str) -> Result<Vec<Item>> {
        let mut found = Vec::new();
        loop {
            let start = found.len();
            let c = self
                .container(&format!("/library/sections/{key}/collections?sort=titleSort&X-Plex-Container-Start={start}&X-Plex-Container-Size={MAX_PAGE}"))
                .await?;
            let last = c.metadata.is_empty();
            found.extend(c.metadata);
            if last || found.len() >= c.total_size.unwrap_or(0) as usize {
                break;
            }
        }
        Ok(self.to_items(found))
    }

    /// Films d'une collection, du plus ancien au plus récent (l'ordre d'une saga).
    pub async fn collection_items(&self, rating_key: &str) -> Result<Vec<Item>> {
        // Dans l'ordre choisi pour la collection dans Plex : date de sortie, alphabétique ou personnalisé
        // (« Ordre » de sa page, voir plex_admin) ; une collection intelligente suit le tri de ses filtres.
        let c = self.container(&format!("/library/collections/{rating_key}/children")).await?;
        Ok(self.to_items(c.metadata))
    }

    /// « Plus de ce genre » : les titres que Plex associe à un film ou une série (films / séries associés).
    pub async fn related(&self, rating_key: &str) -> Result<Vec<Item>> {
        let c = self.container(&format!("/library/metadata/{rating_key}/related?count=24")).await?;
        let mut seen = std::collections::HashSet::new();
        let items: Vec<RawMetadata> = c
            .hub
            .into_iter()
            .flat_map(|h| h.metadata)
            .filter(|m| matches!(m.kind.as_str(), "movie" | "show") && m.rating_key != rating_key && seen.insert(m.rating_key.clone()))
            .take(30)
            .collect();
        Ok(self.to_items(items))
    }

    pub async fn children(&self, rating_key: &str) -> Result<Vec<Item>> {
        let c = self.container(&format!("/library/metadata/{rating_key}/children")).await?;
        let mut items = self.to_items(c.metadata);
        // Les « enfants » d'un artiste n'ont ni ses singles, ni ses EP, ni ses lives, que Plex range à part : celui qui
        // n'a que des singles paraîtrait vide.
        if items.first().is_none_or(|i| i.kind == "album") {
            if let Some(section) = self.raw_metadata(rating_key).await.ok().filter(|m| m.kind == "artist").and_then(|m| m.library_section_id) {
                items = self.artist_albums(rating_key, section, items).await;
            }
        }
        self.fill_album_posters(&mut items).await;
        Ok(items)
    }

    /// Tous les albums d'un artiste, du plus récent au plus ancien ; `known` : ceux déjà obtenus, gardés si la
    /// recherche échoue ou en oublie.
    async fn artist_albums(&self, artist: &str, section: u64, known: Vec<Item>) -> Vec<Item> {
        let all_path = format!("/library/sections/{section}/all?type=9&artist.id={artist}&sort=originallyAvailableAt:desc&X-Plex-Container-Start=0&X-Plex-Container-Size=500");
        let hubs_path = format!("/library/metadata/{artist}/related?count=200");
        let (all, hubs) = tokio::join!(self.container(&all_path), self.container(&hubs_path));
        let hubs = hubs.map(|c| c.hub).unwrap_or_default();
        // Les rangées de Plex disent la nature des albums dont la liste n'a pas les étiquettes.
        let mut kinds = std::collections::HashMap::new();
        for h in &hubs {
            if let Some(kind) = release_kind(std::iter::once(h.hub_identifier.as_str())) {
                kinds.extend(h.metadata.iter().filter(|m| m.kind == "album").map(|m| (m.rating_key.clone(), kind)));
            }
        }
        let mut seen = std::collections::HashSet::new();
        let found = all.map(|c| self.to_items(c.metadata)).unwrap_or_default();
        let mut items: Vec<Item> = found.into_iter().chain(known).filter(|i| i.kind == "album" && seen.insert(i.rating_key.clone())).collect();
        for i in &mut items {
            i.release = i.release.or_else(|| kinds.get(&i.rating_key).copied());
        }
        items
    }

    /// Titres populaires et artistes proches. Ce que le serveur ne donne pas reste vide : la page s'en passe.
    pub async fn artist_extras(&self, rating_key: &str) -> Result<ArtistExtras> {
        let m = self.raw_metadata(rating_key).await?;
        let Some(section) = m.library_section_id.filter(|_| m.kind == "artist") else { return Ok(ArtistExtras::default()) };
        let popular = async {
            let all = format!("/library/sections/{section}/all?type=10&artist.id={rating_key}&X-Plex-Container-Start=0&X-Plex-Container-Size={}", POPULAR * 2);
            // Comme Plex : un même titre une seule fois, sans les versions des lives et des compilations.
            let ranked = self.container(&format!("{all}&group=title&album.subformat!=Compilation,Live&sort=ratingCount:desc")).await;
            let ranked: Vec<RawMetadata> = ranked.map(|c| c.metadata).unwrap_or_default().into_iter().filter(|t| t.rating_count.unwrap_or(0) > 0).collect();
            if !ranked.is_empty() {
                return (ranked, true);
            }
            // Popularité inconnue (bibliothèque sans l'agent de Plex) : ses titres, les plus écoutés du compte d'abord.
            let mine = self.container(&format!("{all}&sort=viewCount:desc")).await;
            (mine.map(|c| c.metadata).unwrap_or_default(), false)
        };
        let related_path = format!("/library/metadata/{rating_key}/related?count=24");
        let nearest_path = format!("/library/metadata/{rating_key}/nearest?limit=24&maxDistance=0.25");
        let ((popular, ranked), related, nearest) = tokio::join!(popular, self.container(&related_path), self.container(&nearest_path));
        let mut titles = std::collections::HashSet::new();
        let popular = popular.into_iter().filter(|t| t.kind == "track" && titles.insert(t.title.to_lowercase())).take(POPULAR).collect();
        let mut seen = std::collections::HashSet::from([rating_key.to_owned()]);
        let mut artists = |list: Vec<RawMetadata>| -> Vec<Item> {
            self.to_items(list.into_iter().filter(|a| a.kind == "artist" && seen.insert(a.rating_key.clone())).collect())
        };
        let (sonic, others): (Vec<RawHub>, Vec<RawHub>) = related.map(|c| c.hub).unwrap_or_default().into_iter().partition(|h| h.hub_identifier.to_lowercase().contains("sonic"));
        let similar = artists(others.into_iter().flat_map(|h| h.metadata).collect());
        let nearby = artists(sonic.into_iter().flat_map(|h| h.metadata).chain(nearest.map(|c| c.metadata).unwrap_or_default()).collect());
        Ok(ArtistExtras { popular: self.to_items(popular), ranked, similar, nearby })
    }

    pub async fn search(&self, query: &str) -> Result<Vec<Item>> {
        let c = self
            .container(&format!("/hubs/search?query={}&limit=20", urlencoding::encode(query)))
            .await?;
        let found = c
            .hub
            .into_iter()
            .flat_map(|h| h.metadata)
            .filter(|m| matches!(m.kind.as_str(), "movie" | "show" | "season" | "episode") || is_music(&m.kind))
            .collect();
        let mut items = self.to_items(found);
        self.fill_album_posters(&mut items).await;
        Ok(items)
    }

    /// Recherche dans une seule bibliothèque : films, séries, ou artistes, albums et morceaux selon sa nature (`kind`).
    ///
    /// La recherche générale de Plex trouve aussi les titres mal orthographiés, mais couvre tout le serveur et rend
    /// peu de titres : on n'en garde que ceux de la bibliothèque, puis on ajoute ceux dont le titre contient le texte,
    /// demandés à la bibliothèque elle-même.
    pub async fn search_section(&self, key: &str, kind: &str, query: &str) -> Result<Vec<Item>> {
        if !filter_name_ok(key) {
            bail!("bibliothèque inconnue");
        }
        let q = urlencoding::encode(query);
        let types = section_kinds(kind);
        let mut paths = vec![format!("/hubs/search?query={q}&sectionId={key}&limit=50")];
        paths.extend(types.iter().map(|(_, n)| format!("/library/sections/{key}/all?type={n}&title={q}&X-Plex-Container-Start=0&X-Plex-Container-Size=50")));
        let mut answers = join_all(paths.into_iter().map(|p| self.container_owned(p))).await.into_iter();
        let general = answers.next().expect("la recherche générale est toujours demandée");
        let own: Vec<Result<MediaContainer>> = answers.collect();
        if general.is_err() && own.iter().all(Result::is_err) {
            return Err(general.err().expect("vérifié juste avant"));
        }
        let mut seen = std::collections::HashSet::new();
        let found = general
            .into_iter()
            .flat_map(|c| c.hub)
            .flat_map(|h| h.metadata)
            .filter(|m| m.library_section_id.is_some_and(|s| s.to_string() == key))
            .chain(own.into_iter().flatten().flat_map(|c| c.metadata))
            .filter(|m| types.iter().any(|(k, _)| *k == m.kind) && seen.insert(m.rating_key.clone()))
            .collect();
        let mut items = self.to_items(found);
        self.fill_album_posters(&mut items).await;
        Ok(items)
    }

    /// Flux HLS du transcodeur Plex, lisible par le lecteur vidéo du système (Android, iOS).
    /// Les pistes choisies sont enregistrées sur le fichier avant de lancer la conversion ;
    /// les sous-titres sont incrustés dans l'image.
    pub async fn web_stream(
        &self,
        rating_key: &str,
        media: Option<usize>,
        audio: Option<u64>,
        subtitle: Option<u64>,
        max_kbps: Option<u32>,
        session: &str,
        copy_video: bool,
    ) -> Result<WebStream> {
        let m = self.raw_metadata(rating_key).await?;
        let media_index = media.filter(|&i| i < m.media.len()).unwrap_or(0);
        let part = m
            .media
            .get(media_index)
            .and_then(|x| x.part.first())
            .ok_or_else(|| anyhow!(crate::i18n::tr_with("plex.noPlayableFile", &[("title", &m.title)])))?;
        // Rien de demandé : sans préférence, le serveur convertit les pistes qu'il a choisies ; avec, celles que
        // l'utilisateur préfère (marquées par `prefer_tracks`), qu'il faut lui indiquer.
        let (audio, subtitle) = if self.tracks.is_empty() {
            (audio, subtitle)
        } else {
            let marked = |kind: u8| part.stream.iter().find(|s| s.stream_type == kind && s.selected).map(|s| s.id);
            (audio.or_else(|| marked(2)), subtitle.or_else(|| Some(marked(3).unwrap_or(0))))
        };
        if audio.is_some() || subtitle.is_some() {
            let mut q = String::from("allParts=1");
            if let Some(a) = audio {
                q.push_str(&format!("&audioStreamID={a}"));
            }
            if let Some(s) = subtitle {
                q.push_str(&format!("&subtitleStreamID={s}"));
            }
            with_plex_headers(
                self.http.put(format!("{}/library/parts/{}?{q}", self.base, part.id)),
                &self.client_id,
                Some(&self.token),
            )
            .send()
            .await?;
        }
        let (title, subtitle_line) = match (m.kind.as_str(), &m.grandparent_title) {
            ("episode", Some(show)) => (
                show.clone(),
                Some(episode_line(m.parent_index.unwrap_or(0), m.index.unwrap_or(0), &m.title)),
            ),
            _ => (m.title.clone(), m.year.map(|y| y.to_string())),
        };
        // Sous-titres incrustés : à la taille choisie, et calés sur les voix si le serveur sait le faire pour cette piste.
        let size = self.tracks.sub_size.unwrap_or(100);
        let burned = subtitle.or_else(|| part.stream.iter().find(|s| s.stream_type == 3 && s.selected).map(|s| s.id));
        let sync = self.tracks.sub_sync && part.stream.iter().any(|s| Some(s.id) == burned && s.syncable());
        let adjust = if sync { "&autoAdjustSubtitle=1" } else { "" };
        let path = urlencoding::encode(&format!("/library/metadata/{rating_key}")).into_owned();
        // Profil « navigateur » : le serveur produit du H.264 / AAC en HLS, lisible partout, au débit
        // choisi dans le lecteur (par défaut 12 Mb/s en 1080p, pour ménager le serveur et le réseau).
        let kbps = max_kbps.unwrap_or(DEFAULT_KBPS);
        let (width, height) = resolution_for(kbps);
        // Son seulement (lecteur Android, qualité d'origine) : la vidéo est copiée telle quelle, seul le son
        // est converti. Le profil « Generic », sans plateforme et complété de la cible ci-dessous (HEVC avant H.264 :
        // dans l'autre ordre, Plex reconvertit le HEVC), accepte les deux en HLS ;
        // pas de limite de débit ni de taille, et les sous-titres ne sont incrustés que si on en a choisi.
        if copy_video {
            let extra = urlencoding::encode(
                "add-transcode-target(type=videoProfile&context=streaming&protocol=hls&container=mpegts&videoCodec=hevc,h264&audioCodec=ac3,aac)",
            );
            let subtitles = if subtitle.is_some_and(|s| s > 0) { "burn" } else { "none" };
            let url = format!(
                "{base}/video/:/transcode/universal/start.m3u8?path={path}&mediaIndex={media_index}&partIndex=0&protocol=hls\
                 &fastSeek=1&directPlay=0&directStream=1&directStreamAudio=0&videoQuality=100&maxVideoBitrate=200000\
                 &videoResolution=3840x2160&subtitles={subtitles}&subtitleSize={size}{adjust}&audioBoost=100&location=lan\
                 &session={session}&X-Plex-Session-Identifier={session}&X-Plex-Client-Identifier={cid}\
                 &X-Plex-Product=Maku&X-Plex-Client-Profile-Name=Generic\
                 &X-Plex-Client-Profile-Extra={extra}&X-Plex-Device=Maku&X-Plex-Device-Name={name}&X-Plex-Token={token}",
                base = self.base,
                name = urlencoding::encode(&crate::device::current().name()),
                cid = urlencoding::encode(&self.client_id),
                token = self.token,
            );
            return Ok(WebStream {
                session: session.to_owned(),
                url,
                title,
                subtitle: subtitle_line,
                offset_ms: m.view_offset.unwrap_or(0),
                duration_ms: m.duration.unwrap_or(0),
            });
        }
        let url = format!(
            "{base}/video/:/transcode/universal/start.m3u8?path={path}&mediaIndex={media_index}&partIndex=0&protocol=hls\
             &fastSeek=1&directPlay=0&directStream=1&directStreamAudio=1&videoQuality=100&maxVideoBitrate={kbps}\
             &videoResolution={width}x{height}&subtitles=burn&subtitleSize={size}{adjust}&audioBoost=100&location=lan\
             &session={session}&X-Plex-Session-Identifier={session}&X-Plex-Client-Identifier={cid}\
             &X-Plex-Product=Maku&X-Plex-Platform=Chrome&X-Plex-Device=Maku&X-Plex-Device-Name={name}&X-Plex-Token={token}",
            base = self.base,
            name = urlencoding::encode(&crate::device::current().name()),
            cid = urlencoding::encode(&self.client_id),
            token = self.token,
        );
        Ok(WebStream {
            session: session.to_owned(),
            url,
            title,
            subtitle: subtitle_line,
            offset_ms: m.view_offset.unwrap_or(0),
            duration_ms: m.duration.unwrap_or(0),
        })
    }

    /// Arrête une conversion lancée par `web_stream`.
    pub async fn stop_transcode(&self, session: &str) -> Result<()> {
        self.get(&format!("/video/:/transcode/universal/stop?session={}", urlencoding::encode(session)))
            .send()
            .await?;
        Ok(())
    }

    /// Prépare la lecture. `audio` / `subtitle` sont des identifiants de piste Plex ;
    /// `None` reprend les choix enregistrés dans Plex, `Some(0)` désactive les sous-titres.
    /// Repères (intro, générique) détectés par le serveur. Plex les renvoie à tous les comptes :
    /// seules ses propres applications réservent le bouton « Passer » au Plex Pass.
    pub async fn markers(&self, rating_key: &str) -> Result<Vec<Marker>> {
        let m = self.raw_metadata(rating_key).await?;
        Ok(m.marker
            .iter()
            .filter(|k| k.end_time_offset > k.start_time_offset)
            .map(|k| Marker { kind: k.kind.clone(), start_ms: k.start_time_offset, end_ms: k.end_time_offset })
            .collect())
    }

    /// Miniatures d'aperçu du fichier, si le serveur les a générées (réglage « Générer les miniatures
    /// d'aperçu vidéo ») : une image JPEG par instant, toutes les 2 s.
    pub async fn previews(&self, rating_key: &str, media: Option<usize>) -> Result<Option<Previews>> {
        let m = self.raw_metadata(rating_key).await?;
        let part = m.media.get(media.unwrap_or(0)).or_else(|| m.media.first()).and_then(|x| x.part.first());
        Ok(part.filter(|p| p.indexes.as_deref() == Some("sd")).map(|p| Previews {
            kind: "frame",
            url: self.file_url(&format!("/library/parts/{}/indexes/sd/{{ms}}", p.id)),
            interval_ms: 2000,
            width: 320,
            height: 180,
            columns: 1,
            rows: 1,
            count: 0,
        }))
    }

    /// Bande-annonce du serveur (extra), et l'identifiant TMDB pour en chercher une en ligne sinon.
    pub async fn trailer(&self, rating_key: &str) -> Result<TrailerSource> {
        let m = self.raw_metadata(rating_key).await?;
        let local = m
            .extras
            .as_ref()
            .map(|e| e.metadata.iter().filter(|x| x.subtype == "trailer").map(|x| (x.rating_key.clone(), x.title.clone())).collect())
            .unwrap_or_default();
        let tmdb_id = m.guids.iter().find_map(|g| g.id.strip_prefix("tmdb://").map(str::to_owned));
        let tmdb_kind = Some(if m.kind == "show" { "tv" } else { "movie" });
        Ok(TrailerSource { local, youtube: None, tmdb_kind, tmdb_id })
    }

    /// `media` : la version à lire (voir `ItemDetail::versions`), la première par défaut.
    pub async fn play_info(&self, rating_key: &str, media: Option<usize>, audio: Option<u64>, subtitle: Option<u64>) -> Result<PlayInfo> {
        let m = self.raw_metadata(rating_key).await?;
        let part = m
            .media
            .get(media.unwrap_or(0))
            .or_else(|| m.media.first())
            .and_then(|x| x.part.first())
            .ok_or_else(|| anyhow!(crate::i18n::tr_with("plex.noPlayableFile", &[("title", &m.title)])))?;
        let (title, subtitle_line) = match (m.kind.as_str(), &m.grandparent_title) {
            ("episode", Some(show)) => (
                show.clone(),
                Some(episode_line(m.parent_index.unwrap_or(0), m.index.unwrap_or(0), &m.title)),
            ),
            _ => (m.title.clone(), m.year.map(|y| y.to_string())),
        };

        // mpv numérote les pistes de chaque type à partir de 1, dans l'ordre du fichier ;
        // les sous-titres externes ajoutés par --sub-file viennent après les intégrés.
        let audio_streams: Vec<&RawStream> = part.stream.iter().filter(|s| s.stream_type == 2).collect();
        let aid = match audio {
            Some(id) => audio_streams.iter().position(|s| s.id == id),
            None => audio_streams.iter().position(|s| s.selected),
        }
        .map(|i| i + 1);

        let subs: Vec<&RawStream> = part.stream.iter().filter(|s| s.stream_type == 3).collect();
        let embedded: Vec<&&RawStream> = subs.iter().filter(|s| s.key.is_none()).collect();
        let external: Vec<&&RawStream> = subs.iter().filter(|s| s.key.is_some()).collect();
        let wanted = match subtitle {
            Some(0) => None,
            Some(id) => Some(id),
            None => subs.iter().find(|s| s.selected).map(|s| s.id),
        };
        let sid = match wanted {
            None => "no".to_string(),
            Some(id) => embedded
                .iter()
                .position(|s| s.id == id)
                .map(|i| i + 1)
                .or_else(|| external.iter().position(|s| s.id == id).map(|i| embedded.len() + i + 1))
                .map_or_else(|| "auto".to_string(), |n| n.to_string()),
        };
        // Synchronisation automatique : le sous-titre affiché est demandé calé. Si le serveur ne le donne pas, tel quel :
        // la vidéo garde ses sous-titres.
        let mut synced = None;
        if self.tracks.sub_sync {
            if let Some((s, key)) = external.iter().find(|s| Some(s.id) == wanted && s.syncable()).and_then(|s| Some((s, s.key.as_ref()?))) {
                if self.fetch_synced(key, std::time::Duration::from_secs(10)).await.is_ok() {
                    synced = Some(s.id);
                }
            }
        }
        let url_of = |s: &RawStream, key: &str| if synced == Some(s.id) { self.synced_url(key) } else { self.file_url(key) };
        let sub_files = external.iter().filter_map(|s| Some(url_of(s, s.key.as_ref()?))).collect();
        let sub_tracks = external
            .iter()
            .filter_map(|s| {
                Some(SubFile {
                    url: url_of(s, s.key.as_ref()?),
                    codec: s.codec.clone().unwrap_or_else(|| "srt".into()),
                    language: s.language_code.clone(),
                    title: s.display_title.clone(),
                })
            })
            .collect();

        Ok(PlayInfo {
            url: self.file_url(&part.key),
            title,
            subtitle: subtitle_line,
            offset_ms: m.view_offset.unwrap_or(0),
            duration_ms: m.duration.unwrap_or(0),
            aid,
            sid,
            sub_files,
            sub_tracks,
        })
    }

    /// Informe le serveur de la progression (alimente « Reprendre » et « À suivre »).
    /// `session` relie la lecture à sa conversion (`web_stream`) : sans lui, Plex (et Tautulli, Tracearr)
    /// la croit lue en direct, dans la qualité du fichier d'origine.
    ///
    /// Rend le message de l'administrateur s'il a arrêté cette lecture (tableau de bord de Plex, règle de Tracearr…) :
    /// Plex le joint à sa réponse, et refuse ensuite le fichier.
    pub async fn timeline(&self, rating_key: &str, state: &str, time_ms: u64, duration_ms: u64, session: &str) -> Result<Option<String>> {
        let answer = self.get(&format!(
            "/:/timeline?ratingKey={rating_key}&key=%2Flibrary%2Fmetadata%2F{rating_key}&state={state}&time={time_ms}&duration={duration_ms}&identifier=com.plexapp.plugins.library"
        ))
        .header("X-Plex-Session-Identifier", session)
        .send()
        .await?
        .error_for_status()?;
        // Une réponse vide ou illisible n'est pas un arrêt.
        Ok(answer.json::<serde_json::Value>().await.ok().and_then(|v| termination(&v)))
    }

    /// Note de l'utilisateur (0 à 10), ou `None` pour la retirer.
    pub async fn rate(&self, rating_key: &str, rating: Option<f32>) -> Result<()> {
        let value = rating.map_or("-1".to_string(), |r| r.clamp(0.0, 10.0).to_string());
        self.request(
            reqwest::Method::PUT,
            &format!("/:/rate?key={rating_key}&identifier=com.plexapp.plugins.library&rating={value}"),
        )
        .send()
        .await?
        .error_for_status()?;
        Ok(())
    }

    /// Retire un titre de « Continuer à regarder » sans toucher à sa progression ailleurs.
    pub async fn remove_from_continue(&self, rating_key: &str) -> Result<()> {
        self.request(reqwest::Method::PUT, &format!("/actions/removeFromContinueWatching?ratingKey={rating_key}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Marque l'élément (ou toute une série / saison) comme vu ou non vu.
    pub async fn set_watched(&self, rating_key: &str, watched: bool) -> Result<()> {
        let action = if watched { "scrobble" } else { "unscrobble" };
        self.get(&format!("/:/{action}?identifier=com.plexapp.plugins.library&key={rating_key}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }
}

/// Résultats d'une recherche de sous-titres Plex (`MediaContainer.Stream`) : le nom de la version (`title`, à défaut
/// `displayTitle`), le format, le fournisseur et le nombre de téléchargements (`score`). Un résultat sans `key` ne peut
/// pas être ajouté : il est écarté.
fn plex_subtitles(v: &serde_json::Value, language: &str) -> Vec<crate::subtitles::RemoteSubtitle> {
    let text = |s: &serde_json::Value, k: &str| s[k].as_str().map(str::trim).filter(|t| !t.is_empty()).map(str::to_owned);
    let count = |s: &serde_json::Value| s.as_u64().or_else(|| s.as_f64().map(|f| f.max(0.0) as u64)).or_else(|| s.as_str()?.parse().ok());
    v["MediaContainer"]["Stream"]
        .as_array()
        .map(|list| {
            list.iter()
                .filter_map(|s| {
                    Some(crate::subtitles::RemoteSubtitle {
                        id: text(s, "key")?,
                        name: text(s, "title").or_else(|| text(s, "displayTitle")).unwrap_or_default(),
                        language: language.to_owned(),
                        format: text(s, "codec").or_else(|| text(s, "format")),
                        provider: text(s, "providerTitle"),
                        downloads: count(&s["score"]),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Collections et lettres d'une grande bibliothèque : par pages de 1 000 au plus, jusqu'à la dernière.
    #[tokio::test]
    async fn grandes_listes_lues_par_pages() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        const TOTAL: usize = 2300;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<(usize, usize)>::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let head = String::from_utf8_lossy(&buf[..n]).into_owned();
                let line = head.lines().next().unwrap_or_default();
                let read = |name: &str| line.split_once(name).and_then(|(_, v)| v.split(['&', ' ']).next()?.parse::<usize>().ok()).unwrap_or(0);
                let (start, size) = (read("Container-Start="), read("Container-Size="));
                log.lock().unwrap().push((start, size));
                let items: Vec<_> = (start..(start + size).min(TOTAL))
                    .map(|i| serde_json::json!({ "ratingKey": i.to_string(), "type": "collection", "title": if i < 1500 { "Aube" } else { "Brume" } }))
                    .collect();
                let body = serde_json::json!({ "MediaContainer": { "totalSize": TOTAL, "Metadata": items } }).to_string();
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let pages = [(0, 1000), (1000, 1000), (2000, 1000)];
        let found = server.collections("1").await.unwrap();
        assert_eq!((found.len(), found[2299].rating_key.as_str()), (TOTAL, "2299"));
        assert_eq!(std::mem::take(&mut *seen.lock().unwrap()), pages);
        let letters = server.title_letters("1", "").await.unwrap();
        assert_eq!(letters.iter().map(|l| (l.letter.as_str(), l.size)).collect::<Vec<_>>(), [("A", 1500), ("B", 800)]);
        assert_eq!(*seen.lock().unwrap(), pages);
    }

    #[test]
    fn arret_demande_par_l_administrateur() {
        let read = |c: serde_json::Value| termination(&serde_json::json!({ "MediaContainer": c }));
        assert_eq!(read(serde_json::json!({ "size": 0 })), None);
        assert_eq!(read(serde_json::json!({ "terminationCode": 2006, "terminationText": " En pause depuis trop longtemps. " })).as_deref(), Some("En pause depuis trop longtemps."));
        assert_eq!(read(serde_json::json!({ "terminationCode": 2006 })).as_deref(), Some(""));
        assert_eq!(read(serde_json::json!({ "terminationText": "Maintenance" })).as_deref(), Some("Maintenance"));
        assert_eq!(termination(&serde_json::Value::Null), None);
    }

    /// Faux serveur Plex : répond à `/identity` avec l'identifiant `id`, et garde ce qu'il a reçu.
    async fn fake_identity(id: &'static str) -> (u16, std::sync::Arc<std::sync::Mutex<String>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = std::sync::Arc::new(std::sync::Mutex::new(String::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                log.lock().unwrap().push_str(&String::from_utf8_lossy(&buf[..n]));
                let body = format!(r#"{{"MediaContainer":{{"machineIdentifier":"{id}"}}}}"#);
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (port, seen)
    }

    /// Retirer un titre d'une playlist : par son entrée (le même titre y est deux fois), jamais d'une playlist
    /// intelligente, et sans rien envoyer pour un identifiant qui n'en est pas un (il finirait dans l'adresse).
    #[tokio::test]
    async fn titre_retire_d_une_playlist() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let list = r#"{"ratingKey":"5","type":"track","title":"A","playlistItemID":71},{"ratingKey":"5","type":"track","title":"A","playlistItemID":72}"#;
                let items = match line.split('?').next().unwrap_or_default() {
                    "GET /library/metadata/9" => r#"{"ratingKey":"9","type":"playlist","title":"La mienne","smart":false}"#,
                    "GET /library/metadata/10" => r#"{"ratingKey":"10","type":"playlist","title":"Toute seule","smart":true}"#,
                    "GET /playlists/9/items" | "GET /playlists/10/items" => list,
                    _ => "",
                };
                log.lock().unwrap().push(line);
                let body = format!(r#"{{"MediaContainer":{{"Metadata":[{items}]}}}}"#);
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let entries = |list: Vec<Item>| list.into_iter().map(|t| t.playlist_item_id).collect::<Vec<_>>();
        assert_eq!(entries(server.tracks("9").await.unwrap()), [Some("71".to_string()), Some("72".to_string())]);
        assert_eq!(entries(server.tracks("10").await.unwrap()), [None, None]);

        seen.lock().unwrap().clear();
        server.remove_from_playlist("9", "72").await.unwrap();
        assert_eq!(*seen.lock().unwrap(), ["DELETE /playlists/9/items/72"]);
        for (playlist, entry) in [("9", ""), ("9", "72/../71"), ("", "72"), ("9?x", "72")] {
            assert!(server.remove_from_playlist(playlist, entry).await.is_err());
        }
        assert_eq!(seen.lock().unwrap().len(), 1);

        // Changer l'ordre : après l'entrée indiquée, ou en tête.
        seen.lock().unwrap().clear();
        server.move_in_playlist("9", "71", Some("72"), 1).await.unwrap();
        server.move_in_playlist("9", "72", None, 0).await.unwrap();
        assert_eq!(*seen.lock().unwrap(), ["PUT /playlists/9/items/71/move?after=72", "PUT /playlists/9/items/72/move"]);
        assert!(server.move_in_playlist("9", "71", Some("72&x=1"), 1).await.is_err());
        assert!(server.move_in_playlist("9", "", None, 0).await.is_err());
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    /// Recherche dans une bibliothèque : rien des autres, les titres que la recherche générale a manqués, sans doublon.
    #[tokio::test]
    async fn recherche_dans_une_seule_bibliotheque() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let hubs = r#""Hub":[{"type":"movie","title":"Films","hubIdentifier":"movie","Metadata":[
                    {"ratingKey":"1","type":"movie","title":"Phare","librarySectionID":4},
                    {"ratingKey":"2","type":"movie","title":"Phare animé","librarySectionID":7}]},
                    {"type":"episode","title":"Épisodes","hubIdentifier":"episode","Metadata":[
                    {"ratingKey":"3","type":"episode","title":"Le phare","librarySectionID":5}]},
                    {"type":"show","title":"Séries","hubIdentifier":"show","Metadata":[
                    {"ratingKey":"4","type":"show","title":"Les Phares","librarySectionID":5}]}]"#;
                let (status, items) = match line.split("&title=").next().unwrap_or_default() {
                    p if p.starts_with("GET /hubs/search") => ("200 OK", hubs),
                    "GET /library/sections/4/all?type=1" => (
                        "200 OK",
                        r#""Metadata":[{"ratingKey":"1","type":"movie","title":"Phare"},{"ratingKey":"9","type":"movie","title":"Au pied du phare"}]"#,
                    ),
                    "GET /library/sections/6/all?type=8" => ("200 OK", r#""Metadata":[{"ratingKey":"20","type":"artist","title":"Phare","thumb":"/a"}]"#),
                    "GET /library/sections/6/all?type=9" => ("200 OK", r#""Metadata":[{"ratingKey":"21","type":"album","title":"Phare","thumb":"/b"}]"#),
                    "GET /library/sections/6/all?type=10" => ("200 OK", r#""Metadata":[{"ratingKey":"22","type":"track","title":"Phare"}]"#),
                    _ => ("500 Oups", ""),
                };
                log.lock().unwrap().push(line);
                let body = format!(r#"{{"MediaContainer":{{{items}}}}}"#);
                let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let keys = |list: Vec<Item>| list.into_iter().map(|i| i.rating_key).collect::<Vec<_>>();
        assert_eq!(keys(server.search_section("4", "movie", "phare & co").await.unwrap()), ["1", "9"]);
        assert!(seen.lock().unwrap().iter().any(|l| l.contains("title=phare%20%26%20co")));
        // Une bibliothèque de séries : la série, pas ses épisodes ; la liste de la bibliothèque a échoué, tant pis.
        assert_eq!(keys(server.search_section("5", "show", "phare").await.unwrap()), ["4"]);
        // Musique : artistes, albums et morceaux.
        assert_eq!(keys(server.search_section("6", "artist", "phare").await.unwrap()), ["20", "21", "22"]);
        assert!(server.search_section("4/all?x=", "movie", "phare").await.is_err());
    }

    /// Page d'un artiste : ses singles, que ses « enfants » n'ont pas, la nature de chaque disque, ses titres populaires
    /// et ses proches.
    #[test]
    fn dates_des_bibliotheques() {
        // Nombres, textes ou rien : la liste se lit toujours.
        let c: MediaContainer = serde_json::from_value(serde_json::json!({ "Directory": [
            { "key": "1", "type": "movie", "contentChangedAt": 12, "updatedAt": "34" }, { "key": "2", "type": "show" },
        ] }))
        .unwrap();
        assert_eq!((c.directory[0].content_changed_at.as_u64(), c.directory[0].updated_at.as_str()), (Some(12), Some("34")));
        assert!(c.directory[1].scanned_at.is_null());
    }

    #[tokio::test]
    async fn son_de_plusieurs_titres_en_une_demande() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                log.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_owned());
                let body = serde_json::json!({ "MediaContainer": { "Metadata": [
                    { "ratingKey": "1", "Media": [{ "audioCodec": "flac", "bitrate": 2408, "audioChannels": 2, "Part": [{ "Stream": [
                        { "streamType": 4 }, { "streamType": 2, "codec": "flac", "bitrate": 2300, "samplingRate": 96000, "bitDepth": 24 } ] }] }] },
                    // Sans détail de la piste : le débit du fichier.
                    { "ratingKey": "2", "Media": [{ "audioCodec": "mp3", "bitrate": 320, "audioChannels": 2 }] },
                ] } })
                .to_string();
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let formats = server.audio_formats(&["1".into(), "2".into(), "../x".into(), "".into()]).await.unwrap();
        assert_eq!(formats.len(), 2);
        assert_eq!(formats["1"], AudioFormat { codec: Some("flac".into()), bitrate_kbps: Some(2300), channels: Some(2), sampling_rate: Some(96000), bit_depth: Some(24) });
        assert_eq!(formats["2"], AudioFormat { codec: Some("mp3".into()), bitrate_kbps: Some(320), channels: Some(2), sampling_rate: None, bit_depth: None });
        // Rien à demander : le serveur n'est pas dérangé.
        assert!(server.audio_formats(&["../x".into()]).await.unwrap().is_empty());
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1);
        assert!(seen[0].starts_with("GET /library/metadata/1,2 "), "{}", seen[0]);
    }

    #[tokio::test]
    async fn page_d_un_artiste() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "").replace("GET ", "");
                let album = |key: &str, title: &str, more: &str| format!(r#"{{"ratingKey":"{key}","type":"album","title":"{title}","thumb":"/t"{more}}}"#);
                let track = |key: &str, title: &str, more: &str| format!(r#"{{"ratingKey":"{key}","type":"track","title":"{title}"{more}}}"#);
                let artist = |key: &str| format!(r#"{{"ratingKey":"{key}","type":"artist","title":"Artiste {key}","librarySectionID":6}}"#);
                let list = |l: Vec<String>| format!(r#""Metadata":[{}]"#, l.join(","));
                let (status, items) = match line.as_str() {
                    // 20 : que des singles, Plex ne lui donne aucun « enfant » ; 30 : sans popularité ; 40 : liste refusée.
                    "/library/metadata/20/children" | "/library/metadata/30/children" => ("200 OK", list(vec![])),
                    "/library/metadata/40/children" => ("200 OK", list(vec![album("41", "Seul connu", "")])),
                    "/library/metadata/21/children" => ("200 OK", list(vec![track("211", "Lueur", "")])),
                    p if p.starts_with("/library/sections/6/all?type=9&artist.id=20&") => ("200 OK", list(vec![
                        album("21", "Par étiquette", r#","Format":[{"tag":"Single"}]"#),
                        album("22", "Par la rangée", ""),
                        album("23", "En public", r#","Format":[{"tag":"Album"}],"Subformat":[{"tag":"Live"}]"#),
                        album("24", "Le disque", r#","Format":[{"tag":"Album"}]"#),
                    ])),
                    p if p.starts_with("/library/metadata/20/related") => ("200 OK", format!(
                        r#""Hub":[{{"hubIdentifier":"artist.albums.singles","title":"Singles","Metadata":[{}]}},{{"hubIdentifier":"artist.similar","title":"Proches","Metadata":[{},{}]}},{{"hubIdentifier":"artist.similar.sonically","title":"Son","Metadata":[{},{}]}}]"#,
                        album("22", "Par la rangée", ""), artist("50"), artist("20"), artist("50"), artist("51"))),
                    p if p.starts_with("/library/metadata/20/nearest") => ("200 OK", list(vec![artist("51"), artist("52")])),
                    p if p.contains("type=10&artist.id=20&") && p.contains("sort=ratingCount:desc") => ("200 OK", list(vec![
                        track("1", "Comète", r#","ratingCount":900"#), track("2", "comète", r#","ratingCount":800"#), track("3", "Rivages", r#","ratingCount":5"#), track("4", "Inconnu", ""),
                    ])),
                    p if p.contains("type=10&artist.id=30&") && p.contains("sort=ratingCount:desc") => ("200 OK", list(vec![track("5", "Sans rang", "")])),
                    p if p.contains("type=10&artist.id=30&") && p.contains("sort=viewCount:desc") => ("200 OK", list(vec![track("6", "Le plus écouté", ""), track("5", "Sans rang", "")])),
                    p if ["20", "30", "40"].iter().any(|k| p.split('?').next() == Some(&format!("/library/metadata/{k}"))) => ("200 OK", list(vec![artist(&p["/library/metadata/".len()..][..2])])),
                    _ => ("500 Oups", String::new()),
                };
                let body = format!(r#"{{"MediaContainer":{{{items}}}}}"#);
                let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let keys = |list: &[Item]| list.iter().map(|i| i.rating_key.clone()).collect::<Vec<_>>();
        let discs = server.children("20").await.unwrap();
        assert_eq!(keys(&discs), ["21", "22", "23", "24"]);
        assert_eq!(discs.iter().map(|d| d.release).collect::<Vec<_>>(), [Some("single"), Some("single"), Some("live"), None]);
        // La liste complète est refusée : ce que Plex donne d'habitude reste affiché.
        assert_eq!(keys(&server.children("40").await.unwrap()), ["41"]);
        assert_eq!(keys(&server.children("21").await.unwrap()), ["211"]);
        let extras = server.artist_extras("20").await.unwrap();
        assert_eq!((keys(&extras.popular), extras.ranked), (vec!["1".to_owned(), "3".to_owned()], true));
        // Lui-même n'est pas son proche, et personne n'est dans les deux rangées.
        assert_eq!((keys(&extras.similar), keys(&extras.nearby)), (vec!["50".to_owned()], vec!["51".to_owned(), "52".to_owned()]));
        let plain = server.artist_extras("30").await.unwrap();
        assert_eq!((keys(&plain.popular), plain.ranked, plain.similar.len()), (vec!["6".to_owned(), "5".to_owned()], false, 0));
    }

    #[test]
    fn meilleure_adresse_sans_attendre_les_moins_bonnes() {
        // Dans l'ordre : locale, IP locale, distante, relais.
        assert_eq!(best_answer(&[Some(true), None, None, None]), Some(0));
        // La locale n'a pas encore répondu : on l'attend, même si la distante répond déjà.
        assert_eq!(best_answer(&[None, None, Some(true), None]), None);
        // Les meilleures ont dit non : la distante est retenue sans attendre le relais.
        assert_eq!(best_answer(&[Some(false), Some(false), Some(true), None]), Some(2));
        assert_eq!(best_answer(&[Some(false), Some(false), Some(false), Some(false)]), None);
        assert_eq!(best_answer(&[]), None);
    }

    #[tokio::test]
    async fn adresse_locale_retenue_sans_attendre_la_distante_muette() {
        let (local, _) = fake_identity("le-serveur").await;
        // Adresse distante qui accepte la connexion et ne répond jamais.
        let silent = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let silent_port = silent.local_addr().unwrap().port();
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((conn, _)) = silent.accept().await {
                held.push(conn);
            }
        });
        let conn = |port: u16, local: bool| Connection { uri: format!("http://127.0.0.1:{port}"), local, relay: false, address: String::new(), port: 0 };
        let res = Resource {
            name: "s".into(),
            client_identifier: "le-serveur".into(),
            provides: "server".into(),
            access_token: Some("jeton".into()),
            owned: true,
            owner_id: None,
            source_title: None,
            connections: vec![conn(silent_port, false), conn(local, true)],
        };
        let started = std::time::Instant::now();
        let picked = pick_connection(&Client::new(), "client", &res).await.unwrap();
        assert_eq!(picked, format!("http://127.0.0.1:{local}"));
        assert!(started.elapsed() < Duration::from_secs(2), "{:?}", started.elapsed());
    }

    #[tokio::test]
    async fn fiche_demandee_une_fois_par_plusieurs_parties() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let count = count.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    // Le serveur met un peu de temps à répondre : les demandes se chevauchent.
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    let body = r#"{"MediaContainer":{"Metadata":[{"ratingKey":"42","type":"movie","title":"Un film"}]}}"#;
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        // Cinq parties veulent la fiche en même temps : une seule demande au serveur.
        let all = join_all((0..5).map(|_| server.raw_metadata("42"))).await;
        assert!(all.iter().all(|m| m.as_ref().is_ok_and(|m| m.title == "Un film")));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 1);
        // Plus tard, la fiche est relue : rien n'est gardé en mémoire.
        assert!(server.raw_metadata("42").await.is_ok());
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 2);
        // Un autre titre a sa propre demande.
        let _ = tokio::join!(server.raw_metadata("42"), server.raw_metadata("43"));
        assert_eq!(hits.load(std::sync::atomic::Ordering::SeqCst), 4);
    }

    /// Album que Plex n'a pas identifié (sans pochette) : celle de son premier morceau illustré, souvent intégrée au
    /// fichier. Un album qui a la sienne la garde, sans demande au serveur ; un album dont aucun morceau n'a d'image
    /// reste sans pochette.
    #[tokio::test]
    async fn album_sans_pochette_celle_de_son_morceau() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let asked = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = asked.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let path = String::from_utf8_lossy(&buf[..n]).split_whitespace().nth(1).unwrap_or_default().to_owned();
                    log.lock().unwrap().push(path.split('?').next().unwrap_or_default().to_owned());
                    let body = if path.starts_with("/library/metadata/10/children") {
                        r#"{"MediaContainer":{"Metadata":[{"ratingKey":"11","type":"track","title":"Sans image"},{"ratingKey":"12","type":"track","title":"Illustré","thumb":"/library/metadata/12/thumb/99"}]}}"#
                    } else {
                        r#"{"MediaContainer":{"Metadata":[{"ratingKey":"21","type":"track","title":"Sans image"}]}}"#
                    };
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let album = |key: &str, thumb: Option<&str>| {
            let m: RawMetadata = serde_json::from_value(serde_json::json!({ "ratingKey": key, "type": "album", "title": "Un album", "thumb": thumb })).unwrap();
            server.to_item(m)
        };
        let mut items = vec![album("10", None), album("20", None), album("30", Some("/library/metadata/30/thumb/1"))];
        server.fill_album_posters(&mut items).await;
        assert!(items[0].poster.as_deref().is_some_and(|p| p.contains(&*urlencoding::encode("/library/metadata/12/thumb/99"))), "{:?}", items[0].poster);
        assert_eq!(items[1].poster, None);
        assert!(items[2].poster.as_deref().is_some_and(|p| p.contains(&*urlencoding::encode("/library/metadata/30/thumb/1"))));
        let mut asked = asked.lock().unwrap().clone();
        asked.sort();
        assert_eq!(asked, ["/library/metadata/10/children", "/library/metadata/20/children"]);
    }

    /// « Modifier › Pochette » d'un album sans pochette : l'image de son morceau illustré est proposée (une seule, le
    /// morceau sans image ne l'est pas), et la choisir l'envoie à Plex comme pochette de l'album.
    #[tokio::test]
    async fn pochette_d_album_copiee_depuis_un_morceau() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let sent = std::sync::Arc::new(std::sync::Mutex::new(Vec::<(String, Vec<u8>)>::new()));
        let log = sent.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = log.clone();
                tokio::spawn(async move {
                    // La demande entière : en-têtes, puis le corps annoncé.
                    let mut data = Vec::new();
                    let mut buf = [0u8; 8192];
                    loop {
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        data.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&data).to_string();
                        if let Some(end) = text.find("\r\n\r\n") {
                            let length = text
                                .lines()
                                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                                .unwrap_or(0);
                            if data.len() >= end + 4 + length {
                                break;
                            }
                        }
                    }
                    let text = String::from_utf8_lossy(&data).to_string();
                    let mut first = text.split_whitespace();
                    let (method, target) = (first.next().unwrap_or_default().to_owned(), first.next().unwrap_or_default().to_owned());
                    let path = target.split('?').next().unwrap_or_default().to_owned();
                    let body_start = text.find("\r\n\r\n").map_or(data.len(), |e| e + 4);
                    if method == "POST" {
                        log.lock().unwrap().push((path.clone(), data[body_start..].to_vec()));
                    }
                    let (kind, body): (&str, Vec<u8>) = match path.as_str() {
                        "/library/metadata/50" => ("application/json", br#"{"MediaContainer":{"Metadata":[{"ratingKey":"50","type":"album","title":"Album"}]}}"#.to_vec()),
                        "/library/metadata/50/posters" => ("application/json", br#"{"MediaContainer":{"size":0}}"#.to_vec()),
                        "/library/metadata/50/children" => (
                            "application/json",
                            br#"{"MediaContainer":{"Metadata":[{"ratingKey":"51","type":"track","title":"Illustre","thumb":"/library/metadata/51/thumb/7"},{"ratingKey":"52","type":"track","title":"Sans image"}]}}"#.to_vec(),
                        ),
                        "/library/metadata/51" => ("application/json", br#"{"MediaContainer":{"Metadata":[{"ratingKey":"51","type":"track","title":"Illustre","thumb":"/library/metadata/51/thumb/7"}]}}"#.to_vec()),
                        "/library/metadata/51/thumb/7" => ("image/jpeg", b"IMAGE-DU-MORCEAU".to_vec()),
                        _ => ("application/json", b"{}".to_vec()),
                    };
                    let head = format!("HTTP/1.1 200 OK\r\nContent-Type: {kind}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                    let _ = s.write_all(head.as_bytes()).await;
                    let _ = s.write_all(&body).await;
                });
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let choices = server.images("50", "posters").await.unwrap();
        assert_eq!(choices.len(), 1, "seul le morceau illustré est proposé");
        assert_eq!(choices[0].key, "track:51");
        assert!(choices[0].preview.contains(&*urlencoding::encode("/library/metadata/51/thumb/7")));
        // Le fond d'écran n'en propose pas.
        assert!(server.images("50", "arts").await.unwrap().is_empty());
        server.set_image("50", "posters", &choices[0].key).await.unwrap();
        assert_eq!(*sent.lock().unwrap(), vec![("/library/metadata/50/posters".to_owned(), b"IMAGE-DU-MORCEAU".to_vec())]);
        // Une clé qui n'est pas un numéro de morceau est refusée, sans rien envoyer.
        assert!(server.set_image("50", "posters", "track:../51").await.is_err());
        assert_eq!(sent.lock().unwrap().len(), 1);
    }

    /// « Modifier › Logo » : les logos proposés sont montrés entiers, celui choisi est envoyé par son identifiant et
    /// verrouillé ; verrouillé, aucun logo en ligne ne le remplace.
    #[tokio::test]
    async fn logo_choisi_par_l_administrateur() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let sent = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = sent.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                if !line.starts_with("GET") {
                    log.lock().unwrap().push(line.clone());
                }
                let body = match line.as_str() {
                    "GET /library/sections" => r#"{"MediaContainer":{"Directory":[{"key":"3","type":"movie","language":"en-US"},{"key":"4","type":"show","language":"fr-FR"}]}}"#,
                    "GET /library/metadata/63" => r#"{"MediaContainer":{"Metadata":[{"ratingKey":"63","type":"show","librarySectionID":4}]}}"#,
                    "GET /library/metadata/60" => r#"{"MediaContainer":{"librarySectionID":3,"Metadata":[{"ratingKey":"60","type":"movie","Field":[{"name":"clearLogo","locked":true}]}]}}"#,
                    "GET /library/metadata/61" => r#"{"MediaContainer":{"Metadata":[{"ratingKey":"61","type":"movie","Field":[{"name":"clearLogo","locked":false},{"name":"title","locked":true}]}]}}"#,
                    "GET /library/metadata/62" => r#"{"MediaContainer":{"Metadata":[{"ratingKey":"62","type":"movie"}]}}"#,
                    "GET /library/metadata/60/clearLogos" => r#"{"MediaContainer":{"Metadata":[
                        {"key":"/library/metadata/60/file?url=metadata%3A%2F%2FclearLogos%2Fa","ratingKey":"metadata://clearLogos/a","thumb":"/library/metadata/60/file?url=metadata%3A%2F%2FclearLogos%2Fa","selected":true},
                        {"key":"https://exemple.test/logo.png","ratingKey":"https://exemple.test/logo.png","thumb":"https://exemple.test/reduit.png","selected":false}]}}"#,
                    _ => "{}",
                };
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base: base.clone(), token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let choices = server.images("60", "clearLogos").await.unwrap();
        assert_eq!(choices.iter().map(|c| c.key.as_str()).collect::<Vec<_>>(), ["metadata://clearLogos/a", "https://exemple.test/logo.png"]);
        // Ni recadré par le serveur, ni par le service (son aperçu remplit un cadre).
        assert!(choices[0].preview.contains("format=png") && !choices[0].preview.contains("minSize"), "{}", choices[0].preview);
        assert_eq!(choices[1].preview, "https://exemple.test/logo.png");

        server.set_image("60", "clearLogos", &choices[0].key).await.unwrap();
        let lock = "PUT /library/sections/3/all?type=1&id=60&clearLogo.locked=1".to_owned();
        assert_eq!(std::mem::take(&mut *sent.lock().unwrap()), vec!["PUT /library/metadata/60/clearLogo?url=metadata%3A%2F%2FclearLogos%2Fa".to_owned(), lock.clone()]);
        server.upload_image("60", "clearLogos", b"LOGO".to_vec()).await.unwrap();
        assert_eq!(std::mem::take(&mut *sent.lock().unwrap()), vec!["POST /library/metadata/60/clearLogos".to_owned(), lock]);
        // Une affiche ne verrouille pas le logo.
        server.set_image("60", "posters", "metadata://posters/a").await.unwrap();
        assert_eq!(std::mem::take(&mut *sent.lock().unwrap()), vec!["PUT /library/metadata/60/poster?url=metadata%3A%2F%2Fposters%2Fa".to_owned()]);

        let logo = |key: u32| server.logo(&format!("/library/metadata/{key}/clearLogo/1700000000"));
        assert!(server.keeps_logo(&logo(60), "fr").await.unwrap());
        assert!(!server.keeps_logo(&logo(61), "fr").await.unwrap(), "un autre champ verrouillé ne suffit pas");
        assert!(!server.keeps_logo(&logo(62), "fr").await.unwrap());
        // Sans verrou (un invité ne le voit pas) : gardé quand sa bibliothèque est dans la langue de Maku.
        assert!(server.keeps_logo(&logo(63), "fr").await.unwrap());
        assert!(!server.keeps_logo(&logo(63), "de").await.unwrap());
        // Logo venu d'ailleurs que de ce serveur : rien à lui demander.
        assert!(!server.keeps_logo("https://exemple.test/logo.png", "fr").await.unwrap());
        assert_eq!(logo_owner(&base, &logo(60)), Some("60"));
    }

    /// Toutes les bibliothèques vidéo dans la langue de Maku : le logo du serveur est gardé, sans demander chaque fiche.
    #[tokio::test]
    async fn logo_garde_sans_demander_la_fiche() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                log.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", ""));
                let body = r#"{"MediaContainer":{"Directory":[{"key":"1","type":"movie","language":"fr-FR"},{"key":"2","type":"show","language":"fr-CA"},{"key":"3","type":"artist","language":"en-US"}]}}"#;
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        for key in [70, 71] {
            assert!(server.keeps_logo(&server.logo(&format!("/library/metadata/{key}/clearLogo/1")), "fr").await.unwrap());
        }
        assert!(seen.lock().unwrap().iter().all(|l| l == "GET /library/sections"), "{:?}", seen.lock().unwrap());
    }

    /// Faux serveur Plex : un épisode (série 7) avec une version originale anglaise, marquée par le serveur avec ses
    /// sous-titres français, et une version française.
    async fn fake_episode() -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                let mut buf = vec![0u8; 4096];
                let _ = socket.read(&mut buf).await;
                let body = serde_json::json!({ "MediaContainer": { "Metadata": [{
                    "ratingKey": "42", "type": "episode", "title": "Épisode", "grandparentRatingKey": "7", "grandparentTitle": "Série",
                    "Media": [{ "Part": [{ "id": 1, "key": "/library/parts/1/file.mkv", "Stream": [
                        { "id": 100, "streamType": 1 },
                        { "id": 101, "streamType": 2, "languageCode": "eng", "selected": true },
                        { "id": 102, "streamType": 2, "languageCode": "fra" },
                        { "id": 103, "streamType": 3, "languageCode": "eng" },
                        { "id": 104, "streamType": 3, "languageCode": "fra", "selected": true },
                        { "id": 105, "streamType": 3, "languageCode": "fra", "forced": true },
                    ] }] }],
                }] } })
                .to_string();
                let _ = socket.write_all(format!("HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            }
        });
        base
    }

    fn with_tracks(base: &str, audio: Option<&str>, subtitle: Option<&str>, memory: &[(&str, Option<&str>, Option<&str>)]) -> PlexServer {
        let memory = memory
            .iter()
            .map(|(key, a, s)| (key.to_string(), crate::tracks::Memory { audio: a.map(str::to_owned), subtitle: s.map(str::to_owned), at: 1 }))
            .collect();
        let tracks = crate::tracks::Prefs { audio: audio.map(str::to_owned), subtitle: subtitle.map(str::to_owned), memory, ..Default::default() };
        PlexServer { http: Client::new(), base: base.to_owned(), token: "t".into(), client_id: "c".into(), tracks: std::sync::Arc::new(tracks) }
    }

    /// Synchronisation automatique et taille : demandées au serveur pour la piste affichée seulement, si elle s'y prête et
    /// si le serveur l'accepte.
    #[tokio::test]
    async fn sous_titres_cales_par_le_serveur() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_owned();
                let (status, body) = if line.contains("/library/streams/14") {
                    ("403 Forbidden", String::new())
                } else if line.contains("/library/streams/") {
                    ("200 OK", "1\n".to_string())
                } else {
                    let sub = |id: u64, key: bool, sync: &str| {
                        let mut v = serde_json::json!({ "id": id, "streamType": 3, "codec": "srt", "canAutoSync": sync, "selected": id == 12 });
                        if key {
                            v["key"] = format!("/library/streams/{id}").into();
                        }
                        v
                    };
                    let streams = serde_json::json!([sub(12, true, "1"), sub(11, false, "1"), sub(13, true, "0"), sub(14, true, "1")]);
                    let m = serde_json::json!({ "ratingKey": "42", "type": "movie", "title": "La Dernière Orbite", "Media": [{ "Part": [{ "id": 5, "key": "/library/parts/5/f.mkv", "Stream": streams }] }] });
                    ("200 OK", serde_json::json!({ "MediaContainer": { "Metadata": [m] } }).to_string())
                };
                let _ = s.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            }
        });
        let server = |sub_sync: bool, sub_size: Option<u32>| PlexServer {
            http: Client::new(),
            base: base.clone(),
            token: "t".into(),
            client_id: "c".into(),
            tracks: std::sync::Arc::new(crate::tracks::Prefs { sub_sync, sub_size, ..Default::default() }),
        };
        let synced = |info: PlayInfo| -> Vec<bool> {
            assert_eq!(info.sub_files, info.sub_tracks.iter().map(|t| t.url.clone()).collect::<Vec<_>>());
            info.sub_files.iter().map(|u| u.contains("?autoAdjustSubtitle=1&X-Plex-Token=t")).collect()
        };
        // Ordre du lecteur : les intégrés d'abord. Un sous-titre intégré n'est jamais calé, quoi qu'en dise le serveur.
        let order: Vec<_> = server(false, None).subtitle_info("42", None).await.unwrap().1.iter().map(|t| (t.id, t.auto_sync)).collect();
        assert_eq!(order, [(11, false), (12, true), (13, false), (14, true)]);
        assert_eq!(synced(server(false, None).play_info("42", None, None, None).await.unwrap()), [false, false, false]);
        assert_eq!(synced(server(true, None).play_info("42", None, None, None).await.unwrap()), [true, false, false]);
        // Piste que le serveur ne sait pas caler, ou qu'il refuse à ce compte : le sous-titre reste, tel quel.
        assert_eq!(synced(server(true, None).play_info("42", None, None, Some(13)).await.unwrap()), [false, false, false]);
        assert_eq!(synced(server(true, None).play_info("42", None, None, Some(14)).await.unwrap()), [false, false, false]);
        // L'essai demandé par l'interface dit pourquoi.
        let check = |id: u64| {
            let s = server(true, None);
            async move { s.check_subtitle_sync("42", None, id).await.map_err(|e| e.to_string()) }
        };
        assert_eq!(check(12).await, Ok(()));
        assert_eq!(check(13).await, Err(crate::i18n::tr("subtitles.notSynced").to_string()));
        assert_eq!(check(14).await, Err(crate::i18n::tr("subtitles.notAllowed").to_string()));
        // Conversion : la taille et le calage partent avec la demande, dans les deux façons de convertir.
        for copy in [false, true] {
            let url = server(true, Some(150)).web_stream("42", None, None, None, None, "s", copy).await.unwrap().url;
            assert!(url.contains("&subtitleSize=150&autoAdjustSubtitle=1&"), "{url}");
            let url = server(true, None).web_stream("42", None, None, Some(13), None, "s", copy).await.unwrap().url;
            assert!(url.contains("&subtitleSize=100&audioBoost"), "{url}");
        }
    }

    #[tokio::test]
    async fn son_et_sous_titres_preferes_a_la_lecture() {
        let base = fake_episode().await;
        let played = |server: PlexServer| async move {
            let info = server.play_info("42", None, None, None).await.unwrap();
            (info.aid, info.sid)
        };
        // Sans préférence : les pistes du serveur (version originale, sous-titres français).
        assert_eq!(played(with_tracks(&base, None, None, &[])).await, (Some(1), "2".to_string()));
        // Français, sans sous-titres : la version française, et aucun sous-titre, pas même les « forcés ».
        assert_eq!(played(with_tracks(&base, Some("fr"), Some("off"), &[])).await, (Some(2), "no".to_string()));
        // « Si le son est dans une autre langue » : le son est en français, restent les seuls « forcés » de cette langue.
        assert_eq!(played(with_tracks(&base, Some("fr"), Some("auto"), &[])).await, (Some(2), "3".to_string()));
        // Le choix fait sur la série (clé 7, et non celle de l'épisode) passe avant les Réglages.
        assert_eq!(played(with_tracks(&base, Some("fr"), Some("off"), &[("7", Some("en"), Some("en"))])).await, (Some(1), "1".to_string()));
        assert_eq!(played(with_tracks(&base, Some("fr"), Some("off"), &[("42", Some("en"), Some("en"))])).await, (Some(2), "no".to_string()));
        // Une piste demandée pour cette lecture passe avant tout.
        let info = with_tracks(&base, Some("fr"), Some("off"), &[]).play_info("42", None, Some(101), Some(103)).await.unwrap();
        assert_eq!((info.aid, info.sid), (Some(1), "1".to_string()));
        // La fiche montre les mêmes pistes que celles qui seront lues.
        let detail = with_tracks(&base, Some("fr"), Some("off"), &[]).metadata("42").await.unwrap();
        let marked = |tracks: &[Track]| tracks.iter().filter(|t| t.selected).map(|t| t.id).collect::<Vec<_>>();
        assert_eq!((marked(&detail.audio_tracks), marked(&detail.subtitle_tracks)), (vec![102], vec![]));
        // Pour retenir un choix : la clé de la série, et la langue de la piste désignée.
        let server = with_tracks(&base, None, None, &[]);
        assert_eq!(server.track_ref("42", Some(102)).await.unwrap(), ("7".to_string(), Some("fr".to_string())));
        assert_eq!(server.track_ref("42", None).await.unwrap(), ("7".to_string(), None));
    }

    #[test]
    fn photo_d_acteur_demandee_reduite_au_serveur() {
        let server = PlexServer { http: Client::new(), base: "http://serveur".into(), token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let role = RawRole { id: Some(7), tag: "Ada".into(), role: Some("Capitaine".into()), thumb: Some("https://images.example/ada.jpg".into()) };
        let member = server.cast_member(role);
        assert_eq!((member.id.as_deref(), member.name.as_str(), member.role.as_deref()), (Some("7"), "Ada", Some("Capitaine")));
        // Par le serveur, à 300 pixels, et non l'adresse d'origine telle quelle.
        assert_eq!(
            member.photo.as_deref(),
            Some("http://serveur/photo/:/transcode?width=300&height=300&minSize=1&upscale=1&url=https%3A%2F%2Fimages.example%2Fada.jpg&X-Plex-Token=t")
        );
        // Fond de la fiche : la grande taille, et la même image en 1920 × 1080.
        let (hd, ecran) = server.hero_backdrops(Some("/art"));
        assert_eq!(hd.as_deref(), Some("http://serveur/photo/:/transcode?width=2560&height=1440&minSize=1&upscale=1&url=%2Fart&X-Plex-Token=t"));
        assert_eq!(ecran.as_deref(), Some("http://serveur/photo/:/transcode?width=1920&height=1080&minSize=1&upscale=1&url=%2Fart&X-Plex-Token=t"));
        assert_eq!(server.hero_backdrops(None), (None, None));
        // Sans photo, rien : l'interface affiche l'initiale.
        assert_eq!(server.cast_member(RawRole { tag: "Bo".into(), ..Default::default() }).photo, None);
    }

    #[tokio::test]
    async fn serveur_injoignable_signale_tel_quel() {
        // Port fermé : l'erreur de connexion remonte, au lieu de « introuvable » après un essai parmi les playlists.
        let server = PlexServer { http: Client::new(), base: "http://127.0.0.1:9".into(), token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let e = format!("{:#}", server.raw_metadata("42").await.err().unwrap());
        assert!(!e.contains(&crate::i18n::tr_with("plex.notFound", &[("id", "42")])), "{e}");
    }

    #[tokio::test]
    async fn adresse_d_une_autre_machine_ecartee_et_sans_jeton() {
        // À l'adresse locale du serveur, une autre machine (autre réseau) ; le vrai serveur à l'adresse distante.
        let (other, other_seen) = fake_identity("une-autre-machine").await;
        let (real, real_seen) = fake_identity("le-serveur").await;
        let conn = |port: u16, local: bool| Connection { uri: format!("http://127.0.0.1:{port}"), local, relay: false, address: String::new(), port: 0 };
        let res = Resource {
            name: "s".into(),
            client_identifier: "le-serveur".into(),
            provides: "server".into(),
            access_token: Some("jeton-secret".into()),
            owned: true,
            owner_id: None,
            source_title: None,
            connections: vec![conn(other, true), conn(real, false)],
        };
        let picked = pick_connection(&Client::new(), "client", &res).await.unwrap();
        assert_eq!(picked, format!("http://127.0.0.1:{real}"));
        // La question est partie aux deux, sans le jeton.
        for seen in [other_seen, real_seen] {
            let request = seen.lock().unwrap().to_lowercase();
            assert!(request.contains("get /identity"), "{request}");
            assert!(!request.contains("jeton-secret") && !request.contains("x-plex-token"), "{request}");
        }
        // Aucune adresse où le serveur répond : erreur, plutôt qu'une autre machine.
        let alone = Resource { connections: vec![conn(other, true)], ..res };
        assert!(pick_connection(&Client::new(), "client", &alone).await.is_err());
    }

    #[test]
    fn filtres_avances_dans_la_recherche() {
        let pairs = |l: &[(&str, &str)]| l.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect::<Vec<_>>();
        assert_eq!(
            filter_query(&pairs(&[("push", "1"), ("title", "la nuit"), ("or", "1"), ("title!", "aube"), ("pop", "1"), ("year>>", "2000")])),
            "&push=1&title=la%20nuit&or=1&title!=aube&pop=1&year>>=2000"
        );
        // Opérateur inconnu ou nom douteux : écartés.
        assert_eq!(filter_query(&pairs(&[("title<>", "x"), ("a&b", "1"), ("", "1")])), "");
        assert!(query_name_ok("title!=") && query_name_ok("addedAt<<") && !query_name_ok("title=!"));
    }
}
