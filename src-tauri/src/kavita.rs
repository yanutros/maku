//! Kavita : bibliothèques de livres, BD et mangas, à côté de celles du serveur vidéo (pas au téléviseur).
//!
//! Maku parle à Kavita avec une clé d'API de l'utilisateur (Kavita › Paramètres › Clés d'authentification),
//! envoyée dans l'en-tête `x-api-key`. La progression de lecture est donc celle de son compte Kavita. Les images
//! (couvertures, pages) sont lues directement par la page : la clé y voyage en paramètre `apiKey`, comme le fait
//! Kavita lui-même pour ses images et ses liens OPDS.

use anyhow::{anyhow, bail, Result};
use reqwest::{Client, Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Comparaisons et champs des filtres de séries (SeriesFilterV2Dto de Kavita : FilterComparison, SeriesFilterField).
const FILTER_GREATER_THAN: u8 = 1;
const FILTER_LESS_THAN: u8 = 3;
const FILTER_CONTAINS: u8 = 5;
const FIELD_WRITERS: u8 = 17;
const FIELD_GENRES: u8 = 18;
const FIELD_LIBRARIES: u8 = 19;
/// Pourcentage lu de la série.
const FIELD_READ_PROGRESS: u8 = 20;
/// Tris (SeriesSortField) : par nom de tri, par dernier ajout, par dernière lecture.
const SORT_NAME: u8 = 1;
const SORT_LAST_CHAPTER_ADDED: u8 = 4;
const SORT_READ_PROGRESS: u8 = 7;
/// Volume des chapitres rangés hors volume, et celui des hors-séries (numéros réservés de Kavita).
const LOOSE_LEAF_VOLUME: f64 = -100_000.0;
const SPECIAL_VOLUME: f64 = 100_000.0;

#[derive(Clone)]
pub struct Kavita {
    http: Client,
    base: String,
    key: String,
    /// Jeton du serveur multimédia, quand Kavita passe par Maku Server (`…/kavita`).
    relay: reqwest::header::HeaderMap,
}

/// Bibliothèque Kavita : `kind` vaut « manga », « comic » ou « book » (romans, light novels).
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookLibrary {
    pub id: i64,
    pub name: String,
    pub kind: &'static str,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookSeries {
    pub id: i64,
    pub name: String,
    pub library_id: i64,
    pub cover: String,
    pub pages: i64,
    pub pages_read: i64,
    /// Temps de lecture estimé par Kavita, en heures (0 quand il ne l'a pas calculé). Pour un EPUB, c'est la seule
    /// mesure de sa longueur : `pages` y compte les sections du fichier, pas des pages.
    pub hours: f64,
    /// « images » (archive ou dossier d'images), « epub », « pdf » ou « unknown ».
    pub format: &'static str,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SeriesPage {
    pub items: Vec<BookSeries>,
    pub total: i64,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookChapter {
    pub id: i64,
    pub volume_id: i64,
    /// Numéro affiché (« 12 », « 12.5 », « 1-3 ») ; vide pour un livre sans numéro.
    pub number: String,
    pub title: String,
    pub pages: i64,
    pub pages_read: i64,
    pub hours: f64,
    pub cover: String,
    pub special: bool,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookVolume {
    pub id: i64,
    pub name: String,
    pub cover: String,
    pub pages: i64,
    pub pages_read: i64,
    pub hours: f64,
    pub chapters: Vec<BookChapter>,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SeriesDetail {
    pub series: BookSeries,
    pub summary: Option<String>,
    /// Type de la bibliothèque (« manga » : lecture de droite à gauche proposée).
    pub library_kind: &'static str,
    pub volumes: Vec<BookVolume>,
    /// Chapitres rangés hors volume.
    pub chapters: Vec<BookChapter>,
    pub specials: Vec<BookChapter>,
    /// Chapitre où reprendre la lecture (Kavita le choisit d'après la progression).
    pub continue_chapter: Option<i64>,
    /// Auteurs (scénario) et genres, d'après les métadonnées de Kavita.
    pub writers: Vec<String>,
    pub genres: Vec<String>,
    pub year: Option<i64>,
    /// « ongoing », « hiatus », « completed », « cancelled » ou « ended ».
    pub status: Option<&'static str>,
    /// Numéro AniList de la série, si Kavita le connaît (pour ses illustrations en ligne).
    pub anilist_id: Option<i64>,
    /// Couleur dominante de la couverture (« #a1b2c3 »), calculée par Kavita.
    pub color: Option<String>,
}

/// Statut de publication de Kavita (PublicationStatus).
fn publication_status(v: &Value) -> Option<&'static str> {
    Some(match v.as_i64()? {
        0 => "ongoing",
        1 => "hiatus",
        2 => "completed",
        3 => "cancelled",
        4 => "ended",
        _ => return None,
    })
}

/// Numéro AniList dans les liens de la série (« https://anilist.co/manga/12345/Le-Titre »).
fn anilist_in_links(links: &str) -> Option<i64> {
    let after = links.split("anilist.co/manga/").nth(1)?;
    let digits: String = after.chars().take_while(char::is_ascii_digit).collect();
    digits.parse().ok().filter(|n| *n > 0)
}

/// Ce qu'il faut au lecteur pour un chapitre.
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChapterInfo {
    pub chapter_id: i64,
    pub volume_id: i64,
    pub series_id: i64,
    pub library_id: i64,
    pub library_kind: &'static str,
    pub series_name: String,
    pub title: String,
    pub pages: i64,
    pub format: &'static str,
    /// Adresse d'une page, avec `{page}` à remplacer par son numéro (à partir de 0).
    pub page_url: String,
    /// Page où reprendre (0 : le début ; la dernière page lue sinon).
    pub resume_page: i64,
    /// Chapitres voisins dans l'ordre de lecture de la série (-1 : aucun).
    pub next_chapter: i64,
    pub prev_chapter: i64,
    /// Pages en largeur (une double page déjà assemblée) : affichées seules en lecture double page.
    pub wide: Vec<bool>,
}

/// Nom du chapitre sous celui de la série : son titre s'il en a un à lui, sinon « Volume 2 Chapitre 5 ». Kavita
/// reprend souvent le nom de la série (une BD par série), et donne le nom du fichier pour un hors-série : ni l'un
/// ni l'autre n'apporte quelque chose sous le nom de la série.
fn chapter_label(info: &Value) -> String {
    let series = text(&info["seriesName"]).unwrap_or_default().to_lowercase();
    let mut parts: Vec<String> = Vec::new();
    if let Some(t) = text(&info["chapterTitle"]).filter(|t| t.to_lowercase() != series) {
        parts.push(t);
    }
    if !info["isSpecial"].as_bool().unwrap_or(false) {
        if let Some(s) = text(&info["subtitle"]).filter(|s| s.to_lowercase() != series && !parts.contains(s)) {
            parts.push(s);
        }
    }
    parts.join(" — ")
}

/// Pages en largeur, d'après les dimensions que Kavita relève en préparant le chapitre.
/// Chapitre voisin, sans tourner en rond sur un doublon. Quand deux chapitres portent le même numéro (deux fichiers
/// pour un chapitre), Kavita répond l'un des deux, ou le chapitre lu lui-même : le lecteur n'en sortait plus. On
/// saute alors au premier chapitre d'un autre numéro, dans l'ordre de lecture (`groups` : les chapitres de chaque
/// volume, puis ceux hors volume, avec leur numéro). Sans doublon, la réponse de Kavita est gardée telle quelle.
/// D'après le code de Kavita, seul « suivant » boucle (il compare l'ordre de tri, égal pour deux jumeaux) ;
/// « précédent » est rattrapé de la même façon, par précaution.
fn past_duplicates(groups: &[Vec<(i64, String)>], current: i64, answer: i64, forward: bool) -> i64 {
    let Some((g, i)) = groups.iter().enumerate().find_map(|(g, list)| list.iter().position(|c| c.0 == current).map(|i| (g, i))) else {
        return answer;
    };
    let number = &groups[g][i].1;
    let twin = |id: i64| groups[g].iter().any(|c| c.0 == id && &c.1 == number);
    if number.is_empty() || !twin(answer) {
        return answer;
    }
    let other = |c: &&(i64, String)| &c.1 != number;
    if forward {
        groups[g][i..].iter().find(other).or_else(|| groups[g + 1..].iter().find_map(|l| l.first())).map_or(-1, |c| c.0)
    } else {
        groups[g][..i].iter().rev().find(other).or_else(|| groups[..g].iter().rev().find_map(|l| l.last())).map_or(-1, |c| c.0)
    }
}

/// L'ordre de lecture d'une série : les chapitres de chaque volume, puis ceux hors volume. Le champ « chapters » de
/// Kavita reprend aussi les chapitres des volumes : seuls ceux d'aucun volume forment le dernier groupe, sinon un
/// doublon en fin de volume ramènerait au début de la série.
fn reading_groups(mut volumes: Vec<Vec<(i64, String)>>, chapters: Vec<(i64, String)>) -> Vec<Vec<(i64, String)>> {
    let loose = chapters.into_iter().filter(|c| !volumes.iter().flatten().any(|v| v.0 == c.0)).collect();
    volumes.push(loose);
    volumes
}

fn wide_pages(dimensions: &Value, pages: i64) -> Vec<bool> {
    let mut wide = vec![false; pages.max(0) as usize];
    for d in dimensions.as_array().into_iter().flatten() {
        if let Some(slot) = usize::try_from(int(&d["pageNumber"])).ok().and_then(|i| wide.get_mut(i)) {
            *slot = d["isWide"].as_bool().unwrap_or(false);
        }
    }
    wide
}

/// Entrée du sommaire d'un livre EPUB : la page (section du livre) où elle commence, et l'ancre dans cette page.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TocItem {
    pub title: String,
    pub page: i64,
    pub part: String,
    pub children: Vec<TocItem>,
}

fn toc_item(v: &Value) -> TocItem {
    TocItem {
        title: text(&v["title"]).unwrap_or_default(),
        page: int(&v["page"]),
        part: text(&v["part"]).unwrap_or_default(),
        children: v["children"].as_array().map(|c| c.iter().map(toc_item).collect()).unwrap_or_default(),
    }
}

/// Kavita écrit les adresses des images et des polices d'un livre sans schéma, avec l'hôte tel qu'il l'a reçu
/// (« //hôte/api/book/12/book-resources?… ») : derrière un relais, ce n'est pas forcément l'adresse que connaît
/// Maku, et la page les chercherait avec son propre schéma. Elles sont réécrites avec l'adresse de Kavita.
fn absolute_resources(html: &str, base: &str, chapter_id: i64) -> String {
    let needle = format!("/api/book/{chapter_id}/book-resources?");
    let mut out = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(at) = rest.find(&needle) {
        let before = &rest[..at];
        // Début de l'adresse : après le dernier délimiteur (guillemet, parenthèse, espace ou virgule d'un srcset).
        let start = before.rfind(['"', '\'', '(', ' ', '\n', '\t', ',']).map(|i| i + 1).unwrap_or(0);
        let head = &before[start..];
        out.push_str(&before[..start]);
        if head.is_empty() || head.starts_with("//") || head.starts_with("http://") || head.starts_with("https://") {
            out.push_str(base);
        } else {
            out.push_str(head);
        }
        out.push_str(&needle);
        rest = &rest[at + needle.len()..];
    }
    out.push_str(rest);
    out
}

fn library_kind(t: &Value) -> &'static str {
    match t.as_i64() {
        Some(0) => "manga",
        Some(2) | Some(4) => "book",
        _ => "comic",
    }
}

fn format(f: &Value) -> &'static str {
    match f.as_i64() {
        Some(0) | Some(1) => "images",
        Some(3) => "epub",
        Some(4) => "pdf",
        _ => "unknown",
    }
}

