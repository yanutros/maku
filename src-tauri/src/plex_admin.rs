//! Fonctions réservées aux administrateurs du serveur Plex : édition des métadonnées,
//! images, actualisation, réglages du serveur, lectures en cours et entretien des bibliothèques.
//! Plex refuse ces appels (401 / 403) pour un utilisateur partagé.

use crate::plex::PlexServer;
use anyhow::{anyhow, bail, Result};
use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

/// Numéro de type Plex, utilisé par l'API d'édition.
fn type_id(kind: &str) -> Option<u32> {
    Some(match kind {
        "movie" => 1,
        "show" => 2,
        "season" => 3,
        "episode" => 4,
        "artist" => 8,
        "album" => 9,
        "track" => 10,
        // Collection (films ou séries) : son titre, son résumé… et ses images.
        "collection" => 18,
        _ => return None,
    })
}

/// Champs modifiables par type, avec la clé de traduction de leur libellé (« admin.fields.… ») et le type de saisie.
fn fields_for(kind: &str) -> &'static [(&'static str, &'static str, &'static str)] {
    match kind {
        "movie" => &[
            ("title", "title", "text"),
            ("titleSort", "titleSort", "text"),
            ("originalTitle", "originalTitle", "text"),
            ("originallyAvailableAt", "releaseDate", "date"),
            ("contentRating", "contentRating", "text"),
            ("studio", "studio", "text"),
            ("tagline", "tagline", "text"),
            ("summary", "summary", "long"),
        ],
        "show" => &[
            ("title", "title", "text"),
            ("titleSort", "titleSort", "text"),
            ("originalTitle", "originalTitle", "text"),
            ("originallyAvailableAt", "firstAired", "date"),
            ("contentRating", "contentRating", "text"),
            ("studio", "network", "text"),
            ("tagline", "tagline", "text"),
            ("summary", "summary", "long"),
        ],
        "season" => &[("title", "title", "text"), ("summary", "summary", "long")],
        "episode" => &[
            ("title", "title", "text"),
            ("titleSort", "titleSort", "text"),
            ("originallyAvailableAt", "airDate", "date"),
            ("contentRating", "contentRating", "text"),
            ("summary", "summary", "long"),
        ],
        "artist" => &[
            ("title", "artist", "text"),
            ("titleSort", "artistSort", "text"),
            ("summary", "biography", "long"),
        ],
        "album" => &[
            ("title", "album", "text"),
            ("titleSort", "albumSort", "text"),
            ("originallyAvailableAt", "releaseDate", "date"),
            ("studio", "label", "text"),
            ("summary", "albumSummary", "long"),
        ],
        "track" => &[
            ("title", "title", "text"),
            ("titleSort", "titleSort", "text"),
            ("originalTitle", "trackArtist", "text"),
            ("index", "trackNumber", "text"),
        ],
        "collection" => &[
            ("title", "title", "text"),
            ("titleSort", "titleSort", "text"),
            ("contentRating", "contentRating", "text"),
            ("summary", "summary", "long"),
        ],
        _ => &[],
    }
}

fn has_genres(kind: &str) -> bool {
    matches!(kind, "movie" | "show" | "artist" | "album")
}

/// Identifiant Plex (que des chiffres), sûr à placer dans une adresse.
/// Chemins de Plex pour une sorte d'images : la liste des propositions, et celle qui est choisie.
fn image_paths(kind: &str) -> (&'static str, &'static str) {
    match kind {
        "arts" => ("arts", "art"),
        "clearLogos" => ("clearLogos", "clearLogo"),
        _ => ("posters", "poster"),
    }
}

fn digits(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_digit())
}

fn text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Null => String::new(),
        other => other.to_string(),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditField {
    pub name: String,
    pub label: String,
    /// « text », « long » (zone de texte) ou « date » (AAAA-MM-JJ).
    pub input: String,
    pub value: String,
    pub locked: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditInfo {
    pub rating_key: String,
    pub kind: String,
    pub title: String,
    pub fields: Vec<EditField>,
    /// `None` quand ce type d'élément n'a pas de genres.
    pub genres: Option<Vec<String>>,
    pub genres_locked: bool,
}

#[derive(Deserialize)]
pub struct FieldChange {
    pub name: String,
    pub value: String,
    pub locked: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageChoice {
    /// Identifiant à renvoyer pour choisir l'image.
    pub key: String,
    pub preview: String,
    pub selected: bool,
    pub provider: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pref {
    pub id: String,
    pub label: String,
    pub summary: String,
    /// « bool », « int », « double » ou « text ».
    pub kind: String,
    pub value: String,
    pub default: String,
    pub advanced: bool,
    pub group: String,
    /// Valeurs proposées (valeur, libellé) pour une liste déroulante.
    pub options: Vec<(String, String)>,
}

/// Réglage tel que Plex le décrit (serveur ou bibliothèque).
fn pref(s: &Value) -> Pref {
    Pref {
        id: text(&s["id"]),
        label: text(&s["label"]),
        summary: text(&s["summary"]),
        kind: text(&s["type"]),
        value: text(&s["value"]),
        default: text(&s["default"]),
        advanced: s["advanced"].as_bool().unwrap_or(false),
        group: text(&s["group"]),
        options: text(&s["enumValues"])
            .split('|')
            .filter(|o| !o.is_empty())
            .map(|o| match o.split_once(':') {
                Some((v, l)) => (v.to_owned(), l.to_owned()),
                None => (o.to_owned(), o.to_owned()),
            })
            .collect(),
    }
}

/// Ce qu'on peut changer dans une bibliothèque : son nom, ses dossiers et, avec Plex, ses réglages.
#[derive(Serialize)]
pub struct LibrarySettings {
    pub title: String,
    pub folders: Vec<String>,
    pub options: Vec<Pref>,
}

/// Dossier du serveur, pour en ajouter un à une bibliothèque.
#[derive(Debug, PartialEq, Serialize)]
pub struct ServerFolder {
    pub title: String,
    pub path: String,
}

/// Entretien d'une bibliothèque, depuis son menu.
#[derive(Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LibraryAction {
    /// Rechercher les nouveaux fichiers.
    Scan,
    /// Relire les métadonnées de tous les titres.
    Metadata,
    Analyze,
    EmptyTrash,
    /// Retirer la bibliothèque du serveur ; les fichiers restent.
    Delete,
}

/// Numéro d'une bibliothèque Plex. Vérifié : une clé vide viserait toutes les bibliothèques à la fois.
fn section_number(key: &str) -> Result<&str> {
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_digit()) {
        bail!(crate::i18n::tr("admin.libraryNotFound"));
    }
    Ok(key)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerSession {
    /// Identifiant de la session de lecture (pour l'arrêter).
    pub session_id: String,
    pub user: String,
    pub user_thumb: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub poster: Option<String>,
    pub progress_ms: u64,
    pub duration_ms: u64,
    pub state: String,
    pub player: String,
    pub local: bool,
    pub transcode: bool,
    pub bandwidth_kbps: Option<u64>,
    /// Titre musical : jaquette carrée (pochette).
    pub music: bool,
}

/// Compte du serveur, tel que les statistiques le désignent (`accountID`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatAccount {
    pub id: i64,
    pub name: String,
    pub thumb: Option<String>,
}

/// Débit : octets envoyés pendant un intervalle (`at` : sa fin, en secondes), en local ou à distance.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BandwidthPoint {
    pub at: i64,
    pub lan: bool,
    pub bytes: u64,
    pub account_id: i64,
}

