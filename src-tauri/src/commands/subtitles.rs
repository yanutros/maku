//! Sous-titres cherchés en ligne pendant la lecture (« Rechercher des sous-titres », voir `subtitles`).

use crate::subtitles::{RemoteSubtitle, SearchInfo};
use crate::*;

/// Relectures de la fiche, une toutes les demi-secondes, avant de dire que le sous-titre n'est pas arrivé.
const WAIT_ATTEMPTS: usize = 30;

/// Ce que le serveur permet pour ce titre. Plex : chercher et ajouter est ouvert aux amis avec qui le serveur est
/// partagé (chacun ses sous-titres), le texte proposé est le nom du fichier. Jellyfin et Emby : selon le droit du compte,
/// et la recherche se fait d'après la fiche, sans texte.
#[tauri::command]
pub async fn subtitle_search_info(state: State<'_, AppState>, rating_key: String, media_index: Option<usize>) -> CmdResult<SearchInfo> {
    let (server, rating_key, _) = state.title_server(&rating_key)?;
    Ok(match server {
        media::MediaServer::Plex(p) => {
            let (query, tracks) = p.subtitle_info(&rating_key, media_index).await.unwrap_or_default();
            SearchInfo { allowed: true, query, tracks: Some(tracks) }
        }
        media::MediaServer::Jellyfin(j) => SearchInfo { allowed: j.can_add_subtitles().await?, query: None, tracks: None },
        media::MediaServer::Unified(_) => SearchInfo { allowed: false, query: None, tracks: None },
    })
}

/// Demande au serveur le sous-titre `stream` calé sur les voix, avant de relancer la vidéo avec lui : un refus (droit du
/// compte, serveur sans Plex Pass) ou une piste qu'il ne sait pas caler se dit tout de suite. Plex seulement.
#[tauri::command]
pub async fn subtitle_sync_check(state: State<'_, AppState>, rating_key: String, media_index: Option<usize>, stream: u64) -> CmdResult<()> {
    let (server, rating_key, _) = state.title_server(&rating_key)?;
    match server {
        media::MediaServer::Plex(p) => Ok(p.check_subtitle_sync(&rating_key, media_index, stream).await?),
        _ => Err(anyhow!(crate::i18n::tr("subtitles.notSynced")).into()),
    }
}

#[tauri::command]
pub async fn subtitle_search(
    state: State<'_, AppState>,
    rating_key: String,
    media_index: Option<usize>,
    language: String,
    query: Option<String>,
) -> CmdResult<Vec<RemoteSubtitle>> {
    let language = subtitles::known(&language).ok_or_else(|| anyhow!(crate::i18n::tr("subtitles.unknownLanguage")))?;
    let (server, rating_key, _) = state.title_server(&rating_key)?;
    Ok(match server {
        media::MediaServer::Plex(p) => p.search_subtitles(&rating_key, language, query.as_deref()).await?,
        media::MediaServer::Jellyfin(j) => j.search_subtitles(&rating_key, media_index, language).await?,
        media::MediaServer::Unified(_) => Vec::new(),
    })
}

/// Ajoute le sous-titre `id` au titre, puis attend sa piste dans la fiche : son identifiant est rendu, pour la lire
/// aussitôt (la vidéo repart avec elle).
#[tauri::command]
pub async fn subtitle_add(state: State<'_, AppState>, rating_key: String, media_index: Option<usize>, id: String) -> CmdResult<u64> {
    let (server, rating_key, _) = state.title_server(&rating_key)?;
    Ok(add(&server, &rating_key, media_index, &id, std::time::Duration::from_millis(500)).await?)
}

/// Les sous-titres de la version lue, tels que la fiche les donne.
async fn subtitle_tracks(server: &media::MediaServer, rating_key: &str, media: Option<usize>) -> anyhow::Result<Vec<plex::Track>> {
    let d = server.metadata(rating_key).await?;
    let index = media.unwrap_or(0);
    Ok(match d.versions.into_iter().nth(index) {
        Some(v) => v.subtitle_tracks,
        None => d.subtitle_tracks,
    })
}

