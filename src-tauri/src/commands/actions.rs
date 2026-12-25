//! Actions sur un titre : note, vu / pas vu, « Continuer à regarder », liste de lecture Plex, collections et playlists.

use crate::*;

#[tauri::command]
pub async fn plex_rate(state: State<'_, AppState>, rating_key: String, rating: Option<f32>) -> CmdResult<()> {
    Ok(state.server()?.rate(&rating_key, rating).await?)
}

#[tauri::command]
pub async fn plex_remove_from_continue(state: State<'_, AppState>, rating_key: String) -> CmdResult<()> {
    Ok(state.server()?.remove_from_continue(&rating_key).await?)
}

/// Liste de visionnage du compte Plex : état d'un titre (identifiant plex://).
#[tauri::command]
pub async fn plex_watchlisted(state: State<'_, AppState>, guid: String) -> CmdResult<bool> {
    let c = state.cfg();
    let Some(token) = c.plex_token else { return Ok(false) };
    Ok(plex::watchlisted(&state.http, &c.client_id, &token, &guid).await?)
}

#[tauri::command]
pub async fn plex_set_watchlist(state: State<'_, AppState>, guid: String, on: bool) -> CmdResult<()> {
    let c = state.cfg();
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    Ok(plex::set_watchlist(&state.http, &c.client_id, &token, &guid, on).await?)
}

#[tauri::command]
pub async fn plex_set_watched(state: State<'_, AppState>, rating_key: String, watched: bool) -> CmdResult<()> {
    Ok(state.server()?.set_watched(&rating_key, watched).await?)
}

/// Collections où ranger un titre : celles de sa bibliothèque.
#[tauri::command]
pub async fn collection_choices(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.collection_choices(&rating_key).await?)
}

#[tauri::command]
pub async fn add_to_collection(state: State<'_, AppState>, rating_key: String, collection: String) -> CmdResult<()> {
    owner_only(&state, &collection).await?;
    Ok(state.server()?.add_to_collection(&rating_key, &collection).await?)
}

#[tauri::command]
pub async fn create_collection(state: State<'_, AppState>, rating_key: String, title: String) -> CmdResult<()> {
    let title = title.trim();
    if title.is_empty() {
        return Err(anyhow!(crate::i18n::tr("collection.noTitle")).into());
    }
    owner_only(&state, &rating_key).await?;
    Ok(state.server()?.create_collection(&rating_key, title).await?)
}

/// Les collections d'un serveur Plex ne se changent que par son propriétaire ; Jellyfin et Emby en jugent eux-mêmes.
async fn owner_only(state: &AppState, id: &str) -> anyhow::Result<()> {
    if let (media::MediaServer::Plex(_), ..) = state.title_server(id)? {
        state.admin_title(id).await?;
    }
    Ok(())
}

/// Playlists de musique du compte, pour « Ajouter à une playlist » (chacun range dans les siennes).
#[tauri::command]
pub async fn playlist_choices(state: State<'_, AppState>) -> CmdResult<Vec<Item>> {
    Ok(state.server()?.playlist_choices().await?)
}

#[tauri::command]
pub async fn add_to_playlist(state: State<'_, AppState>, rating_key: String, playlist: String) -> CmdResult<()> {
    Ok(state.server()?.add_to_playlist(&rating_key, &playlist).await?)
}

/// `entry` : l'entrée du titre dans la playlist (`Item::playlist_item_id`).
#[tauri::command]
pub async fn remove_from_playlist(state: State<'_, AppState>, playlist: String, entry: String) -> CmdResult<()> {
    Ok(state.server()?.remove_from_playlist(&playlist, &entry).await?)
}

/// `after` : l'entrée qui précédera le titre (Plex ; aucune : en tête) ; `index` : sa nouvelle place (Jellyfin, Emby).
#[tauri::command]
pub async fn move_in_playlist(state: State<'_, AppState>, playlist: String, entry: String, after: Option<String>, index: usize) -> CmdResult<()> {
    Ok(state.server()?.move_in_playlist(&playlist, &entry, after.as_deref(), index).await?)
}

#[tauri::command]
pub async fn create_playlist(state: State<'_, AppState>, rating_key: String, title: String) -> CmdResult<()> {
    let title = title.trim();
    if title.is_empty() {
        return Err(anyhow!(crate::i18n::tr("playlist.noTitle")).into());
    }
    Ok(state.server()?.create_playlist(&rating_key, title).await?)
}

/// « Modifier » une playlist : ce que le compte connecté peut y changer. Une playlist appartient à qui l'a faite, pas à
/// l'administrateur : le serveur juge lui-même du droit de chacun.
#[tauri::command]
pub async fn playlist_info(state: State<'_, AppState>, playlist: String) -> CmdResult<plex_admin::EditInfo> {
    Ok(state.server()?.playlist_info(&playlist).await?)
}

/// Titre et résumé d'une playlist ; absents : inchangés.
#[tauri::command]
pub async fn edit_playlist(state: State<'_, AppState>, playlist: String, title: Option<String>, summary: Option<String>) -> CmdResult<()> {
    let title = title.as_deref().map(str::trim);
    if title == Some("") {
        return Err(anyhow!(crate::i18n::tr("playlist.noTitle")).into());
    }
    Ok(state.server()?.edit_playlist(&playlist, title, summary.as_deref()).await?)
}

#[tauri::command]
pub async fn playlist_covers(state: State<'_, AppState>, playlist: String) -> CmdResult<Vec<plex_admin::ImageChoice>> {
    Ok(state.server()?.playlist_covers(&playlist).await?)
}

/// Pochette d'une playlist : une image proposée, ou l'adresse d'une image du web.
#[tauri::command]
pub async fn set_playlist_cover(state: State<'_, AppState>, playlist: String, url: String) -> CmdResult<()> {
    Ok(state.server()?.set_playlist_cover(&playlist, &url).await?)
}

/// Pochette d'une playlist : une image de l'appareil (`data`, en base64) ou déposée sur la fenêtre (`path`).
#[tauri::command]
pub async fn upload_playlist_cover(state: State<'_, AppState>, playlist: String, data: Option<String>, path: Option<String>) -> CmdResult<()> {
    let bytes = read_image(data, path)?;
    Ok(state.server()?.upload_playlist_cover(&playlist, &bytes).await?)
}