#[derive(Serialize)]
pub struct Bandwidth {
    pub points: Vec<BandwidthPoint>,
    pub accounts: Vec<StatAccount>,
}

/// Lectures d'un compte pendant un intervalle, par type (1 film, 4 épisode, 10 titre, 13 photo) ; durée en secondes.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStat {
    pub at: i64,
    pub account_id: i64,
    pub kind: u32,
    pub count: u64,
    pub duration: u64,
}

#[derive(Serialize)]
pub struct MediaStats {
    pub entries: Vec<MediaStat>,
    pub accounts: Vec<StatAccount>,
}

/// Une lecture de l'historique du serveur (film, épisode, titre…), pour « Les plus lus ».
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub rating_key: String,
    pub kind: String,
    pub title: String,
    /// Série (épisode) ou artiste (titre).
    pub grandparent_key: Option<String>,
    pub grandparent_title: Option<String>,
    pub poster: Option<String>,
    pub grandparent_poster: Option<String>,
    pub account_id: i64,
    pub viewed_at: i64,
}

#[derive(Serialize)]
pub struct History {
    pub entries: Vec<HistoryEntry>,
    pub accounts: Vec<StatAccount>,
}

impl PlexServer {
    /// Comptes d'une réponse de statistiques (`Account`), ou de `/accounts`.
    fn stat_accounts(&self, v: &Value) -> Vec<StatAccount> {
        v["MediaContainer"]["Account"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|a| {
                let id = a["id"].as_i64()?;
                let thumb = a["thumb"].as_str().filter(|t| !t.is_empty()).map(|t| if t.starts_with('/') { self.image(t, 96, 96) } else { t.to_owned() });
                Some(StatAccount { id, name: text(&a["name"]), thumb })
            })
            .collect()
    }

    /// Débit du serveur depuis `since` (secondes depuis 1970). `timespan` : 6 secondes, 4 heures, 3 jours, 2 semaines.
    pub async fn bandwidth(&self, timespan: u32, since: i64) -> Result<Bandwidth> {
        let v = self.json(Method::GET, &format!("/statistics/bandwidth?timespan={timespan}&at%3E={since}")).await?;
        let points = v["MediaContainer"]["StatisticsBandwidth"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| BandwidthPoint {
                at: p["at"].as_i64().unwrap_or(0),
                lan: p["lan"].as_bool().unwrap_or(false) || p["lan"].as_i64() == Some(1),
                bytes: p["bytes"].as_u64().unwrap_or(0),
                account_id: p["accountID"].as_i64().unwrap_or(0),
            })
            .collect();
        Ok(Bandwidth { points, accounts: self.stat_accounts(&v) })
    }

    /// Lectures par compte et par type depuis `since` (même `timespan` que le débit).
    pub async fn media_stats(&self, timespan: u32, since: i64) -> Result<MediaStats> {
        let v = self.json(Method::GET, &format!("/statistics/media?timespan={timespan}&at%3E={since}")).await?;
        let entries = v["MediaContainer"]["StatisticsMedia"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| MediaStat {
                at: m["at"].as_i64().unwrap_or(0),
                account_id: m["accountID"].as_i64().unwrap_or(0),
                kind: m["metadataType"].as_u64().unwrap_or(0) as u32,
                count: m["count"].as_u64().unwrap_or(0),
                duration: m["duration"].as_u64().unwrap_or(0),
            })
            .collect();
        Ok(MediaStats { entries, accounts: self.stat_accounts(&v) })
    }

