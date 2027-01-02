//! Mode unifié (Réglages › Compte) : l'activer, choisir ses serveurs et leur ordre, et où lire un titre. Le moteur est
//! dans `unified`.

use crate::config::Member;
use crate::unified::{tag_of, TitleSource};
use crate::*;

/// Un serveur du mode unifié, pour les Réglages.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnifiedServer {
    key: String,
    name: String,
    /// « plex », « jellyfin » ou « emby ».
    brand: &'static str,
    owned: bool,
    /// Nom du propriétaire d'un serveur Plex partagé.
    owner: Option<String>,
    /// Serveur principal : celui de Seerr, de Tracearr et de l'administration.
    main: bool,
    /// Compris dans le mode unifié.
    on: bool,
    /// Répond-il en ce moment ? (Toujours vrai pour un serveur laissé de côté par l'utilisateur.)
    up: bool,
    /// Il n'accepte plus la connexion gardée : il faut s'y reconnecter.
    refused: bool,
}

#[derive(Serialize)]
pub(crate) struct UnifiedStatus {
    enabled: bool,
    servers: Vec<UnifiedServer>,
}

fn status(state: &AppState) -> UnifiedStatus {
    let c = state.cfg();
    let main = c.services_key();
    let servers = c
        .unified_members()
        .into_iter()
        .map(|m| {
            let key = m.server.key();
            UnifiedServer {
                brand: m.server.brand(),
                on: !c.unified.off.contains(&key),
                refused: state.unified.is_refused(&tag_of(&key)),
                up: !state.unified.is_down(&tag_of(&key)),
                main: main.as_ref() == Some(&key),
                name: m.server.name,
                owned: m.owned,
                owner: m.owner,
                key,
            }
        })
        .collect();
    UnifiedStatus { enabled: c.unified.enabled, servers }
}

/// Les serveurs du mode unifié, du préféré au dernier. `check` : chacun est appelé d'abord (il peut être revenu, ou
/// avoir changé d'adresse).
#[tauri::command]
pub async fn unified_status(state: State<'_, AppState>, check: bool) -> CmdResult<UnifiedStatus> {
    if check && state.cfg().unified.enabled {
        // Aucun serveur ne répond : la liste le dit d'elle-même.
        let _ = refresh_unified(&state).await;
    }
    Ok(status(&state))
}

/// Active ou quitte le mode unifié. À l'activation, les serveurs du compte Plex (les siens et ceux qu'on partage avec
/// lui) sont demandés à plex.tv ; ceux de Jellyfin et d'Emby sont les connexions que Maku garde.
#[tauri::command]
pub async fn unified_set(state: State<'_, AppState>, enabled: bool) -> CmdResult<UnifiedStatus> {
    stop_player(&state);
    state.unified.forget();
    state.update_cfg(|c| c.unified.enabled = enabled)?;
    if enabled {
        if let Err(e) = refresh_sources(&state, None).await {
            // plex.tv ne répond pas et aucun autre serveur n'est connu : rien à réunir.
            if state.cfg().unified_members().len() < 2 {
                state.update_cfg(|c| c.unified.enabled = false)?;
                return Err(e.into());
            }
        }
    }
    Ok(status(&state))
}

/// L'ordre de préférence : un titre présent sur plusieurs serveurs se lit sur le premier.
#[tauri::command]
pub fn unified_order(state: State<'_, AppState>, keys: Vec<String>) -> CmdResult<UnifiedStatus> {
    state.update_cfg(|c| c.unified.order = keys)?;
    Ok(status(&state))
}

/// Comprend ou laisse de côté un serveur. Il en reste toujours un.
#[tauri::command]
pub fn unified_include(state: State<'_, AppState>, key: String, on: bool) -> CmdResult<UnifiedStatus> {
    state.update_cfg(|c| {
        c.unified.off.retain(|k| *k != key);
        let others = c.unified_members().iter().map(|m| m.server.key()).filter(|k| *k != key && !c.unified.off.contains(k)).count();
        if !on && others > 0 {
            c.unified.off.push(key);
        }
    })?;
    Ok(status(&state))
}

/// Les bibliothèques du serveur principal, telles qu'il les a : celles que son administrateur analyse ou nettoie.
#[tauri::command]
pub async fn server_sections(state: State<'_, AppState>) -> CmdResult<Vec<Section>> {
    Ok(state.main_server()?.sections().await?)
}

