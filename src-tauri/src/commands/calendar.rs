//! Calendrier des sorties : ce que Radarr et Sonarr attendent, lu par Maku Server (`server/src/calendar.rs`) ou par le
//! plugin Maku de Jellyfin (`plugins/jellyfin`, même route, à l'adresse du serveur).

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
        if let Some(found) = ask(&state.http, &base, relay, &start, &end).await? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

/// Le calendrier d'un relais (Maku Server, ou le plugin Maku de Jellyfin à l'adresse du serveur), ou rien s'il ne le
/// propose pas : version d'avant le calendrier, ou ni Radarr ni Sonarr réglé.
async fn ask(http: &reqwest::Client, base: &str, relay: maku_server::Relay, start: &str, end: &str) -> anyhow::Result<Option<Value>> {
    let unreachable = || anyhow!(crate::i18n::tr("calendar.unreachable"));
    let resp = http
        .get(format!("{base}/maku/calendar"))
        .query(&[("start", start), ("end", end)])
        .headers(maku_server::relay_headers(Some(relay)))
        .timeout(Duration::from_secs(30))
        .send()
        .await
        .map_err(|_| unreachable())?;
    match resp.status() {
        reqwest::StatusCode::NOT_FOUND => Ok(None),
        s if s.is_success() => Ok(Some(resp.json().await.map_err(|_| unreachable())?)),
        _ => Err(unreachable()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use maku_server::Relay;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Faux relais : répond `status` et `body` à chaque appel, et rend l'adresse et les demandes reçues.
    async fn fake(status: &'static str, body: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let kept = seen.clone();
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else { return };
                let mut buf = vec![0u8; 4096];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                kept.lock().unwrap().push(String::from_utf8_lossy(&buf[..n]).to_lowercase());
                let _ = socket
                    .write_all(format!("HTTP/1.1 {status}\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).as_bytes())
                    .await;
            }
        });
        (base, seen)
    }

    #[tokio::test]
    async fn le_plugin_de_jellyfin_rend_le_calendrier_avec_le_jeton_de_jellyfin() {
        let (base, seen) = fake("200 OK", r#"{"items":[{"kind":"movie","title":"Les Vents d'Ardoise"}],"missing":[]}"#).await;
        let http = reqwest::Client::new();
        let plugin = Relay::Plugin(r#"MediaBrowser Token="jeton""#.into());
        let found = ask(&http, &format!("{base}/Maku"), plugin, "2026-11-02", "2026-11-08").await.unwrap().unwrap();
        assert_eq!(found["items"][0]["title"], "Les Vents d'Ardoise");
        let request = seen.lock().unwrap()[0].clone();
        assert!(request.starts_with("get /maku/maku/calendar?start=2026-11-02&end=2026-11-08 "), "{request}");
        assert!(request.contains("authorization: mediabrowser token=\"jeton\""), "{request}");
        // Le jeton de Jellyfin ne part pas dans l'en-tête de Maku Server, ni l'inverse.
        assert!(!request.contains("x-maku-token"), "{request}");
        let server = Relay::Server("jeton-plex".into());
        ask(&http, &base, server, "2026-11-02", "2026-11-08").await.unwrap().unwrap();
        let request = seen.lock().unwrap()[1].clone();
        assert!(request.starts_with("get /maku/calendar?"), "{request}");
        assert!(request.contains("x-maku-token: jeton-plex") && !request.contains("authorization:"), "{request}");
    }

    #[tokio::test]
    async fn un_relais_sans_calendrier_n_est_pas_une_panne() {
        // Plugin ou Maku Server d'avant le calendrier, ou sans Radarr ni Sonarr : pas de calendrier, sans erreur.
        let (base, _) = fake("404 Not Found", "{}").await;
        let http = reqwest::Client::new();
        assert!(ask(&http, &base, Relay::Plugin("x".into()), "2026-11-02", "2026-11-08").await.unwrap().is_none());
        // Radarr et Sonarr en panne, ou une réponse illisible : une erreur, que la page affiche.
        let (down, _) = fake("502 Bad Gateway", "{}").await;
        assert!(ask(&http, &down, Relay::Plugin("x".into()), "2026-11-02", "2026-11-08").await.is_err());
        let (broken, _) = fake("200 OK", "<html>").await;
        assert!(ask(&http, &broken, Relay::Plugin("x".into()), "2026-11-02", "2026-11-08").await.is_err());
    }
}
