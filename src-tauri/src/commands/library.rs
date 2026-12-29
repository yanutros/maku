//! Parcourir les bibliothèques : accueil, rangées, fiches, recherche, acteurs, notes et paroles.

use crate::*;

/// Les adresses des serveurs dont Maku charge les images à la place de la page : le serveur en cours, ou tous en mode
/// unifié. Celle qui vaut pour cette image, s'il y en a une.
fn image_base(state: &AppState, url: &str) -> Option<String> {
    let bases = state.real_servers().into_iter().map(|(server, _)| match server {
        media::MediaServer::Plex(p) => p.base,
        media::MediaServer::Jellyfin(j) => j.base,
        media::MediaServer::Unified(_) => String::new(),
    });
    bases.filter(|b| net::on_server(b, url)).last()
}

/// Image du serveur en cours que la page n'a pas pu charger elle-même (certificat refusé ou adresse introuvable pour la
/// WebView d'un vieux téléviseur, par exemple) : Maku la charge et la renvoie telle quelle.
#[tauri::command]
pub async fn server_image(state: State<'_, AppState>, url: String) -> CmdResult<tauri::ipc::Response> {
    let base = image_base(&state, &url).ok_or_else(|| anyhow!(crate::i18n::tr("app.imageNotServer")))?;
    Ok(tauri::ipc::Response::new(net::fetch_server_image(&state.http, &base, &url).await?.1))
}

/// Protocole `makuimg` : la même image, servie à la page comme un fichier (une affiche, un fond posé en CSS), pour
/// un serveur dont la page n'arrive pas à charger les images elle-même. Seulement sur le serveur en cours.
pub async fn serve_rescued_image(app: &AppHandle, path: &str) -> tauri::http::Response<Vec<u8>> {
    let state = app.state::<AppState>();
    let target = net::rescued_target(path).and_then(|url| Some((image_base(&state, &url)?, url)));
    let fetched = match target {
        Some((base, url)) => net::fetch_server_image(&state.http, &base, &url).await.map_err(|e| net::redact(&e.to_string())),
        _ => Err(crate::i18n::tr("app.imageNotServer")),
    };
    rescued_response(fetched)
}

/// Réponse du protocole `makuimg`. Elle ne peut servir que d'image : le type annoncé n'est pas deviné autrement
/// (`nosniff`), et ouverte comme une page elle n'exécuterait rien (`sandbox`).
fn rescued_response(fetched: Result<(String, Vec<u8>), String>) -> tauri::http::Response<Vec<u8>> {
    let response = tauri::http::Response::builder().header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox; default-src 'none'");
    match fetched {
        Ok((mime, bytes)) => response.status(200).header("Content-Type", mime).header("Cache-Control", "max-age=3600").body(bytes),
        Err(message) => response.status(502).header("Content-Type", "text/plain; charset=utf-8").body(message.into_bytes()),
    }
    .unwrap_or_default()
}

#[tauri::command]
pub async fn plex_sections(state: State<'_, AppState>) -> CmdResult<Vec<Section>> {
    Ok(state.server()?.sections().await?)
}

/// De quoi savoir si une bibliothèque a changé depuis la dernière fois, sans la relire (voir `libraryWatch.ts`).
#[tauri::command]
pub async fn library_marks(state: State<'_, AppState>) -> CmdResult<std::collections::HashMap<String, String>> {
    Ok(state.server()?.library_marks().await?)
}

#[tauri::command]
pub async fn plex_section_items(
    state: State<'_, AppState>,
    key: String,
    start: u32,
    size: u32,
    kind: Option<u32>,
    genre: Option<String>,
    sort: Option<String>,
    filters: Option<Vec<(String, String)>>,
) -> CmdResult<Page> {
    Ok(state
        .server()?
        .section_items(&key, start, size, kind, genre.as_deref(), sort.as_deref(), &filters.unwrap_or_default())
        .await?)
}

