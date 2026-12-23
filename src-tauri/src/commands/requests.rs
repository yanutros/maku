//! Seerr : connexion, découverte, fiches et demandes de films et de séries.

use crate::*;

/// Enregistre l'adresse de Seerr et s'y connecte avec le compte Plex (adresse vide = désactivé).
#[tauri::command]
pub async fn seerr_configure(state: State<'_, AppState>, url: String) -> CmdResult<()> {
    let url = url.trim().trim_end_matches('/').to_string();
    let mut slot = state.seerr.lock().await;
    state.forget_relay_key()?;
    if url.is_empty() {
        *slot = None;
        state.update_cfg(|c| c.set_seerr(None, None))?;
        return Ok(());
    }
    let relay = state.relay_token(&url).await?;
    let seerr = Seerr::connect(&url, state.cfg().plex_token, None, relay).await?;
    state.update_cfg(|c| c.set_seerr(Some(url), None))?;
    *slot = Some(Arc::new(seerr));
    Ok(())
}

/// Adresse de Seerr reçue d'une invitation : s'y connecte quand rien n'est à saisir (compte Plex, plugin Maku de
/// Jellyfin). Renvoie `false` s'il faut l'identifiant et le mot de passe du serveur (Emby, Jellyfin sans le plugin) :
/// l'adresse est gardée en attendant `seerr_configure_jellyfin`.
#[tauri::command]
pub async fn seerr_invited(state: State<'_, AppState>, url: String) -> CmdResult<bool> {
    let url = url.trim().trim_end_matches('/').to_string();
    let mut slot = state.seerr.lock().await;
    state.forget_relay_key()?;
    let relay = state.relay_token(&url).await?;
    let c = state.cfg();
    let passwords = c.server.as_ref().is_some_and(config::SavedServer::is_jellyfin);
    let Some(seerr) = Seerr::connect_invited(&url, c.plex_token, passwords, relay).await? else {
        state.update_cfg(|c| c.seerr_pending = Some(url))?;
        return Ok(false);
    };
    state.update_cfg(|c| c.set_seerr(Some(url), None))?;
    *slot = Some(Arc::new(seerr));
    Ok(true)
}

/// Enregistre l'adresse de Seerr et s'y connecte avec un compte Jellyfin : seule la session est gardée.
#[tauri::command]
pub async fn seerr_configure_jellyfin(state: State<'_, AppState>, url: String, username: String, password: String) -> CmdResult<()> {
    let url = url.trim().trim_end_matches('/').to_string();
    let mut slot = state.seerr.lock().await;
    state.forget_relay_key()?;
    let relay = state.relay_token(&url).await?;
    let seerr = Seerr::connect_jellyfin(&url, username.trim(), &password, relay).await?;
    let cookies = seerr.saved_cookies();
    state.update_cfg(|c| c.set_seerr(Some(url), cookies))?;
    *slot = Some(Arc::new(seerr));
    Ok(())
}

#[tauri::command]
pub async fn seerr_search(state: State<'_, AppState>, query: String, page: u32) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.search(&query, page).await?)
}

#[tauri::command]
pub async fn seerr_trending(state: State<'_, AppState>, page: u32) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.trending(page).await?)
}

#[tauri::command]
pub async fn seerr_details(state: State<'_, AppState>, media_type: String, tmdb_id: u64) -> CmdResult<SeerrDetail> {
    Ok(state.seerr().await?.details(&media_type, tmdb_id).await?)
}

#[tauri::command]
pub async fn seerr_related(
    state: State<'_, AppState>,
    media_type: String,
    tmdb_id: u64,
    relation: String,
) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.related(&media_type, tmdb_id, &relation).await?)
}

#[tauri::command]
pub async fn seerr_person_credits(state: State<'_, AppState>, person_id: u64) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.person_credits(person_id).await?)
}

#[tauri::command]
pub async fn seerr_slider(state: State<'_, AppState>, slider: Slider, page: u32) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.slider(slider, page).await?)
}

