//! File de lecture musicale, construite de la même façon sur tous les appareils (Apple TV comprise).

use crate::media::MediaServer;
use crate::plex::QueueTrack;
use anyhow::{anyhow, Result};

/// Mélange de Fisher-Yates, sans dépendance supplémentaire : l'aléa vient d'UUID v4.
fn shuffle_list<T>(list: &mut [T]) {
    for i in (1..list.len()).rev() {
        let j = (uuid::Uuid::new_v4().as_u128() % (i as u128 + 1)) as usize;
        list.swap(i, j);
    }
}

/// Une file reprise d'un autre appareil : ses titres dans son ordre, doublons compris. Ceux que ce serveur n'a pas sont
/// passés ; `index` reste sur le même titre, ou sur le premier qui le suit.
pub(crate) async fn resume(server: &MediaServer, keys: &[String], index: usize) -> Result<(Vec<QueueTrack>, usize)> {
    arrange(server.tracks_of(keys).await?, keys, index).ok_or_else(|| anyhow!(crate::i18n::tr("app.nothingToPlay")))
}

fn arrange(found: Vec<QueueTrack>, keys: &[String], index: usize) -> Option<(Vec<QueueTrack>, usize)> {
    let known: std::collections::HashMap<&str, &QueueTrack> = found.iter().map(|t| (t.rating_key.as_str(), t)).collect();
    let before = keys.iter().take(index).filter(|k| known.contains_key(k.as_str())).count();
    let tracks: Vec<QueueTrack> = keys.iter().filter_map(|k| known.get(k.as_str()).map(|t| (*t).clone())).collect();
    (!tracks.is_empty()).then(|| {
        let index = before.min(tracks.len() - 1);
        (tracks, index)
    })
}

/// Construit une file de lecture musicale (voir `play_music`) sans la lancer.
pub(crate) async fn build(
    server: &MediaServer,
    rating_key: &str,
    keys: Option<Vec<String>>,
    start: Option<String>,
    shuffle: Option<bool>,
    radio: bool,
) -> Result<(Vec<QueueTrack>, usize)> {
    let mut tracks: Vec<QueueTrack> = match keys {
        _ if radio => server.radio(rating_key).await?,
        Some(keys) => {
            // Plusieurs playlists d'un coup (« Écouter tout », « Mix of Three ») : un titre présent dans
            // deux d'entre elles ne passe qu'une fois.
            let mut seen = std::collections::HashSet::new();
            futures::future::join_all(keys.iter().map(|k| server.queue(k)))
                .await
                .into_iter()
                .filter_map(Result::ok)
                .flatten()
                .filter(|t| seen.insert(t.rating_key.clone()))
                .collect()
        }
        None => server.queue(rating_key).await?,
    };
    if tracks.is_empty() {
        return Err(anyhow!(crate::i18n::tr("app.nothingToPlay")));
    }
    let mut index = start
        .as_deref()
        .and_then(|key| tracks.iter().position(|t| t.rating_key == key))
        .unwrap_or(0);
    if shuffle == Some(true) {
        // Le titre choisi (s'il y en a un) reste en tête.
        let first = start.is_some().then(|| tracks.remove(index));
        shuffle_list(&mut tracks);
        if let Some(t) = first {
            tracks.insert(0, t);
        }
        index = 0;
    }
    Ok((tracks, index))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(key: &str) -> QueueTrack {
        QueueTrack { rating_key: key.into(), title: key.into(), artist: None, artist_key: None, album: None, album_key: None, cover: None, duration_ms: 1000, url: String::new() }
    }

    #[test]
    fn la_file_reprise_garde_son_ordre_ses_doublons_et_son_titre_en_cours() {
        let keys = ["a", "b", "a", "perdu", "c"].map(String::from);
        let found = || vec![track("c"), track("a"), track("b")];
        let names = |t: &[QueueTrack]| t.iter().map(|t| t.rating_key.clone()).collect::<Vec<_>>();
        let (tracks, index) = arrange(found(), &keys, 2).unwrap();
        assert_eq!((names(&tracks), index), (vec!["a".into(), "b".into(), "a".into(), "c".into()], 2));
        // Le titre en cours n'est plus là : celui d'après, et le dernier au pire.
        assert_eq!(arrange(found(), &keys, 3).unwrap().1, 3);
        assert_eq!(arrange(vec![track("a"), track("b")], &keys, 4).unwrap().1, 2);
        assert!(arrange(vec![], &keys, 0).is_none());
    }
}
