//! Client Jellyfin et Emby : connexion (identifiant et mot de passe), bibliothèques, rangées, fiches, lecture
//! (fichier d'origine ou flux converti), progression et musique, dans les types communs de `plex.rs`.
//! Jellyfin est né d'Emby et en garde l'API : le même client sert aux deux. Seuls changent l'en-tête
//! d'authentification (envoyé sous les deux noms), Quick Connect (Jellyfin seulement), les miniatures
//! d'aperçu (Jellyfin seulement) et les marqueurs d'intro (segments chez Jellyfin, chapitres chez Emby).

use crate::playlist_search::{Names, Wanted};
use anyhow::{anyhow, bail, Result};
use reqwest::header::{HeaderMap, HeaderValue};
use reqwest::{Client, RequestBuilder};
use serde::Deserialize;

use crate::plex::{FilterField, FilterValue, LetterCount, Marker, PRODUCT, Section, SectionFilters, SortField, TrailerSource};

/// Administration du serveur (catégorie Admin du compte administrateur).
pub mod admin;
mod photo;
mod playlist_edit;

/// En-tête d'authentification de Jellyfin : l'application, l'appareil et, une fois connecté, le jeton.
pub(crate) fn authorization(client_id: &str, token: Option<&str>) -> String {
    let device = crate::device::current().full_name();
    let mut value = format!(
        r#"MediaBrowser Client="{PRODUCT}", Device="{device}", DeviceId="{client_id}", Version="{}""#,
        env!("CARGO_PKG_VERSION")
    );
    if let Some(t) = token {
        value.push_str(&format!(r#", Token="{t}""#));
    }
    value
}

/// En-têtes d'authentification : `Authorization` pour Jellyfin, `X-Emby-Authorization` et `X-Emby-Token`
/// pour Emby. Chacun ignore ceux de l'autre.
pub(crate) fn auth(client_id: &str, token: Option<&str>) -> HeaderMap {
    let mut headers = HeaderMap::new();
    if let Ok(value) = HeaderValue::from_str(&authorization(client_id, token)) {
        headers.insert("Authorization", value.clone());
        headers.insert("X-Emby-Authorization", value);
    }
    if let Some(t) = token.and_then(|t| HeaderValue::from_str(t).ok()) {
        headers.insert("X-Emby-Token", t);
    }
    headers
}

/// Adresses à essayer pour celle que l'utilisateur a saisie (sans barre finale). Sans schéma : `https` d'abord,
/// pour que l'identifiant et le mot de passe ne partent pas en clair vers un serveur qui sait faire mieux.
fn url_candidates(url: &str) -> Vec<String> {
    let url = url.trim().trim_end_matches('/');
    if url.starts_with("http://") || url.starts_with("https://") {
        vec![url.to_string()]
    } else {
        vec![format!("https://{url}"), format!("http://{url}")]
    }
}

/// Adresses déjà résolues : la vérification du code Quick Connect, toutes les deux secondes, ne refait pas l'essai.
static RESOLVED: std::sync::LazyLock<std::sync::Mutex<std::collections::HashMap<String, (String, std::time::Instant)>>> =
    std::sync::LazyLock::new(Default::default);
/// Un repli sur `http` n'est gardé que deux minutes : `https` est réessayé ensuite.
const HTTP_FALLBACK_FOR: std::time::Duration = std::time::Duration::from_secs(120);

/// Adresse du serveur pour celle que l'utilisateur a saisie : telle quelle si elle a son schéma ; sinon en `https`
/// si un serveur Jellyfin ou Emby y répond, et à défaut seulement en `http` (serveur du réseau local).
pub async fn resolve_url(http: &Client, url: &str) -> String {
    let mut candidates = url_candidates(url);
    if candidates.len() == 1 {
        return candidates.remove(0);
    }
    let key = url.trim().to_string();
    if let Some((base, at)) = RESOLVED.lock().unwrap().get(&key).cloned() {
        if base.starts_with("https://") || at.elapsed() < HTTP_FALLBACK_FOR {
            return base;
        }
    }
    let secure = candidates.remove(0);
    let answers = match http.get(format!("{secure}/System/Info/Public")).timeout(std::time::Duration::from_secs(4)).send().await {
        Ok(r) if r.status().is_success() => r.json::<PublicInfo>().await.is_ok(),
        _ => false,
    };
    let base = if answers { secure } else { candidates.remove(0) };
    RESOLVED.lock().unwrap().insert(key, (base.clone(), std::time::Instant::now()));
    base
}

/// Résultat d'une connexion réussie.
pub struct Login {
    pub token: String,
    pub user_id: String,
    pub user_name: Option<String>,
    /// Photo de l'utilisateur, s'il en a une.
    pub thumb: Option<String>,
    pub server_id: String,
    pub server_name: String,
    /// Ce que le serveur dit être : Emby (`Some(true)`), Jellyfin (`Some(false)`), ou on ne sait pas.
    pub emby: Option<bool>,
}

impl Login {
    /// Emby ou Jellyfin : ce que le serveur dit être, et à défaut le bouton choisi à la connexion. Les deux se
    /// ressemblent assez pour qu'un Emby accepte la connexion « Jellyfin » ; enregistré comme Jellyfin, Maku y
    /// cherchait ensuite le plugin Maku de Jellyfin et l'affichait sous le mauvais nom.
    pub fn is_emby(&self, chosen: bool) -> bool {
        self.emby.unwrap_or(chosen)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct AuthResult {
    access_token: String,
    user: AuthUser,
    server_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct AuthUser {
    id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    primary_image_tag: Option<String>,
}

impl AuthResult {
    fn login(self, base: &str, info: PublicInfo) -> Login {
        let thumb = self.user.primary_image_tag.map(|tag| user_image(base, &self.user.id, &tag));
        let emby = info.emby();
        Login { token: self.access_token, user_id: self.user.id, user_name: self.user.name, thumb, server_id: self.server_id, emby, server_name: info.server_name }
    }
}

/// Photo d'un utilisateur : publique, sans jeton.
fn user_image(base: &str, user: &str, tag: &str) -> String {
    format!("{base}/Users/{user}/Images/Primary?maxWidth=200&tag={tag}")
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct PublicInfo {
    server_name: String,
    /// « Jellyfin Server » chez Jellyfin ; absent chez Emby.
    #[serde(default)]
    product_name: Option<String>,
    #[serde(default)]
    version: Option<String>,
}

impl PublicInfo {
    /// Emby ? Jellyfin se nomme (`ProductName`) ; Emby ne le fait pas, et ses versions sont en 4.x quand celles de
    /// Jellyfin commencent à 10.
    fn emby(&self) -> Option<bool> {
        let product = self.product_name.as_deref().unwrap_or_default().to_lowercase();
        if product.contains("jellyfin") {
            return Some(false);
        }
        if product.contains("emby") {
            return Some(true);
        }
        let major = self.version.as_deref()?.split('.').next()?.parse::<u32>().ok()?;
        Some(major < 10)
    }
}

/// Connexion par identifiant et mot de passe.
pub async fn login(http: &Client, base: &str, client_id: &str, username: &str, password: &str) -> Result<Login> {
    let info = public_info(http, base).await?;
    let resp = http
        .post(format!("{base}/Users/AuthenticateByName"))
        .headers(auth(client_id, None))
        .json(&serde_json::json!({ "Username": username, "Pw": password }))
        .send()
        .await?;
    if resp.status() == reqwest::StatusCode::UNAUTHORIZED {
        bail!(crate::i18n::tr("jellyfin.badCredentials"));
    }
    let auth: AuthResult = resp.error_for_status()?.json().await?;
    Ok(auth.login(base, info))
}

/// Quick Connect : un code à valider dans Jellyfin (Profil → Quick Connect), sans mot de passe.
pub struct QuickConnect {
    pub code: String,
    pub secret: String,
}

pub async fn quick_connect_start(http: &Client, base: &str, client_id: &str) -> Result<QuickConnect> {
    public_info(http, base).await?;
    let resp = http
        .post(format!("{base}/QuickConnect/Initiate"))
        .headers(auth(client_id, None))
        .send()
        .await?;
    if !resp.status().is_success() {
        bail!(crate::i18n::tr("jellyfin.quickConnectOff"));
    }
    let v: serde_json::Value = resp.json().await?;
    Ok(QuickConnect {
        code: v["Code"].as_str().unwrap_or_default().into(),
        secret: v["Secret"].as_str().unwrap_or_default().into(),
    })
}

/// Le code a-t-il été validé ? Si oui, la connexion.
pub async fn quick_connect_poll(http: &Client, base: &str, client_id: &str, secret: &str) -> Result<Option<Login>> {
    let v: serde_json::Value = http
        .get(format!("{base}/QuickConnect/Connect?Secret={secret}"))
        .headers(auth(client_id, None))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    if v["Authenticated"].as_bool() != Some(true) {
        return Ok(None);
    }
    let auth: AuthResult = http
        .post(format!("{base}/Users/AuthenticateWithQuickConnect"))
        .headers(auth(client_id, None))
        .json(&serde_json::json!({ "Secret": secret }))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let info = public_info(http, base).await?;
    Ok(Some(auth.login(base, info)))
}

/// Ferme la session côté serveur : le jeton ne sert plus (Se déconnecter).
pub async fn logout(http: &Client, base: &str, client_id: &str, token: &str) {
    let _ = http
        .post(format!("{base}/Sessions/Logout"))
        .headers(auth(client_id, Some(token)))
        .send()
        .await;
}

/// Le serveur d'identifiant `server_id` répond-il à cette adresse ? Demandé sans jeton, comme pour Plex.
pub async fn answers_as(http: &Client, base: &str, server_id: &str, timeout: std::time::Duration) -> bool {
    let answer = http.get(format!("{base}/System/Info/Public")).timeout(timeout).send().await;
    let Ok(resp) = answer.and_then(|r| r.error_for_status()) else { return false };
    resp.json::<serde_json::Value>().await.is_ok_and(|v| v["Id"].as_str().is_some_and(|id| id == server_id))
}

/// Nom et nature du serveur, et vérification que l'adresse est bien celle d'un serveur Jellyfin ou Emby.
async fn public_info(http: &Client, base: &str) -> Result<PublicInfo> {
    let info: PublicInfo = http
        .get(format!("{base}/System/Info/Public"))
        .send()
        .await
        .map_err(|_| anyhow!(crate::i18n::tr("jellyfin.unreachable")))?
        .error_for_status()
        .map_err(|_| anyhow!(crate::i18n::tr("jellyfin.notJellyfin")))?
        .json()
        .await
        .map_err(|_| anyhow!(crate::i18n::tr("jellyfin.notJellyfin")))?;
    Ok(info)
}

/// Clé sous laquelle le choix du son et des sous-titres est retenu : la série pour un épisode, sinon le titre.
fn track_key(v: &Value, id: &str) -> String {
    let series = v["SeriesId"].as_str().filter(|_| v["Type"] == "Episode");
    series.or(v["Id"].as_str()).unwrap_or(id).to_owned()
}

/// Déplace la marque « piste par défaut » du serveur vers le son et les sous-titres que l'utilisateur préfère : la
/// fiche, le lecteur et la conversion lisent tous cette marque.
fn prefer_tracks(prefs: &crate::tracks::Prefs, v: &mut Value) {
    if prefs.is_empty() {
        return;
    }
    let key = track_key(v, "");
    let Some(sources) = v["MediaSources"].as_array_mut() else { return };
    for source in sources {
        let Some(streams) = source["MediaStreams"].as_array_mut() else { continue };
        let of = |kind: &str| -> Vec<crate::tracks::Stream> {
            streams
                .iter()
                .filter(|s| s["Type"] == kind)
                .map(|s| crate::tracks::Stream {
                    id: s["Index"].as_u64().unwrap_or(0),
                    lang: s["Language"].as_str().and_then(crate::tracks::lang),
                    forced: s["IsForced"] == true,
                    selected: s["IsDefault"] == true,
                })
                .collect()
        };
        let choice = prefs.choose(&key, &of("Audio"), &of("Subtitle"));
        if let Some(audio) = choice.audio {
            for s in streams.iter_mut().filter(|s| s["Type"] == "Audio") {
                s["IsDefault"] = Value::Bool(s["Index"].as_u64() == Some(audio));
            }
        }
        if let Some(subtitle) = choice.subtitle {
            for s in streams.iter_mut().filter(|s| s["Type"] == "Subtitle") {
                // « Forcé » vaut « par défaut » pour le lecteur : seule la piste retenue garde une marque.
                s["IsDefault"] = Value::Bool(s["Index"].as_u64().is_some_and(|i| Some(i) == subtitle));
                s["IsForced"] = Value::Bool(false);
            }
        }
    }
}

/// Son d'une vidéo convertie (AAC stéréo), pris sur le débit choisi.
const AUDIO_KBPS: u32 = 192;

/// Numéro, titre, résumé, image et date de sortie.
pub type MissingEpisode = (u32, Option<String>, Option<String>, Option<String>, Option<String>);

/// Épisode connu du serveur, sans fichier : pas encore sorti, ou manquant.
fn is_missing(v: &Value) -> bool {
    v["Type"] == "Episode" && v["LocationType"] == "Virtual"
}

/// Serveur Jellyfin ou Emby connecté.
#[derive(Clone)]
pub struct JellyfinServer {
    pub http: Client,
    pub base: String,
    pub token: String,
    pub user_id: String,
    pub client_id: String,
    /// Son et sous-titres préférés de l'utilisateur (voir `tracks`).
    pub tracks: std::sync::Arc<crate::tracks::Prefs>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct Views {
    items: Vec<View>,
}

#[derive(Deserialize)]
#[serde(rename_all = "PascalCase")]
struct View {
    id: String,
    name: String,
    collection_type: Option<String>,
    #[serde(rename = "Type")]
    kind: Option<String>,
}

/// Lectures dont le début a été annoncé au serveur, jusqu'à leur arrêt (les plus récentes seulement : une lecture
/// jamais arrêtée, coupure ou sortie brutale, ne s'y garde pas sans fin).
static ANNOUNCED: std::sync::Mutex<std::collections::VecDeque<String>> = std::sync::Mutex::new(std::collections::VecDeque::new());

fn announced(key: &str) -> bool {
    ANNOUNCED.lock().unwrap().iter().any(|k| k == key)
}

fn remember_announced(key: &str) {
    let mut list = ANNOUNCED.lock().unwrap();
    if list.len() >= 32 {
        list.pop_front();
    }
    list.push_back(key.to_owned());
}

impl JellyfinServer {
    fn get(&self, path: &str) -> RequestBuilder {
        self.http
            .get(format!("{}{}", self.base, path))
            .headers(auth(&self.client_id, Some(&self.token)))
    }

    /// Valide un code Quick Connect au nom de l'utilisateur connecté (Tracearr le demande pour ouvrir sa session).
    pub async fn authorize_quick_connect(&self, code: &str) -> Result<()> {
        let resp = self
            .http
            .post(format!("{}/QuickConnect/Authorize?code={}&userId={}", self.base, urlencoding::encode(code), self.user_id))
            .headers(auth(&self.client_id, Some(&self.token)))
            .send()
            .await?;
        if !resp.status().is_success() {
            bail!(crate::i18n::tr_with("tracearr.quickConnectRefused", &[("status", &resp.status().to_string())]));
        }
        Ok(())
    }

    /// Compte connecté : nom, photo de profil et rôle d'administrateur.
    pub async fn account(&self) -> Result<crate::plex_admin::Account> {
        let v: Value = self.get(&format!("/Users/{}", self.user_id)).send().await?.error_for_status()?.json().await?;
        Ok(crate::plex_admin::Account {
            username: v["Name"].as_str().unwrap_or_default().to_string(),
            email: None,
            thumb: v["PrimaryImageTag"]
                .as_str()
                .map(|tag| user_image(&self.base, &self.user_id, tag)),
            plex_pass: false,
            admin: Some(v["Policy"]["IsAdministrator"].as_bool().unwrap_or(false)),
            can_change_photo: photo::photo_right(&v["Policy"]),
        })
    }

    /// Bibliothèques de l'utilisateur, avec le type que Maku connaît (films, séries, musique).
    pub async fn sections(&self) -> Result<Vec<Section>> {
        let views: Views = self.get(&format!("/Users/{}/Views", self.user_id)).send().await?.error_for_status()?.json().await?;
        Ok(views
            .items
            .into_iter()
            .filter_map(|v| {
                let kind = match v.collection_type.as_deref() {
                    Some("movies") => "movie",
                    Some("tvshows") => "show",
                    Some("music") => "artist",
                    // Bibliothèque « mixte » (films et séries ensemble, comme des animés).
                    None if v.kind.as_deref() == Some("CollectionFolder") => "show",
                    _ => return None,
                };
                Some(Section { key: v.id, title: v.name, kind: kind.into() })
            })
            .collect())
    }
}

// ---------- Étape 2 : bibliothèques, fiches, lecture ----------

use serde_json::Value;

use crate::plex::{Adjacent, CastMember, Genre, Hub, Item, ItemDetail, Page, PlayInfo, QueueTrack, SubFile, Track, WebStream};

/// Champs demandés avec chaque liste : résumé, genres, et ce qu'il faut pour les images.
const FIELDS: &str = "Fields=Overview,Genres,ParentId,ChildCount,RecursiveItemCount,ProviderIds,DateCreated&EnableImageTypes=Primary,Backdrop,Thumb,Logo";

/// Le son d'un fichier de Jellyfin ou d'Emby.
fn audio_format(source: &Value) -> crate::plex::AudioFormat {
    let streams = source["MediaStreams"].as_array().map(Vec::as_slice).unwrap_or_default();
    let of_audio = || streams.iter().filter(|s| s["Type"] == "Audio");
    let audio = of_audio().find(|s| s["IsDefault"] == true).or_else(|| of_audio().next()).unwrap_or(&Value::Null);
    crate::plex::AudioFormat {
        codec: str_of(&audio["Codec"]),
        bitrate_kbps: audio["BitRate"].as_u64().or_else(|| source["Bitrate"].as_u64()).map(|b| b / 1000),
        channels: audio["Channels"].as_u64(),
        sampling_rate: audio["SampleRate"].as_u64(),
        bit_depth: audio["BitDepth"].as_u64(),
    }
}

/// Durées Jellyfin (« ticks » de 100 ns) en millisecondes.
fn ms(ticks: &Value) -> Option<u64> {
    ticks.as_u64().map(|t| t / 10_000).filter(|&t| t > 0)
}

fn str_of(v: &Value) -> Option<String> {
    v.as_str().filter(|s| !s.is_empty()).map(str::to_owned)
}

/// Type Jellyfin → type Maku (celui de Plex).
fn kind_of(t: &str) -> &'static str {
    match t {
        "Movie" => "movie",
        "Series" => "show",
        "Season" => "season",
        "Episode" => "episode",
        "MusicArtist" => "artist",
        "MusicAlbum" => "album",
        "Audio" => "track",
        "Playlist" => "playlist",
        "BoxSet" => "collection",
        _ => "folder",
    }
}

/// Un compte du serveur, vu par son administrateur (Admin › Utilisateurs).
#[derive(serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerUser {
    pub id: String,
    pub name: String,
    pub thumb: Option<String>,
    pub admin: bool,
    pub disabled: bool,
    pub can_download: bool,
    /// Toutes les bibliothèques, y compris celles ajoutées plus tard (`EnableAllFolders`).
    pub all_libraries: bool,
    /// Bibliothèques ouvertes une à une, comme `AccessFolder::id` (voir `jellyfin/admin.rs`).
    pub libraries: Vec<String>,
}

/// Identifiant comparable : Jellyfin et Emby l'écrivent avec ou sans tirets, en majuscules ou non.
fn plain_id(id: &str) -> String {
    id.replace('-', "").to_lowercase()
}

fn server_user(u: &Value, base: &str) -> ServerUser {
    let id = u["Id"].as_str().unwrap_or_default().to_string();
    let policy = &u["Policy"];
    ServerUser {
        thumb: u["PrimaryImageTag"].as_str().map(|tag| format!("{base}/Users/{id}/Images/Primary?maxWidth=96&tag={tag}")),
        name: u["Name"].as_str().unwrap_or_default().to_string(),
        admin: policy["IsAdministrator"].as_bool().unwrap_or(false),
        disabled: policy["IsDisabled"].as_bool().unwrap_or(false),
        can_download: policy["EnableContentDownloading"].as_bool().unwrap_or(false),
        all_libraries: policy["EnableAllFolders"].as_bool().unwrap_or(false),
        libraries: policy["EnabledFolders"].as_array().into_iter().flatten().filter_map(|f| f.as_str().map(plain_id)).collect(),
        id,
    }
}

/// Droit d'ajouter des sous-titres, d'après la politique du compte (voir `can_add_subtitles`).
fn subtitle_right(policy: &Value) -> bool {
    ["IsAdministrator", "EnableSubtitleManagement", "EnableSubtitleDownloading"]
        .iter()
        .any(|k| policy[*k].as_bool() == Some(true))
}

/// Langue demandée au serveur : le code en trois lettres (« fre »), que Jellyfin et Emby lisent tous deux, sauf le
/// portugais du Brésil, que Jellyfin ne reconnaît sous un même code dans toutes ses versions que par « pt-br ».
fn server_language(code: &str) -> Option<String> {
    if code == "pt-BR" {
        return Some("pt-br".into());
    }
    crate::subtitles::three_letters(code).map(str::to_owned)
}

/// Résultats d'une recherche de sous-titres (`RemoteSubtitleInfo`, mêmes champs chez Jellyfin et Emby).
fn remote_subtitles(v: &Value, language: &str) -> Vec<crate::subtitles::RemoteSubtitle> {
    v.as_array()
        .map(|list| {
            list.iter()
                .filter_map(|s| {
                    Some(crate::subtitles::RemoteSubtitle {
                        id: str_of(&s["Id"])?,
                        name: str_of(&s["Name"]).unwrap_or_default(),
                        language: language.to_owned(),
                        format: str_of(&s["Format"]),
                        provider: str_of(&s["ProviderName"]),
                        downloads: s["DownloadCount"].as_u64(),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// La politique d'un compte, le droit de télécharger changé, tout le reste gardé tel quel.
fn with_download(policy: &Value, allowed: bool) -> Option<Value> {
    let mut policy = policy.clone();
    policy.as_object_mut()?.insert("EnableContentDownloading".into(), Value::Bool(allowed));
    Some(policy)
}

impl JellyfinServer {
    fn send(&self, method: reqwest::Method, path: &str) -> RequestBuilder {
        self.http
            .request(method, format!("{}{}", self.base, path))
            .headers(auth(&self.client_id, Some(&self.token)))
    }

    /// Droit de télécharger pour la lecture hors ligne : « Autoriser le téléchargement de médias », réglé par
    /// l'administrateur pour chaque utilisateur (Jellyfin et Emby : `Policy.EnableContentDownloading`).
    pub async fn can_download(&self) -> Result<bool> {
        let v = self.json(&format!("/Users/{}", self.uid())).await?;
        Ok(v["Policy"]["EnableContentDownloading"].as_bool().unwrap_or(false))
    }

    // ---------- Sous-titres cherchés en ligne (voir `subtitles`) ----------

    /// Droit d'ajouter des sous-titres : administrateur, ou « Autoriser la gestion des sous-titres » chez Jellyfin
    /// (`EnableSubtitleManagement`), « Autoriser le téléchargement des sous-titres » chez Emby (`EnableSubtitleDownloading`).
    pub async fn can_add_subtitles(&self) -> Result<bool> {
        let v = self.json(&format!("/Users/{}", self.uid())).await?;
        Ok(subtitle_right(&v["Policy"]))
    }

    /// Identifiant de la version lue (`MediaSourceId`, qu'Emby exige ; Jellyfin l'ignore).
    async fn source_id(&self, id: &str, media: Option<usize>) -> Result<String> {
        let v = self.json(&format!("/Users/{}/Items/{id}", self.uid())).await?;
        let index = media.filter(|&i| v["MediaSources"][i].is_object()).unwrap_or(0);
        Ok(v["MediaSources"][index]["Id"].as_str().unwrap_or(id).to_owned())
    }

    /// Sous-titres trouvés par les fournisseurs du serveur (le plugin OpenSubtitles, s'il est installé), dans leur
    /// ordre : `GET /Items/{id}/RemoteSearch/Subtitles/{langue}`. Sans fournisseur, la liste est vide.
    pub async fn search_subtitles(&self, id: &str, media: Option<usize>, language: &str) -> Result<Vec<crate::subtitles::RemoteSubtitle>> {
        let code = server_language(language).ok_or_else(|| anyhow!(crate::i18n::tr("subtitles.unknownLanguage")))?;
        let source = self.source_id(id, media).await?;
        let v = self
            .json(&format!(
                "/Items/{}/RemoteSearch/Subtitles/{code}?MediaSourceId={}",
                urlencoding::encode(id),
                urlencoding::encode(&source)
            ))
            .await?;
        Ok(remote_subtitles(&v, language))
    }

    /// Ajoute au titre le sous-titre trouvé : `POST /Items/{id}/RemoteSearch/Subtitles/{subtitleId}`. Emby rend le
    /// numéro de la nouvelle piste (`NewIndex`) ; Jellyfin ne rend rien et relit le titre ensuite, en arrière-plan.
    pub async fn add_subtitle(&self, id: &str, media: Option<usize>, subtitle_id: &str) -> Result<Option<u64>> {
        let source = self.source_id(id, media).await?;
        let path = format!(
            "/Items/{}/RemoteSearch/Subtitles/{}?MediaSourceId={}",
            urlencoding::encode(id),
            urlencoding::encode(subtitle_id),
            urlencoding::encode(&source)
        );
        let resp = self.send(reqwest::Method::POST, &path).send().await?.error_for_status()?;
        let body = resp.text().await.unwrap_or_default();
        Ok(serde_json::from_str::<Value>(&body).ok().and_then(|v| v["NewIndex"].as_u64()))
    }

    /// Comptes du serveur (administrateur), avec leur droit de télécharger.
    pub async fn users(&self) -> Result<Vec<ServerUser>> {
        let v = self.json("/Users").await?;
        Ok(v.as_array().map(|list| list.iter().map(|u| server_user(u, &self.base)).collect()).unwrap_or_default())
    }

    /// Donne ou retire à un compte le droit de télécharger (administrateur). Jellyfin et Emby remplacent toute
    /// la politique du compte : elle est relue, seul ce droit change.
    pub async fn set_download(&self, user_id: &str, allowed: bool) -> Result<()> {
        if user_id.is_empty() || !user_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            bail!(crate::i18n::tr("users.unknown"));
        }
        let user = self.json(&format!("/Users/{user_id}")).await?;
        let policy = with_download(&user["Policy"], allowed).ok_or_else(|| anyhow!(crate::i18n::tr("users.unknown")))?;
        self.send(reqwest::Method::POST, &format!("/Users/{user_id}/Policy"))
            .json(&policy)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    async fn json(&self, path: &str) -> Result<Value> {
        Ok(self.get(path).send().await?.error_for_status()?.json().await?)
    }

    /// Une seule marque pour tout le serveur, qui ne date pas ses bibliothèques : le nombre de titres et le dernier ajouté.
    pub async fn library_marks(&self) -> Result<std::collections::HashMap<String, String>> {
        let types = "Movie,Series,Episode,Audio";
        let v = self
            .json(&format!("/Users/{}/Items?Recursive=true&IncludeItemTypes={types}&StartIndex=0&Limit=1&SortBy=DateCreated&SortOrder=Descending", self.uid()))
            .await?;
        Ok(std::collections::HashMap::from([("*".to_owned(), format!("{} {}", v["TotalRecordCount"], v["Items"][0]["Id"]))]))
    }

    async fn items(&self, path: &str) -> Result<Vec<Item>> {
        let v = self.json(path).await?;
        let list = if v.is_array() { v.as_array().cloned() } else { v["Items"].as_array().cloned() };
        // Un épisode sans fichier (« Afficher les épisodes manquants » du compte) ne se lit pas : voir `missing_episodes`.
        let shown = |i: &&Value| kind_of(i["Type"].as_str().unwrap_or("")) != "folder" && !is_missing(i);
        Ok(list.unwrap_or_default().iter().filter(shown).map(|i| self.to_item(i)).collect())
    }

    /// Les épisodes d'une saison que le serveur connaît sans en avoir le fichier : numéro, titre, résumé, image et date
    /// de sortie. Jellyfin ne les donne qu'aux comptes qui affichent les épisodes manquants.
    pub async fn missing_episodes(&self, show: &str, season: u32) -> Result<Vec<MissingEpisode>> {
        let path = format!("/Shows/{show}/Episodes?UserId={}&Season={season}&IsMissing=true&Fields=Overview,PremiereDate", self.uid());
        let v = self.json(&path).await?;
        let list = v["Items"].as_array().map(Vec::as_slice).unwrap_or_default();
        Ok(list
            .iter()
            .filter(|e| is_missing(e))
            .filter_map(|e| {
                let image = str_of(&e["ImageTags"]["Primary"]).and_then(|tag| Some(self.image(e["Id"].as_str()?, "Primary", &tag, 500)));
                Some((e["IndexNumber"].as_u64()? as u32, str_of(&e["Name"]), str_of(&e["Overview"]), image, str_of(&e["PremiereDate"])))
            })
            .collect())
    }

    fn uid(&self) -> &str {
        &self.user_id
    }

    /// Image d'un élément (`kind` : Primary, Backdrop, Thumb, Logo), réduite par le serveur.
    fn image(&self, id: &str, kind: &str, tag: &str, width: u32) -> String {
        format!("{}/Items/{id}/Images/{kind}?maxWidth={width}&quality=90&tag={tag}", self.base)
    }

    /// Fond de la fiche, en grande taille et en 1920 points de large (voir `ItemDetail::backdrop_1080`) ; sans fond
    /// propre, celui de la liste (série ou saison parente).
    fn hero_backdrops(&self, v: &Value, item: &Item) -> (Option<String>, Option<String>) {
        let at = |width| v["BackdropImageTags"][0].as_str().map(|t| self.image(&item.rating_key, "Backdrop", t, width)).or_else(|| item.backdrop.clone());
        (at(2560), at(1920))
    }

    fn to_item(&self, v: &Value) -> Item {
        let id = v["Id"].as_str().unwrap_or_default().to_string();
        let kind = kind_of(v["Type"].as_str().unwrap_or(""));
        let tag = |k: &str| v["ImageTags"][k].as_str();
        let own_primary = tag("Primary").map(|t| self.image(&id, "Primary", t, 400));
        let poster = match kind {
            "episode" => str_of(&v["SeriesId"])
                .zip(v["SeriesPrimaryImageTag"].as_str())
                .map(|(sid, t)| self.image(&sid, "Primary", t, 400))
                .or(own_primary.clone()),
            "track" => str_of(&v["AlbumId"])
                .zip(v["AlbumPrimaryImageTag"].as_str())
                .map(|(aid, t)| self.image(&aid, "Primary", t, 400))
                .or(own_primary.clone()),
            "season" => own_primary.clone().or_else(|| {
                str_of(&v["SeriesId"]).zip(v["SeriesPrimaryImageTag"].as_str()).map(|(sid, t)| self.image(&sid, "Primary", t, 400))
            }),
            _ => own_primary.clone(),
        };
        let backdrop = v["BackdropImageTags"][0]
            .as_str()
            .map(|t| self.image(&id, "Backdrop", t, 1600))
            .or_else(|| {
                str_of(&v["ParentBackdropItemId"])
                    .zip(v["ParentBackdropImageTags"][0].as_str())
                    .map(|(pid, t)| self.image(&pid, "Backdrop", t, 1600))
            });
        // Logo du titre, ou de la série pour un épisode et une saison (Jellyfin les a presque toujours).
        let logo = tag("Logo").map(|t| self.image(&id, "Logo", t, 800)).or_else(|| {
            str_of(&v["ParentLogoItemId"]).zip(v["ParentLogoImageTag"].as_str()).map(|(pid, t)| self.image(&pid, "Logo", t, 800))
        });
        let thumb = match kind {
            "episode" => own_primary.clone(),
            _ => tag("Thumb").map(|t| self.image(&id, "Thumb", t, 640)).or_else(|| backdrop.clone()),
        };
        let user = &v["UserData"];
        let artist = str_of(&v["AlbumArtist"]).or_else(|| v["Artists"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(", ")));
        let subtitle = match kind {
            "episode" => Some(format!(
                "{} · S{}E{}",
                v["SeriesName"].as_str().unwrap_or_default(),
                v["ParentIndexNumber"].as_u64().unwrap_or(0),
                v["IndexNumber"].as_u64().unwrap_or(0)
            )),
            "season" => str_of(&v["SeriesName"]),
            "album" | "track" => artist.clone(),
            "playlist" | "collection" => v["ChildCount"].as_u64().or(v["RecursiveItemCount"].as_u64()).map(|n| {
                let one = n == 1 || (n == 0 && crate::i18n::language() == "fr");
                let key = if one { "plex.itemCount_one" } else { "plex.itemCount_other" };
                crate::i18n::tr_with(key, &[("count", &n.to_string())])
            }),
            _ => None,
        };
        let (show_title, show_key) = match kind {
            "episode" | "season" => (str_of(&v["SeriesName"]), str_of(&v["SeriesId"])),
            "album" | "track" => (artist.clone(), str_of(&v["AlbumArtists"][0]["Id"]).or_else(|| str_of(&v["ArtistItems"][0]["Id"]))),
            _ => (None, None),
        };
        let link = crate::plex::Link {
            ids: external_ids(&v["ProviderIds"], kind),
            show_ids: Vec::new(),
            sort_title: None,
            added_at: v["DateCreated"].as_str().and_then(iso_ms),
            released: str_of(&v["PremiereDate"]).map(|d| d.chars().take(10).collect()),
            view_count: user["PlayCount"].as_u64().unwrap_or(0) as u32,
            leaves: v["RecursiveItemCount"].as_u64().map(|n| n as u32),
        };
        Item {
            origin: None,
            link,
            last_played: v["UserData"]["LastPlayedDate"].as_str().and_then(iso_ms),
            playlist_item_id: str_of(&v["PlaylistItemId"]),
            // Ni Jellyfin ni Emby ne disent ce qu'est un album : six titres et moins d'une demi-heure, c'est un single ou un EP.
            release: (kind == "album"
                && matches!(v["ChildCount"].as_u64().or(v["RecursiveItemCount"].as_u64()), Some(1..=6))
                && ms(&v["RunTimeTicks"]).is_none_or(|d| d < 30 * 60_000))
            .then_some("single"),
            rating_key: id,
            kind: kind.into(),
            title: v["Name"].as_str().unwrap_or_default().into(),
            subtitle,
            year: v["ProductionYear"].as_i64().map(|y| y as i32),
            summary: str_of(&v["Overview"]),
            poster,
            logo,
            logo_guid: None,
            thumb,
            backdrop,
            index: v["IndexNumber"].as_u64().map(|n| n as u32),
            parent_index: v["ParentIndexNumber"].as_u64().map(|n| n as u32),
            show_title,
            show_key,
            season_key: if kind == "episode" { str_of(&v["SeasonId"]) } else { None },
            album_title: if kind == "track" { str_of(&v["Album"]) } else { None },
            album_key: if kind == "track" { str_of(&v["AlbumId"]) } else { None },
            duration_ms: ms(&v["RunTimeTicks"]),
            view_offset_ms: ms(&user["PlaybackPositionTicks"]),
            watched: user["Played"].as_bool().unwrap_or(false),
            unwatched_count: user["UnplayedItemCount"].as_u64().map(|n| n as u32).filter(|_| matches!(kind, "show" | "season")),
            content_rating: str_of(&v["OfficialRating"]),
            rating: v["CommunityRating"].as_f64().map(|r| r as f32),
            // Jellyfin n'a pas d'étoiles : « J'aime » vaut 5 étoiles, « Je n'aime pas » 1.
            user_rating: user["Likes"].as_bool().map(|l| if l { 10.0 } else { 2.0 }),
            genres: v["Genres"].as_array().map(|g| g.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect()).unwrap_or_default(),
            resolution: None,
            playable: matches!(kind, "movie" | "episode" | "track"),
            smart: false,
        }
    }

    // ---------- Accueil et bibliothèques ----------

    /// En cours (films et épisodes), puis les épisodes suivants des séries commencées.
    pub async fn on_deck(&self) -> Result<Vec<Item>> {
        let resume_path = format!("/Users/{}/Items/Resume?Limit=24&MediaTypes=Video&{FIELDS}", self.uid());
        let next_path = format!("/Shows/NextUp?UserId={}&Limit=24&{FIELDS}", self.uid());
        let (resume, next) = tokio::join!(self.items(&resume_path), self.items(&next_path));
        let mut items = resume?;
        let shows: Vec<String> = items.iter().filter_map(|i| i.show_key.clone()).collect();
        items.extend(next.unwrap_or_default().into_iter().filter(|i| i.show_key.as_ref().is_none_or(|k| !shows.contains(k))));
        Ok(items)
    }

    pub async fn recently_added(&self) -> Result<Vec<Item>> {
        self.items(&format!("/Users/{}/Items/Latest?Limit=30&{FIELDS}", self.uid())).await
    }

    /// Contenu d'une bibliothèque. `kind` (types de Plex) : 8 artistes, 9 albums, 10 titres ; sinon
    /// films et séries (une bibliothèque Jellyfin « mixte » mêle les deux).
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
        let types = item_types(kind);
        let (field, order) = sort.and_then(|s| s.split_once(':')).unwrap_or((sort.unwrap_or("titleSort"), "asc"));
        let (by, extra) = match field {
            "addedAt" => ("DateCreated", ""),
            "lastViewedAt" => ("DatePlayed", "&IsPlayed=true"),
            "viewCount" => ("PlayCount", ""),
            "originallyAvailableAt" => ("PremiereDate", ""),
            "year" => ("ProductionYear,SortName", ""),
            "rating" => ("CriticRating", ""),
            "audienceRating" => ("CommunityRating", ""),
            "contentRating" => ("OfficialRating", ""),
            "duration" => ("Runtime", ""),
            "random" => ("Random", ""),
            _ => ("SortName", ""),
        };
        let order = if order == "desc" { "Descending" } else { "Ascending" };
        let genre = list_filters(genre, filters);
        let v = self
            .json(&format!(
                "/Users/{}/Items?ParentId={key}&Recursive=true&IncludeItemTypes={types}&StartIndex={start}&Limit={size}&SortBy={by}&SortOrder={order}{extra}{genre}&{FIELDS}",
                self.uid()
            ))
            .await?;
        let items = v["Items"].as_array().cloned().unwrap_or_default().iter().map(|i| self.to_item(i)).collect();
        Ok(Page { items, total: v["TotalRecordCount"].as_u64().unwrap_or(0) as u32 })
    }

    /// Titres par première lettre, pour le bandeau des lettres. Jellyfin et Emby ne donnent pas ce décompte (Plex :
    /// `firstCharacter`) : la liste entière est lue dans l'ordre du titre de tri, avec le genre et les filtres de
    /// `section_items`, mais réduite au titre de tri (ni images ni données de l'utilisateur : quelques centaines de Ko
    /// pour 1 500 films, en une demande). On en tire les suites de titres de même initiale, dans l'ordre du serveur :
    /// chaque lettre a ainsi sa place exacte dans la liste affichée, même si le serveur range les initiales
    /// accentuées après le Z.
    pub async fn first_characters(&self, key: &str, kind: Option<u32>, genre: Option<&str>, filters: &[(String, String)]) -> Result<Vec<LetterCount>> {
        const PAGE: usize = 5000;
        let types = item_types(kind);
        let query = list_filters(genre, filters);
        let mut names = Vec::new();
        loop {
            let v = self
                .json(&format!(
                    "/Users/{}/Items?ParentId={key}&Recursive=true&IncludeItemTypes={types}&StartIndex={}&Limit={PAGE}&SortBy=SortName&SortOrder=Ascending{query}&Fields=SortName&EnableImages=false&EnableUserData=false",
                    self.uid(),
                    names.len()
                ))
                .await?;
            let page = v["Items"].as_array().cloned().unwrap_or_default();
            names.extend(page.iter().map(|i| i["SortName"].as_str().or(i["Name"].as_str()).unwrap_or_default().to_owned()));
            let total = v["TotalRecordCount"].as_u64().unwrap_or(0) as usize;
            if page.len() < PAGE || names.len() >= total {
                break;
            }
        }
        Ok(letter_runs(names.iter().map(String::as_str)))
    }

    /// Filtres et tris d'une bibliothèque, avec les noms de ceux de Plex (l'interface les traduit).
    pub async fn section_filters(&self, _key: &str, _kind: &str) -> Result<SectionFilters> {
        let field = |id: &str, boolean| FilterField { id: id.into(), title: id.into(), boolean };
        let sort = |key: &str, desc| SortField { key: key.into(), title: key.into(), desc };
        Ok(SectionFilters {
            filters: vec![
                field("unwatched", true),
                field("inProgress", true),
                field("favorite", true),
                field("genre", false),
                field("year", false),
                field("decade", false),
                field("contentRating", false),
                field("studio", false),
                field("label", false),
            ],
            sorts: vec![
                sort("titleSort", false),
                sort("year", true),
                sort("originallyAvailableAt", true),
                sort("rating", true),
                sort("audienceRating", true),
                sort("contentRating", false),
                sort("duration", true),
                sort("viewCount", true),
                sort("addedAt", true),
                sort("lastViewedAt", true),
                sort("random", false),
            ],
            ..Default::default()
        })
    }

    /// Valeurs d'un filtre, tirées des titres de la bibliothèque.
    pub async fn filter_values(&self, key: &str, kind: &str, filter: &str) -> Result<Vec<FilterValue>> {
        let types = match kind {
            "show" => "Series",
            "album" => "MusicAlbum",
            _ => "Movie",
        };
        if filter == "studio" {
            let v = self.json(&format!("/Studios?ParentId={key}&UserId={}&IncludeItemTypes={types}&Recursive=true", self.uid())).await?;
            let list = v["Items"].as_array().cloned().unwrap_or_default();
            return Ok(list
                .iter()
                .map(|s| FilterValue { id: str_of(&s["Id"]).unwrap_or_default(), title: str_of(&s["Name"]).unwrap_or_default() })
                .collect());
        }
        let v = self.json(&format!("/Items/Filters?UserId={}&ParentId={key}&IncludeItemTypes={types}", self.uid())).await?;
        let names = |field: &str| -> Vec<String> {
            v[field].as_array().map(|l| l.iter().filter_map(|x| x.as_str().map(String::from).or_else(|| x.as_u64().map(|n| n.to_string()))).collect()).unwrap_or_default()
        };
        let same = |list: Vec<String>| list.into_iter().map(|n| FilterValue { id: n.clone(), title: n }).collect();
        let mut years: Vec<u32> = names("Years").iter().filter_map(|y| y.parse().ok()).collect();
        years.sort_unstable_by(|a, b| b.cmp(a));
        Ok(match filter {
            "genre" => same(names("Genres")),
            "contentRating" => same(names("OfficialRatings")),
            "label" => same(names("Tags")),
            "year" => same(years.iter().map(u32::to_string).collect()),
            "decade" => {
                let mut decades: Vec<u32> = years.iter().map(|y| y / 10 * 10).collect();
                decades.dedup();
                decades.into_iter().map(|d| FilterValue { id: d.to_string(), title: format!("{d}s") }).collect()
            }
            _ => Vec::new(),
        })
    }

    /// Rangées d'une bibliothèque, comme celles de Plex.
    pub async fn section_hubs(&self, key: &str) -> Result<Vec<Hub>> {
        let u = self.uid();
        let music = self.json(&format!("/Users/{u}/Items/{key}")).await.ok().and_then(|v| str_of(&v["CollectionType"])).as_deref() == Some("music");
        let tr = |k: &str| crate::i18n::tr(&format!("jellyfin.hubs.{k}"));
        let rows: Vec<(String, &str, String)> = if music {
            vec![
                (tr("recentAlbums"), "jellyfin.recent", format!("/Users/{u}/Items/Latest?ParentId={key}&Limit=24&IncludeItemTypes=MusicAlbum&{FIELDS}")),
                (tr("recentlyPlayed"), "jellyfin.played", format!("/Users/{u}/Items?ParentId={key}&Recursive=true&IncludeItemTypes=MusicAlbum&SortBy=DatePlayed&SortOrder=Descending&IsPlayed=true&Limit=24&{FIELDS}")),
                (tr("playlists"), "plexr.playlists", format!("/Users/{u}/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio&{FIELDS}")),
            ]
        } else {
            vec![
                (tr("continue"), "jellyfin.inprogress", format!("/Users/{u}/Items/Resume?ParentId={key}&Limit=24&{FIELDS}")),
                (tr("nextUp"), "jellyfin.nextup", format!("/Shows/NextUp?UserId={u}&ParentId={key}&Limit=24&{FIELDS}")),
                (tr("latest"), "jellyfin.recent", format!("/Users/{u}/Items/Latest?ParentId={key}&Limit=24&{FIELDS}")),
                (tr("topRated"), "jellyfin.toprated", format!("/Users/{u}/Items?ParentId={key}&Recursive=true&IncludeItemTypes=Movie,Series&SortBy=CommunityRating&SortOrder=Descending&Limit=24&{FIELDS}")),
                (tr("rediscover"), "jellyfin.rediscover", format!("/Users/{u}/Items?ParentId={key}&Recursive=true&IncludeItemTypes=Movie,Series&IsPlayed=true&SortBy=Random&Limit=24&{FIELDS}")),
            ]
        };
        let lists = futures::future::join_all(rows.iter().map(|(_, _, path)| self.items(path))).await;
        Ok(rows
            .into_iter()
            .zip(lists)
            .filter_map(|((title, identifier, _), items)| {
                let items = items.ok()?;
                (!items.is_empty()).then(|| Hub { title, identifier: identifier.into(), items })
            })
            .collect())
    }

    /// Genres d'une bibliothèque, chacun avec quelques affiches de ses titres les mieux notés. `kind` : 9 pour les styles
    /// de musique, que Jellyfin et Emby rangent à part des genres de la vidéo.
    pub async fn genres(&self, key: &str, kind: Option<u32>) -> Result<Vec<Genre>> {
        let list = if kind == Some(9) { "MusicGenres" } else { "Genres" };
        let v = self.json(&format!("/{list}?ParentId={key}&UserId={}&Fields=ItemCounts", self.uid())).await?;
        let list = v["Items"].as_array().cloned().unwrap_or_default();
        use futures::stream::StreamExt;
        let out: Vec<Option<Genre>> = futures::stream::iter(list.into_iter().map(|g| async move {
            // Un genre est désigné par son nom, comme dans les valeurs du filtre (`filter_values`) : une catégorie ouvre
            // la bibliothèque avec ce filtre.
            let id = g["Name"].as_str().unwrap_or_default().to_string();
            let page = self.section_items(key, 0, 4, kind, Some(&id), Some("audienceRating:desc"), &[]).await.ok()?;
            (page.total > 0).then(|| Genre {
                id: id.clone(),
                title: g["Name"].as_str().unwrap_or_default().into(),
                count: page.total,
                posters: page.items.iter().filter_map(|i| i.poster.clone()).collect(),
                backdrop: page.items.iter().find_map(|i| i.backdrop.clone()),
            })
        }))
        .buffered(crate::plex::GENRES_AT_ONCE)
        .collect()
        .await;
        let mut genres = out.into_iter().flatten().collect();
        if kind == Some(9) {
            crate::plex::order_styles(&mut genres);
        }
        Ok(genres)
    }

    pub async fn playlists(&self, _section: &str) -> Result<Vec<Item>> {
        self.items(&format!("/Users/{}/Items?IncludeItemTypes=Playlist&Recursive=true&MediaTypes=Audio&{FIELDS}", self.uid())).await
    }

    /// Playlists où figure un artiste ou un morceau cherché (voir `playlist_search`).
    pub async fn playlists_with(&self, section: &str, query: &str) -> Result<Vec<Item>> {
        self.holding(self.playlists(section).await?, Wanted::Text(query)).await
    }

    /// Toutes les playlists audio où figure cet artiste.
    pub async fn artist_playlists(&self, name: &str) -> Result<Vec<Item>> {
        self.holding(self.playlists("").await?, Wanted::Artist(name)).await
    }

    async fn holding(&self, playlists: Vec<Item>, wanted: Wanted<'_>) -> Result<Vec<Item>> {
        let account = format!("{} {}", self.base, self.uid());
        let load = |id: String| async move {
            let v = self.json(&format!("/Playlists/{id}/Items?UserId={}&EnableImages=false&EnableUserData=false", self.uid())).await?;
            let mut names = Names::default();
            for i in v["Items"].as_array().into_iter().flatten() {
                names.titles.extend(str_of(&i["Name"]));
                names.artists.extend(str_of(&i["AlbumArtist"]));
                names.artists.extend(i["Artists"].as_array().into_iter().flatten().filter_map(str_of));
            }
            Ok(names)
        };
        Ok(crate::playlist_search::holding(&account, wanted, playlists, load).await)
    }

    // ---------- Collections : « Ajouter à la collection » ----------

    /// Chez Jellyfin, les collections ne dépendent pas d'une bibliothèque : toutes sont proposées.
    pub async fn collection_choices(&self, _id: &str) -> Result<Vec<Item>> {
        self.collections("").await
    }

    pub async fn add_to_collection(&self, id: &str, collection: &str) -> Result<()> {
        self.send(reqwest::Method::POST, &format!("/Collections/{collection}/Items?ids={id}")).send().await?.error_for_status()?;
        Ok(())
    }

    pub async fn create_collection(&self, id: &str, title: &str) -> Result<()> {
        self.send(reqwest::Method::POST, &format!("/Collections?name={}&ids={id}", urlencoding::encode(title)))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    // ---------- Playlists : « Ajouter à une playlist » ----------

    /// Playlists de musique de l'utilisateur.
    pub async fn playlist_choices(&self) -> Result<Vec<Item>> {
        self.playlists("").await
    }

    /// Ajoute un titre, un album ou un artiste à une playlist (le serveur en reprend tous les titres).
    pub async fn add_to_playlist(&self, id: &str, playlist: &str) -> Result<()> {
        let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if !ok(playlist) || !ok(id) {
            bail!("élément inconnu");
        }
        self.send(reqwest::Method::POST, &format!("/Playlists/{playlist}/Items?ids={id}&userId={}", self.uid()))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Retire un titre d'une playlist. `entry` : son entrée dans la playlist (`Item::playlist_item_id`).
    pub async fn remove_from_playlist(&self, playlist: &str, entry: &str) -> Result<()> {
        let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if !ok(playlist) || !ok(entry) {
            bail!("élément inconnu");
        }
        self.send(reqwest::Method::DELETE, &format!("/Playlists/{playlist}/Items?EntryIds={entry}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Change un titre de place dans une playlist : `index`, sa nouvelle place à partir de 0 (`after` ne sert qu'à Plex).
    pub async fn move_in_playlist(&self, playlist: &str, entry: &str, _after: Option<&str>, index: usize) -> Result<()> {
        let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
        if !ok(playlist) || !ok(entry) {
            bail!("élément inconnu");
        }
        self.send(reqwest::Method::POST, &format!("/Playlists/{playlist}/Items/{entry}/Move/{index}"))
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn create_playlist(&self, id: &str, title: &str) -> Result<()> {
        // Paramètres dans l'adresse : Emby ne lit qu'eux, Jellyfin les accepte toujours.
        let path = format!("/Playlists?name={}&ids={id}&userId={}&mediaType=Audio", urlencoding::encode(title), self.uid());
        self.send(reqwest::Method::POST, &path).send().await?.error_for_status()?;
        Ok(())
    }

    /// « Voir les informations » d'un titre : son fichier et son format.
    /// La route jusqu'au serveur, mesurée sans jeton.
    pub async fn playback_link(&self, _id: &str) -> Result<crate::net::Link> {
        let url = format!("{}/System/Info/Public", self.base);
        Ok(crate::net::link(&self.base, || self.http.get(&url)).await)
    }

    /// Le son de plusieurs titres, en une demande.
    pub async fn audio_formats(&self, keys: &[String]) -> Result<std::collections::HashMap<String, crate::plex::AudioFormat>> {
        let ids: Vec<&str> = keys.iter().map(String::as_str).filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).collect();
        if ids.is_empty() {
            return Ok(Default::default());
        }
        let v = self.json(&format!("/Users/{}/Items?Ids={}&Fields=MediaSources&EnableImages=false&EnableUserData=false", self.uid(), ids.join(","))).await?;
        let list = v["Items"].as_array().map(Vec::as_slice).unwrap_or_default();
        Ok(list.iter().filter_map(|i| Some((i["Id"].as_str()?.to_owned(), audio_format(&i["MediaSources"][0])))).collect())
    }

    pub async fn media_info(&self, id: &str) -> Result<crate::plex::MediaInfo> {
        let v = self.json(&format!("/Users/{}/Items/{id}?Fields=MediaSources,Path,DateCreated", self.uid())).await?;
        let source = &v["MediaSources"][0];
        let streams = source["MediaStreams"].as_array().cloned().unwrap_or_default();
        let of = |kind: &'static str| streams.iter().filter(move |s| s["Type"] == kind);
        let audio = of("Audio").find(|s| s["IsDefault"] == true).or_else(|| of("Audio").next()).cloned().unwrap_or_default();
        let video = of("Video").next().cloned().unwrap_or_default();
        let is_video = !video.is_null();
        let text = |v: &Value| v.as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let ticks = |v: &Value| v.as_u64().map(|t| t / 10_000);
        Ok(crate::plex::MediaInfo {
            container: text(&source["Container"]),
            codec: text(&audio["Codec"]),
            bitrate_kbps: source["Bitrate"].as_u64().or_else(|| audio["BitRate"].as_u64()).map(|b| b / 1000),
            channels: audio["Channels"].as_u64(),
            sampling_rate: audio["SampleRate"].as_u64(),
            bit_depth: audio["BitDepth"].as_u64(),
            size_bytes: source["Size"].as_u64(),
            duration_ms: ticks(&v["RunTimeTicks"]).or_else(|| ticks(&source["RunTimeTicks"])),
            file: text(&source["Path"]).or_else(|| text(&v["Path"])),
            added_at: v["DateCreated"].as_str().and_then(iso_ms),
            play_count: v["UserData"]["PlayCount"].as_u64(),
            video: text(&video["DisplayTitle"]),
            frame_rate: video["RealFrameRate"].as_f64().map(|f| format!("{}p", f.round())),
            audio: if is_video { text(&audio["DisplayTitle"]) } else { None },
            subtitles: is_video.then(|| of("Subtitle").count() as u64),
        })
    }

    pub async fn collections(&self, _key: &str) -> Result<Vec<Item>> {
        self.items(&format!("/Users/{}/Items?IncludeItemTypes=BoxSet&Recursive=true&SortBy=SortName&{FIELDS}", self.uid())).await
    }

    pub async fn collection_items(&self, id: &str) -> Result<Vec<Item>> {
        self.items(&format!("/Users/{}/Items?ParentId={id}&SortBy=PremiereDate,SortName&{FIELDS}", self.uid())).await
    }

    pub async fn related(&self, id: &str) -> Result<Vec<Item>> {
        self.items(&format!("/Items/{id}/Similar?UserId={}&Limit=24&{FIELDS}", self.uid())).await
    }

    /// Titres d'un artiste, les plus écoutés du compte d'abord (ces serveurs n'ont pas de popularité), et artistes proches.
    pub async fn artist_extras(&self, id: &str) -> Result<crate::plex::ArtistExtras> {
        let popular_path = format!(
            "/Users/{}/Items?ArtistIds={id}&IncludeItemTypes=Audio&Recursive=true&SortBy=PlayCount,SortName&SortOrder=Descending,Ascending&Limit={}&{FIELDS}",
            self.uid(),
            crate::plex::POPULAR
        );
        let (popular, similar) = tokio::join!(self.items(&popular_path), self.related(id));
        let mut similar = similar.unwrap_or_default();
        similar.retain(|a| a.kind == "artist" && a.rating_key != id);
        Ok(crate::plex::ArtistExtras { popular: popular.unwrap_or_default(), similar, ..Default::default() })
    }

    /// Films et séries où joue une personne, du plus récent au plus ancien.
    pub async fn person_items(&self, id: &str) -> Result<Vec<Item>> {
        self.items(&format!(
            "/Users/{}/Items?PersonIds={id}&Recursive=true&IncludeItemTypes=Movie,Series&SortBy=PremiereDate,ProductionYear&SortOrder=Descending&{FIELDS}",
            self.uid()
        ))
        .await
    }

    /// Films et séries d'une personne connue seulement par son nom (mode unifié).
    pub async fn person_named(&self, name: &str) -> Result<Vec<Item>> {
        self.items(&format!(
            "/Users/{}/Items?Person={}&Recursive=true&IncludeItemTypes=Movie,Series&{FIELDS}",
            self.uid(),
            urlencoding::encode(name)
        ))
        .await
    }

    pub async fn search(&self, query: &str) -> Result<Vec<Item>> {
        self.items(&format!(
            "/Users/{}/Items?searchTerm={}&Recursive=true&IncludeItemTypes=Movie,Series,Episode,MusicArtist,MusicAlbum,Audio&Limit=40&{FIELDS}",
            self.uid(),
            urlencoding::encode(query)
        ))
        .await
    }

    /// Recherche dans une seule bibliothèque. Une demande par type : les morceaux, bien plus nombreux, prendraient sinon
    /// la place des artistes et des albums. Une bibliothèque « mixte » (vue comme des séries) rend aussi ses films.
    pub async fn search_section(&self, key: &str, kind: &str, query: &str) -> Result<Vec<Item>> {
        let types: &[Option<u32>] = if kind == "artist" { &[Some(8), Some(9), Some(10)] } else { &[None] };
        let lists = futures::future::try_join_all(types.iter().map(|&t| async move {
            self.items(&format!(
                "/Users/{}/Items?ParentId={}&searchTerm={}&Recursive=true&IncludeItemTypes={}&Limit=50&{FIELDS}",
                self.uid(),
                urlencoding::encode(key),
                urlencoding::encode(query),
                item_types(t)
            ))
            .await
        }))
        .await?;
        Ok(lists.into_iter().flatten().collect())
    }

    /// Saisons d'une série, épisodes d'une saison, titres d'un album, albums d'un artiste.
    pub async fn children(&self, id: &str) -> Result<Vec<Item>> {
        let u = self.uid();
        let v = self.json(&format!("/Users/{u}/Items/{id}")).await?;
        let path = match v["Type"].as_str().unwrap_or("") {
            "MusicArtist" => format!("/Users/{u}/Items?ArtistIds={id}&IncludeItemTypes=MusicAlbum&Recursive=true&SortBy=PremiereDate&SortOrder=Descending&{FIELDS}"),
            _ => format!("/Users/{u}/Items?ParentId={id}&SortBy=ParentIndexNumber,IndexNumber,SortName&{FIELDS}"),
        };
        self.items(&path).await
    }

    /// Épisodes précédent et suivant.
    pub async fn adjacent(&self, id: &str) -> Result<Adjacent> {
        let u = self.uid();
        let v = self.json(&format!("/Users/{u}/Items/{id}")).await?;
        let Some(series) = str_of(&v["SeriesId"]) else { return Ok(Adjacent { prev: None, next: None }) };
        let eps = self.json(&format!("/Shows/{series}/Episodes?UserId={u}&AdjacentTo={id}")).await?;
        let ids: Vec<String> = eps["Items"].as_array().cloned().unwrap_or_default().iter().filter_map(|e| str_of(&e["Id"])).collect();
        let pos = ids.iter().position(|x| x == id);
        Ok(Adjacent {
            prev: pos.and_then(|p| p.checked_sub(1)).and_then(|p| ids.get(p).cloned()),
            next: pos.and_then(|p| ids.get(p + 1).cloned()),
        })
    }

    // ---------- Fiche ----------

    /// La fiche d'un titre, les pistes préférées de l'utilisateur marquées à la place de celles du serveur.
    async fn item(&self, id: &str) -> Result<Value> {
        let mut v = self.json(&format!("/Users/{}/Items/{id}", self.uid())).await?;
        prefer_tracks(&self.tracks, &mut v);
        Ok(v)
    }

    /// Pour retenir un choix : la clé du titre (voir `track_key`) et la langue de la piste `stream`.
    pub async fn track_ref(&self, id: &str, stream: Option<u64>) -> Result<(String, Option<String>)> {
        let v = self.json(&format!("/Users/{}/Items/{id}", self.uid())).await?;
        let lang = stream
            .and_then(|index| {
                v["MediaSources"].as_array()?.iter().flat_map(|s| s["MediaStreams"].as_array().into_iter().flatten()).find(|s| s["Index"].as_u64() == Some(index))
            })
            .and_then(|s| s["Language"].as_str())
            .and_then(crate::tracks::lang);
        Ok((track_key(&v, id), lang))
    }

    pub async fn metadata(&self, id: &str) -> Result<ItemDetail> {
        let v = self.item(id).await?;
        let item = self.to_item(&v);
        let people = v["People"].as_array().cloned().unwrap_or_default();
        let names = |t: &str| people.iter().filter(|p| p["Type"] == t).filter_map(|p| str_of(&p["Name"])).collect::<Vec<_>>();
        let cast = people
            .iter()
            .filter(|p| p["Type"] == "Actor")
            .take(30)
            .map(|p| CastMember {
                id: str_of(&p["Id"]),
                name: p["Name"].as_str().unwrap_or_default().into(),
                role: str_of(&p["Role"]),
                photo: str_of(&p["Id"]).zip(p["PrimaryImageTag"].as_str()).map(|(pid, t)| self.image(&pid, "Primary", t, 300)),
            })
            .collect();
        let sources = v["MediaSources"].as_array().cloned().unwrap_or_default();
        let streams_of = |source: &Value| source["MediaStreams"].as_array().cloned().unwrap_or_default();
        let video_of = |streams: &[Value]| {
            streams.iter().find(|s| s["Type"] == "Video").map(|s| {
                // D'après la largeur : un film au format large en 4K fait 3840 × 1600, pas « 1600p ».
                let w = s["Width"].as_u64().unwrap_or(0);
                let res = match w {
                    w if w >= 3200 => "4K".to_string(),
                    w if w >= 1800 => "1080p".to_string(),
                    w if w >= 1200 => "720p".to_string(),
                    w if w > 0 => "SD".to_string(),
                    _ => String::new(),
                };
                format!("{res} ({})", s["Codec"].as_str().unwrap_or("").to_uppercase()).trim().to_string()
            })
        };
        let tracks_of = |streams: &[Value], t: &str| {
            streams
                .iter()
                .filter(|s| s["Type"] == t)
                .map(|s| Track {
                    id: s["Index"].as_u64().unwrap_or(0),
                    label: str_of(&s["DisplayTitle"]).unwrap_or_else(|| crate::i18n::tr_with("plex.track", &[("id", &s["Index"].to_string())])),
                    selected: s["IsDefault"].as_bool().unwrap_or(false),
                })
                .collect::<Vec<_>>()
        };
        let versions: Vec<crate::plex::Version> = sources
            .iter()
            .map(|source| {
                let streams = streams_of(source);
                let video = video_of(&streams);
                // Débit en b/s chez Jellyfin.
                let rate = source["Bitrate"].as_u64().map(|b| crate::plex::bitrate_label(b / 1000));
                let label = [video.clone(), rate].into_iter().flatten().collect::<Vec<_>>().join(" · ");
                crate::plex::Version {
                    label,
                    video,
                    audio_tracks: tracks_of(&streams, "Audio"),
                    subtitle_tracks: tracks_of(&streams, "Subtitle"),
                }
            })
            .collect();
        let streams = sources.first().map(streams_of).unwrap_or_default();
        let video = video_of(&streams);
        let tracks = |t: &str| tracks_of(&streams, t);
        // Jellyfin et Emby : la note du public (TMDB ou IMDb selon le fournisseur) et celle de la presse
        // (Rotten Tomatoes, en pourcentage).
        let mut site_ratings = Vec::new();
        if let Some(r) = v["CommunityRating"].as_f64().filter(|r| *r > 0.0) {
            site_ratings.push(crate::plex::SiteRating { source: "community", value: r as f32, good: true });
        }
        if let Some(r) = v["CriticRating"].as_f64().filter(|r| *r > 0.0) {
            site_ratings.push(crate::plex::SiteRating { source: "rtCritic", value: r as f32 / 10.0, good: r >= 60.0 });
        }
        let (backdrop_hd, backdrop_1080) = self.hero_backdrops(&v, &item);
        Ok(ItemDetail {
            site_ratings,
            imdb_id: str_of(&v["ProviderIds"]["Imdb"]),
            tagline: str_of(&v["Taglines"][0]),
            original_title: str_of(&v["OriginalTitle"]).filter(|o| *o != item.title),
            backdrop_hd,
            backdrop_1080,
            studio: str_of(&v["Studios"][0]["Name"]),
            release_date: str_of(&v["PremiereDate"]).map(|d| d.chars().take(10).collect()),
            directors: names("Director"),
            writers: names("Writer"),
            cast,
            video,
            audio_tracks: tracks("Audio"),
            subtitle_tracks: tracks("Subtitle"),
            versions,
            item,
        })
    }

    // ---------- Lecture ----------

    /// Jeton dans l'adresse, pour ce que lit le lecteur vidéo ou la page, sans en-tête possible. `ApiKey` : Jellyfin, qui
    /// ne lit plus l'ancien nom par défaut ; `api_key` : Emby, et les Jellyfin anciens.
    fn key_query(&self) -> String {
        format!("ApiKey={0}&api_key={0}", self.token)
    }

    fn stream_url(&self, id: &str, source: &str) -> String {
        format!("{}/Videos/{id}/stream?static=true&mediaSourceId={source}&api_key={}", self.base, self.token)
    }

    /// Adresse de téléchargement du fichier d'origine, celle de l'interface web du serveur : il y vérifie lui-même le
    /// droit de télécharger, et un proxy inverse peut limiter ces téléchargements sans toucher aux lectures. Un film ou
    /// un épisode : sa première version, comme pour la lecture. Le jeton n'y est pas : il va dans l'en-tête (`auth`).
    pub async fn download_url(&self, id: &str, music: bool) -> Result<String> {
        let source = if music { None } else { self.item(id).await?["MediaSources"][0]["Id"].as_str().map(str::to_owned) };
        let source = source.as_deref().unwrap_or(id);
        // Jellyfin : chaque version est un titre, à demander par son identifiant. Emby (titres numérotés) : par `mediaSourceId`.
        let guid = |s: &str| s.len() == 32 && s.bytes().all(|b| b.is_ascii_hexdigit());
        let path = if guid(id) && guid(source) { source } else { id };
        Ok(format!("{}/Items/{path}/Download?mediaSourceId={}", self.base, urlencoding::encode(source)))
    }

    /// Lecture directe : le fichier d'origine et ses pistes (numérotées comme dans mpv).
    /// Segments du serveur (Jellyfin 10.10 et plus, remplis par exemple par le plugin Intro Skipper) :
    /// intro et générique (« Outro »). Sans segments, rien.
    /// Miniatures d'aperçu (« trickplay », Jellyfin 10.9 et plus) : des planches de vignettes,
    /// dans la plus petite largeur disponible.
    pub async fn previews(&self, id: &str, media: Option<usize>) -> Result<Option<crate::plex::Previews>> {
        let v = self.json(&format!("/Users/{}/Items/{id}?Fields=Trickplay", self.uid())).await?;
        let index = media.filter(|&i| v["MediaSources"][i].is_object()).unwrap_or(0);
        let source_id = v["MediaSources"][index]["Id"].as_str().unwrap_or(id).to_string();
        let Some(sizes) = v["Trickplay"][&source_id].as_object() else { return Ok(None) };
        let Some((width, info)) = sizes.iter().filter_map(|(w, i)| Some((w.parse::<u32>().ok()?, i))).min_by_key(|(w, _)| *w) else {
            return Ok(None);
        };
        let n = |k: &str| info[k].as_u64().unwrap_or(0) as u32;
        Ok(Some(crate::plex::Previews {
            kind: "tiles",
            url: format!(
                "{}/Videos/{id}/Trickplay/{width}/{{index}}.jpg?MediaSourceId={source_id}&{}",
                self.base, self.key_query()
            ),
            interval_ms: info["Interval"].as_u64().unwrap_or(10_000),
            width: n("Width"),
            height: n("Height"),
            columns: n("TileWidth").max(1),
            rows: n("TileHeight").max(1),
            count: n("ThumbnailCount"),
        }))
    }

    pub async fn markers(&self, id: &str) -> Result<Vec<Marker>> {
        let Ok(v) = self.json(&format!("/MediaSegments/{id}")).await else { return self.chapter_markers(id).await };
        Ok(v["Items"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|s| {
                        let kind = match s["Type"].as_str()? {
                            "Intro" => "intro",
                            "Outro" => "credits",
                            "Recap" => "recap",
                            "Preview" => "preview",
                            "Commercial" => "commercial",
                            _ => return None,
                        };
                        let (start, end) = (s["StartTicks"].as_u64()? / 10_000, s["EndTicks"].as_u64()? / 10_000);
                        (end > start).then(|| Marker { kind: kind.into(), start_ms: start, end_ms: end })
                    })
                    .collect()
            })
            .unwrap_or_default())
    }

    /// Emby : l'intro et le générique sont des chapitres marqués (`IntroStart`, `IntroEnd`, `CreditsStart`).
    async fn chapter_markers(&self, id: &str) -> Result<Vec<Marker>> {
        let Ok(v) = self.json(&format!("/Users/{}/Items/{id}?Fields=Chapters", self.uid())).await else { return Ok(Vec::new()) };
        Ok(chapter_markers(&v))
    }

    /// Bande-annonce : un fichier local du serveur, sinon un lien YouTube de la fiche ; et
    /// l'identifiant TMDB pour chercher en ligne à défaut.
    pub async fn trailer(&self, id: &str) -> Result<TrailerSource> {
        let v = self.json(&format!("/Users/{}/Items/{id}", self.uid())).await?;
        let mut local = Vec::new();
        if v["LocalTrailerCount"].as_u64().unwrap_or(0) > 0 {
            if let Ok(list) = self.json(&format!("/Users/{}/Items/{id}/LocalTrailers", self.uid())).await {
                local = list
                    .as_array()
                    .map(|a| a.iter().filter_map(|t| Some((str_of(&t["Id"])?, str_of(&t["Name"]).unwrap_or_default()))).collect())
                    .unwrap_or_default();
            }
        }
        let youtube = v["RemoteTrailers"]
            .as_array()
            .and_then(|a| a.iter().find_map(|t| crate::plex::youtube_id(t["Url"].as_str()?)));
        let tmdb_id = str_of(&v["ProviderIds"]["Tmdb"]);
        let tmdb_kind = Some(if v["Type"] == "Series" { "tv" } else { "movie" });
        Ok(TrailerSource { local, youtube, tmdb_kind, tmdb_id })
    }

    pub async fn play_info(&self, id: &str, media: Option<usize>, audio: Option<u64>, subtitle: Option<u64>) -> Result<PlayInfo> {
        let v = self.item(id).await?;
        let index = media.filter(|&i| v["MediaSources"][i].is_object()).unwrap_or(0);
        let source = &v["MediaSources"][index];
        let source_id = source["Id"].as_str().unwrap_or(id).to_string();
        let streams = source["MediaStreams"].as_array().cloned().unwrap_or_default();
        let audios: Vec<&Value> = streams.iter().filter(|s| s["Type"] == "Audio").collect();
        let aid = match audio {
            Some(i) => audios.iter().position(|s| s["Index"].as_u64() == Some(i)),
            None => audios.iter().position(|s| s["IsDefault"].as_bool() == Some(true)),
        }
        .map(|i| i + 1);
        let subs: Vec<&Value> = streams.iter().filter(|s| s["Type"] == "Subtitle").collect();
        let embedded: Vec<&&Value> = subs.iter().filter(|s| !s["IsExternal"].as_bool().unwrap_or(false)).collect();
        let external: Vec<&&Value> = subs.iter().filter(|s| s["IsExternal"].as_bool().unwrap_or(false)).collect();
        let wanted = match subtitle {
            Some(0) => None,
            Some(i) => Some(i),
            None => subs.iter().find(|s| s["IsDefault"].as_bool() == Some(true) || s["IsForced"].as_bool() == Some(true)).and_then(|s| s["Index"].as_u64()),
        };
        let sid = match wanted {
            None => "no".to_string(),
            Some(i) => embedded
                .iter()
                .position(|s| s["Index"].as_u64() == Some(i))
                .map(|p| p + 1)
                .or_else(|| external.iter().position(|s| s["Index"].as_u64() == Some(i)).map(|p| embedded.len() + p + 1))
                .map_or_else(|| "auto".to_string(), |n| n.to_string()),
        };
        let sub_tracks: Vec<SubFile> = external
            .iter()
            .map(|s| {
                let codec = s["Codec"].as_str().unwrap_or("srt").to_string();
                SubFile {
                    url: format!(
                        "{}/Videos/{id}/{source_id}/Subtitles/{}/Stream.{codec}?api_key={}",
                        self.base,
                        s["Index"].as_u64().unwrap_or(0),
                        self.token
                    ),
                    codec,
                    language: str_of(&s["Language"]),
                    title: str_of(&s["DisplayTitle"]),
                }
            })
            .collect();
        let (title, subtitle_line) = match (v["Type"].as_str(), str_of(&v["SeriesName"])) {
            (Some("Episode"), Some(show)) => (
                show,
                Some(crate::plex::episode_line(
                    v["ParentIndexNumber"].as_u64().unwrap_or(0) as u32,
                    v["IndexNumber"].as_u64().unwrap_or(0) as u32,
                    v["Name"].as_str().unwrap_or_default(),
                )),
            ),
            _ => (v["Name"].as_str().unwrap_or_default().to_string(), v["ProductionYear"].as_i64().map(|y| y.to_string())),
        };
        Ok(PlayInfo {
            url: self.stream_url(id, &source_id),
            title,
            subtitle: subtitle_line,
            offset_ms: ms(&v["UserData"]["PlaybackPositionTicks"]).unwrap_or(0),
            duration_ms: ms(&v["RunTimeTicks"]).unwrap_or(0),
            aid,
            sid,
            sub_files: sub_tracks.iter().map(|s| s.url.clone()).collect(),
            sub_tracks,
        })
    }

    /// Flux converti par le serveur (HLS, H.264 / AAC, 1080p), quand l'appareil ne lit pas le fichier.
    pub async fn web_stream(
        &self,
        id: &str,
        media: Option<usize>,
        audio: Option<u64>,
        subtitle: Option<u64>,
        max_kbps: Option<u32>,
        session: &str,
        copy_video: bool,
    ) -> Result<WebStream> {
        let v = self.item(id).await?;
        let index = media.filter(|&i| v["MediaSources"][i].is_object()).unwrap_or(0);
        // Rien de demandé : sans préférence, le serveur convertit les pistes qu'il a choisies ; avec, celles que
        // l'utilisateur préfère (marquées par `prefer_tracks`), qu'il faut lui indiquer.
        let (audio, subtitle) = if self.tracks.is_empty() {
            (audio, subtitle)
        } else {
            let marked = |kind: &str| {
                v["MediaSources"][index]["MediaStreams"].as_array()?.iter().find(|s| s["Type"] == kind && s["IsDefault"] == true)?["Index"].as_u64()
            };
            (audio.or_else(|| marked("Audio")), subtitle.or_else(|| Some(marked("Subtitle").unwrap_or(0))))
        };
        let info = self.play_info(id, media, audio, subtitle).await?;
        let source_id = v["MediaSources"][index]["Id"].as_str().unwrap_or(id).to_string();
        let kbps = max_kbps.unwrap_or(crate::plex::DEFAULT_KBPS);
        let (width, _) = crate::plex::resolution_for(kbps);
        // Son seulement (lecteur Android, qualité d'origine) : la vidéo est copiée telle quelle (segments fMP4,
        // nécessaires au HEVC), seul le son est converti, en 5.1. Les sous-titres ne sont incrustés que si on en a
        // choisi un. Emby lit les mêmes paramètres.
        if copy_video {
            let mut url = format!(
                "{}/Videos/{id}/master.m3u8?MediaSourceId={source_id}&PlaySessionId={session}&DeviceId={}&{}\
                 &VideoCodec=hevc,h264,av1,vp9&AllowVideoStreamCopy=true&EnableAutoStreamCopy=true&AllowAudioStreamCopy=false\
                 &AudioCodec=ac3,aac&TranscodingMaxAudioChannels=6&MaxStreamingBitrate=200000000&SegmentContainer=mp4",
                self.base, self.client_id, self.key_query()
            );
            if let Some(a) = audio {
                url.push_str(&format!("&AudioStreamIndex={a}"));
            }
            if let Some(s) = subtitle.filter(|&s| s > 0) {
                url.push_str(&format!("&SubtitleStreamIndex={s}&SubtitleMethod=Encode"));
            }
            return Ok(WebStream {
                session: session.to_owned(),
                url,
                title: info.title,
                subtitle: info.subtitle,
                offset_ms: info.offset_ms,
                duration_ms: info.duration_ms,
            });
        }
        // À cette adresse, Jellyfin ne lit pas `MaxStreamingBitrate` (gardé pour Emby) : sans `VideoBitRate`, il convertit
        // à 1 kbit/s, ce que le codeur d'une carte graphique refuse.
        let mut url = format!(
            "{}/Videos/{id}/master.m3u8?MediaSourceId={source_id}&PlaySessionId={session}&DeviceId={}&{}\
             &VideoCodec=h264&AudioCodec=aac&MaxStreamingBitrate={}&VideoBitRate={}&AudioBitRate={}&MaxWidth={width}&TranscodingMaxAudioChannels=2\
             &SegmentContainer=ts&SubtitleMethod=Encode",
            self.base,
            self.client_id,
            self.key_query(),
            kbps * 1000,
            kbps.saturating_sub(AUDIO_KBPS).max(200) * 1000,
            AUDIO_KBPS * 1000
        );
        if let Some(a) = audio {
            url.push_str(&format!("&AudioStreamIndex={a}"));
        }
        if let Some(s) = subtitle.filter(|&s| s > 0) {
            url.push_str(&format!("&SubtitleStreamIndex={s}"));
        }
        Ok(WebStream {
            session: session.to_owned(),
            url,
            title: info.title,
            subtitle: info.subtitle,
            offset_ms: info.offset_ms,
            duration_ms: info.duration_ms,
        })
    }

    pub async fn stop_transcode(&self, session: &str) -> Result<()> {
        self.send(reqwest::Method::DELETE, &format!("/Videos/ActiveEncodings?DeviceId={}&PlaySessionId={session}", self.client_id))
            .send()
            .await?;
        Ok(())
    }

    /// Progression envoyée au serveur (alimente « Reprendre » et « À suivre »).
    ///
    /// Le premier envoi d'une lecture est précédé de l'annonce de son début : jusqu'à Jellyfin 10.11, c'est elle seule
    /// qui date la lecture. Sans date, la série n'entre pas dans « À suivre » et le titre passe en dernier de
    /// « Reprendre » chez les autres clients. Une annonce manquée est refaite à l'envoi suivant, sans retenir celui-ci.
    pub async fn timeline(&self, id: &str, state: &str, time_ms: u64, _duration_ms: u64, session: &str) -> Result<Option<String>> {
        let body = serde_json::json!({
            "ItemId": id,
            "PlaySessionId": session,
            "PositionTicks": time_ms * 10_000,
            "IsPaused": state == "paused",
            "CanSeek": true
        });
        let key = format!("{}|{}|{session}|{id}", self.base, self.user_id);
        if !announced(&key) {
            match self.send(reqwest::Method::POST, "/Sessions/Playing").json(&body).send().await.and_then(|r| r.error_for_status()) {
                Ok(_) => remember_announced(&key),
                Err(e) => eprintln!("Début de lecture non annoncé : {}", crate::net::redact(&e.without_url().to_string())),
            }
        }
        let path = if state == "stopped" { "/Sessions/Playing/Stopped" } else { "/Sessions/Playing/Progress" };
        self.send(reqwest::Method::POST, path).json(&body).send().await?.error_for_status()?;
        if state == "stopped" {
            ANNOUNCED.lock().unwrap().retain(|k| *k != key);
        }
        Ok(None)
    }

    /// Note : Jellyfin ne connaît que « J'aime » / « Je n'aime pas » (3 étoiles et plus = j'aime).
    pub async fn rate(&self, id: &str, rating: Option<f32>) -> Result<()> {
        let path = format!("/Users/{}/Items/{id}/Rating", self.uid());
        let req = match rating {
            Some(r) => self.send(reqwest::Method::POST, &format!("{path}?likes={}", r >= 6.0)),
            None => self.send(reqwest::Method::DELETE, &path),
        };
        req.send().await?.error_for_status()?;
        Ok(())
    }

    /// Retire un titre de « Continuer à regarder » : sa position de lecture repart à zéro.
    pub async fn remove_from_continue(&self, id: &str) -> Result<()> {
        let body = serde_json::json!({ "PlaybackPositionTicks": 0 });
        let current = self
            .send(reqwest::Method::POST, &format!("/UserItems/{id}/UserData?userId={}", self.uid()))
            .json(&body)
            .send()
            .await?;
        if current.status().is_success() {
            return Ok(());
        }
        // Serveurs Jellyfin plus anciens (avant 10.9).
        self.send(reqwest::Method::POST, &format!("/Users/{}/Items/{id}/UserData", self.uid()))
            .json(&body)
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    pub async fn set_watched(&self, id: &str, watched: bool) -> Result<()> {
        let method = if watched { reqwest::Method::POST } else { reqwest::Method::DELETE };
        self.send(method, &format!("/Users/{}/PlayedItems/{id}", self.uid())).send().await?.error_for_status()?;
        Ok(())
    }

    // ---------- Musique ----------

    /// Titres d'un album, d'une playlist ou d'un artiste.
    pub async fn tracks(&self, id: &str) -> Result<Vec<Item>> {
        let u = self.uid();
        let v = self.json(&format!("/Users/{u}/Items/{id}")).await?;
        let path = match v["Type"].as_str().unwrap_or("") {
            "Audio" => return Ok(vec![self.to_item(&v)]),
            "MusicArtist" => format!("/Users/{u}/Items?ArtistIds={id}&IncludeItemTypes=Audio&Recursive=true&SortBy=Album,ParentIndexNumber,IndexNumber&{FIELDS}"),
            "Playlist" => format!("/Playlists/{id}/Items?UserId={u}&{FIELDS}"),
            _ => format!("/Users/{u}/Items?ParentId={id}&IncludeItemTypes=Audio&Recursive=true&SortBy=ParentIndexNumber,IndexNumber,SortName&{FIELDS}"),
        };
        self.items(&path).await
    }

    /// Radio d'un artiste : le « mix instantané » de Jellyfin et d'Emby (ses titres et ceux d'artistes proches).
    pub async fn radio(&self, id: &str) -> Result<Vec<QueueTrack>> {
        let items = self.items(&format!("/Items/{id}/InstantMix?UserId={}&Limit=80&{FIELDS}", self.uid())).await?;
        if items.is_empty() {
            return Err(anyhow!(crate::i18n::tr("plex.noRadio")));
        }
        Ok(self.queue_tracks(items))
    }

    /// File de lecture musicale : les titres, chacun avec l'adresse de son fichier.
    pub async fn queue(&self, id: &str) -> Result<Vec<QueueTrack>> {
        Ok(self.queue_tracks(self.tracks(id).await?))
    }

    /// Des titres précis, demandés cinquante par cinquante. Ceux que le serveur n'a plus manquent.
    pub async fn tracks_of(&self, keys: &[String]) -> Result<Vec<QueueTrack>> {
        let ids: Vec<&str> = keys.iter().map(String::as_str).filter(|k| !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')).collect();
        let paths: Vec<String> = ids.chunks(50).map(|some| format!("/Users/{}/Items?Ids={}&IncludeItemTypes=Audio&{FIELDS}", self.uid(), some.join(","))).collect();
        let lists = futures::future::try_join_all(paths.iter().map(|p| self.items(p))).await?;
        Ok(self.queue_tracks(lists.into_iter().flatten().collect()))
    }

    fn queue_tracks(&self, items: Vec<Item>) -> Vec<QueueTrack> {
        items
            .into_iter()
            .map(|t| QueueTrack {
                url: format!("{}/Audio/{}/stream?static=true&api_key={}", self.base, t.rating_key, self.token),
                rating_key: t.rating_key,
                title: t.title,
                artist: t.show_title,
                artist_key: t.show_key,
                album: t.album_title,
                album_key: t.album_key,
                cover: t.poster,
                duration_ms: t.duration_ms.unwrap_or(0),
            })
            .collect()
    }
}

/// Identifiants externes d'un titre (`ProviderIds`), écrits comme ceux de Plex (« imdb://tt… ») pour les rapprocher.
fn external_ids(v: &Value, kind: &str) -> Vec<String> {
    let names: &[(&str, &str)] = match kind {
        "artist" => &[("musicbrainzartist", "mbid")],
        "album" => &[("musicbrainzalbum", "mbid")],
        _ => &[("imdb", "imdb"), ("tmdb", "tmdb"), ("tvdb", "tvdb")],
    };
    let Some(map) = v.as_object() else { return Vec::new() };
    names
        .iter()
        .filter_map(|(name, scheme)| {
            // La casse des noms diffère entre Jellyfin et Emby (« Imdb », « IMDB »).
            let value = map.iter().find(|(k, _)| k.eq_ignore_ascii_case(name))?.1.as_str()?.trim();
            (!value.is_empty()).then(|| format!("{scheme}://{}", value.to_ascii_lowercase()))
        })
        .collect()
}

/// Date ISO de Jellyfin et Emby (« 2026-11-05T20:12:34.0000000Z », en UTC) en millisecondes depuis 1970.
fn iso_ms(s: &str) -> Option<u64> {
    let num = |a: usize, b: usize| s.get(a..b)?.parse::<i64>().ok();
    let (y, m, d) = (num(0, 4)?, num(5, 7)?, num(8, 10)?);
    let (h, min, sec) = (num(11, 13).unwrap_or(0), num(14, 16).unwrap_or(0), num(17, 19).unwrap_or(0));
    // Jours depuis 1970 (algorithme « days from civil » de Howard Hinnant).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(((days * 24 + h) * 60 + min) * 60 + sec).ok().map(|t| t * 1000).filter(|&t| t > 0)
}

/// Marqueurs tirés des chapitres d'Emby : intro de `IntroStart` à `IntroEnd`, générique de
/// `CreditsStart` à la fin du titre.
fn chapter_markers(item: &Value) -> Vec<Marker> {
    let chapters = item["Chapters"].as_array().cloned().unwrap_or_default();
    let at = |t: &str| chapters.iter().find(|c| c["MarkerType"] == t).and_then(|c| c["StartPositionTicks"].as_u64()).map(|t| t / 10_000);
    let mut out = Vec::new();
    if let (Some(start), Some(end)) = (at("IntroStart"), at("IntroEnd")) {
        if end > start {
            out.push(Marker { kind: "intro".into(), start_ms: start, end_ms: end });
        }
    }
    if let (Some(start), Some(end)) = (at("CreditsStart"), ms(&item["RunTimeTicks"])) {
        if end > start {
            out.push(Marker { kind: "credits".into(), start_ms: start, end_ms: end });
        }
    }
    out
}

/// Un filtre de l'onglet Bibliothèque (noms de Plex) traduit en paramètre de Jellyfin.
/// Genre et filtres d'une liste de bibliothèque, ajoutés à l'adresse (`&Genres=…&IsPlayed=false…`).
fn list_filters(genre: Option<&str>, filters: &[(String, String)]) -> String {
    let mut query = genre.map(|g| jellyfin_filter("genre", g)).unwrap_or_default();
    for (name, value) in filters {
        query.push_str(&jellyfin_filter(name, value));
    }
    query
}

/// Initiale d'un titre de tri : la lettre en majuscule (accentuée comprise : l'interface la ramène à la lettre sans
/// accent), « # » pour un chiffre ou un signe (Jellyfin écrit les nombres sur dix chiffres : « 0000000002 fast… »).
fn initial(name: &str) -> String {
    match name.trim_start().chars().next() {
        Some(c) if c.is_alphabetic() => c.to_uppercase().collect(),
        _ => "#".into(),
    }
}

/// Suites de titres de même initiale, dans l'ordre donné : la place d'une lettre dans la liste est la somme des
/// suites qui précèdent sa première suite (voir `letterOffsets` dans Library.svelte).
pub(crate) fn letter_runs<'a>(names: impl Iterator<Item = &'a str>) -> Vec<LetterCount> {
    let mut runs: Vec<LetterCount> = Vec::new();
    for name in names {
        let letter = initial(name);
        match runs.last_mut() {
            Some(run) if run.letter == letter => run.size += 1,
            _ => runs.push(LetterCount { letter, size: 1 }),
        }
    }
    runs
}

/// Types de Jellyfin pour un type de Plex : 8 artistes, 9 albums, 10 titres ; sinon films et séries.
fn item_types(kind: Option<u32>) -> &'static str {
    match kind {
        Some(8) => "MusicArtist",
        Some(9) => "MusicAlbum",
        Some(10) => "Audio",
        _ => "Movie,Series",
    }
}

fn jellyfin_filter(name: &str, value: &str) -> String {
    let v = urlencoding::encode(value);
    match name {
        "unwatched" => "&IsPlayed=false".into(),
        "inProgress" => "&Filters=IsResumable".into(),
        "favorite" => "&Filters=IsFavorite".into(),
        "genre" => format!("&Genres={v}"),
        "year" => format!("&Years={v}"),
        "decade" => value.parse::<u32>().map(|d| format!("&Years={}", (d..d + 10).map(|y| y.to_string()).collect::<Vec<_>>().join(","))).unwrap_or_default(),
        "contentRating" => format!("&OfficialRatings={v}"),
        "studio" => format!("&StudioIds={v}"),
        "label" => format!("&Tags={v}"),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fond_de_fiche_a_la_largeur_voulue() {
        let server = JellyfinServer { http: Client::new(), base: "http://serveur".into(), token: "t".into(), user_id: "u1".into(), client_id: "c".into(), tracks: Default::default() };
        let v = serde_json::json!({ "Id": "a1", "Type": "Movie", "Name": "Marées", "BackdropImageTags": ["b1"] });
        let item = server.to_item(&v);
        let (hd, ecran) = server.hero_backdrops(&v, &item);
        assert_eq!(hd.as_deref(), Some("http://serveur/Items/a1/Images/Backdrop?maxWidth=2560&quality=90&tag=b1"));
        assert_eq!(ecran.as_deref(), Some("http://serveur/Items/a1/Images/Backdrop?maxWidth=1920&quality=90&tag=b1"));
        // Sans fond propre (un épisode) : celui de la série, déjà connu de la liste.
        let v = serde_json::json!({ "Id": "e1", "Type": "Episode", "Name": "Pilote", "ParentBackdropItemId": "s1", "ParentBackdropImageTags": ["p1"] });
        let item = server.to_item(&v);
        assert!(item.backdrop.as_deref().is_some_and(|b| b.contains("/Items/s1/Images/Backdrop")), "{:?}", item.backdrop);
        assert_eq!(server.hero_backdrops(&v, &item), (item.backdrop.clone(), item.backdrop.clone()));
    }

    #[test]
    fn utilisateurs_et_droit_de_telecharger() {
        let u = serde_json::json!({ "Id": "abc123", "Name": "Invité", "PrimaryImageTag": "t1",
            "Policy": { "IsAdministrator": false, "IsDisabled": true, "EnableContentDownloading": true,
                "EnableAllFolders": false, "EnabledFolders": ["0A1B-2C"] } });
        assert_eq!(
            server_user(&u, "http://serveur"),
            ServerUser {
                id: "abc123".into(),
                name: "Invité".into(),
                thumb: Some("http://serveur/Users/abc123/Images/Primary?maxWidth=96&tag=t1".into()),
                admin: false,
                disabled: true,
                can_download: true,
                all_libraries: false,
                libraries: vec!["0a1b2c".into()],
            }
        );
        // Sans politique connue : ni administrateur, ni droit de télécharger.
        let bare = server_user(&serde_json::json!({ "Id": "x", "Name": "Sans" }), "http://serveur");
        assert!(!bare.can_download && !bare.admin && bare.thumb.is_none());

        // Seul ce droit change : le reste de la politique est renvoyé tel quel.
        let policy = serde_json::json!({ "EnableContentDownloading": false, "EnableAllFolders": false, "EnabledFolders": ["f1"] });
        let changed = with_download(&policy, true).unwrap();
        assert_eq!(changed, serde_json::json!({ "EnableContentDownloading": true, "EnableAllFolders": false, "EnabledFolders": ["f1"] }));
        assert_eq!(with_download(&changed, false).unwrap()["EnableContentDownloading"], false);
        assert!(with_download(&Value::Null, true).is_none());
    }

    #[test]
    fn droit_d_ajouter_des_sous_titres_et_langue_demandee() {
        let right = |p: serde_json::Value| subtitle_right(&p);
        // Administrateur, « gestion des sous-titres » (Jellyfin) ou « téléchargement des sous-titres » (Emby).
        assert!(right(serde_json::json!({ "IsAdministrator": true })));
        assert!(right(serde_json::json!({ "IsAdministrator": false, "EnableSubtitleManagement": true })));
        assert!(right(serde_json::json!({ "EnableSubtitleDownloading": true, "EnableSubtitleManagement": false })));
        assert!(!right(serde_json::json!({ "IsAdministrator": false, "EnableSubtitleManagement": false, "EnableSubtitleDownloading": false })));
        assert!(!right(Value::Null));
        // Trois lettres, sauf le portugais du Brésil ; une langue non proposée ne part pas.
        assert_eq!(server_language("fr").as_deref(), Some("fre"));
        assert_eq!(server_language("pt").as_deref(), Some("por"));
        assert_eq!(server_language("pt-BR").as_deref(), Some("pt-br"));
        assert_eq!(server_language("zz"), None);
    }

    #[test]
    fn pistes_preferees_marquees_a_la_place_de_celles_du_serveur() {
        let episode = || {
            serde_json::json!({ "Id": "e1", "Type": "Episode", "SeriesId": "s1", "MediaSources": [{ "Id": "m1", "MediaStreams": [
                { "Type": "Video", "Index": 0 },
                { "Type": "Audio", "Index": 1, "Language": "eng", "IsDefault": true },
                { "Type": "Audio", "Index": 2, "Language": "fre" },
                { "Type": "Subtitle", "Index": 3, "Language": "eng", "IsForced": true },
                { "Type": "Subtitle", "Index": 4, "Language": "fre", "IsDefault": true },
                { "Type": "Subtitle", "Index": 5, "Language": "fre", "IsForced": true },
            ] }] })
        };
        let marked = |v: &Value, kind: &str| -> Vec<u64> {
            v["MediaSources"][0]["MediaStreams"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|s| s["Type"] == kind && (s["IsDefault"] == true || s["IsForced"] == true))
                .filter_map(|s| s["Index"].as_u64())
                .collect()
        };
        let prefs = |audio: Option<&str>, subtitle: Option<&str>, memory: &[(&str, &str)]| crate::tracks::Prefs {
            audio: audio.map(str::to_owned),
            subtitle: subtitle.map(str::to_owned),
            memory: memory.iter().map(|(k, a)| (k.to_string(), crate::tracks::Memory { audio: Some(a.to_string()), subtitle: None, at: 1 })).collect(),
            ..Default::default()
        };
        // Sans préférence : rien ne bouge.
        let mut v = episode();
        prefer_tracks(&prefs(None, None, &[]), &mut v);
        assert_eq!(v, episode());
        // Français, sans sous-titres : le son français, et aucun sous-titre, pas même les « forcés ».
        prefer_tracks(&prefs(Some("fr"), Some("off"), &[]), &mut v);
        assert_eq!((marked(&v, "Audio"), marked(&v, "Subtitle")), (vec![2], vec![]));
        // « Si le son est dans une autre langue » : le son est en français, restent les seuls « forcés » de cette langue.
        let mut v = episode();
        prefer_tracks(&prefs(Some("fr"), Some("auto"), &[]), &mut v);
        assert_eq!((marked(&v, "Audio"), marked(&v, "Subtitle")), (vec![2], vec![5]));
        // Le choix retenu pour la série (et non pour l'épisode) passe avant.
        let mut v = episode();
        prefer_tracks(&prefs(Some("fr"), Some("off"), &[("s1", "en")]), &mut v);
        assert_eq!((marked(&v, "Audio"), marked(&v, "Subtitle")), (vec![1], vec![]));
        let mut v = episode();
        prefer_tracks(&prefs(Some("fr"), Some("off"), &[("e1", "en")]), &mut v);
        assert_eq!(marked(&v, "Audio"), vec![2]);
        assert_eq!(track_key(&episode(), "x"), "s1");
        assert_eq!(track_key(&serde_json::json!({ "Id": "f1", "Type": "Movie", "SeriesId": "s1" }), "x"), "f1");
    }

    #[test]
    fn emby_chapters_give_intro_and_credits() {
        let item = serde_json::json!({
            "RunTimeTicks": 30_000_000_000u64,
            "Chapters": [
                { "StartPositionTicks": 0, "MarkerType": "Chapter" },
                { "StartPositionTicks": 600_000_000u64, "MarkerType": "IntroStart" },
                { "StartPositionTicks": 1_500_000_000u64, "MarkerType": "IntroEnd" },
                { "StartPositionTicks": 28_000_000_000u64, "MarkerType": "CreditsStart" }
            ]
        });
        let m = chapter_markers(&item);
        assert_eq!(m.len(), 2);
        assert_eq!((m[0].kind.as_str(), m[0].start_ms, m[0].end_ms), ("intro", 60_000, 150_000));
        assert_eq!((m[1].kind.as_str(), m[1].start_ms, m[1].end_ms), ("credits", 2_800_000, 3_000_000));
    }

    #[test]
    fn iso_dates() {
        assert_eq!(iso_ms("1970-01-02T00:00:00Z"), Some(86_400_000));
        assert_eq!(iso_ms("2026-11-05T20:12:34.0000000Z"), Some(1_793_909_554_000));
        assert_eq!(iso_ms("0001-01-01T00:00:00.0000000Z"), None);
        assert_eq!(iso_ms("n/a"), None);
    }

    #[test]
    fn adresse_sans_schema_en_https_d_abord() {
        assert_eq!(url_candidates(" jellyfin.example/ "), ["https://jellyfin.example", "http://jellyfin.example"]);
        // Un schéma saisi est respecté.
        assert_eq!(url_candidates("http://10.0.0.2:8096/"), ["http://10.0.0.2:8096"]);
        assert_eq!(url_candidates("https://jellyfin.example"), ["https://jellyfin.example"]);
    }

    #[tokio::test]
    async fn adresse_sans_schema_repli_http_du_reseau_local() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        // Serveur sans TLS : l'essai en https échoue, l'adresse retenue est en http.
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf).await;
                let _ = s.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            }
        });
        let http = Client::new();
        assert_eq!(resolve_url(&http, &format!("127.0.0.1:{port}")).await, format!("http://127.0.0.1:{port}"));
        assert_eq!(resolve_url(&http, &format!("https://127.0.0.1:{port}/")).await, format!("https://127.0.0.1:{port}"));
    }

    #[test]
    fn emby_ou_jellyfin_d_apres_le_serveur() {
        use serde_json::json;
        let info = |v: serde_json::Value| serde_json::from_value::<PublicInfo>(v).unwrap().emby();
        // Réponses réelles (raccourcies) : Emby ne se nomme pas, Jellyfin si.
        assert_eq!(info(json!({ "ServerName": "Salon", "Version": "4.10.1.0", "Id": "a", "LocalAddresses": [] })), Some(true));
        assert_eq!(info(json!({ "ServerName": "Salon", "Version": "12.4.0", "ProductName": "Jellyfin Server", "Id": "b" })), Some(false));
        assert_eq!(info(json!({ "ServerName": "Salon", "Version": "10.8.13", "Id": "c" })), Some(false));
        assert_eq!(info(json!({ "ServerName": "Salon", "Version": "4.9.0", "ProductName": "Jellyfin Server" })), Some(false));
        assert_eq!(info(json!({ "ServerName": "Salon", "ProductName": "Emby Server", "Version": "11.0" })), Some(true));
        // Rien pour trancher : le bouton choisi décide.
        assert_eq!(info(json!({ "ServerName": "Salon" })), None);
        let login = |emby| Login { token: "t".into(), user_id: "u".into(), user_name: None, thumb: None, server_id: "s".into(), server_name: "n".into(), emby };
        assert!(login(Some(true)).is_emby(false));
        assert!(!login(Some(false)).is_emby(true));
        assert!(login(None).is_emby(true));
        assert!(!login(None).is_emby(false));
    }

    #[tokio::test]
    async fn connexion_a_un_emby_par_le_bouton_jellyfin() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 4096];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let body = if req.starts_with("GET /System/Info/Public") {
                    r#"{"ServerName":"Salon","Version":"4.10.1.0","Id":"e1","LocalAddresses":[]}"#
                } else {
                    r#"{"AccessToken":"tok","User":{"Id":"u1"},"ServerId":"e1"}"#
                };
                let resp = format!("HTTP/1.1 200 OK
Content-Type: application/json
Content-Length: {}
Connection: close

{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let login = login(&Client::new(), &format!("http://127.0.0.1:{port}"), "id", "moi", "mdp").await.unwrap();
        assert_eq!((login.server_name.as_str(), login.server_id.as_str(), login.emby), ("Salon", "e1", Some(true)));
        assert!(login.is_emby(false));
    }

    fn runs(list: &[LetterCount]) -> Vec<(&str, u32)> {
        list.iter().map(|r| (r.letter.as_str(), r.size)).collect()
    }

    #[test]
    fn suites_de_titres_par_initiale() {
        // Titres de tri de Jellyfin : en minuscules, nombres sur dix chiffres, articles retirés.
        let names = ["0000000007 nains", "0000000012 heures", "abricot", "Aube", "  balcon", "zèbre", "étoile", "écume", "ours", "!"];
        assert_eq!(
            runs(&letter_runs(names.into_iter())),
            [("#", 2), ("A", 2), ("B", 1), ("Z", 1), ("É", 2), ("O", 1), ("#", 1)]
        );
        assert!(letter_runs(std::iter::empty()).is_empty());
    }

    /// Faux Jellyfin : la bibliothèque `titles` (titres de tri), rendue par pages comme le vrai serveur ; garde les
    /// demandes reçues.
    async fn fake_library(titles: Vec<String>) -> (JellyfinServer, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                log.lock().unwrap().push(line.clone());
                let arg = |name: &str| line.split(['?', '&']).find_map(|p| p.strip_prefix(&format!("{name}="))).and_then(|v| v.parse::<usize>().ok());
                let start = arg("StartIndex").unwrap_or(0).min(titles.len());
                let end = (start + arg("Limit").unwrap_or(titles.len())).min(titles.len());
                let items: Vec<_> = titles[start..end].iter().map(|t| serde_json::json!({ "Name": t, "SortName": t.to_lowercase(), "Type": "Movie" })).collect();
                let body = serde_json::json!({ "Items": items, "TotalRecordCount": titles.len() }).to_string();
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = JellyfinServer { http: Client::new(), base, token: "t".into(), user_id: "u1".into(), client_id: "c".into(), tracks: Default::default() };
        (server, seen)
    }

    #[tokio::test]
    async fn marque_du_serveur() {
        let marks = |titles: &[&str]| {
            let titles = titles.iter().map(|t| t.to_string()).collect();
            async { fake_library(titles).await.0.library_marks().await.unwrap() }
        };
        let before = marks(&["Le Phare"]).await;
        assert_eq!(before.keys().collect::<Vec<_>>(), ["*"]);
        assert_eq!(before, marks(&["Le Phare"]).await);
        assert_ne!(before, marks(&["Le Phare", "La Digue"]).await);
    }

    #[tokio::test]
    async fn episodes_sans_fichier() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (mut server, _) = fake_library(Vec::new()).await;
        server.base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let _ = s.read(&mut [0u8; 8192]).await;
                let body = serde_json::json!({ "Items": [
                    { "Id": "e1", "Name": "Le Phare", "Type": "Episode", "IndexNumber": 1, "LocationType": "FileSystem" },
                    { "Id": "e2", "Name": "La Digue", "Type": "Episode", "IndexNumber": 2, "LocationType": "Virtual", "PremiereDate": "2027-01-07T00:00:00.0000000Z", "ImageTags": { "Primary": "x" } }
                ] })
                .to_string();
                let _ = s.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            }
        });
        // La liste de la saison : seulement ce qui se lit.
        assert_eq!(server.items("/x").await.unwrap().iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Le Phare"]);
        let missing = server.missing_episodes("s", 1).await.unwrap();
        assert_eq!(missing.len(), 1);
        let (number, title, _, image, date) = &missing[0];
        assert_eq!((*number, title.as_deref(), date.as_deref()), (2, Some("La Digue"), Some("2027-01-07T00:00:00.0000000Z")));
        assert!(image.as_deref().unwrap().contains("/Items/e2/Images/Primary"));
    }

    #[tokio::test]
    async fn titre_retire_d_une_playlist() {
        let (server, seen) = fake_library(Vec::new()).await;
        // L'entrée de la playlist, et non le titre ; un titre lu ailleurs n'en a pas.
        let track = |v: Value| server.to_item(&v).playlist_item_id;
        assert_eq!(track(serde_json::json!({ "Id": "t1", "Type": "Audio", "PlaylistItemId": "e7" })), Some("e7".into()));
        assert_eq!(track(serde_json::json!({ "Id": "t1", "Type": "Audio" })), None);
        server.remove_from_playlist("p1", "e7").await.unwrap();
        assert_eq!(*seen.lock().unwrap(), ["DELETE /Playlists/p1/Items?EntryIds=e7"]);
        assert!(server.remove_from_playlist("p1", "e7,e8").await.is_err());
        assert!(server.remove_from_playlist("p1", "").await.is_err());
        assert_eq!(seen.lock().unwrap().len(), 1);
        // Changer l'ordre : la nouvelle place du titre.
        server.move_in_playlist("p1", "e7", Some("e2"), 3).await.unwrap();
        assert_eq!(seen.lock().unwrap()[1], "POST /Playlists/p1/Items/e7/Move/3");
        assert!(server.move_in_playlist("p1", "e7/../e8", None, 0).await.is_err());
        assert_eq!(seen.lock().unwrap().len(), 2);
    }

    #[test]
    fn son_d_un_fichier() {
        use serde_json::json;
        let f = audio_format(&json!({ "Bitrate": 1_100_000, "MediaStreams": [
            { "Type": "EmbeddedImage" }, { "Type": "Audio", "Codec": "flac", "BitRate": 900_000, "Channels": 2, "SampleRate": 44100, "BitDepth": 16 } ] }));
        assert_eq!(f, crate::plex::AudioFormat { codec: Some("flac".into()), bitrate_kbps: Some(900), channels: Some(2), sampling_rate: Some(44100), bit_depth: Some(16) });
        assert_eq!(audio_format(&json!({ "Bitrate": 320_000, "MediaStreams": [{ "Type": "Audio", "Codec": "mp3" }] })).bitrate_kbps, Some(320));
        assert_eq!(audio_format(&Value::Null), Default::default());
    }

    #[tokio::test]
    async fn page_d_un_artiste_jellyfin() {
        let (server, seen) = fake_library(vec!["Lueur".into()]).await;
        let release = |kind: &str, tracks: u64, minutes: u64| server.to_item(&serde_json::json!({ "Id": "a", "Type": kind, "ChildCount": tracks, "RunTimeTicks": minutes * 600_000_000 })).release;
        assert_eq!(release("MusicAlbum", 2, 6), Some("single"));
        assert_eq!(release("MusicAlbum", 6, 29), Some("single"));
        // Trop de titres, ou de longues pièces : un album.
        assert_eq!(release("MusicAlbum", 7, 20), None);
        assert_eq!(release("MusicAlbum", 3, 45), None);
        assert_eq!(release("Playlist", 2, 6), None);
        let extras = server.artist_extras("a1").await.unwrap();
        assert_eq!((extras.popular.len(), extras.ranked), (1, false));
        // Le faux serveur ne rend que des films : ce ne sont pas des artistes proches.
        assert!(extras.similar.is_empty());
        let seen = seen.lock().unwrap();
        assert!(seen.iter().any(|l| l.starts_with("GET /Users/u1/Items?ArtistIds=a1&IncludeItemTypes=Audio&") && l.contains("SortBy=PlayCount")));
        assert!(seen.iter().any(|l| l.starts_with("GET /Items/a1/Similar?")));
    }

    #[tokio::test]
    async fn recherche_dans_une_seule_bibliotheque_jellyfin() {
        let (server, seen) = fake_library(vec!["Phare".into()]).await;
        assert_eq!(server.search_section("lib9", "movie", "phare & co").await.unwrap().len(), 1);
        {
            let seen = seen.lock().unwrap();
            assert_eq!(seen.len(), 1);
            assert!(seen[0].starts_with("GET /Users/u1/Items?ParentId=lib9&searchTerm=phare%20%26%20co&Recursive=true&IncludeItemTypes=Movie,Series&"), "{}", seen[0]);
        }
        // Musique : une demande par type, pour que les morceaux ne prennent pas toute la place.
        seen.lock().unwrap().clear();
        server.search_section("lib3", "artist", "phare").await.unwrap();
        let seen = seen.lock().unwrap();
        for t in ["MusicArtist", "MusicAlbum", "Audio"] {
            assert_eq!(seen.iter().filter(|l| l.contains("ParentId=lib3&") && l.contains(&format!("IncludeItemTypes={t}&"))).count(), 1, "{t}");
        }
    }

    #[tokio::test]
    async fn un_genre_est_designe_par_son_nom_comme_dans_le_filtre() {
        let (server, seen) = fake_library(vec!["Comédie".into()]).await;
        let genres = server.genres("lib9", None).await.unwrap();
        assert_eq!((genres[0].id.as_str(), genres[0].title.as_str()), ("Comédie", "Comédie"));
        // Ses affiches sont demandées avec ce même nom.
        assert!(seen.lock().unwrap().iter().any(|l| l.contains("&Genres=Com%C3%A9die")));
    }

    #[tokio::test]
    async fn styles_de_musique_ceux_des_albums() {
        let (server, seen) = fake_library(vec!["Jazz".into()]).await;
        assert_eq!(server.genres("lib3", Some(9)).await.unwrap()[0].title, "Jazz");
        let seen = seen.lock().unwrap();
        assert!(seen[0].starts_with("GET /MusicGenres?ParentId=lib3&"), "{}", seen[0]);
        assert!(seen[1..].iter().all(|l| l.contains("IncludeItemTypes=MusicAlbum&") && l.contains("&Genres=Jazz")), "{seen:?}");
    }

    #[tokio::test]
    async fn lettres_d_une_bibliotheque_jellyfin() {
        let titles = ["0000000003 lunes", "Abysse", "Aquilon", "Brume", "Zénith", "Écluse"].map(String::from).to_vec();
        let (server, seen) = fake_library(titles).await;
        let filters = [("unwatched".to_string(), "1".to_string())];
        let letters = server.first_characters("lib9", None, Some("Comédie"), &filters).await.unwrap();
        assert_eq!(runs(&letters), [("#", 1), ("A", 2), ("B", 1), ("Z", 1), ("É", 1)]);
        // Une seule demande : la même liste que l'onglet Bibliothèque (genre, filtres, ordre du titre de tri), réduite
        // au titre de tri.
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1, "{seen:?}");
        let req = &seen[0];
        assert!(req.starts_with("GET /Users/u1/Items?ParentId=lib9&Recursive=true&IncludeItemTypes=Movie,Series&StartIndex=0&"), "{req}");
        for part in ["SortBy=SortName", "SortOrder=Ascending", "Genres=Com%C3%A9die", "IsPlayed=false", "Fields=SortName", "EnableImages=false", "EnableUserData=false"] {
            assert!(req.split(['?', '&']).any(|p| p == part), "{part} absent de {req}");
        }
    }

    #[tokio::test]
    async fn lettres_d_une_grande_bibliotheque_lue_par_pages() {
        // 5 001 titres : deux pages, la seconde à partir du 5 001e.
        let mut titles: Vec<String> = (0..4000).map(|i| format!("Aube {i:04}")).collect();
        titles.extend((0..1001).map(|i| format!("Brise {i:04}")));
        let (server, seen) = fake_library(titles).await;
        let letters = server.first_characters("lib9", Some(10), None, &[]).await.unwrap();
        assert_eq!(runs(&letters), [("A", 4000), ("B", 1001)]);
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2, "{seen:?}");
        assert!(seen[1].contains("&StartIndex=5000&"), "{}", seen[1]);
        // Les morceaux, et non les films.
        assert!(seen.iter().all(|l| l.contains("&IncludeItemTypes=Audio&")), "{seen:?}");
    }

    #[test]
    fn auth_sends_both_header_names() {
        let h = auth("id", Some("tok"));
        assert!(h.contains_key("Authorization"));
        assert!(h.contains_key("X-Emby-Authorization"));
        assert_eq!(h["X-Emby-Token"], "tok");
    }
}
