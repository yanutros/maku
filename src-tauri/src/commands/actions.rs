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

/// Supprime un morceau, un album (leurs fichiers partent du disque du serveur) ou une playlist (ses titres restent).
#[tauri::command]
pub async fn delete_title(state: State<'_, AppState>, rating_key: String) -> CmdResult<()> {
    match state.title_server(&rating_key)? {
        (media::MediaServer::Jellyfin(j), id, _) => j.delete_title(&id).await?,
        (media::MediaServer::Plex(p), id, _) => {
            let owner = state.admin_title(&rating_key).await.map(|_| ());
            p.delete_title(&id, owner).await?;
        }
        _ => return Err(anyhow!(crate::i18n::tr("admin.notDeletable")).into()),
    }
    if let media::MediaServer::Unified(u) = state.server()? {
        u.forget_lists();
    }
    Ok(())
}

/// Une playlist Plex d'un serveur dont le compte est propriétaire (seul à pouvoir la partager) : le serveur, la playlist
/// chez lui, et de quoi joindre plex.tv.
struct OwnPlaylist {
    plex: PlexServer,
    playlist: String,
    machine: String,
    client_id: String,
    token: String,
}

impl OwnPlaylist {
    async fn of(state: &AppState, id: &str) -> anyhow::Result<Self> {
        let (plex, playlist) = state.admin_title(id).await?;
        let (_, _, key) = state.title_server(id)?;
        let c = state.cfg();
        Ok(Self {
            plex,
            playlist,
            machine: key.strip_prefix("plex:").ok_or_else(|| anyhow!(crate::i18n::tr("users.plexOnly")))?.to_owned(),
            client_id: c.client_id,
            token: c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("users.ownerOnly")))?,
        })
    }

    fn sharing<'a>(&'a self, state: &'a AppState) -> playlist_share::Sharing<'a> {
        playlist_share::Sharing { http: &state.http, client_id: &self.client_id, token: &self.token, machine: &self.machine, api: playlist_share::PLEX_TV }
    }
}

/// Avec qui une playlist est, ou peut être, partagée.
#[tauri::command]
pub async fn playlist_people(state: State<'_, AppState>, playlist: String) -> CmdResult<Vec<playlist_share::Person>> {
    let own = OwnPlaylist::of(&state, &playlist).await?;
    Ok(own.sharing(&state).people(&own.playlist).await?)
}

/// `user_id` : un ami ou un membre de Plex Home ; sinon `who` : une adresse e-mail ou un nom d'utilisateur Plex.
#[tauri::command]
pub async fn share_playlist(state: State<'_, AppState>, playlist: String, user_id: Option<u64>, who: Option<String>) -> CmdResult<()> {
    let own = OwnPlaylist::of(&state, &playlist).await?;
    let title = own.plex.playlist_title(&own.playlist).await?;
    Ok(own.sharing(&state).grant(&own.playlist, &title, user_id, who.as_deref()).await?)
}

#[tauri::command]
pub async fn unshare_playlist(state: State<'_, AppState>, playlist: String, share_id: u64) -> CmdResult<()> {
    let own = OwnPlaylist::of(&state, &playlist).await?;
    Ok(own.sharing(&state).revoke(&own.playlist, share_id).await?)
}
