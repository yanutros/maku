//! Services annexes : clé TMDB, et Maku Server trouvé sur le réseau local.

use crate::*;

/// Enregistre l'adresse de Tracearr ; la session précédente est oubliée.
/// Enregistre (après vérification) ou retire la clé TMDB ; les logos déjà cherchés le sont à nouveau.
#[tauri::command]
pub async fn tmdb_configure(state: State<'_, AppState>, key: String) -> CmdResult<()> {
    let key = key.trim().to_string();
    if !key.is_empty() {
        plex::tmdb_check(&state.http, &key)
            .await
            .map_err(|_| anyhow!(crate::i18n::tr("tmdb.invalidKey")))?;
    }
    state.update_cfg(|c| c.tmdb_key = (!key.is_empty()).then_some(key))?;
    state.remote_logos.lock().unwrap().clear();
    Ok(())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RelayFound {
    url: String,
    seerr: bool,
    tracearr: bool,
    /// Le plugin Maku de Jellyfin, et non Maku Server.
    plugin: bool,
    /// Des adresses manquantes ont été remplies par celles du relais.
    applied: bool,
}

/// Cherche le relais Maku Server sur la machine du serveur. Trouvé, il remplit les adresses de Seerr et
/// de Tracearr qui manquent : Seerr seulement s'il accepte le compte Plex (avec Jellyfin et Emby, il
/// demande un mot de passe : l'adresse est proposée dans les Réglages), Tracearr en attendant sa connexion.
#[tauri::command]
pub async fn relay_discover(state: State<'_, AppState>) -> CmdResult<Option<RelayFound>> {
    let c = state.cfg();
    let Some(server) = c.server.clone() else { return Ok(None) };
    let pinned = c.relay_keys.get(&server.key()).cloned();
    let Some(found) = maku_server::discover(&state.http, &server, pinned.as_deref()).await else { return Ok(None) };
    Ok(Some(apply_relay(&state, &server, found, false).await?))
}

/// « Maku Server est déjà installé » : le relais à l'adresse que donne l'administrateur, là où Maku ne le cherche pas
/// (autre machine, autre port, proxy inverse). Il remplit Seerr et Tracearr comme s'il avait été trouvé tout seul.
#[tauri::command]
pub async fn relay_use(state: State<'_, AppState>, url: String) -> CmdResult<RelayFound> {
    let server = state.cfg().server.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    let found = maku_server::locate(&state.http, &url, &server).await.map_err(|m| {
        anyhow!(match m {
            maku_server::Missing::Nobody => crate::i18n::tr("app.relayNobody"),
            maku_server::Missing::OtherServer => crate::i18n::tr_with("app.relayOther", &[("server", &server.name)]),
        })
    })?;
    // L'utilisateur désigne le relais : la clé d'un relais précédent est oubliée.
    state.forget_relay_key()?;
    Ok(apply_relay(&state, &server, found, true).await?)
}

/// Remplit les adresses de Seerr et de Tracearr qui manquent avec celles du relais. `given` : l'administrateur en a
/// donné l'adresse ; celle de Seerr est alors gardée même s'il reste à s'y connecter.
async fn apply_relay(state: &AppState, server: &SavedServer, found: maku_server::Found, given: bool) -> anyhow::Result<RelayFound> {
    let maku_server::Found { base, info, pin } = found;
    let c = state.cfg();
    // Première rencontre d'un relais qui a une clé : elle est retenue avant qu'un jeton ne lui parte.
    if let Some(key) = pin {
        state.update_cfg(|c| void(c.relay_keys.insert(server.key(), key)))?;
    }
    let mut applied = false;
    // Avec Jellyfin, Seerr demande un mot de passe, sauf par le plugin Maku (il agit sous le compte de l'utilisateur).
    if info.seerr && c.seerr_url.is_none() && (!server.is_jellyfin() || info.plugin) {
        let url = format!("{base}/seerr");
        let relay = if info.plugin {
            maku_server::Relay::Plugin(crate::jellyfin::authorization(server.device(&c.client_id), Some(&server.token)))
        } else {
            maku_server::Relay::Server(server.token.clone())
        };
        if let Ok(seerr) = Seerr::connect(&url, c.plex_token.clone(), None, Some(relay)).await {
            let mut slot = state.seerr.lock().await;
            state.update_cfg(|c| c.set_seerr(Some(url), None))?;
            *slot = Some(Arc::new(seerr));
            applied = true;
        }
    }
    if given && info.seerr && !applied && c.seerr_url.is_none() {
        state.update_cfg(|c| c.seerr_pending = Some(format!("{base}/seerr")))?;
    }
    if info.tracearr && c.tracearr_url.is_none() {
        *state.tracearr.lock().await = None;
        state.update_cfg(|c| {
            c.tracearr_url = Some(format!("{base}/tracearr"));
            c.tracearr_cookies = None;
        })?;
        applied = true;
    }
    Ok(RelayFound { url: base, seerr: info.seerr, tracearr: info.tracearr, plugin: info.plugin, applied })
}
