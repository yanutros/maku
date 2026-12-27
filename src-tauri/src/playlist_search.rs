//! « Apparaît dans » : les playlists où figure un artiste ou un morceau, dans la recherche et sur la page d'un artiste.
//!
//! Aucun serveur ne sait le dire : on lit les titres de chaque playlist, réduits à leurs noms, et on les garde quelques
//! minutes. Chaque lettre tapée relancerait sinon la lecture de toutes les playlists.

use crate::plex::Item;
use crate::unified::words;
use anyhow::Result;
use futures::stream::StreamExt;
use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

const KEPT: Duration = Duration::from_secs(300);
/// Playlists lues à la fois : au-delà, le serveur peinerait à répondre au reste.
const AT_ONCE: usize = 4;

/// Les noms d'une playlist : ses titres, et leurs artistes (de l'album et du morceau).
#[derive(Default)]
pub struct Names {
    pub titles: Vec<String>,
    pub artists: Vec<String>,
}

/// Ce que l'on y cherche.
pub enum Wanted<'a> {
    /// Le texte saisi, dans les titres et les artistes.
    Text(&'a str),
    /// Un artiste précis, par son nom entier.
    Artist(&'a str),
}

struct Known {
    read: Instant,
    /// Sous-titre de la playlist (« 12 titres ») : un titre ajouté ou retiré le change, et la fait relire.
    size: Option<String>,
    names: Arc<Names>,
}

static KNOWN: LazyLock<Mutex<HashMap<String, Known>>> = LazyLock::new(Default::default);

/// Un nom contient le texte cherché, au début d'un de ses mots : « her » trouve « The Herons », pas « Other ».
fn matches(name: &str, wanted: &str) -> bool {
    name.starts_with(wanted) || name.contains(&format!(" {wanted}"))
}

/// Les artistes d'un nom, réduits à leurs mots : le nom entier, puis chacun de ceux qu'il réunit (« Lune feat. Héron »).
/// Les mots comme « et » ne séparent rien : ils font souvent partie du nom d'un groupe.
fn people(name: &str) -> Vec<String> {
    let mut parts = name.to_lowercase().replace(['(', '['], " ");
    for sep in [" featuring ", " feat. ", " feat ", " ft. ", " ft ", " vs. ", " vs ", " x ", ",", ";", "/", "&"] {
        parts = parts.replace(sep, "\n");
    }
    std::iter::once(name).chain(parts.split('\n')).map(str::trim).filter(|p| !p.is_empty()).map(words).collect()
}

fn distinct(mut names: Vec<String>) -> Vec<String> {
    names.sort_unstable();
    names.dedup();
    names
}

/// Parmi `playlists`, celles où figure `wanted`, dans le même ordre. `account` : le serveur et
/// le compte, dont dépend le contenu ; `load` lit les noms d'une playlist. Une playlist illisible est passée.
pub async fn holding<F>(account: &str, wanted: Wanted<'_>, playlists: Vec<Item>, load: impl Fn(String) -> F) -> Vec<Item>
where
    F: Future<Output = Result<Names>>,
{
    let found = |names: &Names| match &wanted {
        Wanted::Text(text) => {
            let text = words(text);
            names.titles.iter().chain(&names.artists).any(|n| matches(n, &text))
        }
        Wanted::Artist(name) => names.artists.contains(&words(name)),
    };
    let (found, load) = (&found, &load);
    let kept: Vec<Option<Item>> = futures::stream::iter(playlists.into_iter().map(|p| async move {
        let key = format!("{account}/{}", p.rating_key);
        let kept = KNOWN.lock().unwrap().get(&key).filter(|k| k.read.elapsed() < KEPT && k.size == p.subtitle).map(|k| k.names.clone());
        let names = match kept {
            Some(names) => names,
            None => {
                let read = load(p.rating_key.clone()).await.ok()?;
                let names = Arc::new(Names {
                    titles: distinct(read.titles.iter().map(|n| words(n)).collect()),
                    // Le même artiste revient à chaque titre : ses mots ne sont cherchés qu'une fois.
                    artists: distinct(distinct(read.artists).iter().flat_map(|n| people(n)).collect()),
                });
                let mut known = KNOWN.lock().unwrap();
                known.retain(|_, k| k.read.elapsed() < KEPT);
                known.insert(key, Known { read: Instant::now(), size: p.subtitle.clone(), names: names.clone() });
                names
            }
        };
        found(&names).then_some(p)
    }))
    .buffered(AT_ONCE)
    .collect()
    .await;
    kept.into_iter().flatten().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_debut_d_un_mot_suffit() {
        let found = |name: &str, query: &str| matches(&words(name), &words(query));
        assert!(found("The Herons", "her") && found("Héritage", "heri") && found("L'été d'après", "été"));
        assert!(found("Les Herons du Nord", "herons du"));
        assert!(!found("Other", "her") && !found("Herons", "herons du"));
    }

    #[test]
    fn chaque_artiste_d_un_morceau_a_plusieurs() {
        let has = |name: &str, artist: &str| people(name).contains(&words(artist));
        for together in ["Lune feat. Héron", "Lune (ft. Héron)", "Héron & Lune", "Brume, Héron, Lune", "Lune x Héron"] {
            assert!(has(together, "Heron") && has(together, "Lune"), "{together}");
            assert!(has(together, together));
        }
        // Un nom qui en contient un autre n'est pas lui ; un groupe garde son nom entier.
        assert!(!has("Héron du Nord", "Héron") && !has("Lune et Héron", "Héron"));
        assert!(has("Lune & Soleil", "Lune & Soleil"));
    }
}
