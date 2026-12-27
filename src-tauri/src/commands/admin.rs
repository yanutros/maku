//! Administration du serveur Plex : modification des métadonnées et des images, réglages, tableau de bord.

use crate::*;

#[tauri::command]
/// Erreur quand plex.tv ne répond pas et qu'aucune réponse n'est connue : l'interface redemande plus tard.
/// Jellyfin et Emby : le compte est-il administrateur du serveur (`Policy.IsAdministrator`) ?
pub async fn plex_is_admin(state: State<'_, AppState>) -> CmdResult<bool> {
    if state.cfg().server.is_some_and(|s| s.is_jellyfin()) {
        return Ok(state.jellyfin_ownership().await.ok_or_else(|| anyhow!(crate::i18n::tr("jellyfin.unreachable")))?);
    }
    Ok(state.plex_ownership().await.ok_or_else(|| anyhow!(crate::i18n::tr("admin.ownerUnknown")))?)
}

/// Le serveur en cours est-il un Jellyfin ou un Emby ?
fn on_jellyfin(state: &AppState) -> bool {
    state.cfg().server.is_some_and(|s| s.is_jellyfin())
}

// ---------- Jellyfin et Emby : catégorie Admin de l'administrateur du serveur ----------

#[tauri::command]
pub async fn jellyfin_server_overview(state: State<'_, AppState>) -> CmdResult<jellyfin::admin::ServerOverview> {
    Ok(state.admin_jellyfin().await?.server_overview().await?)
}

#[tauri::command]
pub async fn jellyfin_activity(state: State<'_, AppState>) -> CmdResult<jellyfin::admin::Activity> {
    Ok(state.admin_jellyfin().await?.activity().await?)
}

#[tauri::command]
pub async fn jellyfin_scheduled_tasks(state: State<'_, AppState>) -> CmdResult<Vec<jellyfin::admin::ScheduledTask>> {
    Ok(state.admin_jellyfin().await?.scheduled_tasks().await?)
}

#[tauri::command]
pub async fn jellyfin_run_task(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    Ok(state.admin_jellyfin().await?.run_task(&id).await?)
}

#[tauri::command]
pub async fn jellyfin_refresh_libraries(state: State<'_, AppState>) -> CmdResult<()> {
    Ok(state.admin_jellyfin().await?.refresh_libraries().await?)
}

#[tauri::command]
pub async fn jellyfin_restart(state: State<'_, AppState>) -> CmdResult<()> {
    Ok(state.admin_jellyfin().await?.restart_server().await?)
}

#[tauri::command]
pub async fn jellyfin_shutdown(state: State<'_, AppState>) -> CmdResult<()> {
    Ok(state.admin_jellyfin().await?.shutdown_server().await?)
}

/// Message affiché chez celui qui regarde, sans arrêter sa lecture.
#[tauri::command]
pub async fn jellyfin_send_message(state: State<'_, AppState>, session_id: String, text: String) -> CmdResult<()> {
    Ok(state.admin_jellyfin().await?.send_message(&session_id, &text).await?)
}

#[tauri::command]
pub async fn plex_account(state: State<'_, AppState>) -> CmdResult<Account> {
    if let Ok(media::MediaServer::Jellyfin(j)) = state.main_server() {
        return Ok(j.account().await?);
    }
    let c = state.cfg();
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    Ok(plex_admin::account(&state.http, &c.client_id, &token).await?)
}

#[tauri::command]
pub async fn plex_edit_info(state: State<'_, AppState>, rating_key: String) -> CmdResult<EditInfo> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    Ok(plex.edit_info(&key).await?)
}

#[tauri::command]
pub async fn plex_edit(
    state: State<'_, AppState>,
    rating_key: String,
    changes: Vec<FieldChange>,
    genres: Option<Vec<String>>,
) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.edit(&key, changes, genres).await?;
    title_changed(&state, &rating_key).await;
    Ok(())
}

#[tauri::command]
pub async fn plex_images(state: State<'_, AppState>, rating_key: String, kind: String) -> CmdResult<Vec<ImageChoice>> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    Ok(plex.images(&key, &kind).await?)
}