    /// Historique des lectures de tous les comptes depuis `since` (au plus 5 000).
    pub async fn history(&self, since: i64) -> Result<History> {
        let v = self
            .json(
                Method::GET,
                &format!("/status/sessions/history/all?sort=viewedAt:desc&viewedAt%3E={since}&X-Plex-Container-Start=0&X-Plex-Container-Size=5000"),
            )
            .await?;
        let img = |p: &Value| p.as_str().filter(|p| p.starts_with('/')).map(|p| self.image(p, 120, 180));
        let entries = v["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| HistoryEntry {
                rating_key: text(&m["ratingKey"]),
                kind: text(&m["type"]),
                title: text(&m["title"]),
                grandparent_key: m["grandparentRatingKey"]
                    .as_str()
                    .map(str::to_owned)
                    .or_else(|| m["grandparentKey"].as_str().and_then(|k| k.rsplit('/').next()).map(str::to_owned)),
                grandparent_title: m["grandparentTitle"].as_str().map(str::to_owned),
                poster: img(&m["thumb"]),
                grandparent_poster: img(&m["grandparentThumb"]),
                account_id: m["accountID"].as_i64().unwrap_or(0),
                viewed_at: m["viewedAt"].as_i64().unwrap_or(0),
            })
            .collect();
        let accounts = self.json(Method::GET, "/accounts").await.map(|a| self.stat_accounts(&a)).unwrap_or_default();
        Ok(History { entries, accounts })
    }

    /// Arrête une lecture en cours, avec un message pour celui qui regarde (Plex Pass).
    pub async fn stop_session(&self, session_id: &str, reason: &str) -> Result<()> {
        // L'identifiant tel que Plex le donne (il peut contenir « = » et d'autres signes) : encodé, jamais filtré.
        if session_id.is_empty() || session_id.len() > 256 {
            bail!(crate::i18n::tr("admin.sessionGone"));
        }
        self.send(
            Method::GET,
            &format!("/status/sessions/terminate?sessionId={}&reason={}", urlencoding::encode(session_id), urlencoding::encode(reason)),
        )
        .await
    }

    async fn json(&self, method: Method, path: &str) -> Result<Value> {
        let resp = self.request(method, path).send().await?;
        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => {
                bail!(crate::i18n::tr("admin.adminOnly"))
            }
            s if !s.is_success() => bail!(crate::i18n::tr_with("admin.serverReplied", &[("status", &s.to_string())])),
            _ => Ok(resp.json().await.unwrap_or_default()),
        }
    }

    async fn send(&self, method: Method, path: &str) -> Result<()> {
        self.json(method, path).await.map(|_| ())
    }

    async fn metadata_value(&self, rating_key: &str) -> Result<(Value, Value)> {
        let c = self.json(Method::GET, &format!("/library/metadata/{rating_key}")).await?;
        let container = c["MediaContainer"].clone();
        let item = container["Metadata"][0].clone();
        if item.is_null() {
            bail!(crate::i18n::tr_with("admin.notFound", &[("id", rating_key)]));
        }
        Ok((container, item))
    }

    pub async fn edit_info(&self, rating_key: &str) -> Result<EditInfo> {
        let (_, m) = self.metadata_value(rating_key).await?;
        let kind = m["type"].as_str().unwrap_or_default().to_owned();
        let locked: Vec<String> = m["Field"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|f| f["locked"].as_bool() == Some(true))
            .filter_map(|f| f["name"].as_str().map(str::to_owned))
            .collect();
        let fields = fields_for(&kind)
            .iter()
            .map(|(name, label, input)| EditField {
                name: (*name).into(),
                label: crate::i18n::tr(&format!("admin.fields.{label}")),
                input: (*input).into(),
                value: text(&m[*name]),
                locked: locked.iter().any(|l| l == name),
            })
            .collect();
        let genres = has_genres(&kind).then(|| {
            m["Genre"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|g| g["tag"].as_str().map(str::to_owned))
                .collect()
        });
        Ok(EditInfo {
            rating_key: rating_key.into(),
            title: text(&m["title"]),
            genres_locked: locked.iter().any(|l| l == "genre"),
            kind,
            fields,
            genres,
        })
    }

    /// Enregistre les champs modifiés (et leur verrou) puis, s'il y a lieu, la liste des genres.
    pub async fn edit(&self, rating_key: &str, changes: Vec<FieldChange>, genres: Option<Vec<String>>) -> Result<()> {
        let (container, m) = self.metadata_value(rating_key).await?;
        let kind = m["type"].as_str().unwrap_or_default();
        let type_id = type_id(kind).ok_or_else(|| anyhow!(crate::i18n::tr("admin.notEditable")))?;
        let section = m["librarySectionID"]
            .as_u64()
            .or_else(|| container["librarySectionID"].as_u64())
            .ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))?;
        let allowed: Vec<&str> = fields_for(kind).iter().map(|f| f.0).collect();

        let mut query = format!("type={type_id}&id={rating_key}&includeExternalMedia=1");
        for c in changes.iter().filter(|c| allowed.contains(&c.name.as_str())) {
            query.push_str(&format!(
                "&{0}.value={1}&{0}.locked={2}",
                c.name,
                urlencoding::encode(&c.value),
                u8::from(c.locked)
            ));
        }
        if let (Some(new), true) = (genres, has_genres(kind)) {
            let old: Vec<String> = m["Genre"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|g| g["tag"].as_str().map(str::to_owned))
                .collect();
            for (i, g) in new.iter().enumerate() {
                query.push_str(&format!("&genre[{i}].tag.tag={}", urlencoding::encode(g)));
            }
            let removed: Vec<String> = old
                .iter()
                .filter(|g| !new.contains(g))
                .map(|g| urlencoding::encode(g).into_owned())
                .collect();
            if !removed.is_empty() {
                query.push_str(&format!("&genre[].tag.tag-={}", removed.join(",")));
            }
            query.push_str("&genre.locked=1");
        }
        self.send(Method::PUT, &format!("/library/sections/{section}/all?{query}")).await
    }

    /// Affiches (`posters`), fonds d'écran (`arts`) ou logos (`clearLogos`) proposés pour un élément.
    pub async fn images(&self, rating_key: &str, kind: &str) -> Result<Vec<ImageChoice>> {
        let (kind, _) = image_paths(kind);
        let c = self.json(Method::GET, &format!("/library/metadata/{rating_key}/{kind}")).await?;
        let (w, h) = if kind == "arts" { (480, 270) } else { (240, 360) };
        let mut list: Vec<ImageChoice> = c["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| {
                let mut key = i["key"].as_str()?.to_owned();
                let thumb = i["thumb"].as_str().unwrap_or(&key);
                // Un logo se montre entier et transparent : celui du serveur tel quel, celui d'un service à sa source (son
                // aperçu est agrandi pour remplir un cadre, donc recadré).
                let preview = match (kind, thumb.starts_with('/')) {
                    ("clearLogos", true) => self.logo(thumb),
                    ("clearLogos", false) => key.clone(),
                    (_, true) => self.image(thumb, w, h),
                    (_, false) => thumb.to_owned(),
                };
                // Plex choisit un logo par son identifiant (« metadata://… »), pas par le chemin de son fichier.
                if kind == "clearLogos" {
                    key = i["ratingKey"].as_str().map_or(key, str::to_owned);
                }
                Some(ImageChoice {
                    selected: i["selected"].as_bool().unwrap_or(false),
                    provider: i["provider"].as_str().map(str::to_owned),
                    preview,
                    key,
                })
            })
            .take(60)
            .collect();
        list.extend(self.track_covers(rating_key, kind).await);
        Ok(list)
    }

    /// Album : les images de ses morceaux (souvent intégrées aux fichiers), proposées comme pochette. Un album que
    /// Plex n'a pas identifié n'en a pas d'autre ; choisie, l'image est envoyée à Plex comme pochette de l'album.
    async fn track_covers(&self, rating_key: &str, kind: &str) -> Vec<ImageChoice> {
        if kind != "posters" {
            return Vec::new();
        }
        let Ok((_, item)) = self.metadata_value(rating_key).await else { return Vec::new() };
        if item["type"].as_str() != Some("album") {
            return Vec::new();
        }
        let Ok(c) = self.json(Method::GET, &format!("/library/metadata/{rating_key}/children")).await else { return Vec::new() };
        c["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|t| {
                let key = t["ratingKey"].as_str()?;
                let thumb = t["thumb"].as_str().filter(|p| p.starts_with('/'))?;
                Some(ImageChoice {
                    key: format!("{TRACK_COVER}{key}"),
                    preview: self.image(thumb, 240, 240),
                    selected: false,
                    provider: Some(crate::i18n::tr("admin.trackCover")),
                })
            })
            .take(6)
            .collect()
    }

    /// Choisit une image proposée, ou en ajoute une depuis une adresse web.
    pub async fn set_image(&self, rating_key: &str, kind: &str, url: &str) -> Result<()> {
        // Image d'un morceau choisie comme pochette d'album : elle est copiée chez Plex, comme une image envoyée.
        if let Some(track) = url.strip_prefix(TRACK_COVER) {
            return self.copy_track_cover(rating_key, track).await;
        }
        let (list, one) = image_paths(kind);
        let url = urlencoding::encode(url);
        if url.starts_with("http") {
            // Une image extérieure est d'abord ajoutée à la liste de l'élément.
            self.send(Method::POST, &format!("/library/metadata/{rating_key}/{list}?url={url}")).await?;
        }
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/{one}?url={url}")).await?;
        self.lock_logo(rating_key, list).await
    }

    /// Verrouille le logo qu'on vient de choisir : Plex ne le changera plus de lui-même, et Maku sait qu'aucun logo en
    /// ligne ne doit le remplacer (voir `PlexServer::keeps_logo`).
    async fn lock_logo(&self, rating_key: &str, list: &str) -> Result<()> {
        if list != "clearLogos" {
            return Ok(());
        }
        let (container, m) = self.metadata_value(rating_key).await?;
        let type_id = type_id(m["type"].as_str().unwrap_or_default()).ok_or_else(|| anyhow!(crate::i18n::tr("admin.notEditable")))?;
        let section = m["librarySectionID"]
            .as_u64()
            .or_else(|| container["librarySectionID"].as_u64())
            .ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))?;
        self.send(Method::PUT, &format!("/library/sections/{section}/all?type={type_id}&id={rating_key}&clearLogo.locked=1")).await
    }

    /// L'image du morceau `track`, envoyée à Plex comme pochette de l'album `album`.
    async fn copy_track_cover(&self, album: &str, track: &str) -> Result<()> {
        if !digits(album) || !digits(track) {
            bail!(crate::i18n::tr("admin.badImage"));
        }
        let (_, item) = self.metadata_value(track).await?;
        let thumb = item["thumb"].as_str().filter(|p| p.starts_with('/')).ok_or_else(|| anyhow!(crate::i18n::tr("admin.badImage")))?;
        let resp = self.request(Method::GET, thumb).send().await?.error_for_status()?;
        let bytes = resp.bytes().await?.to_vec();
        self.upload_image(album, "posters", bytes).await
    }

    /// Envoie une image (affiche, fond d'écran ou logo) depuis l'ordinateur, comme « Choisir une image » de Plex :
    /// elle rejoint la liste des images de l'élément et devient celle affichée.
    pub async fn upload_image(&self, rating_key: &str, kind: &str, bytes: Vec<u8>) -> Result<()> {
        let (list, _) = image_paths(kind);
        let resp = self.request(Method::POST, &format!("/library/metadata/{rating_key}/{list}")).body(bytes).send().await?;
        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => bail!(crate::i18n::tr("admin.adminOnly")),
            s if !s.is_success() => bail!(crate::i18n::tr_with("admin.serverReplied", &[("status", &s.to_string())])),
            _ => self.lock_logo(rating_key, list).await,
        }
    }

    /// Ordre d'une collection ordinaire : 0 date de sortie, 1 alphabétique, 2 personnalisé.
    pub async fn set_collection_sort(&self, rating_key: &str, sort: u32) -> Result<()> {
        if !digits(rating_key) || sort > 2 {
            bail!(crate::i18n::tr_with("admin.notFound", &[("id", rating_key)]));
        }
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/prefs?collectionSort={sort}")).await
    }

    /// Ordre personnalisé : place `item` juste après `after` (en tête sans `after`).
    pub async fn move_in_collection(&self, rating_key: &str, item: &str, after: Option<&str>) -> Result<()> {
        if !digits(rating_key) || !digits(item) || after.is_some_and(|a| !digits(a)) {
            bail!(crate::i18n::tr_with("admin.notFound", &[("id", item)]));
        }
        let after = after.map(|a| format!("?after={a}")).unwrap_or_default();
        self.send(Method::PUT, &format!("/library/collections/{rating_key}/items/{item}/move{after}")).await
    }

    /// Collection intelligente → collection ordinaire : les mêmes titres, le même nom, la même affiche, le même
    /// fond et le même résumé, puis l'intelligente est supprimée. Rend l'identifiant de la nouvelle.
    pub async fn convert_collection(&self, rating_key: &str) -> Result<String> {
        if !digits(rating_key) {
            bail!(crate::i18n::tr_with("admin.notFound", &[("id", rating_key)]));
        }
        let (container, m) = self.metadata_value(rating_key).await?;
        let section = m["librarySectionID"]
            .as_u64()
            .or_else(|| container["librarySectionID"].as_u64())
            .ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))?
            .to_string();
        let kind = m["subtype"].as_str().unwrap_or("movie").to_owned();
        let title = text(&m["title"]);
        let children = self.json(Method::GET, &format!("/library/collections/{rating_key}/children")).await?;
        let keys: Vec<String> = children["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|c| c["ratingKey"].as_str().map(str::to_owned))
            .collect();
        // Dans Plex, une collection est une étiquette posée sur chaque titre : supprimer l'intelligente retire
        // l'étiquette de ce nom à tous ses titres, et son nom reste pris un moment (renommer vers lui : 409).
        // D'où : une copie de sécurité sous un nom provisoire (vérifiée avant de supprimer quoi que ce soit),
        // l'intelligente supprimée, puis la collection définitive créée sous son vrai nom, et la copie retirée.
        let count = |v: &Value| v["MediaContainer"]["Metadata"].as_array().map_or(0, Vec::len);
        let backup_title = format!("{title} (Maku)");
        let backup = self.create_collection_with(&section, &kind, &backup_title, &keys).await?;
        let copied = if backup.is_empty() {
            0
        } else {
            self.json(Method::GET, &format!("/library/collections/{backup}/children")).await.map(|v| count(&v)).unwrap_or(0)
        };
        if copied < keys.len() {
            if !backup.is_empty() {
                let _ = self.send(Method::DELETE, &format!("/library/metadata/{backup}")).await;
            }
            bail!(crate::i18n::tr("admin.convertFailed"));
        }
        // Affiche et fond d'écran actuels, récupérés avant que l'intelligente ne disparaisse.
        let mut images = Vec::new();
        for (field, list) in [("thumb", "posters"), ("art", "arts")] {
            let Some(path) = m[field].as_str().filter(|p| p.starts_with('/')) else { continue };
            if let Ok(resp) = self.get(path).send().await {
                if let Ok(bytes) = resp.error_for_status().map(|r| r.bytes()) {
                    if let Ok(bytes) = bytes.await {
                        images.push((list, bytes.to_vec()));
                    }
                }
            }
        }
        self.send(Method::DELETE, &format!("/library/metadata/{rating_key}")).await?;
        // La collection définitive, sous son vrai nom ; en cas d'échec, la copie reste (rien n'est perdu).
        let id = self.create_collection_with(&section, &kind, &title, &keys).await.unwrap_or_default();
        let made = if id.is_empty() {
            0
        } else {
            self.json(Method::GET, &format!("/library/collections/{id}/children")).await.map(|v| count(&v)).unwrap_or(0)
        };
        let id = if made >= keys.len() {
            let _ = self.send(Method::DELETE, &format!("/library/metadata/{backup}")).await;
            id
        } else {
            if !id.is_empty() {
                let _ = self.send(Method::DELETE, &format!("/library/metadata/{id}")).await;
            }
            backup
        };
        for (list, bytes) in images {
            let _ = self.upload_image(&id, list, bytes).await;
        }
        let summary = text(&m["summary"]);
        if !summary.is_empty() {
            let _ = self
                .send(
                    Method::PUT,
                    &format!("/library/sections/{section}/all?type=18&id={id}&summary.value={}&summary.locked=1", urlencoding::encode(&summary)),
                )
                .await;
        }
        Ok(id)
    }

    pub async fn refresh_metadata(&self, rating_key: &str) -> Result<()> {
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/refresh?force=1")).await
    }

    pub async fn analyze(&self, rating_key: &str) -> Result<()> {
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/analyze")).await
    }

    /// Réglages visibles du serveur (ceux que Plex Web affiche aussi).
    pub async fn prefs(&self) -> Result<Vec<Pref>> {
        let c = self.json(Method::GET, "/:/prefs").await?;
        Ok(c["MediaContainer"]["Setting"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|s| s["hidden"].as_bool() != Some(true))
            .filter(|s| !s["group"].as_str().unwrap_or_default().is_empty())
            .map(pref)
            .collect())
    }

    pub async fn set_prefs(&self, changes: HashMap<String, String>) -> Result<()> {
        if changes.is_empty() {
            return Ok(());
        }
        let query: Vec<String> = changes
            .iter()
            .map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v)))
            .collect();
        self.send(Method::PUT, &format!("/:/prefs?{}", query.join("&"))).await
    }

    /// Lectures en cours sur le serveur, tous utilisateurs confondus.
    pub async fn sessions(&self) -> Result<Vec<ServerSession>> {
        let c = self.json(Method::GET, "/status/sessions").await?;
        Ok(c["MediaContainer"]["Metadata"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|m| {
                let kind = m["type"].as_str().unwrap_or_default();
                let (title, subtitle) = match kind {
                    "episode" => (
                        text(&m["grandparentTitle"]),
                        Some(crate::i18n::tr_with(
                            "admin.episodeLine",
                            &[
                                ("season", &m["parentIndex"].as_u64().unwrap_or(0).to_string()),
                                ("episode", &m["index"].as_u64().unwrap_or(0).to_string()),
                                ("title", &text(&m["title"])),
                            ],
                        )),
                    ),
                    "track" => (text(&m["title"]), Some(format!("{} — {}", text(&m["grandparentTitle"]), text(&m["parentTitle"])))),
                    _ => (text(&m["title"]), m["year"].as_u64().map(|y| y.to_string())),
                };
                let poster = m["grandparentThumb"]
                    .as_str()
                    .filter(|_| kind == "episode")
                    .or(m["parentThumb"].as_str().filter(|_| kind == "track"))
                    .or(m["thumb"].as_str())
                    .or(m["grandparentThumb"].as_str().filter(|_| kind == "track"))
                    .map(|p| if kind == "track" { self.image(p, 300, 300) } else { self.image(p, 200, 300) });
                let video = m["TranscodeSession"]["videoDecision"].as_str();
                let audio = m["TranscodeSession"]["audioDecision"].as_str();
                ServerSession {
                    session_id: text(&m["Session"]["id"]),
                    user: text(&m["User"]["title"]),
                    user_thumb: m["User"]["thumb"].as_str().map(str::to_owned),
                    title,
                    subtitle,
                    poster,
                    progress_ms: m["viewOffset"].as_u64().unwrap_or(0),
                    duration_ms: m["duration"].as_u64().unwrap_or(0),
                    state: text(&m["Player"]["state"]),
                    player: crate::device::label(
                        &text(&m["Player"]["title"]),
                        &text(&m["Player"]["product"]),
                        &text(&m["Player"]["platform"]),
                        &text(&m["Player"]["device"]),
                    ),
                    local: m["Player"]["local"].as_bool().unwrap_or(false),
                    transcode: video == Some("transcode") || audio == Some("transcode"),
                    bandwidth_kbps: m["Session"]["bandwidth"].as_u64(),
                    music: kind == "track",
                }
            })
            .collect())
    }

    /// Entretien d'une bibliothèque : les actions de son menu dans Plex Web.
    pub async fn library_action(&self, key: &str, action: LibraryAction) -> Result<()> {
        let section = format!("/library/sections/{}", section_number(key)?);
        match action {
            LibraryAction::Scan => self.send(Method::GET, &format!("{section}/refresh")).await,
            LibraryAction::Metadata => self.send(Method::GET, &format!("{section}/refresh?force=1")).await,
            LibraryAction::Analyze => self.send(Method::PUT, &format!("{section}/analyze")).await,
            LibraryAction::EmptyTrash => self.send(Method::PUT, &format!("{section}/emptyTrash")).await,
            LibraryAction::Delete => self.send(Method::DELETE, &section).await,
        }
    }

    /// La bibliothèque telle que le serveur la décrit (nom, dossiers, agent, analyseur, langue).
    async fn section_value(&self, key: &str) -> Result<Value> {
        let key = section_number(key)?;
        let c = self.json(Method::GET, "/library/sections").await?;
        let found = c["MediaContainer"]["Directory"].as_array().into_iter().flatten().find(|d| d["key"].as_str() == Some(key));
        found.cloned().ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))
    }

    pub async fn library_settings(&self, key: &str) -> Result<LibrarySettings> {
        let section = self.section_value(key).await?;
        let prefs = self.json(Method::GET, &format!("/library/sections/{key}/prefs")).await?;
        Ok(LibrarySettings {
            title: text(&section["title"]),
            folders: section["Location"].as_array().into_iter().flatten().map(|l| text(&l["path"])).collect(),
            options: prefs["MediaContainer"]["Setting"].as_array().into_iter().flatten().filter(|s| s["hidden"].as_bool() != Some(true)).map(pref).collect(),
        })
    }

    /// Change une bibliothèque. Plex veut son agent, son analyseur et sa langue à chaque fois : ils sont renvoyés tels
    /// quels. Les dossiers ne partent que s'ils ont changé.
    pub async fn library_edit(&self, key: &str, title: &str, folders: &[String], options: &HashMap<String, String>) -> Result<()> {
        let section = self.section_value(key).await?;
        let mut query: Vec<(String, String)> = vec![("name".into(), title.into())];
        for field in ["agent", "scanner", "language"] {
            query.push((field.into(), text(&section[field])));
        }
        let known: Vec<String> = section["Location"].as_array().into_iter().flatten().map(|l| text(&l["path"])).collect();
        if known != folders {
            query.extend(folders.iter().map(|f| ("location".into(), f.clone())));
        }
        query.extend(options.iter().map(|(id, v)| (format!("prefs[{id}]"), v.clone())));
        let query: Vec<String> = query.iter().map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v))).collect();
        self.send(Method::PUT, &format!("/library/sections/{key}?{}", query.join("&"))).await
    }

    /// Dossiers du serveur : ceux de `path`, ou les disques et dossiers de départ.
    pub async fn server_folders(&self, path: Option<&str>) -> Result<Vec<ServerFolder>> {
        use base64::Engine;
        let place = path.map(|p| format!("/{}", urlencoding::encode(&base64::engine::general_purpose::STANDARD.encode(p)))).unwrap_or_default();
        let c = self.json(Method::GET, &format!("/services/browse{place}?includeFiles=0")).await?;
        Ok(c["MediaContainer"]["Path"]
            .as_array()
            .into_iter()
            .flatten()
            .map(|p| ServerFolder { title: text(&p["title"]), path: text(&p["path"]) })
            .filter(|f| !f.path.is_empty())
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Faux serveur Plex : une bibliothèque « Films » ; garde les demandes reçues.
    async fn fake_library() -> (PlexServer, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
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
                let body = if line.contains("/prefs") {
                    serde_json::json!({ "MediaContainer": { "Setting": [
                        { "id": "enableCinemaTrailers", "label": "Bandes-annonces", "summary": "", "type": "bool", "value": true, "default": true, "hidden": false, "advanced": false, "group": "" },
                        { "id": "secret", "label": "Caché", "type": "bool", "value": true, "hidden": true }
                    ] } })
                } else if line.contains("/services/browse") {
                    serde_json::json!({ "MediaContainer": { "Path": [{ "key": "/services/browse/L3Zpdw==", "title": "Vidéos", "path": "/media/Vidéos" }, { "title": "Sans chemin" }] } })
                } else {
                    serde_json::json!({ "MediaContainer": { "Directory": [
                        { "key": "12", "title": "Autre", "agent": "x", "scanner": "y", "language": "en", "Location": [] },
                        { "key": "1", "title": "Films", "agent": "tv.plex.agents.movie", "scanner": "Plex Movie", "language": "fr-FR", "Location": [{ "id": 4, "path": "/media/Films" }] }
                    ] } })
                }
                .to_string();
                log.lock().unwrap().push(line);
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (PlexServer { http: reqwest::Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() }, seen)
    }

    #[tokio::test]
    async fn entretien_d_une_bibliotheque() {
        let (plex, seen) = fake_library().await;
        for action in [LibraryAction::Scan, LibraryAction::Metadata, LibraryAction::Analyze, LibraryAction::EmptyTrash, LibraryAction::Delete] {
            plex.library_action("1", action).await.unwrap();
            // Sans numéro, « supprimer » viserait toutes les bibliothèques : rien ne part.
            for key in ["", "1/all", "u:movie"] {
                assert!(plex.library_action(key, action).await.is_err());
            }
        }
        assert_eq!(
            *seen.lock().unwrap(),
            [
                "GET /library/sections/1/refresh",
                "GET /library/sections/1/refresh?force=1",
                "PUT /library/sections/1/analyze",
                "PUT /library/sections/1/emptyTrash",
                "DELETE /library/sections/1"
            ]
        );
    }

    #[tokio::test]
    async fn modifier_une_bibliotheque() {
        let (plex, seen) = fake_library().await;
        let s = plex.library_settings("1").await.unwrap();
        assert_eq!((s.title.as_str(), s.folders.as_slice()), ("Films", ["/media/Films".to_owned()].as_slice()));
        assert_eq!(s.options.iter().map(|o| (o.id.as_str(), o.value.as_str())).collect::<Vec<_>>(), [("enableCinemaTrailers", "true")]);
        assert!(plex.library_settings("7").await.is_err());
        let last = || seen.lock().unwrap().last().unwrap().clone();
        // L'agent, l'analyseur et la langue sont renvoyés tels quels ; les dossiers seulement s'ils changent.
        let same = ["/media/Films".to_owned()];
        plex.library_edit("1", "Cinéma", &same, &HashMap::from([("enableCinemaTrailers".to_owned(), "false".to_owned())])).await.unwrap();
        assert_eq!(last(), "PUT /library/sections/1?name=Cin%C3%A9ma&agent=tv.plex.agents.movie&scanner=Plex%20Movie&language=fr-FR&prefs%5BenableCinemaTrailers%5D=false");
        plex.library_edit("1", "Films", &[same[0].clone(), "/media/Été".into()], &HashMap::new()).await.unwrap();
        assert!(last().ends_with("&location=%2Fmedia%2FFilms&location=%2Fmedia%2F%C3%89t%C3%A9"), "{}", last());
        // Les dossiers du serveur, à partir de la racine puis d'un chemin.
        assert_eq!(plex.server_folders(None).await.unwrap(), [ServerFolder { title: "Vidéos".into(), path: "/media/Vidéos".into() }]);
        assert_eq!(last(), "GET /services/browse?includeFiles=0");
        plex.server_folders(Some("/media")).await.unwrap();
        assert_eq!(last(), "GET /services/browse/L21lZGlh?includeFiles=0");
    }

    /// Tableau de bord : l'appareil de chaque lecture, celui que donne Maku ou, à défaut, son système.
    #[tokio::test]
    async fn appareil_des_lectures_en_cours() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let _ = s.read(&mut buf).await;
                let body = r#"{"MediaContainer":{"Metadata":[
                    {"type":"movie","title":"A","Player":{"title":"Maku (Fire TV)","product":"Maku","platform":"android","device":"AFTKA"}},
                    {"type":"movie","title":"B","Player":{"title":"Maku (PC)","product":"Maku","platform":"android"}},
                    {"type":"movie","title":"C","Player":{"title":"Salon","product":"Plex for LG","platform":"webOS","device":"LG TV"}}]}}"#;
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = PlexServer { http: reqwest::Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let players: Vec<String> = server.sessions().await.unwrap().into_iter().map(|s| s.player).collect();
        assert_eq!(players, ["Fire TV · AFTKA · Maku", "Android · Maku", "Salon · Plex for LG"]);
    }

    #[test]
    fn editable_types() {
        assert_eq!(type_id("movie"), Some(1));
        assert_eq!(type_id("track"), Some(10));
        assert_eq!(type_id("playlist"), None);
        assert!(fields_for("movie").iter().any(|f| f.0 == "summary"));
        assert!(has_genres("album") && !has_genres("episode"));
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub username: String,
    pub email: Option<String>,
    pub thumb: Option<String>,
    /// Plex Pass actif.
    pub plex_pass: bool,
    /// Jellyfin : le compte administre-t-il le serveur ? (Plex : voir `is_admin`.)
    pub admin: Option<bool>,
}

