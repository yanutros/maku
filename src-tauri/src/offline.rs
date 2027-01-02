//! Lecture hors ligne : films, épisodes et titres de musique téléchargés sur l'appareil (Android).
//!
//! Chaque téléchargement est noté dans `offline/index.json` (dans les données de l'application) et son
//! fichier rangé à côté, avec son affiche. Un seul téléchargement à la fois, dans l'ordre de la file ;
//! l'interface en suit l'avancement par l'événement `offline-progress`.
//!
//! - **Original** : le fichier tel qu'il est sur le serveur, avec toutes ses pistes. Une coupure reprend où
//!   elle s'était arrêtée (en-tête `Range`).
//! - **Converti** (1080p ou 720p) : la version que le serveur prépare pour une lecture en streaming, récupérée
//!   morceau par morceau (HLS en MPEG-TS) et mise bout à bout : un seul fichier `.ts`, lisible par le lecteur
//!   d'Android. Une coupure reprend au morceau suivant.
//!
//! Hors ligne, la progression de lecture est gardée ici, puis renvoyée au serveur dès qu'il répond
//! (`sync`).

use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncWriteExt;

use crate::media::MediaServer;

/// Débits des versions converties, en kb/s.
pub const KBPS_1080: u32 = 8000;
pub const KBPS_720: u32 = 4000;

#[derive(Serialize, Deserialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum Status {
    Queued,
    Downloading,
    Paused,
    Done,
    Failed,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Download {
    /// Identifiant local (serveur + titre + qualité).
    pub id: String,
    /// Serveur d'origine (`SavedServer::key`) : la progression lui est renvoyée, à lui seul.
    pub server: String,
    pub rating_key: String,
    /// `movie`, `episode` ou `track`.
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
    /// Série d'un épisode, artiste d'un titre.
    pub show_title: Option<String>,
    /// Regroupement dans la page des téléchargements : série, album ou playlist d'origine.
    pub group_key: Option<String>,
    pub group_title: Option<String>,
    pub index: Option<u32>,
    pub parent_index: Option<u32>,
    /// `original`, `1080` ou `720`.
    pub quality: String,
    /// Fichier du média et de son affiche, dans le dossier des téléchargements.
    pub file: String,
    pub poster: Option<String>,
    pub size: u64,
    pub done: u64,
    pub status: Status,
    pub error: Option<String>,
    pub duration_ms: u64,
    pub position_ms: u64,
    pub watched: bool,
    /// Progression jouée hors ligne, pas encore renvoyée au serveur.
    pub pending: bool,
    /// Converti : morceaux déjà mis bout à bout (reprise).
    #[serde(default)]
    pub segments_done: usize,
    /// Converti : taille du fichier après ces morceaux. Le fichier grossit à chaque morceau, l'index n'est écrit
    /// que de temps en temps : à la reprise, ce qui dépasse est coupé, au lieu d'être rejoué en double.
    #[serde(default)]
    pub bytes_done: u64,
    /// Fichier d'origine : sa version sur le serveur (ETag ou date de modification), pour ne reprendre que le même.
    #[serde(default)]
    pub validator: Option<String>,
    pub added: u64,
    /// Adresse de l'affiche sur le serveur (téléchargée avec le média).
    #[serde(default)]
    pub poster_url: Option<String>,
    /// Épisode : la jaquette de sa série (fichier, et son adresse sur le serveur), pour son dossier dans la page des
    /// téléchargements ; l'affiche (`poster`), elle, est l'image de l'épisode.
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub cover_url: Option<String>,
    /// Clé sous laquelle l'affiche est enregistrée, partagée par les titres qui ont la même (l'album d'un titre de
    /// musique). Absente des titres de musique des premières versions, rangés sous leur playlist.
    #[serde(default)]
    pub art_key: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

/// Ce qu'on demande à télécharger.
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    pub rating_key: String,
    pub kind: String,
    pub title: String,
    pub subtitle: Option<String>,
    pub show_title: Option<String>,
    pub group_key: Option<String>,
    pub group_title: Option<String>,
    pub index: Option<u32>,
    pub parent_index: Option<u32>,
    pub quality: String,
    pub poster: Option<String>,
    /// Épisode : la jaquette de sa série ; titre d'une playlist : l'image de la playlist.
    #[serde(default)]
    pub cover: Option<String>,
    /// Titre de musique : son album, dont il partage la pochette.
    #[serde(default)]
    pub art_key: Option<String>,
    pub duration_ms: u64,
    /// Titre de musique : son fichier sur le serveur (celui de la file de lecture).
    pub url: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub id: String,
    pub done: u64,
    pub size: u64,
    pub status: Status,
    pub error: Option<String>,
}

pub struct Offline {
    dir: PathBuf,
    items: Mutex<Vec<Download>>,
    running: AtomicBool,
    /// Téléchargements à interrompre (pause ou suppression), vus par la boucle en cours.
    stop: Mutex<HashSet<String>>,
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Nom de fichier sans caractère gênant.
fn safe(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '_' }).collect()
}

/// Fichier de l'affiche d'un téléchargement : l'image de l'épisode lui-même ; pour un titre de musique, la pochette
/// de son album (partagée par ses titres) ; pour un film, la sienne.
fn art_name(d: &Download) -> String {
    let key = match &d.art_key {
        Some(key) => key,
        None if d.kind == "episode" => &d.rating_key,
        None => d.group_key.as_ref().unwrap_or(&d.rating_key),
    };
    format!("{}.jpg", safe(&format!("art-{key}")))
}

/// Image du dossier, partagée par ses titres : la jaquette de la série d'un épisode, l'image de la playlist d'un
/// titre de musique. Un album n'en a pas besoin : son dossier prend la pochette de ses titres.
fn cover_name(d: &Download) -> Option<String> {
    let group = d.group_key.as_ref()?;
    let playlist = d.kind == "track" && d.art_key.as_ref().is_some_and(|album| album != group);
    (d.kind == "episode" || playlist).then(|| format!("{}.jpg", safe(&format!("cover-{group}"))))
}