/// Image choisie sur l'ordinateur (`data` : son contenu en base64) ou déposée sur la fenêtre (`path`),
/// envoyée comme affiche ou fond d'écran (administrateur). JPEG, PNG ou WebP, 25 Mo au plus.
#[tauri::command]
pub async fn plex_upload_image(state: State<'_, AppState>, rating_key: String, kind: String, data: Option<String>, path: Option<String>) -> CmdResult<()> {
    let bytes = read_image(data, path)?;
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.upload_image(&key, &kind, bytes).await?;
    title_changed(&state, &rating_key).await;
    state.remote_logos.lock().unwrap().clear();
    Ok(())
}

/// Le contenu d'une image envoyée par l'interface (`data`, en base64) ou déposée sur la fenêtre (`path`).
pub(crate) fn read_image(data: Option<String>, path: Option<String>) -> anyhow::Result<Vec<u8>> {
    use base64::Engine;
    let bytes = match (data, path) {
        (Some(b64), _) => base64::engine::general_purpose::STANDARD
            .decode(b64.as_bytes())
            .map_err(|_| anyhow::anyhow!(i18n::tr("admin.badImage")))?,
        (None, Some(p)) => {
            let meta = std::fs::metadata(&p).map_err(|_| anyhow::anyhow!(i18n::tr("admin.badImage")))?;
            if meta.len() > 25 * 1024 * 1024 {
                return Err(anyhow::anyhow!(i18n::tr("admin.badImage")));
            }
            std::fs::read(&p).map_err(|_| anyhow::anyhow!(i18n::tr("admin.badImage")))?
        }
        _ => return Err(anyhow::anyhow!(i18n::tr("admin.badImage"))),
    };
    // Une vraie image, d'après ses premiers octets (et pas n'importe quel fichier déposé).
    let image = bytes.starts_with(&[0xFF, 0xD8, 0xFF])
        || bytes.starts_with(b"\x89PNG")
        || (bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP");
    if !image || bytes.len() > 25 * 1024 * 1024 {
        return Err(anyhow::anyhow!(i18n::tr("admin.badImage")));
    }
    Ok(bytes)
}

#[tauri::command]
pub async fn plex_set_image(state: State<'_, AppState>, rating_key: String, kind: String, url: String) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.set_image(&key, &kind, &url).await?;
    title_changed(&state, &rating_key).await;
    state.remote_logos.lock().unwrap().clear();
    Ok(())
}

#[tauri::command]
pub async fn plex_refresh_metadata(state: State<'_, AppState>, rating_key: String) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.refresh_metadata(&key).await?;
    title_changed(&state, &rating_key).await;
    Ok(())
}

#[tauri::command]
pub async fn plex_analyze(state: State<'_, AppState>, rating_key: String) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    Ok(plex.analyze(&key).await?)
}

#[tauri::command]
pub async fn plex_prefs(state: State<'_, AppState>) -> CmdResult<Vec<Pref>> {
    Ok(state.admin_plex().await?.prefs().await?)
}

#[tauri::command]
pub async fn plex_set_prefs(state: State<'_, AppState>, changes: HashMap<String, String>) -> CmdResult<()> {
    Ok(state.admin_plex().await?.set_prefs(changes).await?)
}

#[tauri::command]
pub async fn plex_sessions(state: State<'_, AppState>) -> CmdResult<Vec<ServerSession>> {
    if on_jellyfin(&state) {
        return Ok(state.admin_jellyfin().await?.server_sessions().await?);
    }
    Ok(state.admin_plex().await?.sessions().await?)
}

// ---------- Une bibliothèque du serveur en cours (menu ⋮) ----------

/// Emby ne documente pas comment nommer la médiathèque à supprimer ni à modifier : rien ne lui est envoyé au hasard.
fn not_on_emby(state: &AppState) -> anyhow::Result<()> {
    if state.cfg().server.is_some_and(|s| s.is_emby()) {
        return Err(anyhow!(crate::i18n::tr("admin.libraryOnEmby")));
    }
    Ok(())
}

#[tauri::command]
pub async fn library_action(state: State<'_, AppState>, key: String, action: plex_admin::LibraryAction) -> CmdResult<()> {
    if on_jellyfin(&state) {
        if action == plex_admin::LibraryAction::Delete {
            not_on_emby(&state)?;
        }
        return Ok(state.admin_jellyfin().await?.library_action(&key, action).await?);
    }
    Ok(state.admin_plex().await?.library_action(&key, action).await?)
}

#[tauri::command]
pub async fn library_settings(state: State<'_, AppState>, key: String) -> CmdResult<plex_admin::LibrarySettings> {
    if on_jellyfin(&state) {
        return Ok(state.admin_jellyfin().await?.virtual_folder(&key).await?);
    }
    Ok(state.admin_plex().await?.library_settings(&key).await?)
}

#[tauri::command]
pub async fn library_edit(state: State<'_, AppState>, key: String, title: String, folders: Vec<String>, options: HashMap<String, String>) -> CmdResult<()> {
    let title = title.trim();
    if title.is_empty() || folders.is_empty() {
        return Err(anyhow!(crate::i18n::tr("admin.libraryIncomplete")).into());
    }
    if on_jellyfin(&state) {
        not_on_emby(&state)?;
        return Ok(state.admin_jellyfin().await?.library_edit(&key, title, &folders).await?);
    }
    Ok(state.admin_plex().await?.library_edit(&key, title, &folders, &options).await?)
}

/// Dossiers du serveur, pour en ajouter un à une bibliothèque.
#[tauri::command]
pub async fn server_folders(state: State<'_, AppState>, path: Option<String>) -> CmdResult<Vec<plex_admin::ServerFolder>> {
    if on_jellyfin(&state) {
        return Ok(state.admin_jellyfin().await?.server_folders(path.as_deref()).await?);
    }
    Ok(state.admin_plex().await?.server_folders(path.as_deref()).await?)
}

/// Débit du serveur (administrateur) : `timespan` 6 secondes, 4 heures, 3 jours, 2 semaines ; depuis `since`.
#[tauri::command]
pub async fn plex_bandwidth(state: State<'_, AppState>, timespan: u32, since: i64) -> CmdResult<plex_admin::Bandwidth> {
    Ok(state.admin_plex().await?.bandwidth(timespan, since).await?)
}

/// Lectures par compte et par type (administrateur).
#[tauri::command]
pub async fn plex_media_stats(state: State<'_, AppState>, timespan: u32, since: i64) -> CmdResult<plex_admin::MediaStats> {
    Ok(state.admin_plex().await?.media_stats(timespan, since).await?)
}

/// Historique des lectures (administrateur) : une page, pour un compte, une bibliothèque ou un titre.
#[tauri::command]
pub async fn plex_history(state: State<'_, AppState>, filter: plex_admin::HistoryFilter) -> CmdResult<plex_admin::History> {
    Ok(state.admin_plex().await?.history(&filter).await?)
}

/// Les titres les plus lus d'un type (administrateur).
#[tauri::command]
pub async fn plex_top_titles(state: State<'_, AppState>, kind: u32, since: i64, account: Option<i64>) -> CmdResult<Vec<plex_admin::TopTitle>> {
    Ok(state.admin_plex().await?.top_titles(kind, since, account).await?)
}

/// Processeur et mémoire du serveur (administrateur).
#[tauri::command]
pub async fn plex_resources(state: State<'_, AppState>) -> CmdResult<Vec<plex_admin::ResourcePoint>> {
    Ok(state.admin_plex().await?.resources().await?)
}

/// Arrête une lecture en cours avec un message (administrateur ; Plex Pass chez Plex).
#[tauri::command]
pub async fn plex_stop_session(state: State<'_, AppState>, session_id: String, reason: String) -> CmdResult<()> {
    if on_jellyfin(&state) {
        return Ok(state.admin_jellyfin().await?.stop_session(&session_id, &reason).await?);
    }
    Ok(state.admin_plex().await?.stop_session(&session_id, &reason).await?)
}

/// « Corriger l'association » : titres proposés par l'agent de Plex (film ou série).
#[tauri::command]
pub async fn plex_matches(state: State<'_, AppState>, rating_key: String, title: Option<String>, year: Option<u32>, artist: Option<String>) -> CmdResult<Vec<MatchResult>> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    Ok(plex.matches(&key, title.as_deref(), year, artist.as_deref()).await?)
}

#[tauri::command]
pub async fn plex_fix_match(state: State<'_, AppState>, rating_key: String, guid: String, name: String, year: Option<u32>) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.fix_match(&key, &guid, &name, year).await?;
    title_changed(&state, &rating_key).await;
    Ok(())
}

#[tauri::command]
pub async fn plex_unmatch(state: State<'_, AppState>, rating_key: String) -> CmdResult<()> {
    let (plex, key) = state.admin_title(&rating_key).await?;
    plex.unmatch(&key).await?;
    title_changed(&state, &rating_key).await;
    Ok(())
}
