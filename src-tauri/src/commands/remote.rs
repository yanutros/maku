//! Musique entre appareils, par Maku Server (`server/src/remote.rs`) : ce que joue chaque appareil du même compte, et les
//! commandes de l'un vers l'autre. La page décide quoi envoyer et quoi en faire (`src/lib/remote.svelte.ts`).
//!
//! Les titres voyagent avec la marque de leur serveur (« marque~identifiant », comme dans le mode unifié) : un appareil en
//! mode unifié et un autre qui ne l'est pas se comprennent, et un titre d'un autre serveur n'est jamais pris pour un autre.

use super::books::plex_account_header;
use super::calendar::bases;
use crate::unified::{split, tag_of};
use crate::*;

/// L'attente de Maku Server dure 25 s au plus.
const WAIT: Duration = Duration::from_secs(40);
const ASK: Duration = Duration::from_secs(12);

/// Les identifiants de cet appareil, et ceux qui passent par Maku Server.
struct Keys {
    /// Marque du serveur en cours.
    tag: String,
    unified: bool,
}

impl Keys {
    fn out(&self, key: &str) -> String {
        if key.is_empty() || split(key).is_some() {
            key.to_owned()
        } else {
            format!("{}~{key}", self.tag)
        }
    }

    /// Vide : un titre que cet appareil ne peut pas lire (autre serveur que le sien, hors du mode unifié).
    fn back(&self, key: &str) -> String {
        match split(key) {
            Some(_) if self.unified => key.to_owned(),
            Some((tag, raw)) if tag == self.tag => raw.to_owned(),
            _ => String::new(),
        }
    }
}

/// Applique `f` à chaque identifiant de titre de `v` : ce que joue un appareil, ou la musique d'une commande.
fn each_key(v: &mut Value, f: impl Fn(&str) -> String) {
    for name in ["ratingKey", "start"] {
        if let Some(k) = v.get_mut(name) {
            if let Some(new) = k.as_str().map(&f) {
                *k = new.into();
            }
        }
    }
    for k in v.get_mut("keys").and_then(Value::as_array_mut).into_iter().flatten() {
        if let Some(new) = k.as_str().map(&f) {
            *k = new.into();
        }
    }
}

/// Ce qu'a répondu Maku Server ; `None` : ce serveur n'en a pas, ou pas d'assez récent.
async fn call(state: &AppState, build: impl Fn(&str) -> reqwest::RequestBuilder) -> anyhow::Result<Option<reqwest::Response>> {
    let c = state.cfg();
    let Some(server) = c.server.clone() else { return Ok(None) };
    let mut failed = None;
    for base in bases(state, &c, &server, |o| o.remote).await? {
        // Seulement le relais de ce serveur : le jeton ne part pas ailleurs. Le plugin de Jellyfin ne le propose pas.
        let Some(relay) = state.relay_token(&format!("{base}/kavita")).await.ok().flatten().filter(|r| !r.is_plugin()) else { continue };
        let sent = build(&base).headers(maku_server::relay_headers(Some(relay))).headers(plex_account_header(&c)).send().await;
        match sent {
            // Un Maku Server d'avant : il ne connaît pas cette adresse.
            Ok(r) if r.status() == reqwest::StatusCode::NOT_FOUND => continue,
            Ok(r) => return Ok(Some(r)),
            Err(e) => failed = Some(e.without_url()),
        }
    }
    match failed {
        Some(e) => Err(e.into()),
        None => Ok(None),
    }
}

fn keys(state: &AppState) -> Keys {
    let c = state.cfg();
    Keys { tag: c.services_key().map(|k| tag_of(&k)).unwrap_or_default(), unified: c.unified.enabled }
}

