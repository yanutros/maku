//! Mode unifié : la liste commune des films, des séries, des artistes et des albums. Chaque bibliothèque de chaque
//! serveur est lue en entier une fois, gardée en mémoire, et relue en arrière-plan quand elle vieillit : c'est ce qui
//! permet de reconnaître les doublons, de trier et de compter sur tous les serveurs à la fois.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::Ordering::Relaxed;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::Result;

use super::merge::{self, Grouper, Twin};
use super::{no_reply, Source, Unified};
use crate::media::MediaServer;
use crate::plex::{Item, Page};

#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Kind {
    Movie,
    Show,
    Artist,
    Album,
}

impl Kind {
    pub const ALL: [Kind; 4] = [Kind::Movie, Kind::Show, Kind::Artist, Kind::Album];

    /// Genre des titres de cette liste (`Item::kind`).
    pub fn name(self) -> &'static str {
        match self {
            Kind::Movie => "movie",
            Kind::Show => "show",
            Kind::Artist => "artist",
            Kind::Album => "album",
        }
    }

    /// Type demandé au serveur : une bibliothèque vidéo se lit telle quelle, une de musique par artistes ou par albums.
    pub(super) fn code(self) -> Option<u32> {
        match self {
            Kind::Movie | Kind::Show => None,
            Kind::Artist => Some(8),
            Kind::Album => Some(9),
        }
    }
}

/// Une bibliothèque d'un serveur, et ce qu'on y lit.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub struct Shelf {
    pub tag: String,
    pub section: String,
    pub code: Option<u32>,
}

struct Loaded {
    items: Vec<Arc<Item>>,
    at: Instant,
    /// Adresse et jeton avec lesquels elle a été lue : les images portent les deux.
    base: String,
    token: String,
}

#[derive(Default)]
pub struct Shelves {
    loaded: HashMap<Shelf, Loaded>,
    loading: HashSet<Shelf>,
    failed: HashMap<Shelf, Instant>,
    /// Change à chaque bibliothèque lue ou titre modifié : la liste commune est alors refaite.
    version: u64,
}

impl Shelves {
    /// Tout oublier. Une lecture en cours se termine sans effet (voir `load_missing`) ; `version` ne recule pas.
    pub fn clear(&mut self) {
        self.loaded.clear();
        self.failed.clear();
        self.version += 1;
    }
}

/// Une bibliothèque lue depuis plus longtemps est relue, sans faire attendre.
const FRESH: Duration = Duration::from_secs(600);
/// Après un échec, elle n'est pas redemandée tout de suite.
const RETRY: Duration = Duration::from_secs(30);
/// Attente des autres serveurs une fois que l'un a répondu : leurs titres s'ajouteront ensuite.
const OTHERS: Duration = Duration::from_secs(4);
/// Titres demandés à la fois.
const PAGE: u32 = 1000;

/// La liste commune d'un genre de titres.
pub struct Merged {
    /// Les titres, chacun une fois : la copie du serveur préféré, avec l'état de lecture de toutes.
    pub titles: Vec<Arc<Item>>,
    pub groups: Vec<Vec<Twin>>,
    by_key: HashMap<String, usize>,
}

impl Merged {
    pub fn find(&self, id: &str) -> Option<usize> {
        self.by_key.get(id).copied()
    }
}

/// Une liste triée et filtrée, gardée tant qu'on la fait défiler.
pub struct View {
    pub merged: Arc<Merged>,
    pub rows: Vec<usize>,
}

impl Unified {
    /// Les bibliothèques où se trouvent les titres de ce genre, avec le rang de leur serveur.
    async fn shelves(&self, kind: Kind) -> Result<Vec<(usize, Shelf)>> {
        let sections = self.known_sections().await?;
        let mut out = Vec::new();
        for (rank, list) in sections {
            let source = &self.sources[rank];
            for s in list {
                let here = match kind {
                    // Bibliothèque « mixte » de Jellyfin et d'Emby, annoncée comme une bibliothèque de séries.
                    Kind::Movie => s.kind == "movie" || (s.kind == "show" && matches!(source.server, MediaServer::Jellyfin(_))),
                    Kind::Show => s.kind == "show",
                    Kind::Artist | Kind::Album => s.kind == "artist",
                };
                if here {
                    out.push((rank, Shelf { tag: source.tag.clone(), section: s.key, code: kind.code() }));
                }
            }
        }
        Ok(out)
    }

