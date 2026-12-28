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