/// Temps de lecture qu'une série, un volume ou un chapitre de Kavita annonce (`avgHoursToRead`).
fn hours(v: &Value) -> f64 {
    v["avgHoursToRead"].as_f64().unwrap_or(0.0)
}

fn int(v: &Value) -> i64 {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).unwrap_or(0)
}

fn text(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
}

/// Résumé en texte : celui d'un EPUB arrive souvent en HTML (« <p class="description">…<br>… »). Les balises
/// tombent (un saut de ligne pour <br> et la fin d'un paragraphe), les entités sont décodées, les lignes vides en
/// trop retirées.
fn plain_text(html: &str) -> String {
    let mut out = String::new();
    let mut rest = html;
    while let Some(start) = rest.find('<') {
        out.push_str(&rest[..start]);
        // Un « < » qui n'ouvre pas de balise (« a < b ») reste du texte.
        let is_tag = rest[start + 1..].starts_with(|c: char| c.is_ascii_alphabetic() || c == '/' || c == '!');
        let end = rest[start..].find('>');
        let (true, Some(end)) = (is_tag, end) else {
            out.push('<');
            rest = &rest[start + 1..];
            continue;
        };
        let tag = rest[start + 1..start + end].trim().to_ascii_lowercase();
        let name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
        if name == "br" || (tag.starts_with('/') && matches!(name, "p" | "div" | "li")) {
            out.push('\n');
        }
        rest = &rest[start + end + 1..];
    }
    out.push_str(rest);
    let decoded = decode_entities(&out);
    let mut text = String::new();
    for line in decoded.lines().map(str::trim) {
        if line.is_empty() {
            continue;
        }
        if !text.is_empty() {
            text.push('\n');
        }
        text.push_str(line);
    }
    text
}

/// Entités HTML courantes, et les numériques (« &#233; », « &#xE9; ») ; une entité inconnue reste telle quelle.
fn decode_entities(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        let after = &rest[at + 1..];
        let decoded = after.find(';').filter(|end| *end <= 10).and_then(|end| {
            let name = &after[..end];
            let c = match name {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                "oelig" => Some('œ'),
                n if n.starts_with("#x") || n.starts_with("#X") => u32::from_str_radix(&n[2..], 16).ok().and_then(char::from_u32),
                n if n.starts_with('#') => n[1..].parse().ok().and_then(char::from_u32),
                _ => None,
            }?;
            Some((c, end))
        });
        match decoded {
            Some((c, end)) => {
                out.push(c);
                rest = &after[end + 1..];
            }
            None => {
                out.push('&');
                rest = after;
            }
        }
    }
    out.push_str(rest);
    out
}

/// Adresse de Kavita telle que saisie : schéma obligatoire, sans « / » final ni chemin de page (« …/home »).
pub fn clean_url(url: &str) -> Result<String> {
    let url = url.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(url).map_err(|_| anyhow!(crate::i18n::tr("kavita.badUrl")))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        bail!(crate::i18n::tr("kavita.badUrl"));
    }
    // L'adresse d'une page de Kavita (« …/home », « …/library/1 ») : on garde la racine.
    let mut base = format!("{}://{}", parsed.scheme(), parsed.host_str().unwrap_or_default());
    if let Some(port) = parsed.port() {
        base.push_str(&format!(":{port}"));
    }
    let path = parsed.path().trim_end_matches('/');
    let app_pages = ["/home", "/login", "/library", "/libraries", "/settings", "/want-to-read", "/bookmarks"];
    let kept = app_pages.iter().find_map(|p| path.find(p).map(|i| &path[..i])).unwrap_or(path);
    base.push_str(kept.trim_end_matches('/'));
    Ok(base)
}

/// Première version de Kavita qui accepte la clé dans l'en-tête `x-api-key`.
const MIN_VERSION: [u32; 3] = [0, 8, 9];

/// La version (« 0.8.6.2 ») est-elle antérieure à celle qu'il faut ?
fn too_old(version: &str) -> bool {
    let mut parts = version.split('.').map(|p| p.parse::<u32>().unwrap_or(0));
    let found: [u32; 3] = std::array::from_fn(|_| parts.next().unwrap_or(0));
    found < MIN_VERSION
}

