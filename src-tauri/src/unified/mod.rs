//! Mode unifié : tous les serveurs de l'utilisateur (Plex, Jellyfin, Emby) vus comme un seul. L'interface parle à
//! `Unified` comme à un serveur ordinaire (voir `media`) ; il interroge les vrais serveurs en même temps, réunit leurs
//! réponses sans doublon, et lit chaque titre sur le serveur préféré qui l'a.
//!
//! Un serveur injoignable ne retient rien : les autres répondent sans lui, il est laissé de côté, et revient tout seul.
//!
//! Chaque identifiant donné à l'interface porte la marque de son serveur (« 1a2b3c4d~4567 »). Un identifiant sans
//! marque est celui du serveur principal (liens de Seerr et de Tracearr).

mod index;
mod merge;
mod titles;

use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use anyhow::{anyhow, bail, Result};
use futures::future::join_all;
use futures::stream::{FuturesUnordered, StreamExt};
use serde::Serialize;

use index::{unite, Kind, Merged, Shelves, View};
pub use merge::words;
use merge::{carry_state, genre_id, weave, Grouper, Twin};

use crate::i18n::tr;
use crate::media::MediaServer;
use crate::plex::{FilterField, FilterValue, Genre, Hub, Item, LetterCount, Origin, Page, QueueTrack, Section, SectionFilters, SortField};

/// Les bibliothèques communes.
const MOVIES: &str = "u:movie";
const SHOWS: &str = "u:show";
const MUSIC: &str = "u:artist";

/// Attente des autres serveurs une fois que l'un a répondu.
const OTHERS: Duration = Duration::from_secs(3);
/// Sur une fiche : les saisons du serveur affiché sont déjà là, les autres complètent vite ou pas du tout.
const OTHERS_PAGE: Duration = Duration::from_millis(1500);
/// Attente de la première réponse.
const FIRST: Duration = Duration::from_secs(15);
/// Attente d'un serveur quand un autre a le même titre : passé ce temps, c'est à lui qu'on le demande.
const ELSEWHERE: Duration = Duration::from_secs(8);
/// Un serveur injoignable est laissé de côté ; sans nouvelles (voir `revive`), il est réessayé après ce temps.
const ASIDE: Duration = Duration::from_secs(360);
/// Durée de validité de la liste des bibliothèques et des genres.
const KEEP: Duration = Duration::from_secs(600);

fn no_reply() -> anyhow::Error {
    anyhow!(tr("unified.noReply"))
}

/// Marque d'un serveur dans les identifiants : courte, et toujours la même (empreinte FNV-1a de sa clé).
pub fn tag_of(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{:08x}", (hash >> 32) as u32 ^ hash as u32)
}

