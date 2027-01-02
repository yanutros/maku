//! Cœur de Maku pour l'Apple TV (crate `apple-tv/core`) : les modules de l'application qui parlent aux serveurs, sans
//! Tauri. L'interface SwiftUI envoie une commande et ses paramètres en JSON, et reçoit la réponse en JSON.
//!
//! Aucune commande ne demande de conversion au serveur : l'Apple TV lit toujours le fichier d'origine.

// Modules partagés avec l'application, dont l'Apple TV n'emploie pas tout.
#![allow(dead_code)]
#![allow(clippy::too_many_arguments)]

mod book_art;
mod config;
mod device;
mod ending;
mod error;
mod i18n;
mod jellyfin;
mod maku_server;
mod media;
mod music_queue;
mod net;
mod playlist_search;
mod plex;
mod plex_admin;
#[cfg(test)]
mod test_http;
mod seerr;
mod subtitles;
mod tracearr;
mod tracks;
mod tv_services;
mod tv_unified;
mod unified;

use anyhow::{anyhow, bail, Result};
use config::{Config, SavedServer};
use media::MediaServer;
use serde::Deserialize;
use serde_json::{json, Value};
use std::ffi::{c_char, c_void, CStr, CString};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

/// Titres par rangée de l'accueil.
const ROW: u32 = 24;

/// Garde la configuration, jetons compris : dans le trousseau de l'Apple TV, qui n'a pas de dossier permanent.
type Save = Box<dyn Fn(&str) + Send + Sync>;

struct Core {
    http: reqwest::Client,
    config: Mutex<Config>,
    save: Save,
    services: tv_services::Services,
    /// Mode unifié : listes communes et serveurs injoignables, gardés d'une commande à l'autre.
    unified: Arc<unified::Shared>,
}

/// Paramètres de toutes les commandes : chacune prend ceux dont elle a besoin.
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Args {
    key: String,
    url: String,
    username: String,
    password: String,
    secret: String,
    emby: bool,
    pin_id: u64,
    pin: Option<String>,
    query: String,
    start: u32,
    size: u32,
    sort: Option<String>,
    audio: Option<u64>,
    subtitle: Option<u64>,
    media: Option<usize>,
    from_start: bool,
    state: String,
    time_ms: u64,
    duration_ms: u64,
    session: String,
    watched: bool,
    kind: String,
    lang: Option<String>,
    // Listes : type de titres (8 artistes, 9 albums, 10 morceaux) et style.
    item_type: Option<u32>,
    genre: Option<String>,
    // File musicale.
    keys: Option<Vec<String>>,
    first: Option<String>,
    shuffle: bool,
    radio: bool,
    // Seerr et calendrier.
    page: u32,
    tmdb_id: u64,
    seasons: Option<Vec<u32>>,
    filter: Option<Value>,
    from: String,
    to: String,
    // Mode unifié.
    on: bool,
    check: bool,
}

fn to_json(value: impl serde::Serialize) -> Result<Value> {
    Ok(serde_json::to_value(value)?)
}

impl Core {
    fn new(config: &str, save: Save) -> Result<Self> {
        let mut config: Config = serde_json::from_str(config).unwrap_or_default();
        let fresh = config.client_id.is_empty();
        if fresh {
            config.client_id = uuid::Uuid::new_v4().to_string();
        }
        config.services_by_account();
        let core = Self { http: net::api_client()?, config: Mutex::new(config), save, services: Default::default(), unified: Default::default() };
        if fresh {
            core.update(|_| {})?;
        }
        Ok(core)
    }

    fn cfg(&self) -> Config {
        self.config.lock().unwrap().clone()
    }

    fn update(&self, change: impl FnOnce(&mut Config)) -> Result<()> {
        let mut config = self.config.lock().unwrap();
        let (before, token) = (config.account_key(), config.plex_token.clone());
        change(&mut config);
        // Chaque serveur a ses propres Seerr et Tracearr, ouverts au nom du compte.
        if config.account_key() != before {
            config.switch_services(before);
            self.services.forget();
        } else if config.plex_token != token {
            self.services.forget();
        }
        (self.save)(&serde_json::to_string(&*config)?);
        Ok(())
    }

    fn saved(&self) -> Result<SavedServer> {
        self.cfg().server.ok_or_else(|| anyhow!(i18n::tr("app.noServer")))
    }