pub(crate) async fn add(server: &media::MediaServer, rating_key: &str, media: Option<usize>, id: &str, delay: std::time::Duration) -> anyhow::Result<u64> {
    let before = subtitle_tracks(server, rating_key, media).await?;
    let hint = match server {
        media::MediaServer::Plex(p) => {
            p.add_subtitle(rating_key, id).await?;
            None
        }
        media::MediaServer::Jellyfin(j) => j.add_subtitle(rating_key, media, id).await?,
        media::MediaServer::Unified(_) => None,
    };
    subtitles::wait_for_added(&before, hint, WAIT_ATTEMPTS, delay, || subtitle_tracks(server, rating_key, media)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::sync::{Arc, Mutex};

    /// Faux serveur : `answer` reçoit la ligne de chaque requête (« GET /chemin?… ») et rend le corps JSON (`Null` : une
    /// réponse vide, 204) ; les lignes reçues sont gardées.
    async fn fake(answer: impl Fn(&str) -> Value + Send + Sync + 'static) -> (String, Arc<Mutex<Vec<String>>>) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 8192];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let line = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                log.lock().unwrap().push(line.clone());
                let resp = match answer(&line) {
                    Value::Null => "HTTP/1.1 204 No Content\r\nConnection: close\r\n\r\n".to_string(),
                    body => {
                        let body = body.to_string();
                        format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len())
                    }
                };
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (base, seen)
    }

    const MS: std::time::Duration = std::time::Duration::from_millis(5);

    #[tokio::test]
    async fn plex_cherche_puis_ajoute_et_attend_la_piste() {
        // Fiche d'un film : un sous-titre français ; le portugais arrive à la deuxième relecture après l'ajout.
        let reads_after = Arc::new(Mutex::new(None::<usize>));
        let after = reads_after.clone();
        let (base, seen) = fake(move |line| {
            if line.starts_with("GET /library/metadata/42/subtitles?") {
                return json!({ "MediaContainer": { "Stream": [
                    { "key": "/sub/a", "title": "La.Derniere.Orbite.2026.1080p", "codec": "srt", "providerTitle": "OpenSubtitles", "score": 2496 },
                    { "displayTitle": "Sans clé, pas ajoutable", "score": 7 },
                    { "key": "/sub/b", "displayTitle": "La Dernière Orbite (2026)", "format": "srt", "score": "159" },
                ] } });
            }
            if line.starts_with("PUT ") {
                *after.lock().unwrap() = Some(0);
                return json!({});
            }
            let mut n = after.lock().unwrap();
            let added = n.map(|k| k + 1);
            *n = added;
            let mut streams = vec![json!({ "id": 1, "streamType": 1 }), json!({ "id": 3, "streamType": 3, "displayTitle": "Français (SRT)", "key": "/library/streams/3" })];
            if added.is_some_and(|k| k >= 2) {
                streams.push(json!({ "id": 9, "streamType": 3, "displayTitle": "Portugais (SRT)", "key": "/library/streams/9" }));
            }
            json!({ "MediaContainer": { "Metadata": [{ "ratingKey": "42", "type": "movie", "title": "La Dernière Orbite",
                "Media": [{ "Part": [{ "id": 5, "key": "/library/parts/5/file.mkv", "file": "/films/La Dernière Orbite (2026)/La.Derniere.Orbite.2026.1080p.mkv", "Stream": streams }] }] }] } })
        })
        .await;
        let plex = plex::PlexServer { http: reqwest::Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        // Texte proposé : le nom du fichier, sans son dossier.
        assert_eq!(plex.subtitle_info("42", None).await.unwrap().0.as_deref(), Some("La.Derniere.Orbite.2026.1080p.mkv"));
        // Résultats dans l'ordre du serveur, le nombre de téléchargements tiré de `score` ; sans clé, écarté.
        let found = plex.search_subtitles("42", "pt", Some("La Dernière Orbite")).await.unwrap();
        let summary: Vec<_> = found.iter().map(|r| (r.id.as_str(), r.name.as_str(), r.format.as_deref(), r.provider.as_deref(), r.downloads)).collect();
        assert_eq!(
            summary,
            vec![
                ("/sub/a", "La.Derniere.Orbite.2026.1080p", Some("srt"), Some("OpenSubtitles"), Some(2496)),
                ("/sub/b", "La Dernière Orbite (2026)", Some("srt"), None, Some(159)),
            ]
        );
        assert!(found.iter().all(|r| r.language == "pt"));
        let search = seen.lock().unwrap().iter().find(|l| l.contains("/subtitles?")).cloned().unwrap();
        assert_eq!(search, "GET /library/metadata/42/subtitles?language=pt&hearingImpaired=0&forced=0&title=La%20Derni%C3%A8re%20Orbite");
        // Ajout : la clé du résultat, puis la nouvelle piste attendue dans la fiche.
        let server = media::MediaServer::Plex(plex);
        assert_eq!(add(&server, "42", None, "/sub/a", MS).await.unwrap(), 9);
        assert!(seen.lock().unwrap().contains(&"PUT /library/metadata/42/subtitles?key=%2Fsub%2Fa".to_string()), "{:?}", seen.lock().unwrap());
    }

    /// Un compte sans le droit de gérer les sous-titres : le refus de Plex est dit comme tel, pas comme une panne.
    #[tokio::test]
    async fn plex_refuse_un_compte_sans_droit() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let _ = s.read(&mut [0u8; 8192]).await;
                let _ = s.write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
            }
        });
        let plex = plex::PlexServer { http: reqwest::Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() };
        let refused = crate::i18n::tr("subtitles.notAllowed").to_string();
        assert_eq!(plex.search_subtitles("42", "fr", None).await.unwrap_err().to_string(), refused);
        assert_eq!(plex.add_subtitle("42", "/sub/a").await.unwrap_err().to_string(), refused);
    }

    /// Faux Jellyfin (ou Emby, `new_index`) : un épisode avec une version et un sous-titre intégré ; après l'ajout, ses
    /// pistes deviennent `after`.
    async fn fake_jellyfin(new_index: Option<u64>, after: Value) -> (crate::jellyfin::JellyfinServer, Arc<Mutex<Vec<String>>>) {
        let added = Arc::new(Mutex::new(false));
        let flag = added.clone();
        let (base, seen) = fake(move |line| {
            if line.starts_with("GET /Items/9/RemoteSearch/Subtitles/") {
                return json!([
                    { "Id": "abc_1", "Name": "Episode.S01E02.WEB", "Format": "srt", "ProviderName": "Open Subtitles", "DownloadCount": 392 },
                    { "Name": "Sans identifiant" },
                ]);
            }
            if line.starts_with("POST ") {
                *flag.lock().unwrap() = true;
                return new_index.map_or(Value::Null, |i| json!({ "NewIndex": i }));
            }
            let streams = if *flag.lock().unwrap() {
                after.clone()
            } else {
                json!([{ "Index": 0, "Type": "Video" }, { "Index": 1, "Type": "Subtitle", "DisplayTitle": "Français" }])
            };
            json!({ "Id": "9", "Type": "Episode", "Name": "Épisode", "MediaSources": [{ "Id": "src1", "MediaStreams": streams }],
                    "Policy": { "IsAdministrator": false, "EnableSubtitleManagement": true } })
        })
        .await;
        let j = crate::jellyfin::JellyfinServer { http: reqwest::Client::new(), base, token: "t".into(), user_id: "u".into(), client_id: "c".into(), tracks: Default::default() };
        (j, seen)
    }

    #[tokio::test]
    async fn jellyfin_cherche_par_la_fiche_et_retrouve_la_piste_renumerotee() {
        // Le sous-titre externe portugais apparaît en tête, les pistes renumérotées (Jellyfin le fait parfois).
        let after = json!([{ "Index": 0, "Type": "Subtitle", "DisplayTitle": "Portugais - SRT - Externe", "IsExternal": true },
                           { "Index": 1, "Type": "Video" }, { "Index": 2, "Type": "Subtitle", "DisplayTitle": "Français" }]);
        let (j, seen) = fake_jellyfin(None, after).await;
        assert!(j.can_add_subtitles().await.unwrap());
        let found = j.search_subtitles("9", None, "pt").await.unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!((found[0].id.as_str(), found[0].name.as_str(), found[0].provider.as_deref(), found[0].downloads), ("abc_1", "Episode.S01E02.WEB", Some("Open Subtitles"), Some(392)));
        // La langue en trois lettres, et la version lue (qu'Emby exige).
        assert!(seen.lock().unwrap().contains(&"GET /Items/9/RemoteSearch/Subtitles/por?MediaSourceId=src1".to_string()), "{:?}", seen.lock().unwrap());
        let server = media::MediaServer::Jellyfin(j);
        assert_eq!(add(&server, "9", None, "abc_1", MS).await.unwrap(), 0);
        assert!(seen.lock().unwrap().contains(&"POST /Items/9/RemoteSearch/Subtitles/abc_1?MediaSourceId=src1".to_string()));
    }

    #[tokio::test]
    async fn emby_donne_le_numero_de_la_nouvelle_piste() {
        // Emby rend `NewIndex` : il est retenu dès que la piste existe, même quand la fiche seule ne départagerait pas
        // (deux pistes renumérotées, au même libellé).
        let after = json!([{ "Index": 0, "Type": "Video" }, { "Index": 2, "Type": "Subtitle", "DisplayTitle": "Français" },
                           { "Index": 3, "Type": "Subtitle", "DisplayTitle": "Français" }]);
        let (j, _) = fake_jellyfin(Some(2), after).await;
        assert_eq!(add(&media::MediaServer::Jellyfin(j), "9", None, "abc_1", MS).await.unwrap(), 2);
    }

    #[tokio::test]
    async fn sous_titre_jamais_arrive_signale() {
        let tracks = vec![plex::Track { id: 1, label: "Français".into(), selected: false }];
        let calls = Arc::new(Mutex::new(0));
        let count = calls.clone();
        // Le numéro donné par le serveur est celui d'une piste déjà là, et rien de neuf : pas encore arrivé.
        let e = subtitles::wait_for_added(&tracks, Some(1), 3, MS, || {
            *count.lock().unwrap() += 1;
            let same = tracks.clone();
            async move { Ok(same) }
        })
        .await
        .unwrap_err();
        assert_eq!(e.to_string(), crate::i18n::tr("subtitles.notAdded"));
        assert_eq!(*calls.lock().unwrap(), 3);
    }
}