/// Titre de musique des premières versions : rangé sous sa playlist, avec l'image de la playlist pour affiche.
fn old_track(d: &Download) -> bool {
    d.kind == "track" && d.art_key.is_none()
}

/// Images à (re)chercher : une affiche pas encore là, ou celle d'un épisode enregistrée sous la clé de sa série (les
/// premières versions la partageaient entre tous les épisodes), ou l'image du dossier ; et les titres de musique des
/// premières versions, qui avaient tous celle de leur playlist.
fn needs_art(d: &Download) -> bool {
    old_track(d) || (d.poster_url.is_some() && d.poster.as_deref() != Some(art_name(d).as_str())) || (cover_name(d).is_some() && d.cover.is_none())
}

/// Extensions gardées pour un téléchargement : de la vidéo et du son. Le fichier est rangé là où le protocole `asset`
/// le sert à la page ; une extension choisie par le serveur (`.html`, `.svg`) en ferait autre chose qu'un média.
const MEDIA_EXTENSIONS: [&str; 30] = [
    "mkv", "mp4", "m4v", "avi", "mov", "webm", "ts", "m2ts", "mts", "wmv", "flv", "mpg", "mpeg", "ogv", "3gp", "mp3", "flac", "m4a", "m4b", "aac", "ogg", "oga", "opus", "wav",
    "wma", "aiff", "aif", "ape", "wv", "dsf",
];

/// Extension du fichier d'origine, d'après son adresse (`…/file.mkv?…`), sinon `.mkv`.
fn extension(url: &str) -> String {
    let path = url.split('?').next().unwrap_or_default();
    let ext = Path::new(path).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    if MEDIA_EXTENSIONS.contains(&ext.as_str()) {
        format!(".{ext}")
    } else {
        ".mkv".into()
    }
}

/// Reprise d'un téléchargement converti : le morceau par lequel recommencer, et la taille à laquelle ramener le
/// fichier. Sans taille connue (index d'une version précédente) ou avec un fichier plus court que prévu, tout
/// recommence : coller la suite au mauvais endroit donnerait une vidéo qui saute ou se fige.
fn hls_resume(segments_done: usize, bytes_done: u64, file_len: u64, segments: usize) -> (usize, u64) {
    if segments_done == 0 || bytes_done == 0 || file_len < bytes_done || segments_done > segments {
        (0, 0)
    } else {
        (segments_done, bytes_done)
    }
}

/// Adresse du fichier d'origine. Jellyfin et Emby : celle du téléchargement, y compris pour une musique ajoutée à la file
/// avec l'adresse de sa lecture.
async fn original_url(server: &MediaServer, d: &Download) -> Result<String> {
    match (server, &d.url) {
        (MediaServer::Jellyfin(j), _) => j.download_url(&d.rating_key, d.kind == "track").await,
        (_, Some(url)) => Ok(url.clone()),
        _ => Ok(server.play_info(&d.rating_key, None, None, None).await?.url),
    }
}

/// La demande du fichier. Jellyfin et Emby vérifient le compte à l'adresse de téléchargement, ce qu'ils ne font pas à celle
/// de lecture ; Jellyfin n'y lit plus le jeton sous son ancien nom (`api_key`) : il est donné en en-tête.
fn original_request(http: &reqwest::Client, server: &MediaServer, url: &str) -> reqwest::RequestBuilder {
    match server {
        MediaServer::Jellyfin(j) => http.get(url).headers(crate::jellyfin::auth(&j.client_id, Some(&j.token))),
        _ => http.get(url),
    }
}

/// Refus à expliquer : le droit de télécharger a été retiré depuis, ou le titre n'est pas un simple fichier (dossier de
/// DVD, adresse Internet).
fn refusal(server: &MediaServer, status: u16) -> Option<&'static str> {
    match (server, status) {
        (MediaServer::Jellyfin(_), 403) => Some("offline.notAllowed"),
        (MediaServer::Jellyfin(_), 400) => Some("offline.notDownloadable"),
        _ => None,
    }
}

/// Ce que la réponse du serveur permet, quand `have` octets sont déjà sur l'appareil.
#[derive(Debug, PartialEq)]
enum Resume {
    /// 206 : la suite arrive, à ajouter au fichier.
    Append,
    /// 416 et le fichier a déjà la taille de celui du serveur : il était complet.
    Complete,
    /// 416 sans cela : le fichier de l'appareil ne correspond plus, à redemander en entier.
    Discard,
    /// Tout autre cas (200 : le serveur renvoie le fichier entier, ou une erreur) : on repart de zéro.
    Restart,
}

fn original_resume(status: u16, have: u64, total: Option<u64>) -> Resume {
    match status {
        206 if have > 0 => Resume::Append,
        416 if have > 0 && total == Some(have) => Resume::Complete,
        416 if have > 0 => Resume::Discard,
        _ => Resume::Restart,
    }
}

/// Taille du fichier d'après « Content-Range » (« bytes 100-199/1234 », ou « bytes */1234 » avec un 416).
fn range_total(content_range: Option<&str>) -> Option<u64> {
    content_range?.rsplit('/').next()?.trim().parse().ok()
}

/// Version du fichier à redonner au serveur à la reprise (« If-Range ») : un ETag fort, sinon sa date.
fn validator(headers: &reqwest::header::HeaderMap) -> Option<String> {
    let text = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_owned);
    text("etag").filter(|e| !e.starts_with("W/")).or_else(|| text("last-modified"))
}

/// Ordinateur : une vidéo téléchargée, prête pour mpv. Elle reprend où elle s'était arrêtée, ou au début si elle avait
/// été vue jusqu'au bout ; les pistes sont celles du fichier, au choix de mpv.
pub fn play_info(d: &Download, dir: &Path) -> crate::plex::PlayInfo {
    let finished = d.watched || d.position_ms as f64 > d.duration_ms as f64 * 0.95;
    crate::plex::PlayInfo {
        url: dir.join(&d.file).to_string_lossy().into_owned(),
        title: d.show_title.clone().unwrap_or_else(|| d.title.clone()),
        subtitle: if d.show_title.is_some() { Some(d.title.clone()) } else { d.subtitle.clone() },
        offset_ms: if finished { 0 } else { d.position_ms },
        duration_ms: d.duration_ms,
        aid: None,
        sid: "auto".into(),
        sub_files: Vec::new(),
        sub_tracks: Vec::new(),
    }
}