    fn plex_token(&self) -> Result<String> {
        self.cfg().plex_token.ok_or_else(|| anyhow!(i18n::tr("app.notLoggedIn")))
    }

    /// Le serveur auquel l'interface parle : celui choisi, ou tous à la fois (mode unifié).
    fn server(&self) -> Result<MediaServer> {
        match self.unified_server(&self.cfg()) {
            Some(unified) => Ok(MediaServer::Unified(unified)),
            None => self.main_server(),
        }
    }

    /// Le serveur choisi, même en mode unifié : celui de Seerr et de Tracearr.
    fn main_server(&self) -> Result<MediaServer> {
        Ok(self.client(&self.cfg(), self.saved()?))
    }

    fn client(&self, c: &Config, s: SavedServer) -> MediaServer {
        let tracks = Arc::new(tracks::Prefs::from_config(c, Some(&s.key()), i18n::language()));
        let (http, client_id) = (self.http.clone(), c.client_id.clone());
        if s.is_jellyfin() {
            MediaServer::Jellyfin(jellyfin::JellyfinServer { http, base: s.uri, token: s.token, user_id: s.user_id.unwrap_or_default(), client_id, tracks })
        } else {
            MediaServer::Plex(plex::PlexServer { http, base: s.uri, token: s.token, client_id, tracks })
        }
    }

    fn session(&self) -> Value {
        let c = self.cfg();
        json!({
            "plexAccount": c.plex_token.is_some(),
            "server": c.server.as_ref().map(|s| s.name.clone()),
            "brand": c.server.as_ref().map(SavedServer::brand),
            "unified": c.unified.enabled,
        })
    }

    /// Le serveur Plex d'identifiant `machine_id`, à la meilleure de ses adresses.
    async fn plex_server(&self, token: &str, machine_id: &str) -> Result<SavedServer> {
        let client_id = self.cfg().client_id;
        let list = plex::servers(&self.http, &client_id, token).await?;
        let res = list.into_iter().find(|r| r.client_identifier == machine_id).ok_or_else(|| anyhow!(i18n::tr("app.serverNotFound")))?;
        let uri = plex::pick_connection(&self.http, &client_id, &res).await?;
        Ok(SavedServer { name: res.name, machine_id: res.client_identifier, uri, token: res.access_token.unwrap_or_else(|| token.to_owned()), kind: String::new(), ..Default::default() })
    }

    fn save_jellyfin(&self, base: String, login: jellyfin::Login, emby: bool) -> Result<()> {
        let kind = if login.is_emby(emby) { "emby" } else { "jellyfin" }.into();
        let saved = SavedServer { name: login.server_name, machine_id: login.server_id, uri: base, token: login.token, kind, user_id: Some(login.user_id), user_name: login.user_name, thumb: login.thumb, ..Default::default() };
        self.unified.forget();
        self.update(|c| {
            // Un serveur de plus pour le mode unifié : celui en cours reste le principal.
            if c.unified.enabled && c.server.is_some() {
                c.add_unified(saved);
            } else {
                c.server = Some(saved);
            }
        })
    }

