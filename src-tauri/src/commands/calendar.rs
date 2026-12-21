//! Calendrier des sorties : ce que Radarr et Sonarr attendent, lu par Maku Server (`server/src/calendar.rs`).

use crate::*;
use std::time::Instant;

/// Le relais trouvé sur la machine du serveur (ou son absence) vaut cinq minutes : la page ne le cherche pas à chaque visite.
static FOUND: Mutex<Option<(String, Instant, Option<String>)>> = Mutex::new(None);
const FOUND_FOR: Duration = Duration::from_secs(300);

/// Adresses du relais de ce serveur : celle d'un service déjà réglé (Seerr, Tracearr, Kavita), sinon la machine du serveur.
async fn bases(state: &AppState, c: &Config, server: &SavedServer) -> anyhow::Result<Vec<String>> {
    let mut bases: Vec<String> = [c.seerr_url.as_deref(), c.tracearr_url.as_deref(), c.kavita_url.as_deref()]
        .into_iter()
        .flatten()
        .filter_map(maku_server::relay_base)
        .map(str::to_owned)
        .collect();
    bases.dedup();
    if !bases.is_empty() {
        return Ok(bases);
    }
    let key = server.key();
    if let Some((_, _, base)) = FOUND.lock().unwrap().as_ref().filter(|(k, at, _)| *k == key && at.elapsed() < FOUND_FOR) {
        return Ok(base.iter().cloned().collect());
    }
    let pinned = c.relay_keys.get(&key).cloned();
    let found = maku_server::discover(&state.http, server, pinned.as_deref()).await;
    if let Some(pin) = found.as_ref().and_then(|f| f.pin.clone()) {
        state.update_cfg(|c| void(c.relay_keys.insert(key.clone(), pin)))?;
    }
    let base = found.filter(|f| f.info.calendar).map(|f| f.base);
    *FOUND.lock().unwrap() = Some((key, Instant::now(), base.clone()));
    Ok(base.into_iter().collect())
}

/// Les sorties du `start` au `end` (dates « AAAA-MM-JJ », bornes comprises), ou rien si le serveur n'a pas de Maku
/// Server qui propose le calendrier. Les films y sont à leur date de sortie numérique, les épisodes à leur heure de
/// diffusion ; Maku les range par jour.
#[tauri::command]
pub async fn calendar(state: State<'_, AppState>, start: String, end: String) -> CmdResult<Option<Value>> {
    let c = state.cfg();
    let Some(server) = c.server.clone() else { return Ok(None) };
    for base in bases(&state, &c, &server).await? {
        // Seulement le relais de ce serveur : le jeton ne part pas ailleurs.
        let Some(relay) = state.relay_token(&format!("{base}/kavita")).await.ok().flatten() else { continue };
        if relay.is_plugin() {
            // Le plugin Maku de Jellyfin ne propose pas le calendrier.
            continue;
        }
        let resp = state
            .http
            .get(format!("{base}/maku/calendar"))
            .query(&[("start", start.as_str()), ("end", end.as_str())])
            .headers(maku_server::relay_headers(Some(relay)))
            .timeout(Duration::from_secs(30))
            .send()
            .await
            .map_err(|_| anyhow!(crate::i18n::tr("calendar.unreachable")))?;
        match resp.status() {
            // Un Maku Server d'avant le calendrier, ou sans Radarr ni Sonarr.
            reqwest::StatusCode::NOT_FOUND => continue,
            s if s.is_success() => return Ok(Some(resp.json().await.map_err(|_| anyhow!(crate::i18n::tr("calendar.unreachable")))?)),
            _ => return Err(anyhow!(crate::i18n::tr("calendar.unreachable")).into()),
        }
    }
    Ok(None)
}