    /// Lance la lecture des bibliothèques qui manquent ou qui ont vieilli.
    fn load_missing(&self, shelves: &[(usize, Shelf)]) {
        for (rank, shelf) in shelves {
            let source = &self.sources[*rank];
            if !self.available(*rank) {
                continue;
            }
            {
                let mut s = self.shared.shelves.lock().unwrap();
                let fresh = s.loaded.get(shelf).is_some_and(|l| l.at.elapsed() < FRESH && l.token == source.token());
                let failed = s.failed.get(shelf).is_some_and(|at| at.elapsed() < RETRY);
                if fresh || failed || !s.loading.insert(shelf.clone()) {
                    continue;
                }
            }
            let (me, source, shelf) = (self.clone(), source.clone(), shelf.clone());
            tokio::spawn(async move {
                let got = read_shelf(&source, &shelf).await;
                if let Err(e) = &got {
                    me.note_failure(&source, e);
                }
                let done = {
                    let mut s = me.shared.shelves.lock().unwrap();
                    s.loading.remove(&shelf);
                    match got {
                        Ok(items) => {
                            s.failed.remove(&shelf);
                            let (base, token) = (source.base().to_owned(), source.token().to_owned());
                            s.loaded.insert(shelf, Loaded { items, at: Instant::now(), base, token });
                            s.version += 1;
                        }
                        Err(_) => {
                            s.failed.insert(shelf, Instant::now());
                        }
                    }
                    s.loading.is_empty()
                };
                me.shared.arrived.send_modify(|n| *n += 1);
                // Une liste a été montrée sans ce serveur : la page la relit.
                if done && me.shared.incomplete.swap(false, Relaxed) {
                    me.shared.notify();
                }
            });
        }
    }

    /// La liste commune, après avoir attendu les serveurs au plus `patience`. Elle se contente de ceux qui ont
    /// répondu ; erreur si aucun ne l'a fait.
    pub(super) async fn merged(&self, kind: Kind, patience: Duration) -> Result<Arc<Merged>> {
        self.gather(kind, patience, false).await
    }

    /// `shown` : la liste va à l'écran ; si des serveurs y manquent encore, la page sera prévenue de leur arrivée.
    async fn gather(&self, kind: Kind, patience: Duration, shown: bool) -> Result<Arc<Merged>> {
        let shelves = self.shelves(kind).await?;
        let started = Instant::now();
        let mut arrived = self.shared.arrived.subscribe();
        self.load_missing(&shelves);
        loop {
            let (have, waiting) = {
                let s = self.shared.shelves.lock().unwrap();
                let have = shelves.iter().filter(|(_, x)| s.loaded.contains_key(x)).count();
                (have, shelves.iter().any(|(_, x)| !s.loaded.contains_key(x) && s.loading.contains(x)))
            };
            if !waiting {
                if have == 0 && !shelves.is_empty() {
                    return Err(no_reply());
                }
                break;
            }
            let limit = if have > 0 { patience.min(OTHERS) } else { patience };
            let left = limit.saturating_sub(started.elapsed());
            if left.is_zero() || tokio::time::timeout(left, arrived.changed()).await.is_err() {
                if shown {
                    self.shared.incomplete.store(true, Relaxed);
                    // Arrivés à l'instant même : la page est prévenue ici, plus personne d'autre ne le fera.
                    let all_in = self.shared.shelves.lock().unwrap().loading.is_empty();
                    if all_in && self.shared.incomplete.swap(false, Relaxed) {
                        self.shared.notify();
                    }
                }
                if have == 0 {
                    return Err(no_reply());
                }
                break;
            }
        }
        Ok(self.build(kind, &shelves))
    }