    async fn run(&self, command: &str, a: Args) -> Result<Value> {
        if let Some(done) = self.services(command, &a).await? {
            return Ok(done);
        }
        if let Some(done) = self.unified_command(command, &a).await? {
            return Ok(done);
        }
        let client_id = self.cfg().client_id;
        match command {
            // ----- Connexion -----
            "session" => {}
            "plexPin" => return to_json(plex::create_pin(&self.http, &client_id, true).await?),
            "plexPoll" => {
                let Some(token) = plex::check_pin(&self.http, &client_id, a.pin_id).await? else { return Ok(json!(false)) };
                self.unified.forget();
                self.update(|c| {
                    c.plex_token = Some(token);
                    c.unified.plex.clear();
                    // Mode unifié : ce compte s'ajoute aux serveurs déjà réunis.
                    if !c.unified.enabled {
                        c.server = None;
                    }
                })?;
                if self.cfg().unified.enabled {
                    let _ = self.refresh_sources(None).await;
                }
                return Ok(json!(true));
            }
            "plexServers" => {
                let list = plex::servers(&self.http, &client_id, &self.plex_token()?).await?;
                return Ok(list.iter().map(|r| json!({ "id": r.client_identifier, "name": r.name, "owner": r.source_title.as_ref().filter(|_| !r.owned) })).collect());
            }
            "plexSelect" => {
                let server = self.plex_server(&self.plex_token()?, &a.key).await?;
                self.update(|c| c.server = Some(server))?;
            }
            "plexUsers" => {
                let (users, current) = plex::home_users(&self.http, &client_id, &self.plex_token()?).await?;
                return Ok(json!({ "users": users, "current": current }));
            }
            "plexSwitchUser" => {
                let token = plex::switch_home_user(&self.http, &client_id, &self.plex_token()?, &a.key, a.pin.as_deref()).await?;
                // Le serveur en cours reste, si ce profil y a accès : avec son propre jeton, donc ses restrictions.
                let server = match self.cfg().server.filter(|s| !s.is_jellyfin()) {
                    Some(s) if plex::servers(&self.http, &client_id, &token).await?.iter().any(|r| r.client_identifier == s.machine_id) => {
                        Some(self.plex_server(&token, &s.machine_id).await?)
                    }
                    _ => None,
                };
                // Les bibliothèques partagées et l'état « vu » sont ceux du profil.
                self.unified.forget();
                self.update(|c| {
                    c.plex_token = Some(token);
                    c.server = server.or(c.server.take().filter(SavedServer::is_jellyfin));
                    c.unified.plex.clear();
                })?;
                if self.cfg().unified.enabled {
                    let _ = self.refresh_sources(None).await;
                }
            }
            "login" => {
                let base = jellyfin::resolve_url(&self.http, &a.url).await;
                let login = jellyfin::login(&self.http, &base, &client_id, a.username.trim(), &a.password).await?;
                self.save_jellyfin(base, login, a.emby)?;
            }
            "quickStart" => {
                let qc = jellyfin::quick_connect_start(&self.http, &jellyfin::resolve_url(&self.http, &a.url).await, &client_id).await?;
                return Ok(json!({ "code": qc.code, "secret": qc.secret }));
            }
            "quickPoll" => {
                let base = jellyfin::resolve_url(&self.http, &a.url).await;
                let Some(login) = jellyfin::quick_connect_poll(&self.http, &base, &client_id, &a.secret).await? else { return Ok(json!(false)) };
                self.save_jellyfin(base, login, false)?;
                return Ok(json!(true));
            }
            // L'adresse d'un serveur Plex peut avoir changé (autre réseau) : revue au lancement.
            "reconnect" => {
                if self.cfg().unified.enabled {
                    return Ok(json!(self.refresh_unified().await?));
                }
                let (Some(token), Some(s)) = (self.cfg().plex_token, self.cfg().server) else { return Ok(json!(false)) };
                if s.is_jellyfin() || plex::answers_as(&self.http, &client_id, &s.uri, &s.machine_id, Duration::from_secs(3)).await {
                    return Ok(json!(false));
                }
                let uri = self.plex_server(&token, &s.machine_id).await?.uri;
                let mut changed = false;
                self.update(|c| changed = c.set_plex_uri(&s.machine_id, uri))?;
                return Ok(json!(changed));
            }
            // Le compte Plex est gardé : on revient à la liste de ses serveurs.
            "leaveServer" => self.update(|c| c.server = None)?,
            "logout" => {
                let c = self.cfg();
                for s in c.server.iter().chain(&c.unified.others).filter(|s| s.is_jellyfin()) {
                    jellyfin::logout(&self.http, &s.uri, &client_id, &s.token).await;
                }
                self.unified.forget();
                self.update(|c| {
                    c.server = None;
                    c.plex_token = None;
                    c.unified = Default::default();
                    // Les sessions Seerr des comptes Jellyfin et Emby partent avec eux.
                    c.seerr_cookies = None;
                    c.services.values_mut().for_each(|s| s.seerr_cookies = None);
                })?;
            }

            // ----- Parcourir -----
            "home" => return self.home().await,
            "sections" => return to_json(self.server()?.sections().await?),
            "items" => return to_json(self.server()?.section_items(&a.key, a.start, a.size.clamp(1, 200), a.item_type, a.genre.as_deref(), a.sort.as_deref(), &[]).await?),
            "detail" => return to_json(self.server()?.metadata(&a.key).await?),
            "children" => return to_json(self.server()?.children(&a.key).await?),
            "related" => return to_json(self.server()?.related(&a.key).await?),
            "collection" => return to_json(self.server()?.collection_items(&a.key).await?),
            "search" => return to_json(self.server()?.search(&a.query).await?),
            "person" => return to_json(self.server()?.person_items(&a.key).await?),

            // ----- Musique -----
            "musicHome" => return self.music_home(&a.key).await,
            "genres" => return to_json(self.server()?.genres(&a.key, a.item_type).await?),
            "playlists" => return to_json(self.server()?.playlists(&a.key).await?),
            "tracks" => return to_json(self.server()?.tracks(&a.key).await?),
            "artistExtras" => return to_json(self.server()?.artist_extras(&a.key).await?),
            "queue" => {
                let (tracks, index) = music_queue::build(&self.server()?, &a.key, a.keys, a.first, Some(a.shuffle), a.radio).await?;
                return Ok(json!({ "session": uuid::Uuid::new_v4().to_string(), "tracks": tracks, "index": index }));
            }

            "setWatched" => self.server()?.set_watched(&a.key, a.watched).await?,

            // ----- Lecture -----
            "play" => return self.play(a).await,
            "next" => return to_json(self.server()?.adjacent(&a.key).await?),
            "timeline" => {
                let server = self.server()?;
                if a.state == "stopped" {
                    ending::finished(&server, &a.key, a.time_ms, a.duration_ms, &a.session, a.watched).await?;
                    return Ok(Value::Null);
                }
                return to_json(server.timeline(&a.key, &a.state, a.time_ms, a.duration_ms, &a.session).await?);
            }
            "rememberTrack" => self.remember_track(a).await?,
            _ => bail!("commande inconnue : {command}"),
        }
        Ok(self.session())
    }