/// Titres d'une bibliothèque par première lettre (bandeau des lettres de l'onglet Bibliothèque).
#[tauri::command]
pub async fn plex_first_characters(
    state: State<'_, AppState>,
    key: String,
    kind: Option<u32>,
    genre: Option<String>,
    filters: Option<Vec<(String, String)>>,
) -> CmdResult<Vec<plex::LetterCount>> {
    Ok(state.server()?.first_characters(&key, kind, genre.as_deref(), &filters.unwrap_or_default()).await?)
}

/// Filtres et tris proposés pour une bibliothèque de films ou de séries.
#[tauri::command]
pub async fn plex_section_filters(state: State<'_, AppState>, key: String, kind: String) -> CmdResult<plex::SectionFilters> {
    Ok(state.server()?.section_filters(&key, &kind).await?)
}

/// Valeurs possibles d'un filtre (genres, années, acteurs…) dans une bibliothèque.
#[tauri::command]
pub async fn plex_filter_values(state: State<'_, AppState>, key: String, kind: String, filter: String) -> CmdResult<Vec<plex::FilterValue>> {
    Ok(state.server()?.filter_values(&key, &kind, &filter).await?)
}

#[tauri::command]
pub async fn plex_genres(state: State<'_, AppState>, key: String, kind: Option<u32>) -> CmdResult<Vec<Genre>> {
    Ok(state.server()?.genres(&key, kind).await?)
}

#[tauri::command]
pub async fn plex_section_hubs(state: State<'_, AppState>, key: String) -> CmdResult<Vec<Hub>> {
    Ok(state.server()?.section_hubs(&key).await?)
}

#[tauri::command]
pub async fn plex_playlists(state: State<'_, AppState>, key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.playlists(&key).await?)
}

/// « Apparaît dans » : les playlists où figure un artiste ou un morceau cherché.
#[tauri::command]
pub async fn plex_playlists_with(state: State<'_, AppState>, key: String, query: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.playlists_with(&key, &query).await?)
}

/// La même rangée sur la page d'un artiste : toutes les playlists où il figure, d'après son nom.
#[tauri::command]
pub async fn artist_playlists(state: State<'_, AppState>, name: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.artist_playlists(&name).await?)
}

#[tauri::command]
pub async fn plex_tracks(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.tracks(&rating_key).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Home {
    on_deck: Vec<Item>,
    recently_added: Vec<Item>,
}

#[tauri::command]
pub async fn plex_home(state: State<'_, AppState>) -> CmdResult<Home> {
    let server = state.server()?;
    let (on_deck, recently_added) = tokio::try_join!(server.on_deck(), server.recently_added())?;
    Ok(Home { on_deck, recently_added })
}

#[tauri::command]
pub async fn plex_metadata(state: State<'_, AppState>, rating_key: String) -> CmdResult<ItemDetail> {
    Ok(state.server()?.metadata(&rating_key).await?)
}

/// Logo d'un titre absent du serveur, cherché sur le service en ligne de Plex (une fois par titre). `logo` : celui du
/// serveur, gardé s'il est déjà dans la langue de l'interface ou choisi par l'administrateur.
#[tauri::command]
pub async fn plex_remote_logo(state: State<'_, AppState>, guid: String, fallback: Option<bool>, logo: Option<String>) -> CmdResult<Option<String>> {
    let fallback = fallback.unwrap_or(true);
    // Le logo du serveur est déjà celui qu'on chercherait : rien à demander.
    if !fallback && i18n::language() == "en" {
        return Ok(None);
    }
    let cache_key = format!("{guid}|{fallback}|{}", logo.as_deref().unwrap_or_default());
    if let Some(known) = state.remote_logos.lock().unwrap().get(&cache_key) {
        return Ok(known.clone());
    }
    let c = state.cfg();
    let Some(token) = c.plex_token else { return Ok(None) };
    // Peu de requêtes à la fois : le service de Plex refuse les rafales (l'accueil en demande des dizaines).
    let _slot = state.logo_slots.acquire().await;
    if let Some(known) = state.remote_logos.lock().unwrap().get(&cache_key) {
        return Ok(known.clone());
    }
    let owner = logo.as_ref().and_then(|url| {
        let of_plex = |s| if let media::MediaServer::Plex(p) = s { Some(p) } else { None };
        state.real_servers().into_iter().filter_map(|(s, _)| of_plex(s)).find(|p| net::on_server(&p.base, url))
    });
    if let (Some(url), Some(server)) = (&logo, owner) {
        match server.keeps_logo(url, i18n::language()).await {
            Ok(false) => {}
            Ok(true) => {
                state.remote_logos.lock().unwrap().insert(cache_key, None);
                return Ok(None);
            }
            Err(_) => return Ok(None),
        }
    }
    // Un échec (réseau, limite de requêtes) n'est pas retenu : le logo sera redemandé plus tard.
    let Ok(logo) = plex::remote_logo(&state.http, &c.client_id, &token, &guid, fallback, c.tmdb_key.as_deref()).await else {
        return Ok(None);
    };
    state.remote_logos.lock().unwrap().insert(cache_key, logo.clone());
    Ok(logo)
}

/// Films et séries où joue une personne (identifiant Plex de l'acteur), toutes bibliothèques confondues.
#[tauri::command]
pub async fn plex_person_items(state: State<'_, AppState>, id: String) -> CmdResult<Vec<plex::Item>> {
    Ok(state.server()?.person_items(&id).await?)
}

#[tauri::command]
pub async fn plex_collections(state: State<'_, AppState>, key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.collections(&key).await?)
}

#[tauri::command]
pub async fn plex_collection_items(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.collection_items(&rating_key).await?)
}