    /// La liste commune déjà faite, sans rien demander ni attendre.
    pub(super) fn peek(&self, kind: Kind) -> Option<Arc<Merged>> {
        self.shared.merged.lock().unwrap().get(&kind).map(|(_, m)| m.clone())
    }

    /// Toutes les bibliothèques de ce genre sont-elles lues (hors serveurs injoignables) ?
    pub(super) async fn complete(&self, kind: Kind) -> bool {
        let Ok(shelves) = self.shelves(kind).await else { return false };
        let s = self.shared.shelves.lock().unwrap();
        let loaded = |x: &Shelf| s.loaded.contains_key(x);
        shelves.iter().any(|(_, x)| loaded(x)) && shelves.iter().all(|(rank, x)| loaded(x) || !self.available(*rank))
    }

    fn build(&self, kind: Kind, shelves: &[(usize, Shelf)]) -> Arc<Merged> {
        // Les copies d'un serveur injoignable passent après les autres : la liste est refaite quand l'un change d'état.
        let up: Vec<bool> = (0..self.sources.len()).map(|r| self.available(r)).collect();
        let (stamp, lists) = {
            let mut s = self.shared.shelves.lock().unwrap();
            for (rank, shelf) in shelves {
                let source = &self.sources[*rank];
                if let Some(l) = s.loaded.get_mut(shelf).filter(|l| l.base != source.base()) {
                    // Le serveur a changé d'adresse (retour à la maison…) : ses images en changent aussi.
                    let base = std::mem::replace(&mut l.base, source.base().into());
                    l.items = l.items.iter().map(|i| Arc::new(rebase(i, &base, source.base()))).collect();
                    s.version += 1;
                }
            }
            let stamp = format!("{}|{up:?}", s.version);
            if let Some((_, m)) = self.shared.merged.lock().unwrap().get(&kind).filter(|(known, _)| *known == stamp) {
                return m.clone();
            }
            let lists: Vec<_> = shelves.iter().filter_map(|(rank, x)| Some((*rank, x.clone(), s.loaded.get(x)?.items.clone()))).collect();
            (stamp, lists)
        };
        let mut grouper = Grouper::default();
        for (rank, shelf, items) in lists {
            let name = format!("{}/{}", shelf.tag, shelf.section);
            for item in items.into_iter().filter(|i| i.kind == kind.name()) {
                grouper.add(&name, rank, item);
            }
        }
        let mut groups = grouper.groups;
        let mut by_key = HashMap::new();
        let mut titles = Vec::with_capacity(groups.len());
        for (n, copies) in groups.iter_mut().enumerate() {
            copies.sort_by_key(|c| (!up[c.rank], c.rank));
            for c in copies.iter() {
                by_key.insert(c.item.rating_key.clone(), n);
            }
            titles.push(unite(copies));
        }
        let merged = Arc::new(Merged { titles, groups, by_key });
        self.shared.merged.lock().unwrap().insert(kind, (stamp, merged.clone()));
        merged
    }

    /// Un titre à jour (vu, position…) prend la place de l'ancien dans les listes en mémoire.
    pub(super) fn replace(&self, item: Item) {
        let item = Arc::new(light(item));
        {
            let mut s = self.shared.shelves.lock().unwrap();
            let tag = super::split(&item.rating_key).map(|(t, _)| t.to_owned()).unwrap_or_default();
            let mut found = false;
            for (_, l) in s.loaded.iter_mut().filter(|(shelf, _)| shelf.tag == tag) {
                if let Some(old) = l.items.iter_mut().find(|i| i.rating_key == item.rating_key) {
                    *old = item.clone();
                    found = true;
                }
            }
            s.version += u64::from(found);
        }
        let mut links = self.shared.links.lock().unwrap();
        let Some(group) = links.get(&item.rating_key).cloned() else { return };
        let fresh = |c: &Twin| if c.item.rating_key == item.rating_key { Twin { rank: c.rank, item: item.clone() } } else { c.clone() };
        let group: Arc<Vec<Twin>> = Arc::new(group.iter().map(fresh).collect());
        for c in group.iter() {
            links.insert(c.item.rating_key.clone(), group.clone());
        }
    }