    /// « Continuer à regarder », puis les derniers ajouts de chaque bibliothèque de films et de séries. Une bibliothèque
    /// qui ne répond pas n'empêche pas de voir les autres.
    async fn home(&self) -> Result<Value> {
        let server = self.server()?;
        let (deck, sections) = futures::join!(server.on_deck(), server.sections());
        let sections: Vec<_> = sections?.into_iter().filter(|s| matches!(s.kind.as_str(), "movie" | "show")).collect();
        let latest = futures::future::join_all(sections.iter().map(|s| server.section_items(&s.key, 0, ROW, None, None, Some("addedAt:desc"), &[]))).await;
        let mut rows = vec![json!({ "id": "continue", "title": null, "items": deck.unwrap_or_default() })];
        for (section, page) in sections.iter().zip(latest) {
            let Ok(page) = page else { continue };
            rows.push(json!({ "id": section.key, "title": section.title, "items": page.items }));
        }
        rows.retain(|r| r["items"].as_array().is_some_and(|i| !i.is_empty()));
        Ok(rows.into())
    }

    /// Une bibliothèque musicale : ses derniers albums, ses playlists, puis les rangées que propose le serveur. Une liste
    /// qui ne répond pas n'empêche pas de voir les autres.
    async fn music_home(&self, key: &str) -> Result<Value> {
        let server = self.server()?;
        let (albums, playlists, hubs) = futures::join!(
            server.section_items(key, 0, ROW, Some(9), None, Some("addedAt:desc"), &[]),
            server.playlists(key),
            server.section_hubs(key),
        );
        let hubs = hubs.unwrap_or_default();
        // « Récemment ajouté » ferait doublon avec les derniers albums, et les playlists ont leur rangée.
        let others = hubs.iter().filter(|h| !h.identifier.contains("recent.added") && h.identifier != "jellyfin.recent" && h.items.iter().any(|i| i.kind != "playlist"));
        Ok(json!({ "albums": albums?.items, "playlists": playlists.unwrap_or_default(), "hubs": others.map(|h| json!({ "id": h.identifier, "title": h.title, "items": h.items })).collect::<Vec<_>>() }))
    }

    /// Le fichier d'origine et ses pistes, avec les repères d'intro et de générique (facultatifs).
    async fn play(&self, a: Args) -> Result<Value> {
        let server = self.server()?;
        let (info, markers) = futures::join!(server.play_info(&a.key, a.media, a.audio, a.subtitle), server.markers(&a.key));
        let info = info?;
        Ok(json!({
            "session": uuid::Uuid::new_v4().simple().to_string(),
            "url": info.url,
            "title": info.title,
            "subtitle": info.subtitle,
            "offsetMs": if a.from_start { 0 } else { info.offset_ms },
            "durationMs": info.duration_ms,
            "aid": info.aid,
            "sid": info.sid,
            "subFiles": info.sub_tracks,
            "markers": markers.unwrap_or_default(),
        }))
    }

