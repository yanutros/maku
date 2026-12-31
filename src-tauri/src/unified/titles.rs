//! Mode unifié : fiches, saisons et épisodes complétés d'un serveur à l'autre, lecture et état « vu ».

use std::collections::HashSet;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Result};
use futures::future::join_all;

use super::index::Kind;
use super::merge::{carry_state, Twin};
use super::{no_reply, Source, TitleSource, Unified, OTHERS_PAGE};
use crate::i18n::tr;
use crate::plex::{Adjacent, Item, ItemDetail, Marker, MediaInfo, PlayInfo, Previews, QueueTrack, SmartCollection, TrailerSource, WebStream};
use crate::plex_admin::{EditInfo, ImageChoice};

impl Unified {
    // ---------- Copies ----------

    /// Toutes les copies d'un titre, quitte à lire les bibliothèques pour les trouver.
    async fn copies(&self, id: &str) -> Result<Vec<Twin>> {
        let id = self.full(id)?;
        let linked = || self.shared.links.lock().unwrap().get(&id).map(|l| l.to_vec());
        if let Some(l) = linked() {
            return Ok(l);
        }
        let (rank, raw) = self.locate(&id)?;
        let source = &self.sources[rank];
        let item = source.stamp(source.server.metadata(&raw).await?.item);
        let patience = Duration::from_secs(40);
        let found = match (item.kind.as_str(), &item.season_key, &item.show_key) {
            ("movie", ..) => self.title_copies(Kind::Movie, &id, patience).await,
            ("show", ..) => self.title_copies(Kind::Show, &id, patience).await,
            ("artist", ..) => self.title_copies(Kind::Artist, &id, patience).await,
            ("album", ..) => self.title_copies(Kind::Album, &id, patience).await,
            ("episode", Some(parent), _) | ("season", _, Some(parent)) => {
                self.children(parent).await?;
                linked().unwrap_or_default()
            }
            _ => Vec::new(),
        };
        Ok(if found.is_empty() { vec![Twin { rank, item: Arc::new(item) }] } else { found })
    }

    /// Les serveurs où lire ce titre, du préféré au dernier.
    pub async fn title_sources(&self, id: &str) -> Result<Vec<TitleSource>> {
        let mut copies = self.copies(id).await?;
        copies.sort_by_key(|c| c.rank);
        let source = |c: Twin| {
            let s = &self.sources[c.rank];
            TitleSource {
                server_id: s.tag.clone(),
                name: s.name.clone(),
                brand: s.brand,
                rating_key: c.item.rating_key.clone(),
                resolution: c.item.resolution.clone(),
                episodes: c.item.link.leaves.filter(|_| c.item.kind == "show" || c.item.kind == "season"),
                available: self.available(c.rank),
            }
        };
        Ok(copies.into_iter().map(source).collect())
    }

    /// La copie d'un titre sur ce serveur, ou l'erreur qui dit qu'il n'y est pas.
    async fn on_server(&self, id: &str, rank: usize) -> Result<String> {
        let (own, raw) = self.locate(id)?;
        if own == rank {
            return Ok(raw);
        }
        let copies = self.copies(id).await.unwrap_or_default();
        let there = copies.iter().find(|c| c.rank == rank).and_then(|c| self.locate(&c.item.rating_key).ok());
        there.map(|(_, raw)| raw).ok_or_else(|| anyhow!(crate::i18n::tr_with("unified.notOnServer", &[("server", &self.sources[rank].name)])))
    }

    // ---------- Fiches ----------

    pub async fn metadata(&self, id: &str) -> Result<ItemDetail> {
        let id = self.full(id)?;
        let (rank, mut d) = self.attempt(&id, |s, raw, _| async move { s.server.metadata(&raw).await }).await?;
        let source = &self.sources[rank];
        d.item = source.stamp(d.item);
        self.adopt(&mut d.item);
        carry_state(&mut d.item, &self.known_copies(&id));
        for person in &mut d.cast {
            person.id = person.id.take().map(|p| format!("{}~{}", source.mark(&p), urlencoding::encode(&person.name)));
        }
        Ok(d)
    }