    /// Une page de la liste commune. Le tri et les filtres sont refaits au début de la liste, puis gardés : elle ne
    /// bouge pas sous les yeux pendant qu'on la fait défiler.
    pub(super) async fn page(&self, kind: Kind, start: u32, size: u32, genre: Option<&str>, sort: Option<&str>, filters: &[(String, String)]) -> Result<Page> {
        let view = self.view(kind, genre, sort, filters, start == 0).await?;
        let rows = view.rows.iter().skip(start as usize).take(size as usize);
        Ok(Page { items: rows.map(|&n| (*view.merged.titles[n]).clone()).collect(), total: view.rows.len() as u32 })
    }

    pub(super) async fn view(&self, kind: Kind, genre: Option<&str>, sort: Option<&str>, filters: &[(String, String)], renew: bool) -> Result<Arc<View>> {
        let name = format!("{kind:?}|{genre:?}|{}|{filters:?}", sort.unwrap_or("titleSort"));
        let known = self.shared.views.lock().unwrap().iter().find(|(n, _)| *n == name).map(|(_, v)| v.clone());
        if let Some(v) = known.filter(|_| !renew) {
            return Ok(v);
        }
        let merged = self.gather(kind, Duration::from_secs(25), true).await?;
        let mut rows: Vec<usize> = merge::order(&merged.titles, sort);
        let genres = genre.into_iter().chain(filters.iter().filter(|(n, _)| n == "genre").map(|(_, v)| v.as_str()));
        for g in genres {
            let keys = self.genre_keys(kind, g).await?;
            rows.retain(|&n| merged.groups[n].iter().any(|c| keys.contains(&c.item.rating_key)));
        }
        for (f, value) in filters {
            rows.retain(|&n| merge::passes(&merged.titles[n], &merged.groups[n], f, value));
        }
        let view = Arc::new(View { merged, rows });
        let mut views = self.shared.views.lock().unwrap();
        views.retain(|(n, _)| *n != name);
        if views.len() >= 6 {
            views.remove(0);
        }
        views.push((name, view.clone()));
        Ok(view)
    }
}

/// La fiche montrée pour un titre : sa meilleure copie (la première), avec l'état de lecture de toutes.
pub fn unite(copies: &[Twin]) -> Arc<Item> {
    let best = &copies[0].item;
    if copies.len() == 1 {
        return best.clone();
    }
    let mut item = (**best).clone();
    merge::carry_state(&mut item, copies);
    Arc::new(item)
}

/// Une fiche sans ce que les grilles ne montrent pas : des milliers sont gardées en mémoire.
fn light(mut i: Item) -> Item {
    i.summary = None;
    i.thumb = None;
    i.genres = Vec::new();
    i
}

fn rebase(item: &Item, old: &str, new: &str) -> Item {
    let mut i = item.clone();
    for url in [&mut i.poster, &mut i.logo, &mut i.backdrop].into_iter().flatten() {
        if let Some(rest) = url.strip_prefix(old) {
            *url = format!("{new}{rest}");
        }
    }
    i
}

/// Lit une bibliothèque entière, par pages.
async fn read_shelf(source: &Source, shelf: &Shelf) -> Result<Vec<Arc<Item>>> {
    let mut out: Vec<Arc<Item>> = Vec::new();
    let mut start = 0;
    loop {
        let page = match &source.server {
            MediaServer::Plex(p) => p.catalog_page(&shelf.section, start, PAGE, shelf.code).await?,
            MediaServer::Jellyfin(j) => j.section_items(&shelf.section, start, PAGE, shelf.code, None, None, &[]).await?,
            MediaServer::Unified(_) => return Ok(out),
        };
        let n = page.items.len() as u32;
        out.extend(page.items.into_iter().map(|i| Arc::new(light(source.stamp(i)))));
        start += n;
        if n < PAGE || start >= page.total {
            return Ok(out);
        }
    }
}