    /// Son ou sous-titres choisis pendant la lecture (`lang`, « off » : aucun), repris au titre suivant de la série.
    async fn remember_track(&self, a: Args) -> Result<()> {
        let Some(lang) = a.lang.as_deref().and_then(|l| if l == tracks::OFF { Some(l.to_owned()) } else { tracks::lang(l) }) else { return Ok(()) };
        let (server, title, server_key) = self.title_server(&a.key)?;
        let key = match server {
            MediaServer::Plex(p) => p.track_ref(&title, None).await?.0,
            MediaServer::Jellyfin(j) => j.track_ref(&title, None).await?.0,
            MediaServer::Unified(_) => return Ok(()),
        };
        let key = format!("{server_key}/{key}");
        let picked = if a.kind == "audio" { tracks::Picked::Audio(lang) } else { tracks::Picked::Subtitle(lang) };
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
        self.update(|c| tracks::remember(&mut c.track_memory, key, picked, now))
    }

    /// Réponse d'une commande : `{"ok": …}` ou `{"error": "…"}`, sans jeton dans le message.
    async fn answer(self: Arc<Self>, command: String, args: String) -> String {
        let task = tokio::spawn(async move {
            let args = serde_json::from_str(&args)?;
            self.run(&command, args).await
        });
        let done = match task.await {
            Ok(result) => result.map_err(error::AppError::from),
            // Une panne d'une commande ne doit ni fermer l'application ni la laisser attendre.
            Err(_) => Err(anyhow!("erreur interne").into()),
        };
        match done {
            Ok(value) => json!({ "ok": value }),
            Err(error) => json!({ "error": error }),
        }
        .to_string()
    }
}

// ---------- Pont avec Swift (apple-tv/App/maku_core.h) ----------

static CORE: OnceLock<(Arc<Core>, tokio::runtime::Runtime)> = OnceLock::new();

/// # Safety
/// `text` est nul ou pointe sur un texte C valide.
unsafe fn text(text: *const c_char) -> String {
    if text.is_null() {
        return String::new();
    }
    CStr::from_ptr(text).to_string_lossy().into_owned()
}

fn c_text(text: &str) -> CString {
    CString::new(text.replace('\0', "")).unwrap_or_default()
}

/// Démarre le cœur, une seule fois. `save` reçoit la configuration à garder, à chaque changement ; `changed` prévient que
/// les listes ont changé d'elles-mêmes (mode unifié : serveur revenu, bibliothèque arrivée en retard).
///
/// # Safety
/// `config` et `language` sont des textes C valides ; `save` et `changed` restent appelables, de n'importe quel fil.
#[no_mangle]
pub unsafe extern "C" fn maku_start(config: *const c_char, language: *const c_char, save: extern "C" fn(*const c_char), changed: extern "C" fn()) -> bool {
    let (config, language) = (text(config), text(language));
    i18n::set_language(&language);
    if CORE.get().is_some() {
        return true;
    }
    let Ok(runtime) = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build() else { return false };
    let Ok(core) = Core::new(&config, Box::new(move |json| save(c_text(json).as_ptr()))) else { return false };
    let core = Arc::new(core);
    let _ = core.unified.changed.set(Box::new(changed));
    runtime.spawn(core.clone().watch_unified());
    CORE.set((core, runtime)).is_ok()
}

/// Contexte de Swift, rendu tel quel avec la réponse.
struct Context(*mut c_void);
// SAFETY : le cœur ne lit pas ce pointeur, il le rend une fois à `done`.
unsafe impl Send for Context {}

/// Lance une commande. `done` est appelée une fois, d'un autre fil ; le texte n'est valable que pendant cet appel.
///
/// # Safety
/// `command` et `args` sont des textes C valides ; `done` accepte `context` depuis n'importe quel fil.
#[no_mangle]
pub unsafe extern "C" fn maku_call(command: *const c_char, args: *const c_char, context: *mut c_void, done: extern "C" fn(*mut c_void, *const c_char)) {
    let (command, args, context) = (text(command), text(args), Context(context));
    let Some((core, runtime)) = CORE.get() else {
        return done(context.0, c_text(r#"{"error":"cœur non démarré"}"#).as_ptr());
    };
    let core = core.clone();
    runtime.spawn(async move {
        let answer = c_text(&core.answer(command, args).await);
        let context = context;
        done(context.0, answer.as_ptr());
    });
}

#[cfg(test)]
#[path = "tv_core_tests.rs"]
mod tests;