/// Compte plex.tv connecté (nom, adresse, Plex Pass).
pub async fn account(http: &reqwest::Client, client_id: &str, token: &str) -> Result<Account> {
    let v: Value = crate::plex::with_plex_headers(http.get("https://plex.tv/api/v2/user"), client_id, Some(token))
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(Account {
        username: text(&v["username"]),
        email: v["email"].as_str().map(str::to_owned),
        thumb: v["thumb"].as_str().map(str::to_owned),
        plex_pass: v["subscription"]["active"].as_bool().unwrap_or(false),
        admin: None,
    })
}

// ---------- Corriger l'association, dissocier (films et séries) ----------

/// Clé d'une image de morceau proposée comme pochette d'album (voir `track_covers`).
const TRACK_COVER: &str = "track:";

/// Titre proposé par l'agent de Plex pour « Corriger l'association ».
#[derive(Serialize)]
pub struct MatchResult {
    /// Identifiant du titre chez l'agent (« plex://movie/… »), à renvoyer pour l'association.
    pub guid: String,
    pub name: String,
    pub year: Option<u32>,
    /// Ressemblance avec le fichier, sur 100.
    pub score: Option<u32>,
    pub thumb: Option<String>,
    pub summary: Option<String>,
    /// Album : son artiste chez l'agent.
    pub artist: Option<String>,
}