impl Kavita {
    pub fn new(http: Client, url: &str, key: &str) -> Result<Self> {
        let key = key.trim();
        // Clé de Kavita : lettres, chiffres, tirets ou soulignés ; jamais d'espace ni de « & ».
        if key.is_empty() || key.len() > 256 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            bail!(crate::i18n::tr("kavita.badKey"));
        }
        Ok(Kavita { http, base: clean_url(url)?, key: key.to_owned(), relay: Default::default() })
    }

    /// Joint à chaque appel ce que demande le relais (le jeton du serveur multimédia).
    pub fn through(mut self, relay: reqwest::header::HeaderMap) -> Self {
        self.relay = relay;
        self
    }

    pub fn base(&self) -> &str {
        &self.base
    }

    async fn call(&self, method: Method, path: &str, body: Option<Value>) -> Result<reqwest::Response> {
        let mut req = self
            .http
            .request(method, format!("{}{path}", self.base))
            .headers(self.relay.clone())
            .header("x-api-key", &self.key)
            .header("Accept", "application/json");
        if let Some(body) = body {
            req = req.json(&body);
        }
        let resp = req.send().await.map_err(|e| anyhow!(crate::i18n::tr_with("kavita.unreachable", &[("error", &e.without_url().to_string())])))?;
        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => bail!(crate::i18n::tr("kavita.refused")),
            s if !s.is_success() => bail!(crate::i18n::tr_with("kavita.replied", &[("status", &s.as_u16().to_string())])),
            _ => Ok(resp),
        }
    }

    async fn json(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        let resp = self.call(method, path, body).await?;
        let bytes = resp.bytes().await?;
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        Ok(serde_json::from_slice(&bytes)?)
    }

    /// Image de Kavita (`path` commence par « /api/image/ » ou « /api/Reader/ »), avec la clé en paramètre.
    fn image(&self, path_and_query: &str) -> String {
        let sep = if path_and_query.contains('?') { '&' } else { '?' };
        format!("{}{path_and_query}{sep}apiKey={}", self.base, self.key)
    }

    fn series(&self, s: &Value) -> Option<BookSeries> {
        let id = s["id"].as_i64()?;
        Some(BookSeries {
            id,
            name: text(&s["name"]).unwrap_or_default(),
            library_id: int(&s["libraryId"]),
            cover: self.image(&format!("/api/image/series-cover?seriesId={id}")),
            pages: int(&s["pages"]),
            pages_read: int(&s["pagesRead"]),
            hours: hours(s),
            format: format(&s["format"]),
        })
    }

    fn chapter(&self, c: &Value) -> Option<BookChapter> {
        let id = c["id"].as_i64()?;
        let number = text(&c["range"]).or_else(|| text(&c["number"])).unwrap_or_default();
        // Numéros réservés de Kavita pour « pas de numéro » : rien à afficher.
        let number = if number.starts_with("-100000") || number.starts_with("100000") { String::new() } else { number };
        Some(BookChapter {
            id,
            volume_id: int(&c["volumeId"]),
            number,
            title: text(&c["titleName"]).or_else(|| text(&c["title"])).unwrap_or_default(),
            pages: int(&c["pages"]),
            pages_read: int(&c["pagesRead"]),
            hours: hours(c),
            cover: self.image(&format!("/api/image/chapter-cover?chapterId={id}")),
            special: c["isSpecial"].as_bool().unwrap_or(false),
        })
    }

    /// Bibliothèques auxquelles le compte a accès.
    /// Vérifie l'adresse et la clé. Clé refusée par un Kavita d'avant la 0.8.9, qui ne connaît pas l'en-tête
    /// `x-api-key` : c'est la version qu'il faut changer, pas la clé.
    pub async fn check(&self) -> Result<()> {
        let Err(error) = self.libraries().await else { return Ok(()) };
        if error.to_string() == crate::i18n::tr("kavita.refused") {
            if let Some(version) = self.version().await.filter(|v| too_old(v)) {
                bail!(crate::i18n::tr_with("kavita.tooOld", &[("version", &version)]));
            }
        }
        Err(error)
    }

    /// Version de Kavita, par la route des extensions : la seule que les anciennes versions ouvrent à une clé.
    async fn version(&self) -> Option<String> {
        let url = format!("{}/api/Plugin/version?apiKey={}", self.base, self.key);
        let resp = self.http.get(url).headers(self.relay.clone()).send().await.ok()?;
        let text = resp.status().is_success().then_some(resp.text().await.ok()?)?;
        Some(text.trim().trim_matches('"').to_owned()).filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit() || c == '.'))
    }

    pub async fn libraries(&self) -> Result<Vec<BookLibrary>> {
        let v = self.json(Method::GET, "/api/Library/libraries", None).await?;
        Ok(v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|l| Some(BookLibrary { id: l["id"].as_i64()?, name: text(&l["name"])?, kind: library_kind(&l["type"]) }))
            .collect())
    }

    /// Séries d'une bibliothèque, page `page` (à partir de 1) : par nom (`sort` « name »), les dernières enrichies
    /// d'abord (« added »), ou celles en cours de lecture, les dernières lues d'abord (« reading »).
    pub async fn library_series(&self, library_id: i64, page: u32, size: u32, sort: &str) -> Result<SeriesPage> {
        let mut statements = vec![json!({ "comparison": FILTER_CONTAINS, "field": FIELD_LIBRARIES, "value": library_id.to_string() })];
        let (field, ascending) = match sort {
            "added" => (SORT_LAST_CHAPTER_ADDED, false),
            "reading" => {
                statements.push(json!({ "comparison": FILTER_GREATER_THAN, "field": FIELD_READ_PROGRESS, "value": "0" }));
                statements.push(json!({ "comparison": FILTER_LESS_THAN, "field": FIELD_READ_PROGRESS, "value": "100" }));
                (SORT_READ_PROGRESS, false)
            }
            _ => (SORT_NAME, true),
        };
        self.filtered(statements, field, ascending, page, size).await
    }

    /// Séries répondant à tous les `statements` (filtre v2 de Kavita), triées.
    async fn filtered(&self, statements: Vec<Value>, sort_field: u8, ascending: bool, page: u32, size: u32) -> Result<SeriesPage> {
        let filter = json!({
            "statements": statements,
            "combination": 1,
            "sortOptions": { "sortField": sort_field, "isAscending": ascending },
            "limitTo": 0,
        });
        let resp = self.call(Method::POST, &format!("/api/Series/all-v2?PageNumber={}&PageSize={}", page.max(1), size.clamp(1, 200)), Some(filter)).await?;
        // Le nombre total est dans l'en-tête « Pagination » (JSON).
        let total = resp
            .headers()
            .get("Pagination")
            .and_then(|h| h.to_str().ok())
            .and_then(|h| serde_json::from_str::<Value>(h).ok())
            .map(|p| if p["totalItems"].is_null() { int(&p["TotalItems"]) } else { int(&p["totalItems"]) });
        let v: Value = serde_json::from_slice(&resp.bytes().await?)?;
        let items: Vec<BookSeries> = v.as_array().into_iter().flatten().filter_map(|s| self.series(s)).collect();
        let total = total.unwrap_or(items.len() as i64);
        Ok(SeriesPage { items, total })
    }

    /// Recherche dans une bibliothèque, comme celle de Kavita : les séries dont le nom correspond, puis celles des
    /// auteurs et des genres trouvés (60 au plus, sans doublon).
    pub async fn search_series(&self, library_id: i64, query: &str) -> Result<Vec<BookSeries>> {
        let query = query.trim();
        if query.is_empty() {
            return Ok(Vec::new());
        }
        let found = self
            .json(Method::GET, &format!("/api/Search/search?queryString={}&includeChapterAndFiles=false", urlencoding::encode(query)), None)
            .await?;
        let named: Vec<i64> = found["series"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|s| s["libraryId"].as_i64() == Some(library_id))
            .filter_map(|s| s["seriesId"].as_i64())
            .take(24)
            .collect();
        let ids = |key: &str| found[key].as_array().into_iter().flatten().filter_map(|x| x["id"].as_i64()).map(|id| id.to_string()).collect::<Vec<_>>().join(",");
        let by = |field: u8, value: String| async move {
            if value.is_empty() {
                return Vec::new();
            }
            let statements = vec![
                json!({ "comparison": FILTER_CONTAINS, "field": FIELD_LIBRARIES, "value": library_id.to_string() }),
                json!({ "comparison": FILTER_CONTAINS, "field": field, "value": value }),
            ];
            self.filtered(statements, SORT_NAME, true, 1, 60).await.map(|p| p.items).unwrap_or_default()
        };
        let paths: Vec<String> = named.iter().map(|id| format!("/api/Series/{id}")).collect();
        let (named, writers, genres) = tokio::join!(
            futures::future::join_all(paths.iter().map(|p| self.json(Method::GET, p, None))),
            by(FIELD_WRITERS, ids("persons")),
            by(FIELD_GENRES, ids("genres")),
        );
        let mut out: Vec<BookSeries> = Vec::new();
        for s in named.into_iter().filter_map(|r| r.ok()).filter_map(|v| self.series(&v)).chain(writers).chain(genres) {
            if out.len() < 60 && !out.iter().any(|x| x.id == s.id) {
                out.push(s);
            }
        }
        Ok(out)
    }

    /// Séries en cours de lecture (« Continuer la lecture » de Kavita), d'une bibliothèque ou de toutes (0).
    pub async fn on_deck(&self, library_id: i64) -> Result<Vec<BookSeries>> {
        let v = self.json(Method::POST, &format!("/api/Series/on-deck?PageNumber=1&PageSize=20&libraryId={library_id}"), None).await?;
        Ok(v.as_array().into_iter().flatten().filter_map(|s| self.series(s)).collect())
    }

    pub async fn series_detail(&self, series_id: i64) -> Result<SeriesDetail> {
        let paths = [
            format!("/api/Series/{series_id}"),
            format!("/api/Series/metadata?seriesId={series_id}"),
            format!("/api/Series/series-detail?seriesId={series_id}"),
            format!("/api/Reader/continue-point?seriesId={series_id}"),
        ];
        let (series, metadata, detail, resume) = tokio::join!(
            self.json(Method::GET, &paths[0], None),
            self.json(Method::GET, &paths[1], None),
            self.json(Method::GET, &paths[2], None),
            self.json(Method::GET, &paths[3], None),
        );
        let raw = series?;
        let series = self.series(&raw).ok_or_else(|| anyhow!(crate::i18n::tr("kavita.notFound")))?;
        let detail = detail?;
        let metadata = metadata.unwrap_or(Value::Null);
        let names = |key: &str| -> Vec<String> {
            metadata[key].as_array().into_iter().flatten().filter_map(|p| text(&p["name"]).or_else(|| text(&p["title"]))).collect()
        };
        let list = |key: &str| -> Vec<BookChapter> { detail[key].as_array().into_iter().flatten().filter_map(|c| self.chapter(c)).collect() };
        let volumes = detail["volumes"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|v| {
                let n = v["minNumber"].as_f64().unwrap_or(0.0);
                n != LOOSE_LEAF_VOLUME && n != SPECIAL_VOLUME
            })
            .filter_map(|v| {
                let id = v["id"].as_i64()?;
                Some(BookVolume {
                    id,
                    name: text(&v["name"]).unwrap_or_default(),
                    cover: self.image(&format!("/api/image/volume-cover?volumeId={id}")),
                    pages: int(&v["pages"]),
                    pages_read: int(&v["pagesRead"]),
                    hours: hours(v),
                    chapters: v["chapters"].as_array().into_iter().flatten().filter_map(|c| self.chapter(c)).collect(),
                })
            })
            .collect();
        Ok(SeriesDetail {
            summary: text(&metadata["summary"]).map(|s| plain_text(&s)).filter(|s| !s.is_empty()),
            writers: names("writers"),
            genres: names("genres"),
            year: metadata["releaseYear"].as_i64().filter(|y| *y > 0),
            status: publication_status(&metadata["publicationStatus"]),
            anilist_id: raw["aniListId"].as_i64().filter(|n| *n > 0).or_else(|| text(&metadata["webLinks"]).and_then(|l| anilist_in_links(&l))),
            color: text(&raw["primaryColor"]).filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|x| x.is_ascii_hexdigit())),
            library_kind: library_kind(&detail["libraryType"]),
            volumes,
            chapters: list("chapters"),
            specials: list("specials"),
            continue_chapter: resume.ok().and_then(|c| c["id"].as_i64()),
            series,
        })
    }

    pub async fn chapter_info(&self, chapter_id: i64) -> Result<ChapterInfo> {
        let (info_path, progress_path) = (
            format!("/api/Reader/chapter-info?chapterId={chapter_id}&extractPdf=true&includeDimensions=true"),
            format!("/api/Reader/get-progress?chapterId={chapter_id}"),
        );
        let (info, progress) = tokio::join!(self.json(Method::GET, &info_path, None), self.json(Method::GET, &progress_path, None));
        let info = info?;
        let (series_id, volume_id) = (int(&info["seriesId"]), int(&info["volumeId"]));
        let (next_path, prev_path) = (
            format!("/api/Reader/next-chapter?seriesId={series_id}&volumeId={volume_id}&currentChapterId={chapter_id}"),
            format!("/api/Reader/prev-chapter?seriesId={series_id}&volumeId={volume_id}&currentChapterId={chapter_id}"),
        );
        let detail_path = format!("/api/Series/series-detail?seriesId={series_id}");
        let (next, prev, detail) =
            tokio::join!(self.json(Method::GET, &next_path, None), self.json(Method::GET, &prev_path, None), self.json(Method::GET, &detail_path, None));
        let detail = detail.unwrap_or(Value::Null);
        let numbered = |list: &Value| -> Vec<(i64, String)> {
            list.as_array().into_iter().flatten().filter_map(|c| self.chapter(c)).map(|c| (c.id, c.number)).collect()
        };
        let groups = reading_groups(detail["volumes"].as_array().into_iter().flatten().map(|v| numbered(&v["chapters"])).collect(), numbered(&detail["chapters"]));
        let neighbour = |answer: Result<Value>, forward: bool| {
            past_duplicates(&groups, chapter_id, answer.ok().and_then(|v| v.as_i64()).unwrap_or(-1), forward)
        };
        let (next_chapter, prev_chapter) = (neighbour(next, true), neighbour(prev, false));
        let pages = int(&info["pages"]);
        // Chapitre fini : on le relit depuis le début.
        let read = progress.ok().map(|p| int(&p["pageNum"])).unwrap_or(0);
        let resume_page = if read >= pages { 0 } else { read.clamp(0, (pages - 1).max(0)) };
        let format = format(&info["seriesFormat"]);
        let title = chapter_label(&info);
        Ok(ChapterInfo {
            chapter_id,
            volume_id,
            series_id,
            library_id: int(&info["libraryId"]),
            library_kind: library_kind(&info["libraryType"]),
            series_name: text(&info["seriesName"]).unwrap_or_default(),
            title,
            pages,
            format,
            page_url: self.image(&format!("/api/Reader/image?chapterId={chapter_id}&page={{page}}&extractPdf={}", format == "pdf")),
            resume_page,
            next_chapter,
            prev_chapter,
            wide: wide_pages(&info["pageDimensions"], pages),
        })
    }

    /// Page `page` (à partir de 0) d'un livre EPUB : le HTML que Kavita prépare pour son propre lecteur (styles
    /// limités à `.book-content`, liens internes marqués `kavita-page` et `kavita-part`), adresses rendues absolues.
    pub async fn book_page(&self, chapter_id: i64, page: i64) -> Result<String> {
        let body = self.call(Method::GET, &format!("/api/Book/{chapter_id}/book-page?page={page}"), None).await?.text().await?;
        // Selon l'en-tête Accept, Kavita rend la page telle quelle ou en chaîne JSON.
        let html = if body.trim_start().starts_with('"') { serde_json::from_str::<String>(body.trim())? } else { body };
        Ok(absolute_resources(&html, &self.base, chapter_id))
    }

    /// Sommaire d'un livre EPUB.
    pub async fn book_toc(&self, chapter_id: i64) -> Result<Vec<TocItem>> {
        let v = self.json(Method::GET, &format!("/api/Book/{chapter_id}/chapters"), None).await?;
        Ok(v.as_array().map(|a| a.iter().map(toc_item).collect()).unwrap_or_default())
    }

    /// Progression : `page` pages lues de ce chapitre (le nombre de pages : chapitre terminé).
    pub async fn save_progress(&self, p: &Progress) -> Result<()> {
        let body = json!({
            "volumeId": p.volume_id,
            "chapterId": p.chapter_id,
            "pageNum": p.page.max(0),
            "seriesId": p.series_id,
            "libraryId": p.library_id,
        });
        self.call(Method::POST, "/api/Reader/progress", Some(body)).await?;
        Ok(())
    }

    /// Barre des lettres d'une bibliothèque : chaque initiale et son nombre de séries, dans l'ordre de la liste par
    /// nom (« # » pour ce qui ne commence pas par une lettre).
    pub async fn jump_bar(&self, library_id: i64) -> Result<Vec<JumpKey>> {
        let v = self.json(Method::GET, &format!("/api/Library/jump-bar?libraryId={library_id}"), None).await?;
        Ok(v.as_array()
            .into_iter()
            .flatten()
            .filter_map(|k| Some(JumpKey { letter: text(&k["title"]).or_else(|| text(&k["key"]))?, size: int(&k["size"]) }))
            .filter(|k| k.size > 0)
            .collect())
    }

    /// Marque comme lu (ou non lu) une série entière, un volume ou un chapitre, comme le menu de Kavita.
    pub async fn mark_read(&self, m: &ReadMark) -> Result<()> {
        let state = if m.read { "read" } else { "unread" };
        let (path, body) = match (m.chapter_id, m.volume_id) {
            (Some(chapter), _) => (format!("/api/Reader/mark-multiple-{state}"), json!({ "seriesId": m.series_id, "volumeIds": [], "chapterIds": [chapter] })),
            (None, Some(volume)) => (format!("/api/Reader/mark-volume-{state}"), json!({ "seriesId": m.series_id, "volumeId": volume })),
            (None, None) => (format!("/api/Reader/mark-{state}"), json!({ "seriesId": m.series_id })),
        };
        self.call(Method::POST, &path, Some(body)).await?;
        Ok(())
    }

    /// « Détails » d'un volume ou d'un chapitre : pages, mots, temps de lecture, taille, date d'ajout et fichiers.
    pub async fn details(&self, volume_id: Option<i64>, chapter_id: Option<i64>) -> Result<BookDetails> {
        let (v, files): (Value, Vec<Value>) = match (chapter_id, volume_id) {
            (Some(id), _) => {
                let c = self.json(Method::GET, &format!("/api/Chapter?chapterId={id}"), None).await?;
                let files = c["files"].as_array().cloned().unwrap_or_default();
                (c, files)
            }
            (None, Some(id)) => {
                let v = self.json(Method::GET, &format!("/api/Volume?volumeId={id}"), None).await?;
                let files = v["chapters"].as_array().into_iter().flatten().flat_map(|c| c["files"].as_array().cloned().unwrap_or_default()).collect();
                (v, files)
            }
            (None, None) => bail!(crate::i18n::tr("kavita.notFound")),
        };
        if v.is_null() {
            bail!(crate::i18n::tr("kavita.notFound"));
        }
        // Le nom du fichier seulement : le chemin est celui du serveur de Kavita.
        let name = |f: &Value| text(&f["filePath"]).map(|p| p.rsplit(['/', '\\']).next().unwrap_or(&p).to_owned());
        Ok(BookDetails {
            pages: int(&v["pages"]),
            words: v["wordCount"].as_i64().unwrap_or(0),
            hours: v["avgHoursToRead"].as_f64().unwrap_or(0.0),
            bytes: files.iter().map(|f| f["bytes"].as_i64().unwrap_or(0)).sum(),
            added: text(&v["createdUtc"]).or_else(|| text(&v["created"])),
            files: files.iter().filter_map(name).collect(),
        })
    }
}

