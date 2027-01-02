//! Tracearr : connexion par le compte du serveur et statistiques de visionnage.

use crate::*;

#[tauri::command]
pub async fn tracearr_configure(state: State<'_, AppState>, url: String) -> CmdResult<()> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !url.is_empty() {
        Tracearr::new(&url, None, None)?;
    }
    *state.tracearr.lock().await = None;
    state.forget_relay_key()?;
    state.update_cfg(|c| {
        c.tracearr_url = (!url.is_empty()).then_some(url);
        c.tracearr_cookies = None;
    })?;
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TracearrLogin {
    handle: String,
    auth_url: String,
}

/// Lance la validation Plex de Tracearr : dans le navigateur (`open`, par défaut), ou pas du tout
/// quand l'interface montre le lien autrement (QR code sur téléviseur, téléphone du relais).
#[tauri::command]
pub async fn tracearr_start_login(app: AppHandle, state: State<'_, AppState>, open: Option<bool>) -> CmdResult<TracearrLogin> {
    let t = state.tracearr().await?;
    let login = t.start_login().await?;
    if open.unwrap_or(true) {
        app.opener().open_url(&login.auth_url, None::<&str>)?;
    }
    Ok(TracearrLogin { handle: login.handle, auth_url: login.auth_url })
}

/// Connexion à Tracearr avec le compte Jellyfin (Quick Connect validé par Maku), sans navigateur.
#[tauri::command]
pub async fn tracearr_jellyfin_login(state: State<'_, AppState>) -> CmdResult<()> {
    let t = state.tracearr().await?;
    // Emby n'a pas Quick Connect : la connexion passe par l'identifiant et le mot de passe (Réglages › Services).
    if needs_password(state.cfg().server.as_ref()) {
        return Err(anyhow::anyhow!(crate::i18n::tr("tracearr.embyNeedsPassword")).into());
    }
    let name = state.cfg().server.map(|s| s.name).unwrap_or_default();
    let crate::media::MediaServer::Jellyfin(jellyfin) = state.main_server()? else {
        return Err(anyhow::anyhow!(crate::i18n::tr("tracearr.jellyfinOnly")).into());
    };
    t.jellyfin_login(&name, &jellyfin).await?;
    state.save_tracearr_cookies(&t)?;
    Ok(())
}

/// Le compte se connecte-t-il à Tracearr par son mot de passe (Emby), et non par Quick Connect (Jellyfin) ?
fn needs_password(server: Option<&config::SavedServer>) -> bool {
    server.is_some_and(config::SavedServer::is_emby)
}

/// Compte Emby : connexion à Tracearr par l'identifiant et le mot de passe Emby, qui ne sont pas gardés.
#[tauri::command]
pub async fn tracearr_emby_login(state: State<'_, AppState>, username: String, password: String) -> CmdResult<()> {
    let Some(server) = state.cfg().server.filter(|s| s.is_emby()) else {
        return Err(anyhow::anyhow!(crate::i18n::tr("tracearr.embyOnly")).into());
    };
    let t = state.tracearr().await?;
    t.emby_login(&server.name, &username, &password).await?;
    state.save_tracearr_cookies(&t)?;
    Ok(())
}

#[tauri::command]
pub async fn tracearr_poll_login(state: State<'_, AppState>, handle: String) -> CmdResult<LoginState> {
    let t = state.tracearr().await?;
    let result = t.check_login(&handle).await?;
    if matches!(result, LoginState::Done) {
        state.save_tracearr_cookies(&t)?;
    }
    Ok(result)
}

#[tauri::command]
pub async fn tracearr_dashboard(state: State<'_, AppState>, timezone: String) -> CmdResult<Dashboard> {
    let t = state.tracearr().await?;
    let media = state.main_server().ok();
    let saved = state.cfg().server;
    let result = t.dashboard(media.as_ref(), saved.as_ref(), &timezone).await;
    answered(&state, &t, result).await
}

/// Les lectures d'une année, pour la rétrospective (voir `Tracearr::year`).
#[tauri::command]
pub async fn tracearr_year(state: State<'_, AppState>, months: Vec<u64>) -> CmdResult<crate::tracearr::Year> {
    let t = state.tracearr().await?;
    let media = state.main_server().ok();
    let saved = state.cfg().server;
    let result = t.year(media.as_ref(), saved.as_ref(), &months).await;
    answered(&state, &t, result).await
}

/// Les images des artistes, films et séries de la rétrospective, dans le même ordre.
#[tauri::command]
pub async fn tracearr_year_art(state: State<'_, AppState>, wanted: Vec<crate::tracearr::Wanted>) -> CmdResult<Vec<Option<crate::tracearr::Art>>> {
    let media = state.main_server().ok();
    Ok(crate::tracearr::year_art(media.as_ref(), &wanted).await)
}

/// Une réponse de Tracearr : sa session prolongée est gardée, une session expirée est oubliée.
async fn answered<T>(state: &AppState, t: &Tracearr, result: anyhow::Result<T>) -> CmdResult<T> {
    match result {
        Ok(d) => {
            state.save_tracearr_cookies(t)?;
            Ok(d)
        }
        Err(e) => {
            // Session expirée : on l'oublie pour reproposer la connexion.
            if e.to_string() == "SESSION_EXPIRED" {
                *state.tracearr.lock().await = None;
                state.update_cfg(|c| c.tracearr_cookies = None)?;
            }
            Err(e.into())
        }
    }
}

#[tauri::command]
pub async fn tracearr_logout(state: State<'_, AppState>) -> CmdResult<()> {
    if let Ok(t) = state.tracearr().await {
        t.logout().await;
    }
    *state.tracearr.lock().await = None;
    state.update_cfg(|c| c.tracearr_cookies = None)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tracearr_par_mot_de_passe_pour_emby_seulement() {
        let server = |kind: &str| config::SavedServer { name: "s".into(), machine_id: "m".into(), uri: String::new(), token: String::new(), kind: kind.into(), ..Default::default() };
        assert!(needs_password(Some(&server("emby"))));
        assert!(!needs_password(Some(&server("jellyfin"))));
        assert!(!needs_password(Some(&server(""))));
        assert!(!needs_password(None));
    }
}