    /// Un épisode pris sur un autre serveur que sa série garde la saison et la série où il est montré.
    fn adopt(&self, item: &mut Item) {
        if let Some((season, show)) = self.shared.parents.lock().unwrap().get(&item.rating_key) {
            item.season_key = season.clone().or(item.season_key.take());
            item.show_key = show.clone().or(item.show_key.take());
        }
    }

    /// Saisons d'une série, épisodes d'une saison, albums d'un artiste : ceux de ce serveur, complétés par ce que les
    /// autres ont en plus.
    pub async fn children(&self, id: &str) -> Result<Vec<Item>> {
        let id = self.full(id)?;
        let (own, raw) = self.locate(&id)?;
        let source = &self.sources[own];
        let elsewhere = self.known_copies(&id).iter().any(|c| c.rank != own && self.available(c.rank));
        // Serveur connu pour ne pas répondre : ceux qui ont aussi ce titre suffisent.
        let mine = if elsewhere && !self.available(own) {
            Err(no_reply())
        } else {
            self.patient(own, elsewhere, source.server.children(&raw)).await.map(|l| source.stamp_all(l))
        };
        if let Err(e) = &mine {
            self.note_failure(source, e);
        }
        let first = mine.as_ref().ok().and_then(|l| l.first());
        let patience = Duration::from_secs(5);
        let copies = match first.map(|i| i.kind.as_str()) {
            // Les titres d'un album se lisent sur un seul serveur.
            Some("track") => Vec::new(),
            Some("season") => self.title_copies(Kind::Show, &id, patience).await,
            Some("album") => self.title_copies(Kind::Artist, &id, patience).await,
            Some("episode") if self.known_copies(&id).is_empty() => {
                // Saison ouverte sans être passé par sa série : la série donne les mêmes saisons des autres serveurs.
                if let Some(show) = first.and_then(|i| i.show_key.clone()) {
                    let _ = Box::pin(self.children(&show)).await;
                }
                self.known_copies(&id)
            }
            _ => self.known_copies(&id),
        };
        let others: Vec<(usize, String)> = copies.iter().filter(|c| c.item.rating_key != id && self.available(c.rank)).filter_map(|c| self.locate(&c.item.rating_key).ok()).collect();
        let others = match others.is_empty() {
            true => Vec::new(),
            false => self.ask(others, OTHERS_PAGE, |s, raw| async move { Ok(s.stamp_all(s.server.children(&raw).await?)) }).await.unwrap_or_default(),
        };
        let mut lists = match mine {
            Ok(l) => vec![(own, l)],
            Err(e) if others.is_empty() => return Err(e),
            Err(_) => Vec::new(),
        };
        lists.extend(others);
        Ok(self.gathered(&id, lists))
    }

    /// Les listes de plusieurs serveurs en une seule, montrée sous `id` (une série, une saison ou un artiste).
    fn gathered(&self, id: &str, lists: Vec<(usize, Vec<Item>)>) -> Vec<Item> {
        // Une saison prise ailleurs est montrée dans la série de ce serveur : ses épisodes aussi.
        let placed = self.shared.parents.lock().unwrap().get(id).and_then(|(_, show)| show.clone());
        let show = placed.or_else(|| lists.first()?.1.first()?.show_key.clone());
        let mut out = Vec::new();
        for copies in complete(lists) {
            let mut item = (*copies[0].item).clone();
            carry_state(&mut item, &copies);
            // Single, live… : le serveur préféré ne le sait pas toujours.
            item.release = item.release.or_else(|| copies.iter().find_map(|c| c.item.release));
            let place = match item.kind.as_str() {
                "season" => Some((None, Some(id.to_owned()))),
                "episode" => Some((Some(id.to_owned()), show.clone())),
                _ => None,
            };
            if let Some(place) = place {
                self.shared.parents.lock().unwrap().insert(item.rating_key.clone(), place);
                self.adopt(&mut item);
            }
            if item.kind != "track" && item.kind != "album" {
                self.link(copies);
            }
            out.push(item);
        }
        out
    }