impl Offline {
    pub fn new(dir: PathBuf) -> Self {
        let items = std::fs::read_to_string(dir.join("index.json"))
            .ok()
            .and_then(|s| serde_json::from_str::<Vec<Download>>(&s).ok())
            .unwrap_or_default()
            .into_iter()
            // Un téléchargement en cours à la fermeture de Maku reprend au prochain lancement.
            .map(|mut d| {
                if d.status == Status::Downloading {
                    d.status = Status::Queued;
                }
                d
            })
            .collect();
        Self { dir, items: Mutex::new(items), running: AtomicBool::new(false), stop: Mutex::new(HashSet::new()) }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn list(&self) -> Vec<Download> {
        self.items.lock().unwrap().clone()
    }

    fn save(&self) {
        let items = self.items.lock().unwrap().clone();
        let _ = std::fs::create_dir_all(&self.dir);
        if let Ok(json) = serde_json::to_string_pretty(&items) {
            // Écrit à côté puis renommé : un index jamais à moitié écrit.
            let tmp = self.dir.join("index.json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, self.dir.join("index.json"));
            }
        }
    }

    fn update(&self, id: &str, f: impl FnOnce(&mut Download)) -> Option<Download> {
        let mut items = self.items.lock().unwrap();
        let d = items.iter_mut().find(|d| d.id == id)?;
        f(d);
        Some(d.clone())
    }

    /// Ajoute à la file (sans doublon : même serveur, même titre, même qualité).
    pub fn add(&self, server: &str, r: Request) -> Download {
        let id = safe(&format!("{server}-{}-{}", r.rating_key, r.quality));
        {
            let mut items = self.items.lock().unwrap();
            if let Some(d) = items.iter_mut().find(|d| d.id == id) {
                if d.status == Status::Failed || d.status == Status::Paused {
                    d.status = Status::Queued;
                    d.error = None;
                }
                let d = d.clone();
                drop(items);
                self.save();
                return d;
            }
            items.push(Download {
                id: id.clone(),
                server: server.into(),
                rating_key: r.rating_key,
                kind: r.kind,
                title: r.title,
                subtitle: r.subtitle,
                show_title: r.show_title,
                group_key: r.group_key,
                group_title: r.group_title,
                index: r.index,
                parent_index: r.parent_index,
                quality: r.quality,
                file: String::new(),
                poster: None,
                size: 0,
                done: 0,
                status: Status::Queued,
                error: None,
                duration_ms: r.duration_ms,
                position_ms: 0,
                watched: false,
                pending: false,
                segments_done: 0,
                bytes_done: 0,
                validator: None,
                added: now(),
                poster_url: r.poster,
                cover: None,
                cover_url: r.cover,
                art_key: r.art_key,
                url: r.url,
            });
        }
        self.save();
        self.list().into_iter().find(|d| d.id == id).unwrap()
    }

    pub fn pause(&self, id: &str) {
        self.stop.lock().unwrap().insert(id.into());
        self.update(id, |d| {
            if d.status == Status::Queued || d.status == Status::Downloading {
                d.status = Status::Paused;
            }
        });
        self.save();
    }

    pub fn resume(&self, id: &str) {
        self.stop.lock().unwrap().remove(id);
        self.update(id, |d| {
            if d.status != Status::Done {
                d.status = Status::Queued;
                d.error = None;
            }
        });
        self.save();
    }

    /// Supprime le téléchargement et ses fichiers.
    pub fn remove(&self, id: &str) {
        self.stop.lock().unwrap().insert(id.into());
        let removed = {
            let mut items = self.items.lock().unwrap();
            let i = items.iter().position(|d| d.id == id);
            i.map(|i| items.remove(i))
        };
        if let Some(d) = removed {
            if !d.file.is_empty() {
                let _ = std::fs::remove_file(self.dir.join(&d.file));
            }
            // L'affiche et la jaquette peuvent servir à d'autres titres (album, série) : gardées tant qu'un autre s'en sert.
            self.drop_unused(d.poster.as_deref());
            self.drop_unused(d.cover.as_deref());
        }
        self.save();
    }

    /// Progression jouée hors ligne, renvoyée au serveur plus tard.
    pub fn set_progress(&self, id: &str, position_ms: u64, watched: bool) {
        self.update(id, |d| {
            d.position_ms = position_ms;
            d.watched = d.watched || watched;
            d.pending = true;
        });
        self.save();
    }

    /// Renvoie au serveur en cours la progression jouée hors ligne sur ses titres.
    pub async fn sync(&self, server: &MediaServer, server_key: &str) -> usize {
        let pending: Vec<Download> = self.list().into_iter().filter(|d| d.pending && d.server == server_key).collect();
        let mut sent = 0;
        for d in pending {
            let ok = if d.watched {
                server.set_watched(&d.rating_key, true).await.is_ok()
            } else {
                let session = uuid::Uuid::new_v4().simple().to_string();
                server.timeline(&d.rating_key, "stopped", d.position_ms, d.duration_ms, &session).await.is_ok()
            };
            if ok {
                self.update(&d.id, |x| x.pending = false);
                sent += 1;
            }
        }
        if sent > 0 {
            self.save();
        }
        sent
    }

    /// Lance la file si elle ne tourne pas déjà : un téléchargement à la fois, jusqu'à ce qu'il n'en reste plus.
    pub fn kick(self: &std::sync::Arc<Self>, app: AppHandle, http: reqwest::Client, servers: Vec<(MediaServer, String)>) {
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let me = self.clone();
        tauri::async_runtime::spawn(async move {
            let server_of = |d: &Download| servers.iter().find(|(_, key)| *key == d.server).map(|(server, _)| server);
            // Images des téléchargements terminés à compléter : épisodes d'avant la jaquette de leur série.
            let mut changed = false;
            for d in me.list().into_iter().filter(|d| d.status == Status::Done && needs_art(d)) {
                let Some(server) = server_of(&d) else { continue };
                me.fetch_art(&http, server, &d).await;
                changed = true;
            }
            if changed {
                let _ = app.emit("offline-changed", ());
            }
            loop {
                let next = me.list().into_iter().filter(|d| d.status == Status::Queued).find_map(|d| Some((server_of(&d)?, d)));
                let Some((server, d)) = next else {
                    me.running.store(false, Ordering::SeqCst);
                    // Un téléchargement ajouté à l'instant où la file se vidait n'a pas pu la relancer : on le prend.
                    let waiting = me.list().iter().any(|d| d.status == Status::Queued && server_of(d).is_some());
                    if waiting && !me.running.swap(true, Ordering::SeqCst) {
                        continue;
                    }
                    break;
                };
                me.stop.lock().unwrap().remove(&d.id);
                me.update(&d.id, |x| x.status = Status::Downloading);
                me.emit(&app, &d.id);
                let result = me.fetch(&app, &http, server, &d).await;
                let stopped = me.stop.lock().unwrap().remove(&d.id);
                if me.list().iter().all(|x| x.id != d.id) {
                    // Supprimé pendant le téléchargement : le fichier créé entre-temps ne reste pas sur l'appareil.
                    me.remove_files_of(&d.id);
                    continue;
                }
                match result {
                    Ok(()) if !stopped => {
                        me.update(&d.id, |x| {
                            x.status = Status::Done;
                            x.error = None;
                            x.done = x.size.max(x.done);
                            x.size = x.done;
                        });
                    }
                    Ok(()) => {}
                    Err(e) => {
                        let message = if e.to_string().contains("No space") || e.to_string().contains("ENOSPC") {
                            crate::i18n::tr("offline.noSpace")
                        } else {
                            // Affiché dans Téléchargements et gardé dans l'index : sans l'adresse du fichier et son jeton.
                            crate::net::redact(&e.to_string())
                        };
                        me.update(&d.id, |x| {
                            if x.status == Status::Downloading {
                                x.status = Status::Failed;
                                x.error = Some(message);
                            }
                        });
                    }
                }
                me.save();
                me.emit(&app, &d.id);
            }
        });
    }

    /// Fichiers du téléchargement `id` (« id.mkv », « id.ts »…), quel que soit leur format.
    fn remove_files_of(&self, id: &str) {
        let Ok(entries) = std::fs::read_dir(&self.dir) else { return };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.file_stem().and_then(|s| s.to_str()) == Some(id) {
                let _ = std::fs::remove_file(path);
            }
        }
    }