#[tauri::command]
pub async fn seerr_discover(state: State<'_, AppState>, media_type: String, query: DiscoverQuery, page: u32) -> CmdResult<DiscoverPage> {
    Ok(state.seerr().await?.discover(&media_type, &query, page).await?)
}

#[tauri::command]
pub async fn seerr_discover_genres(state: State<'_, AppState>, media_type: String) -> CmdResult<Vec<DiscoverGenre>> {
    Ok(state.seerr().await?.discover_genres(&media_type).await?)
}

/// Studios (films) ou chaînes (séries) de la page Découvrir.
#[tauri::command]
pub async fn seerr_discover_companies(state: State<'_, AppState>, media_type: String) -> CmdResult<Vec<Company>> {
    Ok(state.seerr().await?.discover_companies(&media_type).await?)
}

/// Plateformes d'un pays, pour le filtre « Disponible sur ».
#[tauri::command]
pub async fn seerr_discover_providers(state: State<'_, AppState>, media_type: String, region: String) -> CmdResult<Vec<Company>> {
    Ok(state.seerr().await?.discover_providers(&media_type, &region).await?)
}

#[tauri::command]
pub async fn seerr_recent_requests(state: State<'_, AppState>) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.recent_requests().await?)
}

#[tauri::command]
pub async fn seerr_watchlist(state: State<'_, AppState>) -> CmdResult<Vec<SeerrMedia>> {
    Ok(state.seerr().await?.watchlist().await?)
}

#[tauri::command]
pub async fn seerr_tv_seasons(state: State<'_, AppState>, tmdb_id: u64) -> CmdResult<Vec<SeerrSeason>> {
    Ok(state.seerr().await?.tv_seasons(tmdb_id).await?)
}

#[tauri::command]
pub async fn seerr_request(
    state: State<'_, AppState>,
    media_type: String,
    tmdb_id: u64,
    seasons: Option<Vec<u32>>,
    options: Option<RequestOptions>,
) -> CmdResult<()> {
    Ok(state.seerr().await?.create_request(&media_type, tmdb_id, seasons, options.unwrap_or_default()).await?)
}

/// Le compte Seerr connecté choisit le serveur, le profil de qualité et le dossier de ses demandes.
#[tauri::command]
pub async fn seerr_can_advanced(state: State<'_, AppState>) -> CmdResult<bool> {
    Ok(state.seerr().await?.can_advanced().await?)
}

/// Où en est un titre demandé : son état et ses téléchargements.
#[tauri::command]
pub async fn seerr_progress(state: State<'_, AppState>, media_type: String, tmdb_id: u64) -> CmdResult<seerr::Progress> {
    Ok(state.seerr().await?.progress(&media_type, tmdb_id).await?)
}

// ---------- Signalements ----------

/// Un titre de la bibliothèque tel que Seerr le désigne.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SeerrTitle {
    media_type: &'static str,
    tmdb_id: u64,
}

/// Film ou série de la bibliothèque (pour un épisode ou une saison : la clé de sa série) → son identifiant TMDB.
#[tauri::command]
pub async fn seerr_title(state: State<'_, AppState>, rating_key: String) -> CmdResult<SeerrTitle> {
    let source = state.server()?.trailer(&rating_key).await?;
    match (source.tmdb_kind, source.tmdb_id.and_then(|id| id.parse().ok())) {
        (Some(media_type), Some(tmdb_id)) => Ok(SeerrTitle { media_type, tmdb_id }),
        _ => Err(anyhow!(crate::i18n::tr("seerr.titleUnknown")).into()),
    }
}

#[tauri::command]
pub async fn seerr_issue_rights(state: State<'_, AppState>) -> CmdResult<seerr::IssueRights> {
    Ok(state.seerr().await?.issue_rights().await?)
}

#[tauri::command]
pub async fn seerr_issues(state: State<'_, AppState>, filter: String, skip: u32, take: u32) -> CmdResult<seerr::IssuePage> {
    Ok(state.seerr().await?.issues(&filter, skip, take).await?)
}