    pub async fn adjacent(&self, id: &str) -> Result<Adjacent> {
        let id = self.full(id)?;
        let (rank, (mut item, own)) = self
            .attempt(&id, |s, raw, _| async move {
                let (d, a) = tokio::join!(s.server.metadata(&raw), s.server.adjacent(&raw));
                Ok((s.stamp(d?.item), a?))
            })
            .await?;
        let source = &self.sources[rank];
        let own = Adjacent { prev: own.prev.map(|k| source.mark(&k)), next: own.next.map(|k| source.mark(&k)) };
        self.adopt(&mut item);
        let shared = item.kind == "episode" && item.show_key.as_ref().is_some_and(|s| self.known_copies(s).len() > 1);
        if !shared {
            // La série n'est que là : la suite est celle du serveur.
            return Ok(own);
        }
        let beside = self.beside(&item).await.unwrap_or_default();
        Ok(Adjacent { prev: beside.prev.or(own.prev), next: beside.next.or(own.next) })
    }

    /// Épisodes voisins dans la série complétée par tous les serveurs.
    async fn beside(&self, item: &Item) -> Result<Adjacent> {
        let seasons = self.children(item.show_key.as_deref().unwrap_or_default()).await?;
        let here = seasons.iter().position(|s| s.index == item.parent_index).ok_or_else(no_reply)?;
        let episodes = self.children(&seasons[here].rating_key).await?;
        let at = episodes.iter().position(|e| e.index == item.index).ok_or_else(no_reply)?;
        let key = |e: &Item| e.rating_key.clone();
        let next = match (episodes.get(at + 1), seasons.get(here + 1)) {
            (Some(e), _) => Some(key(e)),
            (None, Some(s)) => self.children(&s.rating_key).await?.first().map(key),
            (None, None) => None,
        };
        let prev = match (at.checked_sub(1), here.checked_sub(1)) {
            (Some(n), _) => episodes.get(n).map(key),
            (None, Some(s)) => self.children(&seasons[s].rating_key).await?.last().map(key),
            (None, None) => None,
        };
        Ok(Adjacent { prev, next })
    }

    /// La route jusqu'au serveur qui lit ce titre.
    pub async fn playback_link(&self, id: &str) -> Result<crate::net::Link> {
        let (s, raw) = self.source_of(id)?;
        s.server.playback_link(&raw).await
    }

    pub async fn media_info(&self, id: &str) -> Result<MediaInfo> {
        let (s, raw) = self.source_of(id)?;
        s.server.media_info(&raw).await
    }

    /// Chaque serveur reçoit les titres qui sont chez lui ; celui qui ne répond pas laisse les siens sans note.
    pub async fn audio_formats(&self, keys: &[String]) -> Result<std::collections::HashMap<String, crate::plex::AudioFormat>> {
        let mut asked: std::collections::HashMap<usize, Vec<String>> = Default::default();
        for (rank, raw) in keys.iter().filter_map(|k| self.locate(k).ok()) {
            asked.entry(rank).or_default().push(raw);
        }
        let lists = futures::future::join_all(asked.iter().map(|(&rank, raws)| async move { (rank, self.sources[rank].server.audio_formats(raws).await) })).await;
        Ok(lists.into_iter().filter_map(|(rank, l)| Some((rank, l.ok()?))).flat_map(|(rank, l)| l.into_iter().map(move |(raw, f)| (self.sources[rank].mark(&raw), f))).collect())
    }

    pub async fn trailer(&self, id: &str) -> Result<TrailerSource> {
        let (s, raw) = self.source_of(id)?;
        let mut t = s.server.trailer(&raw).await?;
        t.local.iter_mut().for_each(|(key, _)| *key = s.mark(key));
        Ok(t)
    }

    // ---------- Musique, playlists et collections ----------

    pub async fn tracks(&self, id: &str) -> Result<Vec<Item>> {
        let lists = self.ask_artist(&self.full(id)?, |s, raw| async move { Ok(s.stamp_all(s.server.tracks(&raw).await?)) }).await?;
        Ok(no_repeat(lists, |t| (t.album_title.as_deref(), &t.title)))
    }

