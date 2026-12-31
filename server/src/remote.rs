//! Musique entre appareils : ce que joue chaque appareil d'un utilisateur, et les commandes de l'un vers l'autre (la
//! pause, le volume, un autre titre, ou reprendre la musique ici).
//!
//! Tout reste en mémoire, le temps que l'appareil est là : rien n'est écrit. Chacun ne voit que ses propres appareils :
//! ils sont rangés sous le compte du jeton, vérifié auprès du serveur multimédia (voir `who`). Ni adresse ni jeton ne
//! passent d'un appareil à l'autre : seulement les identifiants des titres, que chacun relit avec son propre accès.
//!
//! - `POST /maku/remote/state` : l'appareil, et ce qu'il joue (ou rien ; `gone` : il s'en va).
//! - `GET /maku/remote/wait?device=…&since=…` : attend (25 s au plus) qu'un autre appareil change, ou une commande.
//! - `POST /maku/remote/command` : une commande pour un autre appareil du même compte.

use crate::who::{self, error};
use crate::{App, Shared};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;

/// Attente la plus longue d'un appareil : sous la minute après laquelle les proxys coupent d'ordinaire.
const WAIT: Duration = Duration::from_secs(25);
/// Pendant l'attente, les appareils partis sont cherchés à ce rythme.
const TICK: Duration = Duration::from_secs(4);
/// Un appareil muet depuis ce délai n'est plus là ; s'il a coupé son attente (Maku fermé), bien plus tôt.
const SILENT: Duration = Duration::from_secs(60);
const CUT: Duration = Duration::from_secs(8);

const MAX_ACCOUNTS: usize = 2000;
const MAX_DEVICES: usize = 12;
const MAX_COMMANDS: usize = 32;
/// Titres d'une file : une fenêtre autour du titre en cours.
const MAX_KEYS: usize = 300;
/// Taille d'une demande.
pub const MAX_BODY: usize = 64 * 1024;

const KINDS: [&str; 6] = ["pc", "mac", "phone", "tablet", "tv", "other"];
const ACTIONS: [&str; 15] =
    ["toggle", "next", "previous", "seek", "volume", "mute", "jump", "repeat", "shuffle", "stop", "move", "play", "add", "resume", "take"];

/// Ce que joue un appareil.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Playing {
    /// Identifiants des titres de la file, à partir du `offset`-ième.
    keys: Vec<String>,
    offset: u32,
    /// Titre en cours, et nombre de titres de toute la file.
    index: u32,
    total: u32,
    title: String,
    artist: Option<String>,
    position: f64,
    duration: f64,
    paused: bool,
    volume: f64,
    muted: bool,
    /// 0 : non ; 1 : la file ; 2 : le titre.
    repeat: u8,
    shuffled: bool,
}

/// Une musique à jouer ou à ajouter à la file.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Music {
    rating_key: String,
    keys: Vec<String>,
    start: Option<String>,
    index: u32,
    position: f64,
    shuffle: bool,
    radio: bool,
    next: bool,
}

#[derive(Deserialize)]
pub struct Announce {
    device: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    kind: String,
    #[serde(default)]
    playing: Option<Playing>,
    #[serde(default)]
    gone: bool,
}

#[derive(Deserialize)]
pub struct Order {
    from: String,
    to: String,
    action: String,
    #[serde(default)]
    value: Option<f64>,
    /// Avec « move » : la place d'arrivée.
    #[serde(default)]
    target: Option<f64>,
    #[serde(default)]
    music: Option<Music>,
}

#[derive(Serialize, Clone, Debug)]
struct Command {
    from: String,
    action: String,
    value: Option<f64>,
    target: Option<f64>,
    music: Option<Music>,
}

struct Device {
    name: String,
    kind: String,
    playing: Option<Playing>,
    playing_at: Instant,
    /// Version du compte à son dernier changement.
    changed: u64,
    seen: Instant,
    lasts: Duration,
    inbox: VecDeque<Command>,
    /// Numéro de son attente en cours : une nouvelle remplace la précédente.
    waiting: u64,
}

#[derive(Default)]
struct Account {
    version: u64,
    /// Version au dernier départ d'un appareil.
    left: u64,
    devices: HashMap<String, Device>,
    bell: Arc<Notify>,
}