    fn emit(&self, app: &AppHandle, id: &str) {
        if let Some(d) = self.list().into_iter().find(|d| d.id == id) {
            let _ = app.emit("offline-progress", Progress { id: d.id, done: d.done, size: d.size, status: d.status, error: d.error });
        }
    }

    fn stopped(&self, id: &str) -> bool {
        self.stop.lock().unwrap().contains(id)
    }

    /// Supprime une image du dossier si plus aucun téléchargement ne s'en sert.
    fn drop_unused(&self, name: Option<&str>) {
        if let Some(p) = name.filter(|p| !self.list().iter().any(|o| o.poster.as_deref() == Some(p) || o.cover.as_deref() == Some(p))) {
            let _ = std::fs::remove_file(self.dir.join(p));
        }
    }

    /// Enregistre une image du serveur sous ce nom, si elle n'y est pas déjà. Vrai si le fichier est là.
    async fn save_image(&self, http: &reqwest::Client, url: &str, name: &str) -> bool {
        let path = self.dir.join(name);
        if !path.exists() {
            if let Ok(resp) = http.get(url).send().await.and_then(|r| r.error_for_status()) {
                if let Ok(bytes) = resp.bytes().await {
                    let _ = tokio::fs::write(&path, &bytes).await;
                }
            }
        }
        path.exists()
    }

    /// Affiche du titre et, pour un épisode, jaquette de sa série : une fois pour toutes (une pochette est partagée par
    /// les titres d'un même album, une jaquette par les épisodes d'une même série).
    async fn fetch_art(&self, http: &reqwest::Client, server: &MediaServer, d: &Download) {
        if !needs_art(d) {
            return;
        }
        let _ = tokio::fs::create_dir_all(&self.dir).await;
        // Titre de musique des premières versions : son album et sa pochette, demandés au serveur ; l'image qu'il
        // avait (celle de sa playlist) devient celle du dossier.
        let fixed;
        let d = if old_track(d) {
            let Ok(meta) = server.metadata(&d.rating_key).await else { return };
            let album = meta.item.album_key.unwrap_or_else(|| d.rating_key.clone());
            let playlist = d.poster_url.clone().filter(|_| d.group_key.as_ref() != Some(&album));
            self.update(&d.id, |x| {
                x.art_key = Some(album.clone());
                x.poster_url = meta.item.poster.clone().or(x.poster_url.clone());
                x.cover_url = playlist.clone();
            });
            let Some(again) = self.list().into_iter().find(|x| x.id == d.id) else { return };
            fixed = again;
            &fixed
        } else {
            d
        };
        let name = art_name(d);
        if let Some(url) = d.poster_url.as_deref().filter(|_| d.poster.as_deref() != Some(name.as_str())) {
            if self.save_image(http, url, &name).await {
                self.update(&d.id, |x| x.poster = Some(name.clone()));
                // Ancienne affiche partagée par toute la série : retirée quand plus aucun épisode ne s'en sert.
                self.drop_unused(d.poster.as_deref());
            }
        }
        let Some(cover) = cover_name(d).filter(|_| d.cover.is_none()) else { return };
        // Téléchargements d'avant l'image du dossier : son adresse est demandée au serveur (série ou playlist).
        let url = match &d.cover_url {
            Some(url) => Some(url.clone()),
            None => match d.group_key.as_deref() {
                Some(group) => server.metadata(group).await.ok().and_then(|m| m.item.poster),
                None => None,
            },
        };
        if let Some(url) = url {
            if self.save_image(http, &url, &cover).await {
                self.update(&d.id, |x| {
                    x.cover = Some(cover.clone());
                    x.cover_url = Some(url.clone());
                });
            }
        }
    }