/// Page d'un artiste : ses titres populaires et les artistes proches (ses albums : `plex_children`).
#[tauri::command]
pub async fn artist_extras(state: State<'_, AppState>, rating_key: String) -> CmdResult<crate::plex::ArtistExtras> {
    Ok(state.server()?.artist_extras(&rating_key).await?)
}

#[tauri::command]
pub async fn plex_related(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.related(&rating_key).await?)
}

#[tauri::command]
pub async fn plex_children(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.children(&rating_key).await?)
}

#[tauri::command]
pub async fn plex_search(state: State<'_, AppState>, query: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.search(&query).await?)
}

/// La même recherche, dans une seule bibliothèque (`kind` : sa nature, « movie », « show » ou « artist »).
#[tauri::command]
pub async fn plex_search_section(state: State<'_, AppState>, key: String, kind: String, query: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.search_section(&key, &kind, &query).await?)
}

#[tauri::command]
pub async fn plex_adjacent(state: State<'_, AppState>, rating_key: String) -> CmdResult<Adjacent> {
    Ok(state.server()?.adjacent(&rating_key).await?)
}

/// Repères d'un épisode (intro, générique), pour le bouton « Passer ».
#[tauri::command]
pub async fn plex_markers(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<plex::Marker>> {
    Ok(state.server()?.markers(&rating_key).await?)
}

/// « Voir les informations » d'un titre : format et fichier.
#[tauri::command]
pub async fn media_info(state: State<'_, AppState>, rating_key: String) -> CmdResult<plex::MediaInfo> {
    Ok(state.server()?.media_info(&rating_key).await?)
}

/// Le son des titres affichés, pour noter leur qualité.
#[tauri::command]
pub async fn audio_formats(state: State<'_, AppState>, keys: Vec<String>) -> CmdResult<std::collections::HashMap<String, plex::AudioFormat>> {
    Ok(state.server()?.audio_formats(&keys).await?)
}

/// La connexion et l'appareil de la lecture en cours, pour un signalement.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackLink {
    #[serde(flatten)]
    link: crate::net::Link,
    /// « Windows », « Fire TV · AFTKA » : la sorte d'appareil et son modèle, jamais son nom.
    device: String,
}

#[tauri::command]
pub async fn playback_link(state: State<'_, AppState>, rating_key: String) -> CmdResult<PlaybackLink> {
    let device = crate::device::current();
    let device = match &device.model {
        Some(model) => format!("{} · {model}", device.kind),
        None => device.kind.clone(),
    };
    Ok(PlaybackLink { link: state.server()?.playback_link(&rating_key).await?, device })
}