impl Account {
    /// Oublie les appareils partis.
    fn sweep(&mut self) {
        let before = self.devices.len();
        self.devices.retain(|_, d| d.seen.elapsed() < d.lasts);
        if self.devices.len() != before {
            self.version += 1;
            self.left = self.version;
        }
    }

    /// Ce que cet appareil n'a pas encore vu : un autre a changé ou est parti, ou une commande l'attend.
    fn news(&self, me: &str, since: u64) -> bool {
        since > self.version
            || self.left > since
            || self.devices.iter().any(|(id, d)| id != me && d.changed > since)
            || self.devices.get(me).is_some_and(|d| !d.inbox.is_empty())
    }
}

#[derive(Default)]
pub struct Hub(Mutex<HashMap<String, Account>>);

fn valid_id(id: &str) -> bool {
    (8..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn valid_key(key: &str) -> bool {
    key.len() <= 80 && key.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '~' | '_'))
}

fn valid_keys(keys: &[String]) -> bool {
    keys.len() <= MAX_KEYS && keys.iter().all(|k| valid_key(k))
}

/// Un nombre que Maku peut lire sans surprise (ni infini, ni négatif, ni démesuré).
fn number(n: f64) -> bool {
    n.is_finite() && (0.0..=1e7).contains(&n)
}

/// Texte affiché chez les autres appareils : sans caractère de contrôle, et court.
fn text(s: &str, max: usize) -> String {
    s.chars().filter(|c| !c.is_control()).take(max).collect()
}

fn playing(mut p: Playing) -> Option<Playing> {
    let ok = valid_keys(&p.keys) && [p.position, p.duration, p.volume].into_iter().all(number) && p.repeat <= 2;
    p.title = text(&p.title, 300);
    p.artist = p.artist.map(|a| text(&a, 300));
    ok.then_some(p)
}

fn command(o: Order) -> Option<Command> {
    let music_ok = o.music.as_ref().is_none_or(|m| {
        valid_key(&m.rating_key) && valid_keys(&m.keys) && m.start.as_deref().is_none_or(valid_key) && number(m.position)
    });
    let ok = ACTIONS.contains(&o.action.as_str()) && music_ok && [o.value, o.target].into_iter().flatten().all(number);
    ok.then_some(Command { from: o.from, action: o.action, value: o.value, target: o.target, music: o.music })
}

/// Le compte du jeton, ou la réponse à rendre.
async fn account(app: &App, headers: &HeaderMap) -> Result<String, Box<Response>> {
    who::caller(app, headers).await.map(|w| w.id)
}

pub async fn state(axum::extract::State(app): State<Shared>, headers: HeaderMap, Json(a): Json<Announce>) -> Response {
    let me = match account(&app, &headers).await {
        Ok(id) => id,
        Err(r) => return *r,
    };
    let now_playing = match a.playing.map(playing) {
        Some(None) => return error(StatusCode::BAD_REQUEST, "invalid state"),
        other => other.flatten(),
    };
    if !valid_id(&a.device) || !KINDS.contains(&a.kind.as_str()) {
        return error(StatusCode::BAD_REQUEST, "invalid device");
    }
    let mut hub = app.remote.0.lock().unwrap();
    if !hub.contains_key(&me) && hub.len() >= MAX_ACCOUNTS {
        hub.retain(|_, acc| {
            acc.sweep();
            !acc.devices.is_empty()
        });
        if hub.len() >= MAX_ACCOUNTS {
            return error(StatusCode::SERVICE_UNAVAILABLE, "too many accounts");
        }
    }
    let acc = hub.entry(me).or_default();
    acc.sweep();
    if a.gone {
        if acc.devices.remove(&a.device).is_some() {
            acc.version += 1;
            acc.left = acc.version;
            acc.bell.notify_waiters();
        }
        return StatusCode::NO_CONTENT.into_response();
    }
    if !acc.devices.contains_key(&a.device) && acc.devices.len() >= MAX_DEVICES {
        return error(StatusCode::TOO_MANY_REQUESTS, "too many devices");
    }
    acc.version += 1;
    let (version, now) = (acc.version, Instant::now());
    let d = acc.devices.entry(a.device).or_insert_with(|| Device {
        name: String::new(),
        kind: String::new(),
        playing: None,
        playing_at: now,
        changed: 0,
        seen: now,
        lasts: SILENT,
        inbox: VecDeque::new(),
        waiting: 0,
    });
    d.name = text(&a.name, 80);
    d.kind = a.kind;
    d.playing = now_playing;
    d.playing_at = now;
    d.changed = version;
    d.seen = now;
    d.lasts = SILENT;
    acc.bell.notify_waiters();
    StatusCode::NO_CONTENT.into_response()
}

