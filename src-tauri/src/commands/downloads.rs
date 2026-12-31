//! Téléchargements pour la lecture hors ligne (Android, et ordinateur avec mpv) et progression renvoyée au serveur plus tard.

use crate::*;

/// Identifiants d'un téléchargement tels que l'interface les connaît : en mode unifié, avec la marque de leur serveur.
fn marked(state: &AppState, mut items: Vec<offline::Download>) -> Vec<offline::Download> {
    if state.cfg().unified.enabled {
        for d in &mut items {
            let tag = unified::tag_of(&d.server);
            d.rating_key = format!("{tag}~{}", d.rating_key);
            d.group_key = d.group_key.take().map(|k| format!("{tag}~{k}"));
        }
    }
    items
}

/// Téléchargements de l'appareil, avec le dossier où sont leurs fichiers.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OfflineList {
    dir: String,
    items: Vec<offline::Download>,
}

/// Le compte en cours a-t-il le droit de télécharger sur ce serveur (réglé par son administrateur) ?
#[tauri::command]
pub async fn offline_allowed(state: State<'_, AppState>) -> CmdResult<bool> {
    Ok(state.server()?.can_download().await?)
}

#[tauri::command]
pub fn offline_list(state: State<'_, AppState>) -> OfflineList {
    OfflineList { dir: state.offline.dir().to_string_lossy().into_owned(), items: marked(&state, state.offline.list()) }
}

/// Relance la file des téléchargements du serveur en cours (de tous, en mode unifié).
pub(crate) fn offline_kick(app: &AppHandle, state: &AppState) {
    let servers = state.real_servers();
    if !servers.is_empty() {
        state.offline.kick(app.clone(), state.download_http.clone(), servers);
    }
}

#[tauri::command]
pub async fn offline_add(app: AppHandle, state: State<'_, AppState>, requests: Vec<offline::Request>) -> CmdResult<Vec<offline::Download>> {
    // Pas de téléchargement sans le droit donné par l'administrateur du serveur.
    let mut allowed: Vec<String> = Vec::new();
    let mut wanted = Vec::new();
    for mut r in requests {
        let (server, raw, key) = state.title_server(&r.rating_key)?;
        if !allowed.contains(&key) {
            if !server.can_download().await? {
                return Err(anyhow!(crate::i18n::tr("offline.notAllowed")).into());
            }
            allowed.push(key.clone());
        }
        r.rating_key = raw;
        for id in [&mut r.group_key, &mut r.art_key].into_iter().flatten() {
            *id = state.title_server(id)?.1;
        }
        wanted.push((key, r));
    }
    let added = wanted.into_iter().map(|(key, r)| state.offline.add(&key, r)).collect();
    offline_kick(&app, &state);
    Ok(marked(&state, added))
}

#[tauri::command]
pub fn offline_pause(state: State<'_, AppState>, id: String) {
    state.offline.pause(&id);
}

#[tauri::command]
pub fn offline_resume(app: AppHandle, state: State<'_, AppState>, id: String) {
    state.offline.resume(&id);
    offline_kick(&app, &state);
}

#[tauri::command]
pub fn offline_remove(state: State<'_, AppState>, id: String) {
    state.offline.remove(&id);
}

/// Progression d'une lecture hors ligne, renvoyée au serveur plus tard (`offline_sync`).
#[tauri::command]
pub fn offline_progress(state: State<'_, AppState>, id: String, position_ms: u64, watched: bool) {
    state.offline.set_progress(&id, position_ms, watched);
}

/// Serveur joignable : la progression jouée hors ligne lui est renvoyée, et les téléchargements en attente
/// reprennent. Renvoie le nombre de progressions envoyées.
#[tauri::command]
pub async fn offline_sync(app: AppHandle, state: State<'_, AppState>) -> CmdResult<usize> {
    let mut sent = 0;
    for (server, key) in state.real_servers() {
        sent += state.offline.sync(&server, &key).await;
    }
    offline_kick(&app, &state);
    Ok(sent)
}

/// Téléchargement terminé, d'après son identifiant.
fn done(state: &AppState, id: &str) -> anyhow::Result<offline::Download> {
    state
        .offline
        .list()
        .into_iter()
        .find(|d| d.id == id && d.status == offline::Status::Done)
        .ok_or_else(|| anyhow!(crate::i18n::tr("offline.missing")))
}

/// Ordinateur : lit une vidéo téléchargée par mpv, sans le serveur. La progression reste sur l'appareil et lui est
/// renvoyée plus tard (`offline_sync`), comme sur Android.
#[tauri::command]
pub async fn offline_play(app: AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<super::playback::NowPlaying> {
    let d = done(&state, &id)?;
    let turn = state.play_turn.begin();
    let mpv = player::find_mpv(state.cfg().mpv_path.as_deref())?;
    let info = offline::play_info(&d, state.offline.dir());
    let reporter = player::Reporter::Offline { store: state.offline.clone(), id: d.id.clone() };
    let session = uuid::Uuid::new_v4().simple().to_string();
    Ok(super::playback::start_video(app, &state, turn, reporter, mpv, session, d.rating_key, info)?)
}

/// Ordinateur : lit par mpv des titres de musique téléchargés (un album, une playlist), à partir de `index`.
#[tauri::command]
pub async fn offline_play_music(app: AppHandle, state: State<'_, AppState>, ids: Vec<String>, index: usize) -> CmdResult<String> {
    let tracks = ids.iter().map(|id| done(&state, id)).collect::<anyhow::Result<Vec<_>>>()?;
    if tracks.is_empty() {
        return Err(anyhow!(crate::i18n::tr("app.nothingToPlay")).into());
    }
    let turn = state.play_turn.begin();
    let mpv = player::find_mpv(state.cfg().mpv_path.as_deref())?;
    let urls: Vec<String> = tracks.iter().map(|d| state.offline.dir().join(&d.file).to_string_lossy().into_owned()).collect();
    let entries = tracks.iter().zip(&urls).map(|(d, url)| Entry { rating_key: d.rating_key.clone(), duration_ms: d.duration_ms, url: url.clone() }).collect();
    // Le nom que l'interface donne à cette file (`OFFLINE_MUSIC`) : la fin de mpv y est reconnue.
    let session = "offline-music".to_string();
    let start = index.min(urls.len() - 1);
    super::playback::start_player(&state, turn, || player::launch(app, player::Reporter::Silent, mpv, session.clone(), entries, Source::Music { urls, start, offset_ms: 0 }))?;
    Ok(session)
}