/// Initiale de la barre des lettres et nombre de séries qui commencent par elle.
#[derive(Serialize, Debug, PartialEq)]
pub struct JumpKey {
    pub letter: String,
    pub size: i64,
}

/// Ce que l'on marque comme lu ou non lu : un chapitre, sinon un volume, sinon toute la série.
#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReadMark {
    pub series_id: i64,
    pub volume_id: Option<i64>,
    pub chapter_id: Option<i64>,
    pub read: bool,
}

/// « Détails » d'un volume ou d'un chapitre.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BookDetails {
    pub pages: i64,
    /// Mots (livres) ; 0 pour des images.
    pub words: i64,
    /// Temps de lecture estimé par Kavita, en heures.
    pub hours: f64,
    /// Taille des fichiers, en octets.
    pub bytes: i64,
    /// Date d'ajout (ISO 8601, heure universelle).
    pub added: Option<String>,
    pub files: Vec<String>,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub chapter_id: i64,
    pub volume_id: i64,
    pub series_id: i64,
    pub library_id: i64,
    pub page: i64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_de_kavita_nettoyee() {
        assert_eq!(clean_url("http://kavita.lan:5000/").unwrap(), "http://kavita.lan:5000");
        // L'adresse de la page d'accueil, copiée depuis le navigateur.
        assert_eq!(clean_url(" http://kavita.lan:5000/home ").unwrap(), "http://kavita.lan:5000");
        assert_eq!(clean_url("https://exemple.fr/kavita/library/3").unwrap(), "https://exemple.fr/kavita");
        assert_eq!(clean_url("https://exemple.fr/kavita").unwrap(), "https://exemple.fr/kavita");
        assert!(clean_url("kavita.lan:5000").is_err());
        assert!(clean_url("ftp://kavita.lan").is_err());
    }

    #[test]
    fn cle_refusee_si_elle_pourrait_casser_une_adresse() {
        let http = Client::new();
        assert!(Kavita::new(http.clone(), "http://k", "abc-DEF_123").is_ok());
        assert!(Kavita::new(http.clone(), "http://k", "").is_err());
        assert!(Kavita::new(http.clone(), "http://k", "a&b").is_err());
        assert!(Kavita::new(http, "http://k", "a b").is_err());
    }

    /// Faux Kavita : répond selon le chemin, et note chaque demande (méthode, chemin et paramètres, clé, corps).
    type Journal = std::sync::Arc<std::sync::Mutex<Vec<(String, String, String, String)>>>;

    async fn faux_kavita() -> (String, Journal) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let log: Journal = Default::default();
        let seen = log.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let seen = seen.clone();
                tokio::spawn(async move {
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
                    let key = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("x-api-key:").map(|v| v.trim().to_owned())).unwrap_or_default();
                    let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).unwrap_or_default();
                    // Jeton du serveur joint par le relais : noté à part.
                    if let Some(token) = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("x-maku-token:").map(|v| v.trim().to_owned())) {
                        seen.lock().unwrap().push(("JETON".into(), target.clone(), token, String::new()));
                    }
                    seen.lock().unwrap().push((method, target.clone(), key.clone(), body));
                    let path = target.split('?').next().unwrap_or_default();
                    let (status, extra, reply): (&str, &str, &str) = if path == "/api/Plugin/version" {
                        // La clé dans l'adresse, comme avant la 0.8.9.
                        if target.contains("apiKey=cle-ancienne") {
                            ("200 OK", "", "\"0.8.6.2\"")
                        } else if target.contains("apiKey=cle-page") {
                            // Autre chose qu'un Kavita répond à cette adresse.
                            ("200 OK", "", "<html>0.1</html>")
                        } else if target.contains("apiKey=cle-vide") {
                            ("200 OK", "", "")
                        } else if target.contains("apiKey=cle-recente") {
                            ("200 OK", "", "0.9.1.4")
                        } else {
                            ("401 Unauthorized", "", "")
                        }
                    } else if key != "cle-ok" {
                        ("401 Unauthorized", "", "")
                    } else {
                        match path {
                            "/api/Library/libraries" => ("200 OK", "", r#"[{"id":1,"name":"Mangas","type":0},{"id":2,"name":"Romans","type":2},{"id":3,"name":"BD","type":1}]"#),
                            "/api/Series/all-v2" => (
                                "200 OK",
                                "Pagination: {\"currentPage\":1,\"itemsPerPage\":2,\"totalItems\":57,\"totalPages\":29}\r\n",
                                r#"[{"id":11,"name":"La Lune","libraryId":1,"pages":120,"pagesRead":45,"format":1},{"id":12,"name":"Roman","libraryId":1,"pages":3,"pagesRead":0,"format":3,"wordCount":96000,"avgHoursToRead":6.4}]"#,
                            ),
                            "/api/Series/11" => ("200 OK", "", r##"{"id":11,"name":"La Lune","libraryId":1,"pages":120,"pagesRead":45,"format":1,"aniListId":0,"primaryColor":"#A1b2c3"}"##),
                            "/api/Series/12" => ("200 OK", "", r#"{"id":12,"name":"Roman","libraryId":1,"pages":300,"pagesRead":0,"format":3}"#),
                            "/api/Search/search" => (
                                "200 OK",
                                "",
                                r#"{"series":[{"seriesId":12,"name":"Roman","libraryId":1},{"seriesId":99,"name":"Ailleurs","libraryId":2}],"persons":[{"id":7,"name":"Une autrice"},{"id":8,"name":"Un auteur"}],"genres":[{"id":3,"title":"Aventure"}]}"#,
                            ),
                            "/api/Series/metadata" => (
                                "200 OK",
                                "",
                                r#"{"summary":" <p>Une histoire.</p> ","writers":[{"name":"Une autrice"}],"genres":[{"title":"Aventure"},{"title":"Comédie"}],"releaseYear":1998,"publicationStatus":2,"webLinks":"https://exemple.fr,https://anilist.co/manga/30013/La-Lune"}"#,
                            ),
                            "/api/Series/series-detail" => (
                                "200 OK",
                                "",
                                r#"{"libraryType":0,"volumes":[{"id":101,"name":"Volume 1","minNumber":1,"pages":40,"pagesRead":40,"avgHoursToRead":0.5,"chapters":[{"id":1001,"volumeId":101,"range":"1","pages":20,"pagesRead":20,"avgHoursToRead":0.25,"isSpecial":false}]},{"id":199,"name":"","minNumber":-100000,"chapters":[]}],"chapters":[{"id":1009,"volumeId":199,"range":"9","titleName":"La fin","pages":20,"pagesRead":0}],"specials":[{"id":1500,"volumeId":150,"range":"100000","title":"Bonus","pages":5,"isSpecial":true}]}"#,
                            ),
                            "/api/Reader/continue-point" => ("200 OK", "", r#"{"id":1009}"#),
                            "/api/Reader/chapter-info" => (
                                "200 OK",
                                "",
                                r#"{"seriesId":11,"volumeId":101,"libraryId":1,"libraryType":0,"seriesName":"La Lune","title":"La Lune - Le départ","chapterTitle":"Le départ","subtitle":"Volume 1 Chapitre 1","pages":20,"seriesFormat":4,"pageDimensions":[{"pageNumber":0,"width":800,"height":1200,"isWide":false},{"pageNumber":3,"width":1600,"height":1200,"isWide":true},{"pageNumber":40,"isWide":true}]}"#,
                            ),
                            "/api/Reader/get-progress" => ("200 OK", "", r#"{"pageNum":20}"#),
                            "/api/Reader/next-chapter" => ("200 OK", "", "1009"),
                            "/api/Reader/prev-chapter" => ("200 OK", "", "-1"),
                            "/api/Reader/progress" => ("200 OK", "", ""),
                            "/api/Reader/mark-read" | "/api/Reader/mark-unread" | "/api/Reader/mark-volume-read" | "/api/Reader/mark-volume-unread"
                            | "/api/Reader/mark-multiple-read" | "/api/Reader/mark-multiple-unread" => ("200 OK", "", ""),
                            "/api/Library/jump-bar" => ("200 OK", "", r##"[{"key":"#","size":2,"title":"#"},{"key":"A","size":30,"title":"A"},{"key":"B","size":0,"title":"B"},{"key":"É","size":3,"title":"É"}]"##),
                            "/api/Volume" => (
                                "200 OK",
                                "",
                                r#"{"id":101,"pages":54,"wordCount":0,"avgHoursToRead":0.9,"createdUtc":"2025-12-09T12:40:00","chapters":[{"id":1001,"files":[{"filePath":"/bds/La Lune/La Lune Vol. 01.cbz","bytes":1000}]},{"id":1002,"files":[{"filePath":"C:\\bds\\La Lune\\Bonus.cbz","bytes":24}]}]}"#,
                            ),
                            "/api/Chapter" => ("200 OK", "", r#"{"id":1001,"pages":20,"wordCount":5400,"avgHoursToRead":0.4,"createdUtc":"2025-12-09T12:40:00","files":[{"filePath":"/livres/Le Phare.epub","bytes":2048}]}"#),
                            // Page d'un livre, en chaîne JSON, avec l'hôte interne vu par Kavita derrière un relais.
                            "/api/Book/1001/book-page" => (
                                "200 OK",
                                "",
                                r#""<div class=\"chap\"><style>.book-content p{background:url(//interne:5000/api/book/1001/book-resources?apiKey=img&file=f.png)}</style><img src=\"//interne:5000/api/book/1001/book-resources?apiKey=img&file=Images%2Fa.jpg\"><a kavita-page=\"3\" kavita-part=\"n1\" href=\"javascript:void(0)\">Note</a></div>""#,
                            ),
                            "/api/Book/1001/chapters" => (
                                "200 OK",
                                "",
                                r#"[{"title":"Partie 1","page":1,"part":"","children":[{"title":" Chapitre 1 ","page":2,"part":"c1","children":[]}]},{"title":"Fin","page":9,"part":null}]"#,
                            ),
                            _ => ("404 Not Found", "", ""),
                        }
                    };
                    let resp = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\n{extra}Content-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });
        (base, log)
    }

    #[tokio::test]
    async fn bibliotheques_series_et_pagination() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &format!("{base}/home"), "cle-ok").unwrap();
        let libs = k.libraries().await.unwrap();
        assert_eq!(libs.iter().map(|l| (l.id, l.kind)).collect::<Vec<_>>(), [(1, "manga"), (2, "book"), (3, "comic")]);
        let page = k.library_series(1, 2, 60, "name").await.unwrap();
        assert_eq!(page.total, 57, "le total vient de l'en-tête Pagination");
        assert_eq!(page.items.len(), 2);
        assert_eq!((page.items[0].format, page.items[1].format), ("images", "epub"));
        // EPUB : `pages` compte les sections du fichier ; sa longueur est le temps de lecture de Kavita. Sans lui, zéro.
        assert_eq!((page.items[1].pages, page.items[1].hours, page.items[0].hours), (3, 6.4, 0.0));
        assert_eq!(page.items[0].cover, format!("{base}/api/image/series-cover?seriesId=11&apiKey=cle-ok"));
        // La demande : la bonne page, filtrée sur la bibliothèque, triée par nom, avec la clé en en-tête.
        let log = log.lock().unwrap();
        let (method, target, key, body) = log.iter().find(|r| r.1.starts_with("/api/Series/all-v2")).unwrap();
        assert_eq!((method.as_str(), key.as_str()), ("POST", "cle-ok"));
        assert!(target.contains("PageNumber=2") && target.contains("PageSize=60"), "{target}");
        let body: Value = serde_json::from_str(body).unwrap();
        assert_eq!(body["statements"][0], json!({ "comparison": 5, "field": 19, "value": "1" }));
        assert_eq!(body["sortOptions"]["sortField"], 1);
    }

    #[tokio::test]
    async fn cle_refusee() {
        let (base, _) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "mauvaise").unwrap();
        assert!(k.libraries().await.is_err());
    }

    #[tokio::test]
    async fn detail_d_une_serie() {
        let (base, _) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let d = k.series_detail(11).await.unwrap();
        assert_eq!(d.summary.as_deref(), Some("Une histoire."));
        assert_eq!(d.library_kind, "manga");
        // Le volume « hors volume » de Kavita n'est pas un vrai volume : ses chapitres sont listés à part.
        assert_eq!(d.volumes.len(), 1);
        assert_eq!(d.volumes[0].chapters[0].number, "1");
        // Temps de lecture du volume et du chapitre ; aucun pour le chapitre qui n'en annonce pas.
        assert_eq!((d.volumes[0].hours, d.volumes[0].chapters[0].hours, d.chapters[0].hours), (0.5, 0.25, 0.0));
        assert_eq!((d.chapters[0].id, d.chapters[0].title.as_str()), (1009, "La fin"));
        // Numéro réservé des hors-séries : pas affiché.
        assert_eq!((d.specials[0].number.as_str(), d.specials[0].title.as_str(), d.specials[0].special), ("", "Bonus", true));
        assert_eq!(d.continue_chapter, Some(1009));
        // Les métadonnées de Kavita : auteurs, genres, année, statut ; le numéro AniList pris dans les liens (Kavita
        // n'en donne pas), la couleur de la couverture vérifiée.
        assert_eq!((d.writers.clone(), d.genres.clone()), (vec!["Une autrice".to_owned()], vec!["Aventure".to_owned(), "Comédie".to_owned()]));
        assert_eq!((d.year, d.status, d.anilist_id, d.color.as_deref()), (Some(1998), Some("completed"), Some(30013), Some("#A1b2c3")));
    }

    #[test]
    fn resume_sans_html() {
        assert_eq!(
            plain_text("<p class=\"description\">« Frappe-toi le c&oelig;ur&#8239;» &amp; plus<br>Alfred de Musset</p>"),
            "« Frappe-toi le cœur\u{202f}» & plus\nAlfred de Musset"
        );
        assert_eq!(plain_text("<p>Un.</p>\n\n<p>Deux.</p>"), "Un.\nDeux.");
        // Un texte sans balise reste tel quel, un « < » isolé aussi.
        assert_eq!(plain_text("  Une histoire. "), "Une histoire.");
        assert_eq!(plain_text("a < b et c > d"), "a < b et c > d");
        assert_eq!(decode_entities("&#xE9;t&#233; &bogus; &"), "été &bogus; &");
    }

    #[test]
    fn numero_anilist_et_statut() {
        assert_eq!(anilist_in_links("https://anilist.co/manga/30013"), Some(30013));
        assert_eq!(anilist_in_links("https://anilist.co/anime/21"), None);
        assert_eq!(anilist_in_links(""), None);
        assert_eq!(publication_status(&json!(0)), Some("ongoing"));
        assert_eq!(publication_status(&json!(9)), None);
    }

    #[tokio::test]
    async fn tris_de_la_bibliotheque() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        for sort in ["added", "reading"] {
            k.library_series(1, 1, 60, sort).await.unwrap();
        }
        let log = log.lock().unwrap();
        let bodies: Vec<Value> = log.iter().filter(|r| r.1.starts_with("/api/Series/all-v2")).map(|r| serde_json::from_str(&r.3).unwrap()).collect();
        // Les dernières enrichies d'abord.
        assert_eq!(bodies[0]["sortOptions"], json!({ "sortField": 4, "isAscending": false }));
        // En cours : lues à plus de 0 % et moins de 100 %, les dernières lues d'abord.
        assert_eq!(bodies[1]["statements"][1], json!({ "comparison": 1, "field": 20, "value": "0" }));
        assert_eq!(bodies[1]["statements"][2], json!({ "comparison": 3, "field": 20, "value": "100" }));
        assert_eq!(bodies[1]["sortOptions"], json!({ "sortField": 7, "isAscending": false }));
    }

    #[tokio::test]
    async fn recherche_titres_auteurs_genres() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let found = k.search_series(1, " une autrice ").await.unwrap();
        // La série nommée (pas celle d'une autre bibliothèque), puis celles des auteurs et genres, sans doublon.
        assert_eq!(found.iter().map(|s| s.id).collect::<Vec<_>>(), [12, 11]);
        assert!(k.search_series(1, "  ").await.unwrap().is_empty());
        let log = log.lock().unwrap();
        assert!(log.iter().any(|r| r.1 == "/api/Search/search?queryString=une%20autrice&includeChapterAndFiles=false"));
        let bodies: Vec<Value> = log.iter().filter(|r| r.1.starts_with("/api/Series/all-v2")).map(|r| serde_json::from_str(&r.3).unwrap()).collect();
        assert!(bodies.iter().any(|b| b["statements"][1] == json!({ "comparison": 5, "field": 17, "value": "7,8" })));
        assert!(bodies.iter().any(|b| b["statements"][1] == json!({ "comparison": 5, "field": 18, "value": "3" })));
        assert!(bodies.iter().all(|b| b["statements"][0]["value"] == "1"));
    }

    #[test]
    fn ordre_de_lecture_sans_reprendre_les_chapitres_des_volumes() {
        let c = |id: i64, n: &str| (id, n.to_string());
        // Kavita liste dans « chapters » les chapitres des volumes (1, 2 en double) avec ceux hors volume (3, 4).
        let volumes = vec![vec![c(11, "1"), c(12, "2"), c(13, "2")]];
        let chapters = vec![c(11, "1"), c(12, "2"), c(13, "2"), c(21, "3"), c(22, "4")];
        let groups = reading_groups(volumes, chapters);
        assert_eq!(groups, vec![vec![c(11, "1"), c(12, "2"), c(13, "2")], vec![c(21, "3"), c(22, "4")]]);
        // Un doublon en fin de volume mène au premier chapitre hors volume, pas au début de la série.
        assert_eq!(past_duplicates(&groups, 12, 13, true), 21);
        // Rien que des volumes : pas de groupe fantôme, la série se termine.
        let groups = reading_groups(vec![vec![c(11, "1"), c(12, "1")]], vec![c(11, "1"), c(12, "1")]);
        assert_eq!(past_duplicates(&groups, 11, 12, true), -1);
    }

    #[test]
    fn chapitre_voisin_sans_boucle_sur_un_doublon() {
        let c = |id: i64, n: &str| (id, n.to_string());
        // Un volume (1, 2), puis hors volume : 93, 94 en double, 95 en double, 96.
        let groups = vec![vec![c(1, "1"), c(2, "2"), c(3, "2")], vec![c(930, "93"), c(940, "94"), c(941, "94"), c(950, "95"), c(951, "95"), c(960, "96")]];
        // Kavita répond le doublon, ou le chapitre lui-même : on passe au numéro suivant.
        assert_eq!(past_duplicates(&groups, 940, 941, true), 950);
        assert_eq!(past_duplicates(&groups, 941, 941, true), 950);
        assert_eq!(past_duplicates(&groups, 941, 940, true), 950);
        // De même vers l'arrière.
        assert_eq!(past_duplicates(&groups, 941, 940, false), 930);
        assert_eq!(past_duplicates(&groups, 940, 940, false), 930);
        // Une réponse d'un autre numéro est gardée, même si elle n'est pas la voisine de la fiche.
        assert_eq!(past_duplicates(&groups, 940, 950, true), 950);
        assert_eq!(past_duplicates(&groups, 930, 940, true), 940);
        assert_eq!(past_duplicates(&groups, 960, -1, true), -1);
        assert_eq!(past_duplicates(&groups, 940, 2, false), 2);
        // Doublon en fin de volume : le premier chapitre du groupe suivant ; en début de liste : rien avant.
        assert_eq!(past_duplicates(&groups, 2, 3, true), 930);
        assert_eq!(past_duplicates(&groups, 3, 3, true), 930);
        assert_eq!(past_duplicates(&[vec![c(1, "1"), c(2, "1")]], 2, 1, false), -1);
        assert_eq!(past_duplicates(&[vec![c(1, "1"), c(2, "1")]], 1, 2, true), -1);
        // Chapitre sans numéro, ou absent de la fiche : la réponse de Kavita.
        assert_eq!(past_duplicates(&[vec![c(1, ""), c(2, "")]], 1, 2, true), 2);
        assert_eq!(past_duplicates(&groups, 7, 7, true), 7);
    }

    #[tokio::test]
    async fn chapitre_et_progression() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let c = k.chapter_info(1001).await.unwrap();
        // Chapitre déjà fini (20 pages lues sur 20) : relu depuis le début.
        assert_eq!(c.resume_page, 0);
        assert_eq!((c.format, c.next_chapter, c.prev_chapter), ("pdf", 1009, -1));
        // Kavita désigne comme suivant le chapitre lu lui-même (doublon) : pas de suivant, plutôt qu'une boucle.
        assert_eq!(k.chapter_info(1009).await.unwrap().next_chapter, -1);
        // Sous le nom de la série : le titre du chapitre, puis son volume et son numéro.
        assert_eq!(c.title, "Le départ — Volume 1 Chapitre 1");
        // Page 4 en largeur ; une page hors du chapitre est ignorée.
        assert_eq!(c.wide.len(), 20);
        assert_eq!(c.wide.iter().enumerate().filter(|(_, w)| **w).map(|(i, _)| i).collect::<Vec<_>>(), [3]);
        assert!(log.lock().unwrap().iter().any(|r| r.1.starts_with("/api/Reader/chapter-info") && r.1.contains("includeDimensions=true")));
        // PDF : Kavita en sert les pages en images.
        assert_eq!(c.page_url, format!("{base}/api/Reader/image?chapterId=1001&page={{page}}&extractPdf=true&apiKey=cle-ok"));
        k.save_progress(&Progress { chapter_id: 1001, volume_id: 101, series_id: 11, library_id: 1, page: 7 }).await.unwrap();
        let log = log.lock().unwrap();
        let (_, _, _, body) = log.iter().find(|r| r.1 == "/api/Reader/progress").unwrap();
        let body: Value = serde_json::from_str(body).unwrap();
        assert_eq!(body, json!({ "volumeId": 101, "chapterId": 1001, "pageNum": 7, "seriesId": 11, "libraryId": 1 }));
    }

    #[tokio::test]
    async fn page_et_sommaire_d_un_livre() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let html = k.book_page(1001, 4).await.unwrap();
        // Les ressources pointent vers l'adresse de Kavita que connaît Maku, pas vers l'hôte interne.
        assert!(html.contains(&format!("src=\"{base}/api/book/1001/book-resources?apiKey=img&file=Images%2Fa.jpg\"")), "{html}");
        assert!(html.contains(&format!("url({base}/api/book/1001/book-resources?apiKey=img&file=f.png)")), "{html}");
        assert!(!html.contains("interne"), "{html}");
        assert!(html.contains("kavita-page=\"3\""));
        assert!(log.lock().unwrap().iter().any(|r| r.1 == "/api/Book/1001/book-page?page=4"));
        let toc = k.book_toc(1001).await.unwrap();
        assert_eq!(toc.len(), 2);
        assert_eq!((toc[0].title.as_str(), toc[0].page), ("Partie 1", 1));
        assert_eq!((toc[0].children[0].title.as_str(), toc[0].children[0].page, toc[0].children[0].part.as_str()), ("Chapitre 1", 2, "c1"));
        assert_eq!((toc[1].part.as_str(), toc[1].children.len()), ("", 0));
    }

    #[tokio::test]
    async fn barre_des_lettres() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let keys = k.jump_bar(3).await.unwrap();
        // Dans l'ordre de Kavita ; une lettre vide est laissée de côté.
        assert_eq!(keys.iter().map(|k| (k.letter.as_str(), k.size)).collect::<Vec<_>>(), [("#", 2), ("A", 30), ("É", 3)]);
        assert!(log.lock().unwrap().iter().any(|r| r.0 == "GET" && r.1 == "/api/Library/jump-bar?libraryId=3"));
    }

    #[tokio::test]
    async fn marquer_lu_ou_non_lu() {
        let (base, log) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let mark = |volume_id, chapter_id, read| ReadMark { series_id: 11, volume_id, chapter_id, read };
        k.mark_read(&mark(None, None, true)).await.unwrap();
        k.mark_read(&mark(Some(101), None, false)).await.unwrap();
        k.mark_read(&mark(Some(101), Some(1001), true)).await.unwrap();
        k.mark_read(&mark(None, Some(1001), false)).await.unwrap();
        let log = log.lock().unwrap();
        let sent: Vec<(String, Value)> = log
            .iter()
            .filter(|r| r.1.starts_with("/api/Reader/mark"))
            .map(|r| (format!("{} {}", r.0, r.1), serde_json::from_str(&r.3).unwrap()))
            .collect();
        assert_eq!(
            sent,
            [
                ("POST /api/Reader/mark-read".to_owned(), json!({ "seriesId": 11 })),
                ("POST /api/Reader/mark-volume-unread".to_owned(), json!({ "seriesId": 11, "volumeId": 101 })),
                // Un chapitre : seulement lui, même avec son volume.
                ("POST /api/Reader/mark-multiple-read".to_owned(), json!({ "seriesId": 11, "volumeIds": [], "chapterIds": [1001] })),
                ("POST /api/Reader/mark-multiple-unread".to_owned(), json!({ "seriesId": 11, "volumeIds": [], "chapterIds": [1001] })),
            ]
        );
    }

    #[tokio::test]
    async fn details_d_un_volume_et_d_un_chapitre() {
        let (base, _) = faux_kavita().await;
        let k = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        let v = k.details(Some(101), None).await.unwrap();
        // Les fichiers de tous ses chapitres, par leur nom seulement (pas le chemin sur le serveur de Kavita).
        assert_eq!(
            v,
            BookDetails {
                pages: 54,
                words: 0,
                hours: 0.9,
                bytes: 1024,
                added: Some("2025-12-09T12:40:00".into()),
                files: vec!["La Lune Vol. 01.cbz".into(), "Bonus.cbz".into()],
            }
        );
        let c = k.details(Some(101), Some(1001)).await.unwrap();
        assert_eq!((c.pages, c.words, c.bytes, c.files), (20, 5400, 2048, vec!["Le Phare.epub".to_owned()]));
        assert!(k.details(None, None).await.is_err());
    }

    #[test]
    fn ressources_d_un_livre_en_adresses_absolues() {
        let base = "https://exemple.fr/kavita";
        let r = |s: &str| absolute_resources(s, base, 7);
        assert_eq!(r("<img src=\"//kavita:5000/api/book/7/book-resources?file=a.png\">"), format!("<img src=\"{base}/api/book/7/book-resources?file=a.png\">"));
        assert_eq!(r("url('http://autre/api/book/7/book-resources?file=b')"), format!("url('{base}/api/book/7/book-resources?file=b')"));
        assert_eq!(r("<img src=\"/api/book/7/book-resources?file=c\">"), format!("<img src=\"{base}/api/book/7/book-resources?file=c\">"));
        // srcset : chaque adresse.
        assert_eq!(
            r("srcset=\"//h/api/book/7/book-resources?file=1 1x, //h/api/book/7/book-resources?file=2 2x\""),
            format!("srcset=\"{base}/api/book/7/book-resources?file=1 1x, {base}/api/book/7/book-resources?file=2 2x\"")
        );
        // Un autre livre, ou du texte : inchangés.
        assert_eq!(r("//h/api/book/8/book-resources?file=a"), "//h/api/book/8/book-resources?file=a");
        assert_eq!(r("<p>Été</p>"), "<p>Été</p>");
    }

    #[tokio::test]
    async fn par_le_relais_le_jeton_du_serveur_est_joint() {
        let (base, log) = faux_kavita().await;
        let direct = Kavita::new(Client::new(), &base, "cle-ok").unwrap();
        direct.libraries().await.unwrap();
        assert!(!log.lock().unwrap().iter().any(|r| r.0 == "JETON"), "pas de jeton sans relais");
        let relay = crate::maku_server::relay_headers(Some(crate::maku_server::Relay::Server("jeton-plex".into())));
        Kavita::new(Client::new(), &base, "cle-ok").unwrap().through(relay).libraries().await.unwrap();
        let log = log.lock().unwrap();
        assert!(log.iter().any(|r| r.0 == "JETON" && r.2 == "jeton-plex"), "{log:?}");
    }

    #[tokio::test]
    async fn kavita_trop_ancien_dit_tel_quel() {
        let (base, _) = faux_kavita().await;
        let check = |key: &'static str| {
            let base = base.clone();
            async move { Kavita::new(Client::new(), &base, key).unwrap().check().await.map_err(|e| e.to_string()) }
        };
        assert_eq!(check("cle-ok").await, Ok(()));
        // Clé refusée par l'en-tête, mais reconnue par un Kavita ancien : c'est la version.
        assert_eq!(check("cle-ancienne").await, Err(crate::i18n::tr_with("kavita.tooOld", &[("version", "0.8.6.2")])));
        // Kavita récent, ou clé inconnue : c'est bien la clé.
        assert_eq!(check("cle-recente").await, Err(crate::i18n::tr("kavita.refused")));
        assert_eq!(check("cle-fausse").await, Err(crate::i18n::tr("kavita.refused")));
        // Une réponse qui n'est pas un numéro de version n'est pas répétée à l'utilisateur.
        assert_eq!(check("cle-page").await, Err(crate::i18n::tr("kavita.refused")));
        assert_eq!(check("cle-vide").await, Err(crate::i18n::tr("kavita.refused")));
        for old in ["0.8.8", "0.8.8.9", "0.7.14", "0.8"] {
            assert!(too_old(old), "{old}");
        }
        for recent in ["0.8.9", "0.8.9.1", "0.9.1.4", "0.10.0", "1.0"] {
            assert!(!too_old(recent), "{recent}");
        }
    }

    #[test]
    fn nom_du_chapitre_sans_repeter_la_serie() {
        // Une BD par série : Kavita donne le nom de la série comme titre, et le nom du fichier d'un hors-série.
        let bd = json!({ "seriesName": "Tome 08 Les deux", "chapterTitle": "Tome 08 les deux", "isSpecial": true, "subtitle": "8_Les_deux" });
        assert_eq!(chapter_label(&bd), "");
        let manga = json!({ "seriesName": "La Lune", "chapterTitle": "", "isSpecial": false, "subtitle": "Volume 2 Chapitre 5" });
        assert_eq!(chapter_label(&manga), "Volume 2 Chapitre 5");
        let bonus = json!({ "seriesName": "La Lune", "chapterTitle": "Bonus", "isSpecial": true, "subtitle": "bonus_01" });
        assert_eq!(chapter_label(&bonus), "Bonus");
    }

    #[test]
    fn types_et_formats() {
        assert_eq!(library_kind(&json!(0)), "manga");
        assert_eq!(library_kind(&json!(1)), "comic");
        assert_eq!(library_kind(&json!(5)), "comic");
        assert_eq!(library_kind(&json!(2)), "book");
        assert_eq!(library_kind(&json!(4)), "book");
        assert_eq!(format(&json!(1)), "images");
        assert_eq!(format(&json!(3)), "epub");
        assert_eq!(format(&json!(4)), "pdf");
    }
}