/// Ce qui distingue un résultat : son résumé (film, série) ou, pour un artiste, sa description et son pays.
fn match_summary(r: &Value) -> Option<String> {
    let text = |k: &str| r[k].as_str().map(str::trim).filter(|s| !s.is_empty());
    if let Some(summary) = text("summary") {
        return Some(summary.to_owned());
    }
    let parts: Vec<&str> = [text("disambiguation"), text("area")].into_iter().flatten().collect();
    (!parts.is_empty()).then(|| parts.join(" · "))
}

fn number(v: &Value) -> Option<u64> {
    v.as_u64().or_else(|| v.as_str()?.parse().ok())
}

impl PlexServer {
    /// Titres qui pourraient correspondre à un film, une série, un artiste ou un album. Sans titre : ceux que Plex
    /// propose d'après le titre actuel ; avec un titre (une année, et l'artiste d'un album), une recherche avec
    /// l'agent et la langue de la bibliothèque. Morceaux, saisons et épisodes suivent leur album ou leur série.
    pub async fn matches(&self, rating_key: &str, title: Option<&str>, year: Option<u32>, artist: Option<&str>) -> Result<Vec<MatchResult>> {
        let (container, item) = self.metadata_value(rating_key).await?;
        let kind = item["type"].as_str().unwrap_or_default();
        if !matches!(kind, "movie" | "show" | "artist" | "album") {
            bail!(crate::i18n::tr("admin.matchOnlyMovieShow"));
        }
        let mut query = String::from("manual=1");
        if let Some(title) = title.map(str::trim).filter(|t| !t.is_empty()) {
            query.push_str(&format!("&title={}", urlencoding::encode(title)));
            if let Some(year) = year {
                query.push_str(&format!("&year={year}"));
            }
            // Album : son artiste aussi, comme Plex Web.
            if let Some(artist) = artist.map(str::trim).filter(|a| !a.is_empty() && kind == "album") {
                query.push_str(&format!("&parentTitle={}", urlencoding::encode(artist)));
            }
            // L'agent et la langue de la bibliothèque, comme Plex Web.
            let section = number(&item["librarySectionID"]).or_else(|| number(&container["librarySectionID"]));
            if let Some(section) = section {
                let sections = self.json(Method::GET, "/library/sections").await.unwrap_or_default();
                let dir = sections["MediaContainer"]["Directory"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|d| number(&d["key"]) == Some(section));
                if let Some(dir) = dir {
                    if let Some(agent) = dir["agent"].as_str() {
                        query.push_str(&format!("&agent={}", urlencoding::encode(agent)));
                    }
                    if let Some(language) = dir["language"].as_str() {
                        query.push_str(&format!("&language={}", urlencoding::encode(language)));
                    }
                }
            }
        }
        let c = self.json(Method::GET, &format!("/library/metadata/{rating_key}/matches?{query}")).await?;
        Ok(c["MediaContainer"]["SearchResult"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| {
                let thumb = r["thumb"].as_str().filter(|t| !t.is_empty()).map(|t| {
                    if t.starts_with('/') {
                        self.image(t, 160, 240)
                    } else {
                        t.to_owned()
                    }
                });
                Some(MatchResult {
                    guid: r["guid"].as_str()?.to_owned(),
                    name: r["name"].as_str().unwrap_or_default().to_owned(),
                    year: number(&r["year"]).map(|y| y as u32),
                    score: number(&r["score"]).map(|s| s as u32),
                    thumb,
                    summary: match_summary(r),
                    artist: r["parentName"].as_str().filter(|s| !s.is_empty()).map(str::to_owned),
                })
            })
            .take(30)
            .collect())
    }

    /// Associe le film ou la série au titre choisi ; Plex en télécharge ensuite les informations et les images.
    pub async fn fix_match(&self, rating_key: &str, guid: &str, name: &str, year: Option<u32>) -> Result<()> {
        let mut query = format!("guid={}&name={}", urlencoding::encode(guid), urlencoding::encode(name));
        if let Some(year) = year {
            query.push_str(&format!("&year={year}"));
        }
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/match?{query}")).await
    }

    /// Retire l'association : le titre garde son fichier mais perd ses informations, jusqu'à une nouvelle association.
    pub async fn unmatch(&self, rating_key: &str) -> Result<()> {
        self.send(Method::PUT, &format!("/library/metadata/{rating_key}/unmatch")).await
    }
}