/// Marque et identifiant d'origine. `None` : identifiant sans marque.
pub fn split(id: &str) -> Option<(&str, &str)> {
    id.split_once('~').filter(|(tag, _)| tag.len() == 8 && tag.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Un serveur du mode unifié.
#[derive(Clone)]
pub struct Source {
    pub tag: String,
    /// `SavedServer::key`.
    pub key: String,
    pub name: String,
    /// « plex », « jellyfin » ou « emby ».
    pub brand: &'static str,
    pub machine_id: String,
    /// L'utilisateur possède ce serveur Plex.
    pub manage: bool,
    pub server: MediaServer,
}

impl Source {
    pub fn base(&self) -> &str {
        match &self.server {
            MediaServer::Plex(p) => &p.base,
            MediaServer::Jellyfin(j) => &j.base,
            MediaServer::Unified(_) => "",
        }
    }

    fn token(&self) -> &str {
        match &self.server {
            MediaServer::Plex(p) => &p.token,
            MediaServer::Jellyfin(j) => &j.token,
            MediaServer::Unified(_) => "",
        }
    }

    // Ces deux-là ne passent pas par `MediaServer`, qui mène aussi au mode unifié : il les demande depuis une tâche de
    // fond, et le compilateur tournerait en rond.

    async fn sections(&self) -> Result<Vec<Section>> {
        match &self.server {
            MediaServer::Plex(p) => p.sections().await,
            MediaServer::Jellyfin(j) => j.sections().await,
            MediaServer::Unified(_) => Ok(Vec::new()),
        }
    }

    async fn set_watched(&self, raw: &str, watched: bool) -> Result<()> {
        match &self.server {
            MediaServer::Plex(p) => p.set_watched(raw, watched).await,
            MediaServer::Jellyfin(j) => j.set_watched(raw, watched).await,
            MediaServer::Unified(_) => Ok(()),
        }
    }

    /// Répond-il, à l'adresse connue ?
    async fn answers(&self) -> bool {
        let wait = Duration::from_secs(6);
        match &self.server {
            MediaServer::Plex(p) => crate::plex::answers_as(&p.http, &p.client_id, &p.base, &self.machine_id, wait).await,
            MediaServer::Jellyfin(j) => crate::jellyfin::answers_as(&j.http, &j.base, &self.machine_id, wait).await,
            MediaServer::Unified(_) => false,
        }
    }

    fn mark(&self, id: &str) -> String {
        format!("{}~{id}", self.tag)
    }

    fn mark_opt(&self, id: &mut Option<String>) {
        *id = id.take().map(|id| self.mark(&id));
    }

    /// Un titre de ce serveur, tel que l'interface le verra.
    fn stamp(&self, mut i: Item) -> Item {
        i.rating_key = self.mark(&i.rating_key);
        for id in [&mut i.show_key, &mut i.season_key, &mut i.album_key] {
            self.mark_opt(id);
        }
        // Les règles d'une collection intelligente ne valent que sur son serveur.
        i.smart = false;
        let kind = if self.brand == "plex" { "plex" } else { "jellyfin" };
        i.origin = Some(Origin { id: self.tag.clone(), name: self.name.clone(), kind, manage: self.manage });
        i
    }

    fn stamp_all(&self, items: Vec<Item>) -> Vec<Item> {
        items.into_iter().map(|i| self.stamp(i)).collect()
    }

    fn stamp_queue(&self, mut tracks: Vec<QueueTrack>) -> Vec<QueueTrack> {
        for t in &mut tracks {
            t.rating_key = self.mark(&t.rating_key);
            self.mark_opt(&mut t.artist_key);
            self.mark_opt(&mut t.album_key);
        }
        tracks
    }
}

type Links = HashMap<String, Arc<Vec<Twin>>>;
/// Titres d'un genre, et quand ils ont été demandés.
type GenreKeys = (Instant, Arc<HashSet<String>>);
/// Morceaux par initiale, par serveur et bibliothèque.
type TrackLetters = HashMap<(String, String), Arc<Vec<LetterCount>>>;
/// Saison et série où un titre est montré.
type Place = (Option<String>, Option<String>);

/// Ce qui est gardé d'un appel à l'autre (voir `AppState::shared`).
#[derive(Default)]
pub struct Shared {
    /// Serveurs et comptes pour lesquels le reste vaut.
    who: Mutex<String>,
    /// Serveurs laissés de côté, depuis quand.
    down: Mutex<HashMap<String, Instant>>,
    /// Serveurs qui refusent la connexion gardée (mot de passe changé, accès retiré).
    refused: Mutex<HashSet<String>>,
    sections: Mutex<HashMap<String, (Instant, Vec<Section>)>>,
    shelves: Mutex<Shelves>,
    /// Une bibliothèque de plus a été lue (ou n'a pas pu l'être).
    arrived: tokio::sync::watch::Sender<u64>,
    /// Une liste a été montrée sans tous ses serveurs.
    incomplete: std::sync::atomic::AtomicBool,
    merged: Mutex<HashMap<Kind, (String, Arc<Merged>)>>,
    views: Mutex<Vec<(String, Arc<View>)>>,
    /// Toutes les copies d'un épisode, d'une saison ou d'une collection, par identifiant de chacune.
    links: Mutex<Links>,
    /// Copies rencontrées dans une rangée ou une recherche, sans certitude de les avoir toutes.
    seen: Mutex<Links>,
    /// « À suivre » : les doublons cachés derrière chaque titre.
    deck: Mutex<HashMap<String, Vec<String>>>,
    /// Épisode ou saison montré dans une série d'un autre serveur.
    parents: Mutex<HashMap<String, Place>>,
    /// Lu sur une autre copie que celle demandée, dont le serveur ne répondait pas.
    moved: Mutex<HashMap<String, String>>,
    /// Serveur de chaque conversion en cours.
    sessions: Mutex<HashMap<String, String>>,
    genres: Mutex<HashMap<(Kind, String), GenreKeys>>,
    /// Morceaux par initiale de chaque bibliothèque musicale (serveur, bibliothèque).
    track_letters: Mutex<TrackLetters>,
    /// Dernière marque connue de chaque bibliothèque (voir `library_marks`).
    marks: Mutex<HashMap<String, String>>,
    /// Prévient la page que les listes ont changé (serveur revenu, bibliothèque arrivée en retard).
    pub changed: OnceLock<Box<dyn Fn() + Send + Sync>>,
}

impl Shared {
    pub fn notify(&self) {
        if let Some(f) = self.changed.get() {
            f();
        }
    }

    pub fn is_down(&self, tag: &str) -> bool {
        self.down.lock().unwrap().get(tag).is_some_and(|at| at.elapsed() < ASIDE)
    }

    /// Ce serveur répond, mais n'accepte plus le compte.
    pub fn is_refused(&self, tag: &str) -> bool {
        self.refused.lock().unwrap().contains(tag)
    }

    /// Un serveur de côté, au moins ?
    pub fn any_down(&self) -> bool {
        !self.down.lock().unwrap().is_empty()
    }

    /// Les serveurs, leur ordre ou leurs comptes ont changé : ce qui en dépendait est oublié.
    fn sync(&self, sources: &[Source]) {
        let who: String = sources.iter().map(|s| format!("{}|{}|{}\n", s.tag, s.base(), tag_of(s.token()))).collect();
        let mut known = self.who.lock().unwrap();
        if *known == who {
            return;
        }
        // Nouvelle adresse ou nouveau compte : le serveur est réessayé tout de suite.
        let same: HashSet<&str> = known.lines().filter(|l| who.lines().any(|w| w == *l)).filter_map(|l| l.split('|').next()).collect();
        self.down.lock().unwrap().retain(|tag, _| same.contains(tag.as_str()));
        self.refused.lock().unwrap().retain(|tag| same.contains(tag.as_str()));
        self.merged.lock().unwrap().clear();
        self.views.lock().unwrap().clear();
        self.links.lock().unwrap().clear();
        self.seen.lock().unwrap().clear();
        self.deck.lock().unwrap().clear();
        self.parents.lock().unwrap().clear();
        self.genres.lock().unwrap().clear();
        self.track_letters.lock().unwrap().clear();
        *known = who;
    }

    /// Tout oublier : changement de compte ou de profil, dont les bibliothèques et l'état « vu » sont à lui.
    pub fn forget(&self) {
        self.who.lock().unwrap().clear();
        self.sections.lock().unwrap().clear();
        self.shelves.lock().unwrap().clear();
        self.marks.lock().unwrap().clear();
        self.moved.lock().unwrap().clear();
        self.down.lock().unwrap().clear();
        self.refused.lock().unwrap().clear();
    }
}

#[derive(Clone)]
pub struct Unified {
    /// Du serveur préféré au dernier.
    pub sources: Arc<Vec<Source>>,
    /// Rang du serveur principal (`Config::server`).
    main: usize,
    shared: Arc<Shared>,
}

/// Le serveur n'a pas répondu (et non : il a refusé, ou ne connaît pas ce titre).
fn unreachable(e: &anyhow::Error) -> bool {
    match e.chain().find_map(|c| c.downcast_ref::<reqwest::Error>()) {
        Some(e) => e.is_connect() || e.is_timeout() || e.is_request() || e.status().is_some_and(|s| matches!(s.as_u16(), 502..=504)),
        // Erreur déjà mise en texte par le client (fiche demandée à plusieurs).
        None => format!("{e:#}").contains("error sending request"),
    }
}

impl Unified {
    pub fn new(sources: Vec<Source>, main_key: Option<&str>, shared: Arc<Shared>) -> Self {
        shared.sync(&sources);
        let main = main_key.and_then(|k| sources.iter().position(|s| s.key == k)).unwrap_or(0);
        Unified { sources: Arc::new(sources), main, shared }
    }

    // ---------- Serveurs ----------

    fn available(&self, rank: usize) -> bool {
        !self.shared.is_down(&self.sources[rank].tag)
    }

    fn set_aside(&self, source: &Source) {
        self.shared.down.lock().unwrap().insert(source.tag.clone(), Instant::now());
    }

    fn note_failure(&self, source: &Source, e: &anyhow::Error) {
        if unreachable(e) {
            self.set_aside(source);
        }
        let status = e.chain().find_map(|c| c.downcast_ref::<reqwest::Error>()).and_then(|e| e.status());
        if status.is_some_and(|s| s.as_u16() == 401) {
            self.shared.refused.lock().unwrap().insert(source.tag.clone());
        }
    }

    /// Ces serveurs (clés) n'ont répondu à aucune de leurs adresses.
    pub fn mark_away(&self, keys: &[String]) {
        self.sources.iter().filter(|s| keys.contains(&s.key)).for_each(|s| self.set_aside(s));
    }

    /// Les serveurs sont appelés (`all` : tous, sinon ceux de côté) ; rend ceux qui ne répondent pas : leur adresse a
    /// pu changer.
    pub async fn revive(&self, all: bool) -> Vec<String> {
        let tags: HashSet<String> = self.shared.down.lock().unwrap().keys().cloned().collect();
        let asked: Vec<&Source> = self.sources.iter().filter(|s| all || tags.contains(&s.tag)).collect();
        let answers = join_all(asked.iter().map(|s| s.answers())).await;
        let mut back = false;
        let mut away = Vec::new();
        for (s, up) in asked.into_iter().zip(answers) {
            if up {
                back |= self.shared.down.lock().unwrap().remove(&s.tag).is_some();
            } else {
                self.set_aside(s);
                away.push(s.key.clone());
            }
        }
        if back {
            self.shared.notify();
        }
        away
    }

    /// La même demande à plusieurs serveurs en même temps. Dès qu'un a répondu, les autres ont encore `others` pour le
    /// faire ; un retardataire est vérifié à part, et laissé de côté s'il ne répond pas. Erreur si tous échouent.
    async fn ask<J: Clone, T, F>(&self, jobs: Vec<(usize, J)>, others: Duration, f: impl Fn(Source, J) -> F) -> Result<Vec<(usize, T)>>
    where
        F: Future<Output = Result<T>>,
    {
        let up: Vec<(usize, J)> = jobs.iter().filter(|(rank, _)| self.available(*rank)).cloned().collect();
        let jobs = if up.is_empty() { jobs } else { up };
        let mut late: HashSet<usize> = (0..jobs.len()).collect();
        let ranks: Vec<usize> = jobs.iter().map(|(rank, _)| *rank).collect();
        let mut running: FuturesUnordered<_> = jobs
            .into_iter()
            .enumerate()
            .map(|(n, (rank, job))| {
                let answer = f(self.sources[rank].clone(), job);
                async move { (n, answer.await) }
            })
            .collect();
        let mut until = tokio::time::Instant::now() + FIRST;
        let mut found: Vec<(usize, T)> = Vec::new();
        let mut error = None;
        while !running.is_empty() {
            match tokio::time::timeout_at(until, running.next()).await {
                Ok(Some((n, Ok(value)))) => {
                    late.remove(&n);
                    if found.is_empty() {
                        until = until.min(tokio::time::Instant::now() + others);
                    }
                    found.push((n, value));
                }
                Ok(Some((n, Err(e)))) => {
                    late.remove(&n);
                    self.note_failure(&self.sources[ranks[n]], &e);
                    error.get_or_insert(e);
                }
                Ok(None) => break,
                Err(_) => {
                    for rank in late.iter().map(|&n| ranks[n]).collect::<HashSet<_>>() {
                        self.check(rank);
                    }
                    break;
                }
            }
        }
        if found.is_empty() {
            return Err(error.unwrap_or_else(no_reply));
        }
        found.sort_by_key(|(n, _)| *n);
        Ok(found.into_iter().map(|(n, value)| (ranks[n], value)).collect())
    }

    async fn ask_all<T, F>(&self, f: impl Fn(Source) -> F) -> Result<Vec<(usize, T)>>
    where
        F: Future<Output = Result<T>>,
    {
        self.ask((0..self.sources.len()).map(|rank| (rank, ())).collect(), OTHERS, |s, ()| f(s)).await
    }

    /// Un serveur a trop tardé : lent, ou injoignable ?
    fn check(&self, rank: usize) {
        let (me, source) = (self.clone(), self.sources[rank].clone());
        tokio::spawn(async move {
            if !source.answers().await {
                me.set_aside(&source);
            }
        });
    }

    /// Les bibliothèques de chaque serveur, d'après la dernière réponse de ceux qui ne répondent plus.
    async fn known_sections(&self) -> Result<Vec<(usize, Vec<Section>)>> {
        let everyone = 0..self.sources.len();
        let missing: Vec<(usize, ())> = {
            let known = self.shared.sections.lock().unwrap();
            let fresh = |s: &Source| known.get(&s.tag).is_some_and(|(at, _)| at.elapsed() < KEEP);
            let ask: Vec<usize> = everyone.clone().filter(|&r| !fresh(&self.sources[r]) && self.available(r)).collect();
            // Aucun ne répondait : tous sont réessayés, plutôt que de rester sans rien.
            let ask = if ask.is_empty() && known.is_empty() { everyone.clone().collect() } else { ask };
            ask.into_iter().map(|r| (r, ())).collect()
        };
        if !missing.is_empty() {
            let got = self.ask(missing, OTHERS, |s, ()| async move { s.sections().await }).await;
            let mut known = self.shared.sections.lock().unwrap();
            match got {
                Ok(list) => {
                    for (rank, sections) in list {
                        known.insert(self.sources[rank].tag.clone(), (Instant::now(), sections));
                    }
                }
                Err(e) if known.is_empty() => return Err(e),
                Err(_) => {}
            }
        }
        let known = self.shared.sections.lock().unwrap();
        Ok(everyone.filter_map(|r| Some((r, known.get(&self.sources[r].tag)?.1.clone()))).collect())
    }

    /// La même demande à toutes les bibliothèques du genre de `key` (« u:movie »…), serveur par serveur, dans l'ordre.
    async fn ask_libraries<T, F>(&self, key: &str, f: impl Fn(Source, String) -> F + Copy) -> Result<Vec<(usize, Vec<T>)>>
    where
        F: Future<Output = Result<T>>,
    {
        let kind = key.strip_prefix("u:").unwrap_or_default();
        let all = self.known_sections().await?.into_iter();
        let of_kind = all.map(|(rank, list)| (rank, list.into_iter().filter(|s| s.kind == kind).map(|s| s.key).collect::<Vec<_>>()));
        let libraries: Vec<(usize, Vec<String>)> = of_kind.filter(|(_, keys)| !keys.is_empty()).collect();
        if libraries.is_empty() {
            return Ok(Vec::new());
        }
        self.ask(libraries, OTHERS, |source, keys| async move {
            let mut out = Vec::new();
            let mut error = None;
            for answer in join_all(keys.into_iter().map(|k| f(source.clone(), k))).await {
                match answer {
                    Ok(v) => out.push(v),
                    Err(e) => error = Some(e),
                }
            }
            match error {
                Some(e) if out.is_empty() => Err(e),
                _ => Ok(out),
            }
        })
        .await
    }

    // ---------- Identifiants et copies ----------

    /// Le serveur d'un titre, et l'identifiant du titre chez lui.
    fn locate(&self, id: &str) -> Result<(usize, String)> {
        match split(id) {
            Some((tag, raw)) => {
                let rank = self.sources.iter().position(|s| s.tag == tag).ok_or_else(|| anyhow!(tr("unified.serverGone")))?;
                Ok((rank, raw.to_owned()))
            }
            None => Ok((self.main, id.to_owned())),
        }
    }

    pub fn source_of(&self, id: &str) -> Result<(&Source, String)> {
        let (rank, raw) = self.locate(id)?;
        Ok((&self.sources[rank], raw))
    }

    /// L'identifiant complet d'un titre (un lien de Seerr ou de Tracearr n'a pas de marque).
    fn full(&self, id: &str) -> Result<String> {
        let (rank, raw) = self.locate(id)?;
        Ok(self.sources[rank].mark(&raw))
    }

    /// Les copies déjà connues d'un titre, la sienne comprise.
    fn known_copies(&self, id: &str) -> Vec<Twin> {
        if let Some(l) = self.shared.links.lock().unwrap().get(id) {
            return l.to_vec();
        }
        for kind in Kind::ALL {
            if let Some(copies) = self.peek(kind).and_then(|m| Some(m.groups[m.find(id)?].clone())) {
                return copies;
            }
        }
        self.shared.seen.lock().unwrap().get(id).map(|l| l.to_vec()).unwrap_or_default()
    }

    async fn title_copies(&self, kind: Kind, id: &str, patience: Duration) -> Vec<Twin> {
        let Ok(m) = self.merged(kind, patience).await else { return Vec::new() };
        m.find(id).map(|n| m.groups[n].clone()).unwrap_or_default()
    }

    /// Fait une demande sur le serveur d'un titre ; s'il échoue, sur ses autres copies, de la préférée à la dernière.
    /// Rend aussi le rang du serveur qui a répondu.
    async fn attempt<T, F>(&self, id: &str, f: impl Fn(Source, String, bool) -> F) -> Result<(usize, T)>
    where
        F: Future<Output = Result<T>>,
    {
        let (rank, _) = self.locate(id)?;
        let mut others = self.known_copies(id);
        others.retain(|c| c.item.rating_key != id);
        others.sort_by_key(|c| (!self.available(c.rank), c.rank));
        let mut order = vec![id.to_owned()];
        order.extend(others.iter().map(|c| c.item.rating_key.clone()));
        // Son serveur est déjà connu pour ne pas répondre : les autres d'abord.
        if !self.available(rank) && others.iter().any(|c| self.available(c.rank)) {
            order.rotate_left(1);
        }
        let mut error = None;
        let last = order.len() - 1;
        for (n, key) in order.into_iter().enumerate() {
            let (rank, raw) = self.locate(&key)?;
            match self.patient(rank, n < last, f(self.sources[rank].clone(), raw, key == id)).await {
                Ok(value) => {
                    let mut moved = self.shared.moved.lock().unwrap();
                    if key == id {
                        moved.remove(id);
                    } else {
                        moved.insert(id.to_owned(), key);
                    }
                    return Ok((rank, value));
                }
                Err(e) => {
                    self.note_failure(&self.sources[rank], &e);
                    error.get_or_insert(e);
                }
            }
        }
        Err(error.unwrap_or_else(no_reply))
    }

    /// Attend un serveur, mais pas plus de `ELSEWHERE` si un autre peut répondre à sa place.
    async fn patient<T>(&self, rank: usize, elsewhere: bool, answer: impl Future<Output = Result<T>>) -> Result<T> {
        if !elsewhere {
            return answer.await;
        }
        tokio::time::timeout(ELSEWHERE, answer).await.unwrap_or_else(|_| {
            self.check(rank);
            Err(no_reply())
        })
    }

    /// Le serveur et le titre réellement lus pour cet identifiant.
    fn playing(&self, id: &str) -> Result<(Source, String)> {
        let id = self.full(id)?;
        let key = self.shared.moved.lock().unwrap().get(&id).cloned().unwrap_or(id);
        let (rank, raw) = self.locate(&key)?;
        Ok((self.sources[rank].clone(), raw))
    }

    fn link(&self, copies: Vec<Twin>) {
        remember(&self.shared.links, copies);
    }

    /// Réunit les doublons d'une liste en gardant son ordre ; un film ou une série de la liste commune est montré par
    /// sa copie préférée.
    fn unite_list(&self, list: Vec<(usize, Item)>) -> Vec<Item> {
        enum Row {
            Title(Box<Item>),
            Group(usize),
        }
        let indexes: Vec<Arc<Merged>> = Kind::ALL.iter().filter_map(|&k| self.peek(k)).collect();
        let mut rows = Vec::new();
        let mut shown = HashSet::new();
        let mut grouper = Grouper::default();
        for (rank, mut item) in list {
            if let Some((m, n)) = indexes.iter().find_map(|m| Some((m, m.find(&item.rating_key)?))) {
                let best = &m.titles[n];
                if !shown.insert(best.rating_key.clone()) {
                    continue;
                }
                if best.rating_key == item.rating_key {
                    carry_state(&mut item, &m.groups[n]);
                } else {
                    // La liste commune n'a pas les résumés.
                    item = Item { summary: item.summary, ..(**best).clone() };
                }
                rows.push(Row::Title(Box::new(item)));
                continue;
            }
            if !shown.insert(item.rating_key.clone()) {
                continue;
            }
            let before = grouper.groups.len();
            let g = grouper.add(&self.sources[rank].tag, rank, Arc::new(item));
            if g == before {
                rows.push(Row::Group(g));
            }
        }
        rows.into_iter()
            .map(|row| match row {
                Row::Title(i) => *i,
                Row::Group(g) => {
                    let mut copies = std::mem::take(&mut grouper.groups[g]);
                    copies.sort_by_key(|c| (!self.available(c.rank), c.rank));
                    let item = (*unite(&copies)).clone();
                    if copies.len() > 1 {
                        remember(&self.shared.seen, copies);
                    }
                    item
                }
            })
            .collect()
    }

    /// Un titre vient d'être lu ou marqué : sa fiche (et celle de sa série) est relue pour les listes en mémoire.
    pub fn refresh(&self, ids: Vec<String>) -> tokio::task::JoinHandle<()> {
        let me = self.clone();
        tokio::spawn(async move {
            for id in ids {
                let Ok((source, raw)) = me.source_of(&id) else { continue };
                let Ok(detail) = source.server.metadata(&raw).await else { continue };
                let show = detail.item.show_key.clone().filter(|_| detail.item.kind == "episode");
                me.replace(source.stamp(detail.item));
                let Some(show) = show else { continue };
                if let Ok(detail) = source.server.metadata(&show).await {
                    me.replace(source.stamp(detail.item));
                }
            }
        })
    }

    /// Un titre vient d'être supprimé : les listes en mémoire, qui le montrent encore, seront relues.
    pub fn forget_lists(&self) {
        self.shared.shelves.lock().unwrap().clear();
    }

    /// Les marques de tous les serveurs qui répondent, sous le nom de chacun. Une seule a changé : les listes en mémoire
    /// seront relues. Un serveur absent, puis revenu, n'est pas un changement.
    pub async fn library_marks(&self) -> Result<HashMap<String, String>> {
        let ranks = (0..self.sources.len()).filter(|&r| self.available(r)).map(|r| (r, ())).collect();
        let got = self.ask(ranks, OTHERS, |s, ()| async move { s.server.library_marks().await }).await?;
        let marks: HashMap<String, String> =
            got.into_iter().flat_map(|(rank, m)| m.into_iter().map(move |(key, mark)| (format!("{}|{key}", self.sources[rank].tag), mark))).collect();
        let mut known = self.shared.marks.lock().unwrap();
        let changed = marks.iter().any(|(key, mark)| known.get(key).is_some_and(|k| k != mark));
        known.extend(marks.clone());
        drop(known);
        if changed {
            self.forget_lists();
        }
        Ok(marks)
    }

    // ---------- Bibliothèques ----------

    pub async fn sections(&self) -> Result<Vec<Section>> {
        let known = self.known_sections().await?;
        let has = |kind: &str| known.iter().any(|(_, l)| l.iter().any(|s| s.kind == kind));
        let one = |key: &str, title: &str, kind: &str| Section { key: key.into(), title: tr(title), kind: kind.into() };
        let all = [one(MOVIES, "unified.movies", "movie"), one(SHOWS, "unified.shows", "show"), one(MUSIC, "unified.music", "artist")];
        // Les listes communes sont préparées tout de suite : ouvrir une bibliothèque n'attend plus les serveurs.
        let me = self.clone();
        tokio::spawn(async move {
            let _ = tokio::join!(me.merged(Kind::Movie, FIRST), me.merged(Kind::Show, FIRST));
        });
        Ok(all.into_iter().filter(|s| has(&s.kind)).collect())
    }

    fn kind_of(key: &str, code: Option<u32>) -> Result<Kind> {
        Ok(match (key, code) {
            (MOVIES, _) => Kind::Movie,
            (SHOWS, _) => Kind::Show,
            (MUSIC, None | Some(8)) => Kind::Artist,
            (MUSIC, Some(9)) => Kind::Album,
            _ => bail!(tr("unified.serverGone")),
        })
    }

    pub async fn section_items(&self, key: &str, start: u32, size: u32, kind: Option<u32>, genre: Option<&str>, sort: Option<&str>, filters: &[(String, String)]) -> Result<Page> {
        // Les titres de musique se comptent par dizaines de milliers : ils ne sont jamais lus en entier.
        if key == MUSIC && kind == Some(10) {
            if let Some((_, letter)) = filters.iter().find(|(name, _)| name == "letter") {
                return self.tracks_by_letter(letter, start, size).await;
            }
            return self.first_ones(key, start, size, kind, sort).await;
        }
        let what = Self::kind_of(key, kind)?;
        // Une rangée (« Ajoutés récemment ») n'attend pas la lecture des bibliothèques entières.
        let row = start == 0 && size <= 60 && genre.is_none() && filters.is_empty() && sort.is_some_and(|s| !s.starts_with("titleSort"));
        if row && !self.complete(what).await {
            return self.first_ones(key, start, size, kind, sort).await;
        }
        self.page(what, start, size, genre, sort, filters).await
    }

    /// Les premiers titres d'un ordre de tri, pris en tête de la liste de chaque serveur.
    async fn first_ones(&self, key: &str, start: u32, size: u32, kind: Option<u32>, sort: Option<&str>) -> Result<Page> {
        let end = start + size;
        let lists = self
            .ask_libraries(key, |s, section| async move {
                let mut page = s.server.section_items(&section, 0, end, kind, None, sort, &[]).await?;
                page.items = s.stamp_all(page.items);
                Ok(page)
            })
            .await?;
        // Bibliothèque « mixte » : la page des séries n'en montre pas les films.
        let wanted = if key == MUSIC && kind == Some(10) { "track" } else { Self::kind_of(key, kind)?.name() };
        Ok(self.mingle(lists, start, size, wanted, sort))
    }

    /// Les débuts de liste de chaque serveur en une seule, dont on garde `size` titres à partir de `start`.
    fn mingle(&self, lists: Vec<(usize, Vec<Page>)>, start: u32, size: u32, wanted: &str, sort: Option<&str>) -> Page {
        let mut total = 0;
        let mut all: Vec<(usize, Item)> = Vec::new();
        for (rank, pages) in lists {
            for page in pages {
                total += page.total;
                all.extend(page.items.into_iter().map(|i| (rank, i)));
            }
        }
        all.retain(|(_, i)| i.kind == wanted);
        let rows = merge::order(&all.iter().map(|(_, i)| i).collect::<Vec<_>>(), sort);
        let mut slots: Vec<Option<(usize, Item)>> = all.into_iter().map(Some).collect();
        let list = rows.into_iter().filter_map(|n| slots[n].take()).collect();
        let items = self.unite_list(list).into_iter().skip(start as usize).take(size as usize).collect();
        Page { items, total }
    }

    /// Les morceaux d'une lettre : chaque serveur n'est lu qu'à la place de cette lettre, `start` compte depuis elle.
    async fn tracks_by_letter(&self, letter: &str, start: u32, size: u32) -> Result<Page> {
        let end = start + size;
        let me = self;
        let lists = self
            .ask_libraries(MUSIC, |s, section| async move {
                let runs = me.track_letters(&s, &section, false).await?;
                let (mut at, mut total) = (0, 0);
                let mut items = Vec::new();
                for run in runs.iter() {
                    if merge::letter(&run.letter) == letter {
                        let wanted = run.size.min(end.saturating_sub(total));
                        if wanted > 0 {
                            let page = s.server.section_items(&section, at, wanted, Some(10), None, None, &[]).await?;
                            items.extend(s.stamp_all(page.items));
                        }
                        total += run.size;
                    }
                    at += run.size;
                }
                Ok(Page { items, total })
            })
            .await?;
        Ok(self.mingle(lists, start, size, "track", None))
    }

    /// Les morceaux d'une bibliothèque par initiale, gardés pour les pages suivantes ; `again` les redemande.
    async fn track_letters(&self, source: &Source, section: &str, again: bool) -> Result<Arc<Vec<LetterCount>>> {
        let place = (source.key.clone(), section.to_owned());
        let known = self.shared.track_letters.lock().unwrap().get(&place).cloned();
        if let Some(known) = known.filter(|_| !again) {
            return Ok(known);
        }
        let runs = Arc::new(source.server.first_characters(section, Some(10), None, &[]).await?);
        self.shared.track_letters.lock().unwrap().insert(place, runs.clone());
        Ok(runs)
    }

    pub async fn first_characters(&self, key: &str, kind: Option<u32>, genre: Option<&str>, filters: &[(String, String)]) -> Result<Vec<LetterCount>> {
        if key == MUSIC && kind == Some(10) {
            // Jamais lus en entier : le décompte de chaque serveur, réuni lettre par lettre (voir `tracks_by_letter`).
            let me = self;
            let lists = self.ask_libraries(key, |s, section| async move { me.track_letters(&s, &section, true).await }).await?;
            let mut counts = std::collections::BTreeMap::new();
            for run in lists.iter().flat_map(|(_, l)| l).flat_map(|l| l.iter()) {
                *counts.entry(merge::letter(&run.letter)).or_insert(0) += run.size;
            }
            return Ok(counts.into_iter().map(|(letter, size)| LetterCount { letter, size }).collect());
        }
        let view = self.view(Self::kind_of(key, kind)?, genre, None, filters, false).await?;
        let names: Vec<String> = view.rows.iter().map(|&n| merge::sort_key(&view.merged.titles[n])).collect();
        Ok(crate::jellyfin::letter_runs(names.iter().map(String::as_str)))
    }

    pub async fn section_filters(&self, _key: &str, kind: &str) -> Result<SectionFilters> {
        let field = |id: &str, boolean| FilterField { id: id.into(), title: id.into(), boolean };
        let sort = |key: &str, desc| SortField { key: key.into(), title: key.into(), desc };
        let mut filters = vec![field("unwatched", true), field("inProgress", true), field("genre", false), field("year", false), field("decade", false), field("contentRating", false)];
        let mut sorts = vec![
            sort("titleSort", false),
            sort("year", true),
            sort("originallyAvailableAt", true),
            sort("audienceRating", true),
            sort("contentRating", false),
            sort("viewCount", true),
            sort("addedAt", true),
            sort("lastViewedAt", true),
            sort("random", false),
        ];
        if kind == "movie" {
            filters.push(field("resolution", false));
            sorts.insert(5, sort("duration", true));
        }
        filters.push(field("server", false));
        Ok(SectionFilters { filters, sorts, fields: Vec::new(), operators: Vec::new() })
    }

    pub async fn filter_values(&self, key: &str, kind: &str, filter: &str) -> Result<Vec<FilterValue>> {
        if filter == "genre" {
            let lists = self.ask_libraries(key, |s, section| async move { s.server.filter_values(&section, kind, "genre").await }).await?;
            let mut known = HashSet::new();
            let mut values: Vec<FilterValue> = Vec::new();
            for v in lists.into_iter().flat_map(|(_, l)| l).flatten() {
                let id = genre_id(&v.title);
                if known.insert(id.clone()) {
                    values.push(FilterValue { id, title: v.title });
                }
            }
            values.sort_by_cached_key(|v| crate::book_art::simplify(&v.title));
            return Ok(values);
        }
        let merged = self.merged(Self::kind_of(key, None)?, Duration::from_secs(25)).await?;
        let copies = || merged.groups.iter().flatten();
        let same = |list: Vec<String>| list.into_iter().map(|v| FilterValue { id: v.clone(), title: v }).collect();
        let sorted = |values: HashSet<String>| {
            let mut v: Vec<String> = values.into_iter().collect();
            v.sort();
            v
        };
        let mut years: Vec<i32> = merged.titles.iter().filter_map(|i| i.year).collect::<HashSet<_>>().into_iter().collect();
        years.sort_unstable_by(|a, b| b.cmp(a));
        Ok(match filter {
            "server" => {
                let here: HashSet<usize> = copies().map(|c| c.rank).collect();
                self.sources.iter().enumerate().filter(|(r, _)| here.contains(r)).map(|(_, s)| FilterValue { id: s.tag.clone(), title: s.name.clone() }).collect()
            }
            "year" => same(years.iter().map(i32::to_string).collect()),
            "decade" => {
                let mut decades: Vec<i32> = years.iter().map(|y| y / 10 * 10).collect();
                decades.dedup();
                decades.into_iter().map(|d| FilterValue { id: d.to_string(), title: format!("{d}s") }).collect()
            }
            "contentRating" => same(sorted(merged.titles.iter().filter_map(|i| i.content_rating.clone()).collect())),
            "resolution" => sorted(copies().filter_map(|c| c.item.resolution.as_deref()).map(str::to_lowercase).collect())
                .into_iter()
                .map(|r| {
                    let title = if r.parse::<u32>().is_ok() { format!("{r}p") } else { r.to_uppercase() };
                    FilterValue { id: r, title }
                })
                .collect(),
            _ => Vec::new(),
        })
    }

    /// Les titres d'un genre, sur tous les serveurs (`genre` : voir `merge::genre_id`). Les listes des serveurs ne
    /// donnent pas tous les genres d'un titre : il faut les leur demander.
    async fn genre_keys(&self, kind: Kind, genre: &str) -> Result<Arc<HashSet<String>>> {
        let name = (kind, genre.to_owned());
        if let Some((_, keys)) = self.shared.genres.lock().unwrap().get(&name).filter(|(at, _)| at.elapsed() < KEEP) {
            return Ok(keys.clone());
        }
        // Les albums sont dans la bibliothèque de musique, celle des artistes.
        let library = &if kind == Kind::Album { MUSIC.to_owned() } else { format!("u:{}", kind.name()) };
        let code = kind.code().filter(|_| kind == Kind::Album);
        let lists = self
            .ask_libraries(library, |s, section| async move {
                let values = s.server.filter_values(&section, kind.name(), "genre").await?;
                let mut keys = Vec::new();
                for v in values.into_iter().filter(|v| genre_id(&v.title) == genre) {
                    let filter = [("genre".to_owned(), v.id)];
                    let mut start = 0;
                    loop {
                        let page = s.server.section_items(&section, start, 1000, code, None, None, &filter).await?;
                        let n = page.items.len() as u32;
                        keys.extend(page.items.iter().map(|i| s.mark(&i.rating_key)));
                        start += n;
                        if n < 1000 || start >= page.total {
                            break;
                        }
                    }
                }
                Ok(keys)
            })
            .await?;
        let keys: Arc<HashSet<String>> = Arc::new(lists.into_iter().flat_map(|(_, l)| l).flatten().collect());
        self.shared.genres.lock().unwrap().insert(name, (Instant::now(), keys.clone()));
        Ok(keys)
    }

    pub async fn genres(&self, key: &str, kind: Option<u32>) -> Result<Vec<Genre>> {
        let lists = self.ask_libraries(key, |s, section| async move { s.server.genres(&section, kind).await }).await?;
        let mut out: Vec<Genre> = Vec::new();
        let mut shared = HashSet::new();
        for g in lists.into_iter().flat_map(|(_, l)| l).flatten() {
            let id = genre_id(&g.title);
            match out.iter_mut().find(|x| x.id == id) {
                Some(known) => {
                    known.count += g.count;
                    shared.insert(id);
                    let room = 4usize.saturating_sub(known.posters.len());
                    known.posters.extend(g.posters.into_iter().take(room));
                    known.backdrop = known.backdrop.take().or(g.backdrop);
                }
                None => out.push(Genre { id, ..g }),
            }
        }
        if kind == Some(9) {
            crate::plex::order_styles(&mut out);
        } else {
            out.sort_by_cached_key(|g| crate::book_art::simplify(&g.title));
        }
        // Des titres sont sur les deux serveurs : le total n'est pas la somme, qui n'a servi qu'à les ranger. Sans nombre
        // plutôt que faux.
        for g in out.iter_mut().filter(|g| shared.contains(&g.id)) {
            g.count = 0;
        }
        Ok(out)
    }

    // ---------- Accueil et rangées ----------

    pub async fn on_deck(&self) -> Result<Vec<Item>> {
        let lists = self.ask_all(|s| async move { Ok(s.stamp_all(s.server.on_deck().await?)) }).await?;
        let (items, hidden) = merge::one_per_series(weave(lists, |i| i.last_played));
        *self.shared.deck.lock().unwrap() = hidden;
        Ok(items)
    }

    pub async fn recently_added(&self) -> Result<Vec<Item>> {
        let lists = self.ask_all(|s| async move { Ok(s.stamp_all(s.server.recently_added().await?)) }).await?;
        let mut items = self.unite_list(undated(weave(lists, |i| i.link.added_at)));
        items.truncate(40);
        Ok(items)
    }

    /// Rangées d'une bibliothèque commune : celles du serveur préféré, complétées par les mêmes rangées des autres.
    pub async fn section_hubs(&self, key: &str) -> Result<Vec<Hub>> {
        let lists = self
            .ask_libraries(key, |s, section| async move {
                let mut hubs = s.server.section_hubs(&section).await?;
                for h in &mut hubs {
                    h.items = s.stamp_all(std::mem::take(&mut h.items));
                }
                Ok(hubs)
            })
            .await?;
        /// Nature de la rangée, la rangée elle-même, et les titres qu'en donne chaque serveur (avec son rang).
        type Row = (String, Hub, Vec<(usize, Vec<Item>)>);
        let mut rows: Vec<Row> = Vec::new();
        for (n, (rank, hubs)) in lists.into_iter().enumerate() {
            for mut hub in hubs.into_iter().flatten() {
                let (id, shared) = hub_id(&hub);
                let items = std::mem::take(&mut hub.items);
                match rows.iter_mut().find(|(known, ..)| *known == id) {
                    Some((.., lists)) => lists.push((rank, items)),
                    // Une rangée propre à un serveur (« Films avec… ») : seulement celles du préféré, sinon la page en
                    // compterait des dizaines.
                    None if n == 0 || shared => rows.push((id, hub, vec![(rank, items)])),
                    None => {}
                }
            }
        }
        let fill = |(id, mut hub, lists): Row| {
            let list = weave(lists, |i: &Item| match id.as_str() {
                "inprogress" | "nextup" | "played" => i.last_played,
                "added" => i.link.added_at,
                "toprated" => i.rating.map(|r| (r * 100.0) as u64),
                _ => None,
            });
            hub.items = match id.as_str() {
                // La copie en cours de lecture reste celle où elle a commencé.
                "inprogress" | "nextup" => merge::one_per_series(list).0,
                "playlists" => self.playlist_rows(undated(list)),
                _ => self.unite_list(undated(list)),
            };
            if id != "playlists" {
                hub.items.truncate(40);
            }
            hub
        };
        Ok(rows.into_iter().map(fill).collect())
    }

    /// Des playlists, chacune une fois, avec le nom de son serveur à la suite du sous-titre (« 12 titres · Salon »).
    fn playlist_rows(&self, list: Vec<(usize, Item)>) -> Vec<Item> {
        let mut shown = HashSet::new();
        list.into_iter()
            .filter(|(_, i)| shown.insert(i.rating_key.clone()))
            .map(|(rank, mut i)| {
                let name = &self.sources[rank].name;
                i.subtitle = Some(i.subtitle.map_or_else(|| name.clone(), |s| format!("{s} · {name}")));
                i
            })
            .collect()
    }

    pub async fn playlists(&self, section: &str) -> Result<Vec<Item>> {
        let lists = self.ask_libraries(section, |s, key| async move { Ok(s.stamp_all(s.server.playlists(&key).await?)) }).await?;
        Ok(self.playlist_rows(lists.into_iter().flat_map(|(rank, l)| l.into_iter().flatten().map(move |i| (rank, i))).collect()))
    }

    /// Playlists de chaque serveur où figure un artiste ou un morceau cherché.
    pub async fn playlists_with(&self, section: &str, query: &str) -> Result<Vec<Item>> {
        let lists = self.ask_libraries(section, |s, key| async move { Ok(s.stamp_all(s.server.playlists_with(&key, query).await?)) }).await?;
        Ok(self.playlist_rows(lists.into_iter().flat_map(|(rank, l)| l.into_iter().flatten().map(move |i| (rank, i))).collect()))
    }

    /// Playlists de tous les serveurs où figure cet artiste : son nom est le seul repère commun.
    pub async fn artist_playlists(&self, name: &str) -> Result<Vec<Item>> {
        let lists = self.ask_all(|s| async move { Ok(s.stamp_all(s.server.artist_playlists(name).await?)) }).await?;
        Ok(self.playlist_rows(flat(lists)))
    }

    pub async fn collections(&self, key: &str) -> Result<Vec<Item>> {
        let lists = self.ask_libraries(key, |s, section| async move { Ok(s.stamp_all(s.server.collections(&section).await?)) }).await?;
        let mut grouper = Grouper::default();
        for (rank, libraries) in lists {
            for (n, items) in libraries.into_iter().enumerate() {
                for i in items {
                    grouper.add(&format!("{rank}/{n}"), rank, Arc::new(i));
                }
            }
        }
        let mut out = Vec::new();
        for copies in grouper.groups {
            let mut item = (*copies[0].item).clone();
            if copies.len() > 1 {
                // Le nombre de titres n'est que celui d'un serveur.
                item.subtitle = None;
                self.link(copies);
            }
            out.push(item);
        }
        out.sort_by_cached_key(merge::sort_key);
        Ok(out)
    }

    pub async fn collection_items(&self, id: &str) -> Result<Vec<Item>> {
        let lists = self.ask_copies(&self.full(id)?, |s, raw| async move { Ok(s.stamp_all(s.server.collection_items(&raw).await?)) }).await?;
        Ok(self.unite_list(flat(lists)))
    }

    /// La même demande à toutes les copies connues d'un titre, la sienne en premier.
    async fn ask_copies<T, F>(&self, id: &str, f: impl Fn(Source, String) -> F) -> Result<Vec<(usize, T)>>
    where
        F: Future<Output = Result<T>>,
    {
        let mut jobs = vec![self.locate(id)?];
        for c in self.known_copies(id).iter().filter(|c| c.item.rating_key != id) {
            jobs.push(self.locate(&c.item.rating_key)?);
        }
        self.ask(jobs, OTHERS_PAGE, f).await
    }

    pub async fn search(&self, query: &str) -> Result<Vec<Item>> {
        let lists = self.ask_all(|s| async move { Ok(s.stamp_all(s.server.search(query).await?)) }).await?;
        // Les résultats de chacun à tour de rôle : le meilleur de chaque serveur reste en tête.
        Ok(self.unite_list(undated(weave(lists, |_| None))))
    }

    /// Recherche dans une bibliothèque commune : celles de cette nature sur chaque serveur.
    pub async fn search_section(&self, key: &str, kind: &str, query: &str) -> Result<Vec<Item>> {
        let lists = self.ask_libraries(key, |s, section| async move { Ok(s.stamp_all(s.server.search_section(&section, kind, query).await?)) }).await?;
        // Bibliothèque « mixte » d'un serveur : la recherche dans les séries n'en montre pas les films.
        let wanted = crate::plex::section_kinds(kind);
        let lists = lists
            .into_iter()
            .map(|(rank, l)| (rank, l.into_iter().flatten().filter(|i| wanted.iter().any(|(k, _)| *k == i.kind)).collect()))
            .collect();
        Ok(self.unite_list(undated(weave(lists, |_| None))))
    }

    /// Films et séries d'une personne : `id` porte aussi son nom, seul repère commun aux autres serveurs.
    pub async fn person_items(&self, id: &str) -> Result<Vec<Item>> {
        let (own, raw) = self.locate(id)?;
        let (raw, name) = raw.split_once('~').unwrap_or((&raw, ""));
        let name = urlencoding::decode(name).map(|n| n.into_owned()).unwrap_or_default();
        let jobs: Vec<(usize, bool)> = (0..self.sources.len()).map(|r| (r, r == own)).filter(|(_, mine)| *mine || !name.is_empty()).collect();
        let name = name.as_str();
        let lists = self
            .ask(jobs, OTHERS, |s, mine| async move {
                let items = match &s.server {
                    server if mine => server.person_items(raw).await?,
                    MediaServer::Plex(p) => p.person_named(name).await?,
                    MediaServer::Jellyfin(j) => j.person_named(name).await?,
                    MediaServer::Unified(_) => Vec::new(),
                };
                Ok(s.stamp_all(items))
            })
            .await?;
        let mut items = self.unite_list(flat(lists));
        items.sort_by_key(|i| std::cmp::Reverse(i.year));
        Ok(items)
    }

    pub async fn related(&self, id: &str) -> Result<Vec<Item>> {
        let (rank, raw) = self.locate(id)?;
        let source = &self.sources[rank];
        let items = source.stamp_all(source.server.related(&raw).await?);
        Ok(self.unite_list(items.into_iter().map(|i| (rank, i)).collect()))
    }
}

impl Unified {
    /// Titres populaires et artistes proches d'un artiste, demandés à tous les serveurs qui l'ont.
    pub async fn artist_extras(&self, id: &str) -> Result<crate::plex::ArtistExtras> {
        let id = self.full(id)?;
        // Comme pour ses albums : le temps de savoir quels serveurs l'ont aussi.
        self.title_copies(Kind::Artist, &id, Duration::from_secs(5)).await;
        let lists = self
            .ask_copies(&id, |s, raw| async move {
                let mut e = s.server.artist_extras(&raw).await?;
                for list in [&mut e.popular, &mut e.similar, &mut e.nearby] {
                    *list = s.stamp_all(std::mem::take(list));
                }
                Ok(e)
            })
            .await?;
        // Un serveur qui connaît la popularité des titres passe avant les autres, dont l'ordre n'en dit rien.
        let ranked = lists.iter().any(|(_, e)| e.ranked);
        let (mut popular, mut similar, mut nearby) = (Vec::new(), Vec::new(), Vec::new());
        for (rank, e) in lists {
            if e.ranked == ranked {
                popular.push((rank, e.popular));
            }
            similar.extend(e.similar.into_iter().map(|i| (rank, i)));
            nearby.extend(e.nearby.into_iter().map(|i| (rank, i)));
        }
        let mut popular = titles::no_repeat(popular, |t| (None, &t.title));
        popular.truncate(crate::plex::POPULAR);
        let similar = self.unite_list(similar);
        let mut nearby = self.unite_list(nearby);
        nearby.retain(|a| !similar.iter().any(|s| s.rating_key == a.rating_key));
        Ok(crate::plex::ArtistExtras { popular, ranked, similar, nearby })
    }
}

/// Retient les copies d'un même titre, retrouvées ensuite par l'identifiant de n'importe laquelle.
fn remember(links: &Mutex<Links>, copies: Vec<Twin>) {
    let group = Arc::new(copies);
    let mut links = links.lock().unwrap();
    if links.len() > 20_000 {
        links.clear();
    }
    for c in group.iter() {
        links.insert(c.item.rating_key.clone(), group.clone());
    }
}

fn flat<T>(lists: Vec<(usize, Vec<T>)>) -> Vec<(usize, T)> {
    lists.into_iter().flat_map(|(rank, l)| l.into_iter().map(move |i| (rank, i))).collect()
}

fn undated(list: Vec<(usize, u64, Item)>) -> Vec<(usize, Item)> {
    list.into_iter().map(|(rank, _, i)| (rank, i)).collect()
}

/// Nom commun d'une rangée, et s'il vaut pour tous les serveurs (« Ajoutés récemment » de Plex et de Jellyfin).
fn hub_id(hub: &Hub) -> (String, bool) {
    let id = hub.identifier.to_lowercase();
    // Plex finit ses noms par le numéro de la bibliothèque (« movie.inprogress.1 »).
    let id = id.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches('.');
    let known = [
        ("inprogress", "inprogress"),
        ("nextup", "nextup"),
        ("recentlyadded", "added"),
        ("recent.added", "added"),
        ("jellyfin.recent", "added"),
        ("recentlyviewed", "played"),
        ("recent.played", "played"),
        ("jellyfin.played", "played"),
        ("toprated", "toprated"),
        ("rediscover", "rediscover"),
        ("plexr.playlists", "playlists"),
    ];
    match known.iter().find(|(part, _)| id.contains(part)) {
        Some((_, name)) => ((*name).to_owned(), true),
        None => (format!("{id}|{}", crate::book_art::simplify(&hub.title)), false),
    }
}

/// Une copie d'un titre, pour choisir sur quel serveur le lire.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TitleSource {
    pub server_id: String,
    pub name: String,
    pub brand: &'static str,
    pub rating_key: String,
    pub resolution: Option<String>,
    /// Série ou saison : son nombre d'épisodes sur ce serveur.
    pub episodes: Option<u32>,
    pub available: bool,
}

#[cfg(test)]
mod tests;