/// Cet appareil, et ce qu'il joue (`playing` ; rien sinon). `gone` : il s'en va. Rend faux si le serveur n'a pas de Maku
/// Server qui le propose. L'appareil se présente par son modèle, jamais par son nom, souvent celui de son propriétaire.
#[tauri::command]
pub async fn remote_state(state: State<'_, AppState>, device: String, kind: String, playing: Option<Value>, gone: Option<bool>) -> CmdResult<bool> {
    let ids = keys(&state);
    let mut playing = playing.unwrap_or(Value::Null);
    each_key(&mut playing, |k| ids.out(k));
    let name = crate::device::current().model();
    let body = serde_json::json!({ "device": device, "kind": kind, "name": name, "playing": playing, "gone": gone.unwrap_or(false) });
    let sent = call(&state, |base| state.http.post(format!("{base}/maku/remote/state")).json(&body).timeout(ASK)).await?;
    let Some(sent) = sent else { return Ok(false) };
    sent.error_for_status().map_err(|e| anyhow!(e.without_url()))?;
    Ok(true)
}

/// Attend du nouveau des autres appareils, ou une commande pour celui-ci. `None` : pas de Maku Server qui le propose ;
/// `{ "unknown": true }` : il ne connaît pas (ou plus) cet appareil, qui doit se présenter.
#[tauri::command]
pub async fn remote_wait(state: State<'_, AppState>, device: String, since: u64) -> CmdResult<Option<Value>> {
    let query = [("device", device), ("since", since.to_string())];
    let got = call(&state, |base| state.http.get(format!("{base}/maku/remote/wait")).query(&query).timeout(WAIT)).await?;
    let Some(got) = got else { return Ok(None) };
    if got.status() == reqwest::StatusCode::CONFLICT {
        return Ok(Some(serde_json::json!({ "unknown": true })));
    }
    let mut v: Value = got.error_for_status().map_err(|e| anyhow!(e.without_url()))?.json().await.map_err(|e| anyhow!(e.without_url()))?;
    let ids = keys(&state);
    for (list, field) in [("devices", "playing"), ("commands", "music")] {
        for one in v.get_mut(list).and_then(Value::as_array_mut).into_iter().flatten() {
            if let Some(titles) = one.get_mut(field) {
                each_key(titles, |k| ids.back(k));
            }
        }
    }
    Ok(Some(v))
}

/// Une commande pour un autre appareil. Rend faux s'il n'est plus là.
#[tauri::command]
pub async fn remote_command(state: State<'_, AppState>, order: Value) -> CmdResult<bool> {
    let ids = keys(&state);
    let mut order = order;
    if let Some(music) = order.get_mut("music") {
        each_key(music, |k| ids.out(k));
    }
    let sent = call(&state, |base| state.http.post(format!("{base}/maku/remote/command")).json(&order).timeout(ASK)).await?;
    let Some(sent) = sent else { return Ok(false) };
    sent.error_for_status().map_err(|e| anyhow!(e.without_url()))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn les_titres_voyagent_avec_la_marque_de_leur_serveur() {
        let tag = tag_of("plex:maison");
        let alone = Keys { tag: tag.clone(), unified: false };
        let unified = Keys { tag: tag.clone(), unified: true };
        let mut music = serde_json::json!({ "ratingKey": "12", "start": null, "keys": ["1", format!("{tag}~2"), "0123abcd~3", ""], "title": "12" });
        each_key(&mut music, |k| alone.out(k));
        assert_eq!(music["ratingKey"], format!("{tag}~12"));
        assert_eq!(music["keys"], serde_json::json!([format!("{tag}~1"), format!("{tag}~2"), "0123abcd~3", ""]));
        assert_eq!((&music["start"], &music["title"]), (&Value::Null, &Value::from("12")));

        // De retour sur un appareil sans mode unifié : le titre d'un autre serveur n'est pas pris pour l'un des siens.
        let mut seen = music.clone();
        each_key(&mut seen, |k| alone.back(k));
        assert_eq!(seen["keys"], serde_json::json!(["1", "2", "", ""]));
        each_key(&mut music, |k| unified.back(k));
        assert_eq!(music["keys"], serde_json::json!([format!("{tag}~1"), format!("{tag}~2"), "0123abcd~3", ""]));
        assert_eq!(unified.back("7"), "", "sans marque : on ne sait pas de quel serveur il vient");
    }
}