#[tauri::command]
pub async fn seerr_open_issues(state: State<'_, AppState>) -> CmdResult<u64> {
    Ok(state.seerr().await?.open_issues().await?)
}

#[tauri::command]
pub async fn seerr_title_issues(state: State<'_, AppState>, media_type: String, tmdb_id: u64) -> CmdResult<Vec<seerr::SeerrIssue>> {
    Ok(state.seerr().await?.title_issues(&media_type, tmdb_id).await?)
}

#[tauri::command]
pub async fn seerr_issue_create(state: State<'_, AppState>, issue: seerr::NewIssue) -> CmdResult<()> {
    Ok(state.seerr().await?.create_issue(issue).await?)
}

#[tauri::command]
pub async fn seerr_issue_comment(state: State<'_, AppState>, id: u64, message: String) -> CmdResult<()> {
    Ok(state.seerr().await?.comment_issue(id, &message).await?)
}

#[tauri::command]
pub async fn seerr_issue_resolve(state: State<'_, AppState>, id: u64, resolved: bool) -> CmdResult<()> {
    Ok(state.seerr().await?.set_issue_resolved(id, resolved).await?)
}

#[tauri::command]
pub async fn seerr_issue_comment_edit(state: State<'_, AppState>, id: u64, message: String) -> CmdResult<()> {
    Ok(state.seerr().await?.edit_issue_comment(id, &message).await?)
}

#[tauri::command]
pub async fn seerr_issue_comment_delete(state: State<'_, AppState>, id: u64) -> CmdResult<()> {
    Ok(state.seerr().await?.delete_issue_comment(id).await?)
}

#[tauri::command]
pub async fn seerr_issue_delete(state: State<'_, AppState>, id: u64) -> CmdResult<()> {
    Ok(state.seerr().await?.delete_issue(id).await?)
}

// ---------- Gestion des demandes (administrateur de Seerr) ----------

/// Le compte Seerr connecté gère les demandes de tout le monde (administrateur de Seerr).
#[tauri::command]
pub async fn seerr_can_manage(state: State<'_, AppState>) -> CmdResult<bool> {
    Ok(state.seerr().await?.can_manage().await?)
}

#[tauri::command]
pub async fn seerr_requests(state: State<'_, AppState>, filter: String, skip: u32, take: u32) -> CmdResult<RequestPage> {
    Ok(state.seerr().await?.requests(&filter, skip, take).await?)
}

#[tauri::command]
pub async fn seerr_request_counts(state: State<'_, AppState>) -> CmdResult<RequestCounts> {
    Ok(state.seerr().await?.request_counts().await?)
}

#[tauri::command]
pub async fn seerr_request_status(state: State<'_, AppState>, id: u64, approve: bool) -> CmdResult<()> {
    Ok(state.seerr().await?.set_request_status(id, approve).await?)
}

#[tauri::command]
pub async fn seerr_request_retry(state: State<'_, AppState>, id: u64) -> CmdResult<()> {
    Ok(state.seerr().await?.retry_request(id).await?)
}

#[tauri::command]
pub async fn seerr_request_delete(state: State<'_, AppState>, id: u64) -> CmdResult<()> {
    Ok(state.seerr().await?.delete_request(id).await?)
}

#[tauri::command]
pub async fn seerr_request_update(state: State<'_, AppState>, id: u64, changes: RequestChanges) -> CmdResult<()> {
    Ok(state.seerr().await?.update_request(id, changes).await?)
}

#[tauri::command]
pub async fn seerr_arr_servers(state: State<'_, AppState>, media_type: String) -> CmdResult<Vec<ArrServer>> {
    Ok(state.seerr().await?.arr_servers(&media_type).await?)
}

#[tauri::command]
pub async fn seerr_arr_options(state: State<'_, AppState>, media_type: String, server_id: u64) -> CmdResult<ArrOptions> {
    Ok(state.seerr().await?.arr_options(&media_type, server_id).await?)
}