    async fn fetch(&self, app: &AppHandle, http: &reqwest::Client, server: &MediaServer, d: &Download) -> Result<()> {
        tokio::fs::create_dir_all(&self.dir).await?;
        self.fetch_art(http, server, d).await;
        if d.quality == "original" {
            self.fetch_original(app, http, server, d).await
        } else {
            self.fetch_converted(app, http, server, d).await
        }
    }

    /// Fichier d'origine, d'un trait, repris là où il s'était arrêté.
    async fn fetch_original(&self, app: &AppHandle, http: &reqwest::Client, server: &MediaServer, d: &Download) -> Result<()> {
        let url = original_url(server, d).await?;
        let file = if d.file.is_empty() { format!("{}{}", d.id, extension(&url)) } else { d.file.clone() };
        self.update(&d.id, |x| x.file = file.clone());
        let path = self.dir.join(&file);
        let mut have = tokio::fs::metadata(&path).await.map(|m| m.len()).unwrap_or(0);
        let (mut resp, resumed) = loop {
            let mut req = original_request(http, server, &url);
            if have > 0 {
                req = req.header("Range", format!("bytes={have}-"));
                // Le fichier a changé sur le serveur depuis : il le renvoie alors en entier, au lieu d'une suite
                // qui ne correspondrait plus au début déjà reçu.
                if let Some(v) = &d.validator {
                    req = req.header("If-Range", v);
                }
            }
            let resp = req.send().await?;
            if let Some(why) = refusal(server, resp.status().as_u16()) {
                bail!(crate::i18n::tr(why));
            }
            let total = range_total(resp.headers().get("content-range").and_then(|v| v.to_str().ok()));
            match original_resume(resp.status().as_u16(), have, total) {
                // Le fichier était déjà entier (arrêt juste après le dernier octet) : rien à redemander.
                Resume::Complete => {
                    self.update(&d.id, |x| {
                        x.done = have;
                        x.size = have;
                    });
                    return Ok(());
                }
                Resume::Discard => {
                    let _ = tokio::fs::remove_file(&path).await;
                    have = 0;
                }
                Resume::Append => break (resp.error_for_status()?, true),
                Resume::Restart => break (resp.error_for_status()?, false),
            }
        };
        if !resumed {
            let version = validator(resp.headers());
            self.update(&d.id, |x| x.validator = version);
        }
        // Le serveur a repris là où on s'était arrêté (206), sinon tout recommence.
        let start = if resumed { have } else { 0 };
        let total = resp.content_length().map(|l| l + start).unwrap_or(0);
        let mut out = tokio::fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(&path).await?;
        let mut done = start;
        self.update(&d.id, |x| {
            x.size = total;
            x.done = done;
        });
        let mut last = Instant::now();
        while let Some(chunk) = resp.chunk().await? {
            if self.stopped(&d.id) {
                out.flush().await?;
                return Ok(());
            }
            out.write_all(&chunk).await?;
            done += chunk.len() as u64;
            if last.elapsed() > Duration::from_millis(500) {
                last = Instant::now();
                self.update(&d.id, |x| x.done = done);
                self.emit(app, &d.id);
            }
        }
        out.flush().await?;
        if total > 0 && done < total {
            bail!(crate::i18n::tr("offline.interrupted"));
        }
        self.update(&d.id, |x| {
            x.done = done;
            x.size = done;
        });
        Ok(())
    }

    /// Version convertie : morceaux HLS (MPEG-TS) mis bout à bout dans un seul fichier.
    async fn fetch_converted(&self, app: &AppHandle, http: &reqwest::Client, server: &MediaServer, d: &Download) -> Result<()> {
        let kbps = if d.quality == "1080" { KBPS_1080 } else { KBPS_720 };
        let session = uuid::Uuid::new_v4().simple().to_string();
        let stream = server.web_stream(&d.rating_key, None, None, None, Some(kbps), &session, false).await?;
        let result = self.fetch_segments(app, http, &stream.url, d).await;
        // La conversion du serveur s'arrête, téléchargement fini ou non.
        let _ = server.stop_transcode(&session).await;
        result
    }