/// Miniatures d'aperçu de la vidéo, pour la barre de progression (aucune si le serveur n'en a pas).
#[tauri::command]
pub async fn video_previews(
    state: State<'_, AppState>,
    rating_key: String,
    media_index: Option<usize>,
) -> CmdResult<Option<plex::Previews>> {
    Ok(state.server()?.previews(&rating_key, media_index).await?)
}

/// Bande-annonce, dans la langue de l'interface autant que possible : une bande-annonce du serveur
/// dont le titre dit cette langue, sinon celle de TMDB dans cette langue (avec la clé de
/// l'utilisateur), sinon une bande-annonce du serveur, sinon le lien YouTube de la fiche (Jellyfin),
/// sinon TMDB en anglais. `None` : rien trouvé.
#[tauri::command]
pub async fn plex_trailer(state: State<'_, AppState>, rating_key: String) -> CmdResult<Option<plex::Trailer>> {
    let source = state.server()?.trailer(&rating_key).await?;
    let lang = crate::i18n::language();
    // Comment les titres de bandes-annonces nomment la langue (« Verity (French Teaser Trailer) »).
    let names: &[&str] = match lang {
        "fr" => &["french", "français", "francais", "vf"],
        "es" => &["spanish", "español", "espanol", "castellano"],
        "de" => &["german", "deutsch"],
        "nl" => &["dutch", "nederlands"],
        _ => &["english"],
    };
    let in_lang = |title: &str| {
        let t = title.to_lowercase();
        names.iter().any(|n| t.contains(n))
    };
    let local = |key: &str| plex::Trailer { rating_key: Some(key.to_string()), youtube: None };
    let youtube = |id: &str| plex::Trailer { rating_key: None, youtube: Some(id.to_string()) };
    if let Some((key, _)) = source.local.iter().find(|(_, title)| in_lang(title)) {
        return Ok(Some(local(key)));
    }
    let c = state.cfg();
    let online = match (c.tmdb_key.as_deref(), source.tmdb_kind, source.tmdb_id.as_deref()) {
        (Some(key), Some(kind), Some(id)) => plex::tmdb_trailers(&state.http, key, kind, id, lang).await,
        _ => Vec::new(),
    };
    if let Some((id, _)) = online.iter().find(|(_, same)| *same) {
        return Ok(Some(youtube(id)));
    }
    if let Some((key, _)) = source.local.first() {
        return Ok(Some(local(key)));
    }
    if let Some(id) = &source.youtube {
        return Ok(Some(youtube(id)));
    }
    Ok(online.first().map(|(id, _)| youtube(id)))
}

/// Notes Allociné d'un film ou d'une série (voir allocine.rs), désactivables dans les Réglages.
#[tauri::command]
pub async fn allocine_ratings(state: State<'_, AppState>, imdb_id: String, show: bool) -> CmdResult<Vec<plex::SiteRating>> {
    Ok(allocine::ratings(&state.http, &imdb_id, show).await?)
}

/// Paroles d'un morceau (lrclib.net), synchronisées si possible.
#[tauri::command]
pub async fn track_lyrics(state: State<'_, AppState>, artist: String, title: String, album: Option<String>, duration: f64) -> CmdResult<lyrics::Lyrics> {
    Ok(lyrics::fetch(&state.http, &artist, &title, album.as_deref(), duration).await?)
}

#[cfg(test)]
mod tests {
    #[test]
    fn reponse_du_protocole_makuimg_seulement_une_image() {
        for fetched in [Ok(("image/png".to_owned(), b"png".to_vec())), Err("non".to_owned())] {
            let ok = fetched.is_ok();
            let r = super::rescued_response(fetched);
            assert_eq!(r.status(), if ok { 200 } else { 502 });
            assert_eq!(r.headers()["Content-Type"], if ok { "image/png" } else { "text/plain; charset=utf-8" });
            // Jamais une page : le type annoncé n'est pas deviné autrement, et rien ne s'y exécuterait.
            assert_eq!(r.headers()["X-Content-Type-Options"], "nosniff");
            assert_eq!(r.headers()["Content-Security-Policy"], "sandbox; default-src 'none'");
        }
    }
}