    pub async fn queue(&self, id: &str) -> Result<Vec<QueueTrack>> {
        let lists = self.ask_artist(&self.full(id)?, |s, raw| async move { Ok(s.stamp_queue(s.server.queue(&raw).await?)) }).await?;
        Ok(no_repeat(lists, |t| (t.album.as_deref(), &t.title)))
    }

    /// Des titres précis, demandés chacun à son serveur ; ceux d'un serveur injoignable manquent.
    pub async fn tracks_of(&self, keys: &[String]) -> Result<Vec<QueueTrack>> {
        let mut asked: std::collections::HashMap<usize, Vec<String>> = Default::default();
        for (rank, raw) in keys.iter().filter_map(|k| self.locate(k).ok()) {
            asked.entry(rank).or_default().push(raw);
        }
        let lists = futures::future::join_all(asked.iter().map(|(&rank, raws)| async move { (rank, self.sources[rank].server.tracks_of(raws).await) })).await;
        Ok(lists.into_iter().filter_map(|(rank, l)| Some(self.sources[rank].stamp_queue(l.ok()?))).flatten().collect())
    }

    /// Titres d'un artiste présent sur plusieurs serveurs : demandés à tous. Album, playlist ou titre : à son serveur.
    async fn ask_artist<T, F>(&self, id: &str, f: impl Fn(Source, String) -> F) -> Result<Vec<(usize, Vec<T>)>>
    where
        F: Future<Output = Result<Vec<T>>>,
    {
        if self.peek(Kind::Artist).is_some_and(|m| m.find(id).is_some()) {
            return self.ask_copies(id, f).await;
        }
        let (rank, list) = self.attempt(id, |s, raw, _| f(s, raw)).await?;
        Ok(vec![(rank, list)])
    }

    pub async fn radio(&self, id: &str) -> Result<Vec<QueueTrack>> {
        let (source, raw) = self.source_of(id)?;
        Ok(source.stamp_queue(source.server.radio(&raw).await?))
    }

    pub async fn playlist_choices(&self) -> Result<Vec<Item>> {
        let lists = self.ask_all(|s| async move { Ok(s.stamp_all(s.server.playlist_choices().await?)) }).await?;
        Ok(self.playlist_rows(super::flat(lists)))
    }

    /// Une playlist ne contient que des titres de son serveur : c'est la copie qui s'y trouve qui est ajoutée.
    pub async fn add_to_playlist(&self, id: &str, playlist: &str) -> Result<()> {
        let (rank, playlist) = self.locate(playlist)?;
        let raw = self.on_server(id, rank).await?;
        self.sources[rank].server.add_to_playlist(&raw, &playlist).await
    }