/// Les serveurs où lire un titre, du préféré au dernier (vide hors du mode unifié).
#[tauri::command]
pub async fn title_sources(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<TitleSource>> {
    match state.server()? {
        media::MediaServer::Unified(u) => Ok(u.title_sources(&rating_key).await?),
        _ => Ok(Vec::new()),
    }
}

/// La fiche d'un titre vient d'être modifiée : les listes communes, gardées en mémoire, la relisent.
pub(crate) async fn title_changed(state: &AppState, rating_key: &str) {
    if let Ok(media::MediaServer::Unified(u)) = state.server() {
        // Attendu, mais pas longtemps : la page se recharge juste après, et montrerait sinon l'ancienne affiche.
        let _ = tokio::time::timeout(std::time::Duration::from_secs(3), u.refresh(vec![rating_key.to_owned()])).await;
    }
}

/// Relit chez plex.tv les serveurs du compte et leurs adresses : tous (`only` absent), ou seulement ceux-là. Renvoie
/// vrai si une adresse a changé. Un serveur qui ne répond à aucune garde la dernière connue.
pub(crate) async fn refresh_sources(state: &AppState, only: Option<&[String]>) -> anyhow::Result<bool> {
    let c = state.cfg();
    let Some(token) = c.plex_token.clone() else { return Ok(false) };
    let list = plex::servers(&state.http, &c.client_id, &token).await?;
    let picked = futures::future::join_all(list.iter().map(|r| async {
        let key = format!("plex:{}", r.client_identifier);
        match only {
            Some(keys) if !keys.contains(&key) => None,
            _ => Some(plex::pick_connection(&state.http, &c.client_id, r).await.ok()),
        }
    }))
    .await;
    let mut changed = false;
    let mut away = Vec::new();
    let known = |id: &str| c.unified_members().into_iter().find(|m| m.server.key() == format!("plex:{id}")).map(|m| m.server.uri);
    let mut fresh = Vec::new();
    for (r, picked) in list.into_iter().zip(picked) {
        let before = known(&r.client_identifier);
        if picked == Some(None) {
            away.push(format!("plex:{}", r.client_identifier));
        }
        let found = picked.flatten();
        changed |= found.is_some() && found != before;
        // Jamais joint : une de ses adresses, qui ne répondra pas tout de suite mais permet de le réessayer.
        let Some(uri) = found.or(before).or_else(|| r.connections.first().map(|c| c.uri.clone())) else { continue };
        fresh.push(Member {
            owned: r.owned,
            owner: (!r.owned).then_some(r.source_title).flatten(),
            server: SavedServer { name: r.name, machine_id: r.client_identifier, uri, token: r.access_token.unwrap_or_else(|| token.clone()), kind: String::new(), ..Default::default() },
        });
    }
    if state.cfg().plex_token.as_deref() != Some(token.as_str()) {
        // Autre compte ou autre profil pendant l'attente : cette liste n'est pas la sienne.
        return Ok(false);
    }
    state.update_cfg(|c| {
        for m in &fresh {
            c.set_plex_uri(&m.server.machine_id, m.server.uri.clone());
        }
        c.unified.plex = fresh;
        // Ces connexions servent : elles ne s'oublient pas au bout de trente jours.
        let others = c.unified.others.iter_mut().map(|s| &mut s.used_at);
        for at in [&mut c.jellyfin_saved_at, &mut c.emby_saved_at].into_iter().chain(others).flatten() {
            *at = now_secs();
        }
    })?;
    if let Ok(media::MediaServer::Unified(u)) = state.server() {
        u.mark_away(&away);
        if changed {
            // Nouvelle adresse ou nouveau serveur : la page relit ce qu'elle montre.
            state.unified.notify();
        }
    }
    Ok(changed)
}

/// Tous les serveurs sont appelés ; l'adresse de ceux qui ne répondent pas est cherchée de nouveau. Vrai si une a
/// changé ; erreur si plus aucun ne répond.
pub(crate) async fn refresh_unified(state: &AppState) -> anyhow::Result<bool> {
    let media::MediaServer::Unified(u) = state.server()? else { return Ok(false) };
    let away = u.revive(true).await;
    if away.is_empty() {
        return Ok(false);
    }
    let all = away.len() == u.sources.len();
    match refresh_sources(state, Some(&away)).await {
        Ok(true) => Ok(true),
        _ if all => Err(anyhow!(crate::i18n::tr("unified.noReply"))),
        _ => Ok(false),
    }
}

/// En tâche de fond : les serveurs laissés de côté sont rappelés de temps en temps, de moins en moins souvent tant
/// qu'ils restent absents.
pub(crate) async fn watch_unified(app: AppHandle) {
    let mut wait = 30;
    loop {
        tokio::time::sleep(Duration::from_secs(wait)).await;
        let state = app.state::<AppState>();
        if !state.cfg().unified.enabled || !state.unified.any_down() {
            wait = 30;
            continue;
        }
        let Ok(media::MediaServer::Unified(u)) = state.server() else { continue };
        let away = u.revive(false).await;
        if !away.is_empty() && refresh_sources(&state, Some(&away)).await.is_ok_and(|moved| moved) {
            let _ = u.revive(false).await;
        }
        wait = if state.unified.any_down() { (wait * 2).min(300) } else { 30 };
    }
}