    async fn fetch_segments(&self, app: &AppHandle, http: &reqwest::Client, master: &str, d: &Download) -> Result<()> {
        let lines = |t: &str| t.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')).map(str::to_owned).collect::<Vec<_>>();
        let master_url = reqwest::Url::parse(master)?;
        let master_text = http.get(master).send().await?.error_for_status()?.text().await?;
        let variant = master_url.join(lines(&master_text).first().ok_or_else(|| anyhow!(crate::i18n::tr("offline.noStream")))?)?;
        // La liste complète des morceaux (#EXT-X-ENDLIST) est donnée d'emblée par Plex et Jellyfin.
        let playlist = http.get(variant.clone()).send().await?.error_for_status()?.text().await?;
        let segments = lines(&playlist);
        if segments.is_empty() {
            bail!(crate::i18n::tr("offline.noStream"));
        }
        let file = if d.file.is_empty() { format!("{}.ts", d.id) } else { d.file.clone() };
        self.update(&d.id, |x| x.file = file.clone());
        let path = self.dir.join(&file);
        let file_len = tokio::fs::metadata(&path).await.map(|m| m.len()).unwrap_or(0);
        let (resume, keep) = hls_resume(d.segments_done, d.bytes_done, file_len, segments.len());
        if resume > 0 {
            // Ce qui a été écrit après le dernier index enregistré (arrêt brutal) est coupé, puis retéléchargé.
            tokio::fs::OpenOptions::new().write(true).open(&path).await?.set_len(keep).await?;
        }
        let mut out = tokio::fs::OpenOptions::new().create(true).write(true).append(resume > 0).truncate(resume == 0).open(&path).await?;
        let mut done = keep;
        let mut last = Instant::now();
        for (i, seg) in segments.iter().enumerate().skip(resume) {
            if self.stopped(&d.id) {
                out.flush().await?;
                return Ok(());
            }
            let url = variant.join(seg)?;
            // Le serveur convertit au fil de l'eau : un morceau pas encore prêt est redemandé.
            let mut bytes = None;
            for attempt in 0..30 {
                match http.get(url.clone()).send().await.and_then(|r| r.error_for_status()) {
                    Ok(r) => {
                        bytes = Some(r.bytes().await?);
                        break;
                    }
                    Err(_) if attempt < 29 => {
                        // Pause ou suppression pendant l'attente : la file passe au suivant sans attendre la minute.
                        if self.stopped(&d.id) {
                            out.flush().await?;
                            return Ok(());
                        }
                        tokio::time::sleep(Duration::from_secs(2)).await
                    }
                    Err(e) => return Err(e.into()),
                }
            }
            let bytes = bytes.unwrap_or_default();
            out.write_all(&bytes).await?;
            done += bytes.len() as u64;
            // Taille finale estimée d'après la moyenne des morceaux déjà reçus.
            let estimate = done / (i as u64 + 1) * segments.len() as u64;
            self.update(&d.id, |x| {
                x.segments_done = i + 1;
                x.bytes_done = done;
                x.done = done;
                x.size = estimate.max(done);
            });
            if last.elapsed() > Duration::from_millis(500) {
                last = Instant::now();
                out.flush().await?;
                self.save();
                self.emit(app, &d.id);
            }
        }
        out.flush().await?;
        self.update(&d.id, |x| {
            x.done = done;
            x.size = done;
        });
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    /// Serveur Jellyfin ou Emby dont chaque titre a deux versions ; rend aussi les demandes reçues.
    async fn two_versions(first: &'static str) -> (super::MediaServer, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let lines = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                lines.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_owned());
                let body = format!(r#"{{"MediaSources":[{{"Id":"{first}"}},{{"Id":"autre"}}],"Trickplay":{{"{first}":{{"320":{{"Interval":1000}}}}}}}}"#);
                // La règle de Jellyfin aujourd'hui : le jeton dans « Authorization » ou `ApiKey`, rien d'autre.
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                let header = text.lines().any(|l| l.to_ascii_lowercase().starts_with("authorization: mediabrowser ") && l.contains("Token=\"t\""));
                let status = if header || text.lines().next().unwrap_or_default().contains("ApiKey=t") { "200 OK" } else { "401 Unauthorized" };
                let _ = s.write_all(format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            }
        });
        let j = crate::jellyfin::JellyfinServer { http: reqwest::Client::new(), base, token: "t".into(), user_id: "u".into(), client_id: "c".into(), tracks: Default::default() };
        (super::MediaServer::Jellyfin(j), seen)
    }

    fn wanted(key: &str, kind: &str, url: Option<&str>) -> super::Download {
        serde_json::from_value(serde_json::json!({
            "id": "x", "server": "jellyfin:a", "ratingKey": key, "kind": kind, "title": "Titre", "quality": "original",
            "durationMs": 1, "file": "", "size": 0, "done": 0, "status": "queued", "positionMs": 0, "watched": false, "pending": false, "added": 0, "url": url,
        }))
        .unwrap()
    }