    pub async fn remove_from_playlist(&self, playlist: &str, entry: &str) -> Result<()> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.remove_from_playlist(&raw, entry).await
    }

    pub async fn move_in_playlist(&self, playlist: &str, entry: &str, after: Option<&str>, index: usize) -> Result<()> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.move_in_playlist(&raw, entry, after, index).await
    }

    pub async fn create_playlist(&self, id: &str, title: &str) -> Result<()> {
        let (s, raw) = self.source_of(id)?;
        s.server.create_playlist(&raw, title).await
    }

    pub async fn playlist_info(&self, playlist: &str) -> Result<EditInfo> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.playlist_info(&raw).await
    }

    pub async fn edit_playlist(&self, playlist: &str, title: Option<&str>, summary: Option<&str>) -> Result<()> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.edit_playlist(&raw, title, summary).await
    }

    pub async fn playlist_covers(&self, playlist: &str) -> Result<Vec<ImageChoice>> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.playlist_covers(&raw).await
    }

    pub async fn set_playlist_cover(&self, playlist: &str, url: &str) -> Result<()> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.set_playlist_cover(&raw, url).await
    }

    pub async fn upload_playlist_cover(&self, playlist: &str, bytes: &[u8]) -> Result<()> {
        let (s, raw) = self.source_of(playlist)?;
        s.server.upload_playlist_cover(&raw, bytes).await
    }

    pub async fn collection_choices(&self, id: &str) -> Result<Vec<Item>> {
        let (s, raw) = self.source_of(id)?;
        Ok(s.stamp_all(s.server.collection_choices(&raw).await?))
    }

    pub async fn add_to_collection(&self, id: &str, collection: &str) -> Result<()> {
        let (rank, collection) = self.locate(collection)?;
        let raw = self.on_server(id, rank).await?;
        self.sources[rank].server.add_to_collection(&raw, &collection).await
    }

    pub async fn create_collection(&self, id: &str, title: &str) -> Result<()> {
        let (s, raw) = self.source_of(id)?;
        s.server.create_collection(&raw, title).await
    }

    pub async fn smart_collection(&self, _id: &str) -> Result<SmartCollection> {
        Err(anyhow!(tr("unified.oneServerOnly")))
    }

    // ---------- Lecture ----------

    /// Position de reprise : celle de la copie lue en dernier, sur n'importe quel serveur.
    fn resume_at(&self, id: &str, own: u64) -> u64 {
        let copies = self.known_copies(id);
        let mine = copies.iter().find(|c| c.item.rating_key == id).and_then(|c| c.item.last_played);
        let last = copies.iter().filter(|c| c.item.last_played > mine).max_by_key(|c| c.item.last_played);
        last.map_or(own, |c| c.item.view_offset_ms.unwrap_or(0))
    }

    pub async fn play_info(&self, id: &str, media: Option<usize>, audio: Option<u64>, subtitle: Option<u64>) -> Result<PlayInfo> {
        let id = self.full(id)?;
        let (_, mut info) = self
            .attempt(&id, |s, raw, asked| async move {
                // Une autre copie a ses propres versions et ses propres pistes.
                let (media, audio, subtitle) = if asked { (media, audio, subtitle) } else { (None, None, None) };
                s.server.play_info(&raw, media, audio, subtitle).await
            })
            .await?;
        info.offset_ms = self.resume_at(&id, info.offset_ms);
        Ok(info)
    }

    pub async fn web_stream(&self, id: &str, media: Option<usize>, audio: Option<u64>, subtitle: Option<u64>, max_kbps: Option<u32>, session: &str, copy_video: bool) -> Result<WebStream> {
        let id = self.full(id)?;
        let (rank, mut stream) = self
            .attempt(&id, |s, raw, asked| async move {
                let (media, audio, subtitle) = if asked { (media, audio, subtitle) } else { (None, None, None) };
                s.server.web_stream(&raw, media, audio, subtitle, max_kbps, session, copy_video).await
            })
            .await?;
        stream.offset_ms = self.resume_at(&id, stream.offset_ms);
        self.shared.sessions.lock().unwrap().insert(session.to_owned(), self.sources[rank].tag.clone());
        Ok(stream)
    }

    pub async fn stop_transcode(&self, session: &str) -> Result<()> {
        let tag = self.shared.sessions.lock().unwrap().remove(session);
        match self.sources.iter().find(|s| Some(&s.tag) == tag.as_ref()) {
            Some(s) => s.server.stop_transcode(session).await,
            // Pas de conversion demandée pour cette lecture (fichier lu tel quel).
            None => Ok(()),
        }
    }

    pub async fn timeline(&self, id: &str, state: &str, time_ms: u64, duration_ms: u64, session: &str) -> Result<Option<String>> {
        let (s, raw) = self.playing(id)?;
        let ended = s.server.timeline(&raw, state, time_ms, duration_ms, session).await?;
        if state == "stopped" {
            self.refresh(vec![s.mark(&raw)]);
        }
        Ok(ended)
    }

    /// Vu (ou pas) : sur ce serveur, puis sur tous ceux qui ont ce titre.
    pub async fn set_watched(&self, id: &str, watched: bool) -> Result<()> {
        let (s, raw) = self.playing(id)?;
        s.server.set_watched(&raw, watched).await?;
        let (me, id) = (self.clone(), s.mark(&raw));
        tokio::spawn(async move {
            let copies = me.copies(&id).await.unwrap_or_default();
            let others: Vec<String> = copies.iter().filter(|c| me.available(c.rank)).map(|c| c.item.rating_key.clone()).filter(|k| *k != id).collect();
            let there = others.iter().filter_map(|k| me.source_of(k).ok());
            join_all(there.map(|(s, raw)| async move { s.set_watched(&raw, watched).await })).await;
            me.refresh(std::iter::once(id).chain(others).collect());
        });
        Ok(())
    }

    /// Retire un titre de « Continuer à regarder », et les doublons qu'il cachait.
    pub async fn remove_from_continue(&self, id: &str) -> Result<()> {
        let id = self.full(id)?;
        let (s, raw) = self.source_of(&id)?;
        s.server.remove_from_continue(&raw).await?;
        let mut others: HashSet<String> = self.shared.deck.lock().unwrap().get(&id).cloned().unwrap_or_default().into_iter().collect();
        others.extend(self.known_copies(&id).iter().filter(|c| c.item.view_offset_ms.is_some()).map(|c| c.item.rating_key.clone()));
        others.remove(&id);
        let there = others.iter().filter_map(|k| self.source_of(k).ok());
        join_all(there.map(|(s, raw)| async move { s.server.remove_from_continue(&raw).await })).await;
        self.refresh(std::iter::once(id).chain(others).collect());
        Ok(())
    }

    pub async fn rate(&self, id: &str, rating: Option<f32>) -> Result<()> {
        let (s, raw) = self.source_of(id)?;
        s.server.rate(&raw, rating).await
    }

    pub async fn markers(&self, id: &str) -> Result<Vec<Marker>> {
        let (s, raw) = self.playing(id)?;
        s.server.markers(&raw).await
    }

    pub async fn previews(&self, id: &str, media: Option<usize>) -> Result<Option<Previews>> {
        let (s, raw) = self.playing(id)?;
        s.server.previews(&raw, media).await
    }

    /// Un des serveurs laisse-t-il télécharger ? Chacun décide ensuite pour ses titres.
    pub async fn can_download(&self) -> Result<bool> {
        Ok(self.ask_all(|s| async move { s.server.can_download().await }).await?.into_iter().any(|(_, ok)| ok))
    }
}