#[derive(Deserialize)]
pub struct Wait {
    device: String,
    #[serde(default)]
    since: u64,
}

/// L'attente d'un appareil. Coupée avant sa réponse (Maku fermé, réseau perdu), elle ne le garde là que peu de temps.
struct Waiting<'a> {
    app: &'a App,
    account: &'a str,
    device: &'a str,
    turn: u64,
    done: bool,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        if self.done {
            return;
        }
        let mut hub = self.app.remote.0.lock().unwrap();
        let device = hub.get_mut(self.account).and_then(|a| a.devices.get_mut(self.device));
        if let Some(d) = device.filter(|d| d.waiting == self.turn) {
            d.seen = Instant::now();
            d.lasts = CUT;
        }
    }
}

pub async fn wait(State(app): State<Shared>, Query(q): Query<Wait>, headers: HeaderMap) -> Response {
    let me = match account(&app, &headers).await {
        Ok(id) => id,
        Err(r) => return *r,
    };
    let unknown = || error(StatusCode::CONFLICT, "unknown device");
    let (bell, turn) = {
        let mut hub = app.remote.0.lock().unwrap();
        let Some(acc) = hub.get_mut(&me) else { return unknown() };
        acc.sweep();
        let bell = acc.bell.clone();
        let Some(d) = acc.devices.get_mut(&q.device) else { return unknown() };
        d.waiting += 1;
        d.lasts = SILENT;
        let turn = d.waiting;
        bell.notify_waiters();
        (bell, turn)
    };
    let mut guard = Waiting { app: &app, account: &me, device: &q.device, turn, done: false };
    let until = Instant::now() + WAIT;
    loop {
        // Inscrit avant de regarder : un changement survenu entre les deux n'est pas manqué.
        let rung = bell.notified();
        tokio::pin!(rung);
        rung.as_mut().enable();
        {
            let mut hub = app.remote.0.lock().unwrap();
            let Some(acc) = hub.get_mut(&me) else { return unknown() };
            if let Some(d) = acc.devices.get_mut(&q.device) {
                d.seen = Instant::now();
            }
            acc.sweep();
            let news = acc.news(&q.device, q.since);
            let Some(d) = acc.devices.get_mut(&q.device) else { return unknown() };
            let replaced = d.waiting != turn;
            if replaced || news || Instant::now() >= until {
                guard.done = true;
                // Remplacée par une attente plus récente : les commandes sont pour elle.
                let commands: Vec<Command> = if replaced { Vec::new() } else { d.inbox.drain(..).collect() };
                let mut others: Vec<(&String, &Device)> = acc.devices.iter().filter(|(id, _)| **id != q.device).collect();
                others.sort_by_key(|(_, d)| std::cmp::Reverse(d.changed));
                let devices: Vec<_> = others
                    .into_iter()
                    .map(|(id, d)| {
                        json!({ "id": id, "name": d.name, "kind": d.kind, "playing": d.playing, "age": d.playing_at.elapsed().as_millis() as u64 })
                    })
                    .collect();
                return Json(json!({ "version": acc.version, "devices": devices, "commands": commands })).into_response();
            }
        }
        let _ = tokio::time::timeout(TICK.min(until.saturating_duration_since(Instant::now())), rung).await;
    }
}

pub async fn send(State(app): State<Shared>, headers: HeaderMap, Json(o): Json<Order>) -> Response {
    let me = match account(&app, &headers).await {
        Ok(id) => id,
        Err(r) => return *r,
    };
    let to = o.to.clone();
    let known = valid_id(&o.from);
    let Some(c) = command(o).filter(|_| known) else { return error(StatusCode::BAD_REQUEST, "invalid command") };
    let mut hub = app.remote.0.lock().unwrap();
    let Some(acc) = hub.get_mut(&me) else { return error(StatusCode::NOT_FOUND, "device not found") };
    acc.sweep();
    let Some(d) = acc.devices.get_mut(&to) else { return error(StatusCode::NOT_FOUND, "device not found") };
    if d.inbox.len() >= MAX_COMMANDS {
        d.inbox.pop_front();
    }
    d.inbox.push_back(c);
    acc.bell.notify_waiters();
    StatusCode::NO_CONTENT.into_response()
}