    #[tokio::test]
    async fn jellyfin_et_emby_par_l_adresse_de_telechargement() {
        const FILM: &str = "0123456789abcdef0123456789abcdef";
        const VERSION: &str = "fedcba9876543210fedcba9876543210";
        let path = |url: String| url.split_once("/Items/").map(|(_, p)| p.to_owned()).expect("pas un téléchargement");
        // Jellyfin ne lit que l'identifiant du chemin : celui de la version.
        let (server, _) = two_versions(VERSION).await;
        let url = super::original_url(&server, &wanted(FILM, "movie", None)).await.unwrap();
        assert_eq!(path(url), format!("{VERSION}/Download?mediaSourceId={VERSION}"));
        // Emby : le titre dans le chemin, la version en paramètre, même quand elle ressemble à un identifiant de Jellyfin.
        for version in ["mediasource_12", VERSION] {
            let (server, _) = two_versions(version).await;
            let url = super::original_url(&server, &wanted("1234", "episode", None)).await.unwrap();
            assert_eq!(path(url), format!("1234/Download?mediaSourceId={version}"));
        }
        // Musique : l'adresse de lecture gardée dans la file ne sert pas, et sa fiche n'est pas redemandée.
        let (server, seen) = two_versions(VERSION).await;
        let url = super::original_url(&server, &wanted(FILM, "track", Some("http://x/Audio/1/stream?static=true"))).await.unwrap();
        assert_eq!(path(url), format!("{FILM}/Download?mediaSourceId={FILM}"));
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn jellyfin_recoit_le_jeton_la_ou_il_le_lit() {
        let (server, _) = two_versions("v").await;
        let http = reqwest::Client::new();
        let url = super::original_url(&server, &wanted("1234", "track", None)).await.unwrap();
        assert!(!url.contains("=t"), "jeton dans l'adresse : {url}");
        assert_eq!(super::original_request(&http, &server, &url).send().await.unwrap().status(), 200);
        // Sans cela, le faux serveur ne prouverait rien.
        assert_eq!(http.get(format!("{url}&api_key=t")).send().await.unwrap().status(), 401);
        // Conversion (qualité réduite, et son seul) : lue par le lecteur vidéo, sans en-tête.
        for copy in [false, true] {
            let stream = server.web_stream("1234", None, None, None, None, "s", copy).await.unwrap();
            assert!(stream.url.contains("/master.m3u8?") && stream.url.contains("&api_key=t&"), "{}", stream.url);
            assert_eq!(http.get(&stream.url).send().await.unwrap().status(), 200, "{}", stream.url);
        }
        // Qualité choisie : Jellyfin la lit dans le débit de la vidéo, et le son compris ne la dépasse pas.
        let chosen = server.web_stream("1234", None, None, None, Some(4000), "s", false).await.unwrap().url;
        assert!(chosen.contains("&VideoBitRate=3808000&AudioBitRate=192000&"), "{chosen}");
        // Son seul converti : la vidéo est copiée. Un débit demandé ferait convertir celle dont Jellyfin ignore le débit.
        let copied = server.web_stream("1234", None, None, None, None, "s", true).await.unwrap().url;
        assert!(!copied.contains("VideoBitRate"), "{copied}");
        // Miniatures d'aperçu : des images, demandées par la page.
        let previews = server.previews("1234", None).await.unwrap().unwrap();
        assert_eq!(http.get(previews.url.replace("{index}", "0")).send().await.unwrap().status(), 200, "{}", previews.url);
    }

    #[tokio::test]
    async fn refus_du_serveur_explique() {
        let (jellyfin, _) = two_versions("v").await;
        assert_eq!(super::refusal(&jellyfin, 403), Some("offline.notAllowed"));
        assert_eq!(super::refusal(&jellyfin, 400), Some("offline.notDownloadable"));
        for other in [200, 206, 401, 404, 416, 500] {
            assert_eq!(super::refusal(&jellyfin, other), None);
        }
        for key in ["offline.notAllowed", "offline.notDownloadable"] {
            assert_ne!(crate::i18n::tr(key), key);
        }
    }

    #[test]
    fn extension_du_fichier() {
        assert_eq!(super::extension("http://x/library/parts/1/2/file.mkv?X-Plex-Token=a"), ".mkv");
        assert_eq!(super::extension("http://x/Videos/abc/stream?static=true"), ".mkv");
        assert_eq!(super::extension("http://x/a/b.FLAC"), ".flac");
        // Jamais une extension de page ou de dessin, même si le serveur la donne.
        for other in ["http://x/a/b.html", "http://x/a/b.svg", "http://x/a/b.js", "http://x/a/b.htm?x=1"] {
            assert_eq!(super::extension(other), ".mkv", "{other}");
        }
    }

    #[test]
    fn reprise_d_un_telechargement_converti() {
        use super::hls_resume;
        // Arrêt brutal : 12 morceaux notés (9 000 octets), le fichier en contient davantage. On coupe et on reprend au 13e.
        assert_eq!(hls_resume(12, 9_000, 11_500, 40), (12, 9_000));
        assert_eq!(hls_resume(12, 9_000, 9_000, 40), (12, 9_000));
        // Rien de commencé, taille inconnue (index d'une version précédente), fichier plus court ou disparu,
        // liste de morceaux plus courte qu'avant : tout recommence.
        assert_eq!(hls_resume(0, 0, 0, 40), (0, 0));
        assert_eq!(hls_resume(12, 0, 11_500, 40), (0, 0));
        assert_eq!(hls_resume(12, 9_000, 8_999, 40), (0, 0));
        assert_eq!(hls_resume(12, 9_000, 0, 40), (0, 0));
        assert_eq!(hls_resume(12, 9_000, 11_500, 10), (0, 0));
    }

    #[test]
    fn reprise_du_fichier_d_origine() {
        use super::{original_resume, range_total, Resume};
        assert_eq!(original_resume(206, 500, Some(1_000)), Resume::Append);
        // Le serveur ignore la reprise, ou le fichier a changé (If-Range) : il le renvoie en entier.
        assert_eq!(original_resume(200, 500, None), Resume::Restart);
        assert_eq!(original_resume(200, 0, None), Resume::Restart);
        // Fichier déjà entier sur l'appareil : le serveur n'a plus rien à envoyer.
        assert_eq!(original_resume(416, 1_000, Some(1_000)), Resume::Complete);
        // 416 sans que les tailles concordent : le fichier de l'appareil n'est plus le bon.
        assert_eq!(original_resume(416, 1_200, Some(1_000)), Resume::Discard);
        assert_eq!(original_resume(416, 1_000, None), Resume::Discard);
        // Une erreur reste une erreur (elle est signalée ensuite), jamais « terminé ».
        assert_eq!(original_resume(404, 500, None), Resume::Restart);
        assert_eq!(original_resume(416, 0, Some(0)), Resume::Restart);

        assert_eq!(range_total(Some("bytes */1000")), Some(1_000));
        assert_eq!(range_total(Some("bytes 500-999/1000")), Some(1_000));
        assert_eq!(range_total(Some("bytes 500-999/*")), None);
        assert_eq!(range_total(None), None);
    }

    #[test]
    fn version_du_fichier_pour_la_reprise() {
        use reqwest::header::{HeaderMap, HeaderValue};
        let headers = |pairs: &[(&'static str, &'static str)]| pairs.iter().map(|(k, v)| (reqwest::header::HeaderName::from_static(k), HeaderValue::from_static(v))).collect::<HeaderMap>();
        assert_eq!(super::validator(&headers(&[("etag", "\"abc\""), ("last-modified", "Mon, 02 Nov 2026 10:00:00 GMT")])).as_deref(), Some("\"abc\""));
        // Un ETag faible ne vaut pas pour une reprise : la date à la place.
        assert_eq!(super::validator(&headers(&[("etag", "W/\"abc\""), ("last-modified", "Mon, 02 Nov 2026 10:00:00 GMT")])).as_deref(), Some("Mon, 02 Nov 2026 10:00:00 GMT"));
        assert_eq!(super::validator(&headers(&[])), None);
    }

    #[test]
    fn fichiers_d_un_telechargement_supprime() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["plex_a-12-original.mkv", "plex_a-12-720.ts", "plex_a-12-original-bis.mkv", "art-12.jpg"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        let offline = super::Offline::new(dir.clone());
        offline.remove_files_of("plex_a-12-original");
        let mut left: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        // Ni le même titre dans une autre qualité, ni un autre titre au nom voisin, ni l'affiche.
        assert_eq!(left, ["art-12.jpg", "plex_a-12-720.ts", "plex_a-12-original-bis.mkv"]);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn lecture_d_une_video_telechargee_sur_ordinateur() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        let offline = super::Offline::new(dir.clone());
        let request = super::Request {
            rating_key: "12".into(),
            kind: "episode".into(),
            title: "Le Phare".into(),
            subtitle: Some("S1 · É2".into()),
            show_title: Some("Les Gardiens".into()),
            group_key: None,
            group_title: None,
            index: Some(2),
            parent_index: Some(1),
            quality: "original".into(),
            poster: None,
            cover: None,
            art_key: None,
            duration_ms: 100_000,
            url: None,
        };
        let mut d = offline.add("plex_a", request);
        d.file = "plex_a-12-original.mkv".into();
        // Épisode : la série en titre, l'épisode dessous ; reprise où il s'était arrêté.
        d.position_ms = 40_000;
        let info = super::play_info(&d, &dir);
        assert_eq!(info.url, dir.join("plex_a-12-original.mkv").to_string_lossy());
        assert_eq!((info.title.as_str(), info.subtitle.as_deref()), ("Les Gardiens", Some("Le Phare")));
        assert_eq!((info.offset_ms, info.duration_ms, info.sid.as_str()), (40_000, 100_000, "auto"));
        // Vu presque jusqu'au bout, ou déjà vu : il repart du début.
        d.position_ms = 96_000;
        assert_eq!(super::play_info(&d, &dir).offset_ms, 0);
        d.position_ms = 40_000;
        d.watched = true;
        assert_eq!(super::play_info(&d, &dir).offset_ms, 0);
        // Film : son titre, et son sous-titre à lui.
        d.show_title = None;
        assert_eq!(super::play_info(&d, &dir).title, "Le Phare");
        assert_eq!(super::play_info(&d, &dir).subtitle.as_deref(), Some("S1 · É2"));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn chaque_episode_a_son_image_et_son_dossier_la_jaquette_de_la_serie() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        let offline = super::Offline::new(dir.clone());
        let episode = |key: &str| super::Request {
            rating_key: key.into(),
            kind: "episode".into(),
            title: "Épisode".into(),
            subtitle: None,
            show_title: Some("Les Gardiens".into()),
            group_key: Some("serie-7".into()),
            group_title: Some("Les Gardiens".into()),
            index: Some(1),
            parent_index: Some(1),
            quality: "original".into(),
            poster: Some(format!("http://serveur/{key}.jpg")),
            cover: Some("http://serveur/serie-7.jpg".into()),
            art_key: None,
            duration_ms: 100_000,
            url: None,
        };
        let a = offline.add("plex_a", episode("21"));
        let b = offline.add("plex_a", episode("22"));
        // Deux épisodes, deux images ; une seule jaquette, celle de la série.
        assert_eq!((super::art_name(&a), super::art_name(&b)), ("art-21.jpg".to_string(), "art-22.jpg".to_string()));
        assert_eq!((super::cover_name(&a), super::cover_name(&b)), (Some("cover-serie-7.jpg".into()), Some("cover-serie-7.jpg".into())));
        assert_eq!(a.cover_url.as_deref(), Some("http://serveur/serie-7.jpg"));
        assert!(super::needs_art(&a));

        // Images en place : plus rien à chercher.
        let mut done = a.clone();
        done.poster = Some("art-21.jpg".into());
        done.cover = Some("cover-serie-7.jpg".into());
        assert!(!super::needs_art(&done));
        // Épisode d'une version précédente : l'image enregistrée sous la clé de la série, sans jaquette. À corriger.
        let mut old = done.clone();
        old.poster = Some("art-serie-7.jpg".into());
        assert!(super::needs_art(&old));
        let mut old = done.clone();
        old.cover = None;
        old.cover_url = None;
        assert!(super::needs_art(&old));

        // Musique, un album : la pochette partagée par ses titres, sans image de dossier à part.
        let mut track = done.clone();
        track.kind = "track".into();
        track.group_key = Some("album-3".into());
        track.art_key = Some("album-3".into());
        track.cover = None;
        track.poster = Some("art-album-3.jpg".into());
        assert_eq!(super::art_name(&track), "art-album-3.jpg");
        assert_eq!(super::cover_name(&track), None);
        assert!(!super::needs_art(&track));
        // Une playlist : chaque titre la pochette de son album, le dossier l'image de la playlist.
        let mut listed = track.clone();
        listed.group_key = Some("playlist-9".into());
        assert_eq!(super::art_name(&listed), "art-album-3.jpg");
        assert_eq!(super::cover_name(&listed), Some("cover-playlist-9.jpg".into()));
        assert!(super::needs_art(&listed));
        listed.cover = Some("cover-playlist-9.jpg".into());
        assert!(!super::needs_art(&listed));
        // Titre des premières versions (sans album connu) : à corriger, même avec une image.
        listed.art_key = None;
        assert!(super::old_track(&listed) && super::needs_art(&listed));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn une_image_reste_tant_qu_un_telechargement_s_en_sert() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        let offline = super::Offline::new(dir.clone());
        let request = |key: &str| super::Request {
            rating_key: key.into(),
            kind: "episode".into(),
            title: "Épisode".into(),
            subtitle: None,
            show_title: None,
            group_key: Some("serie-7".into()),
            group_title: None,
            index: None,
            parent_index: None,
            quality: "original".into(),
            poster: None,
            cover: None,
            art_key: None,
            duration_ms: 1,
            url: None,
        };
        let a = offline.add("plex_a", request("21"));
        let b = offline.add("plex_a", request("22"));
        std::fs::write(dir.join("cover-serie-7.jpg"), b"x").unwrap();
        for d in [&a, &b] {
            offline.update(&d.id, |x| x.cover = Some("cover-serie-7.jpg".into()));
        }
        // La jaquette de la série reste tant qu'un de ses épisodes est sur l'appareil.
        offline.remove(&a.id);
        assert!(dir.join("cover-serie-7.jpg").exists());
        offline.remove(&b.id);
        assert!(!dir.join("cover-serie-7.jpg").exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn nom_sans_caractere_genant() {
        assert_eq!(super::safe("plex:abc/12 3"), "plex_abc_12_3");
    }
}