/// Titres de plusieurs serveurs mis bout à bout, sans répéter le même titre du même album. La première liste garde ses
/// propres répétitions (une playlist).
pub(super) fn no_repeat<T>(lists: Vec<(usize, Vec<T>)>, name: impl Fn(&T) -> (Option<&str>, &str)) -> Vec<T> {
    use crate::book_art::simplify;
    let mut out = Vec::new();
    let mut known: HashSet<(String, String)> = HashSet::new();
    for (n, (_, list)) in lists.into_iter().enumerate() {
        for t in list {
            let (album, title) = name(&t);
            let new = known.insert((simplify(album.unwrap_or_default()), simplify(title)));
            if n == 0 || new {
                out.push(t);
            }
        }
    }
    out
}

/// Saisons, épisodes ou albums de plusieurs serveurs : ceux du premier dans leur ordre, les autres à leur place.
fn complete(lists: Vec<(usize, Vec<Item>)>) -> Vec<Vec<Twin>> {
    let mut out: Vec<Vec<Twin>> = Vec::new();
    for (n, (rank, list)) in lists.into_iter().enumerate() {
        for item in list {
            let copy = Twin { rank, item: Arc::new(item) };
            let i = &copy.item;
            let album = i.kind == "album";
            let name = crate::book_art::simplify(&i.title);
            let same = |c: &Vec<Twin>| if album { crate::book_art::simplify(&c[0].item.title) == name } else { i.index.is_some() && c[0].item.index == i.index };
            if n == 0 {
                out.push(vec![copy]);
            } else if let Some(group) = out.iter_mut().find(|c| same(c)) {
                group.push(copy);
            } else if album {
                out.push(vec![copy]);
            } else if i.index.is_some() {
                let at = out.iter().position(|c| c[0].item.index > i.index).unwrap_or(out.len());
                out.insert(at, vec![copy]);
            }
        }
    }
    out
}
