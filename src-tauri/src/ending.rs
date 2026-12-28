//! Fin d'un titre : sa dernière position et « vu », de la même façon sur tous les appareils (Apple TV comprise, dont la
//! bibliothèque n'a pas `player`).

use crate::media::MediaServer;
use anyhow::{bail, Result};
use std::time::Duration;

/// Au-delà de cette proportion regardée, l'élément est marqué comme vu.
const WATCHED_RATIO: f64 = 0.9;
/// Temps laissé au serveur pour recevoir la progression pendant la lecture. Au-delà, l'envoi est abandonné : le
/// suivant, dix secondes plus tard, donnera une position plus récente.
pub(crate) const REPORT_TIMEOUT: Duration = Duration::from_secs(8);
/// Pause avant de renvoyer un arrêt qui n'est pas passé.
const RETRY_AFTER: Duration = Duration::from_millis(1500);

/// Vu au-delà de `WATCHED_RATIO`.
pub(crate) fn watched(time_ms: u64, duration_ms: u64) -> bool {
    duration_ms > 0 && time_ms as f64 / duration_ms as f64 >= WATCHED_RATIO
}

/// Fin d'un titre : sa dernière position, puis « vu » / « écouté » au-delà de 90 %, ou s'il est fini pour qui le regarde
/// (`over` : générique commencé). L'arrêt qui n'est pas passé (réseau
/// qui hoquette, serveur qui sort de veille) est renvoyé une fois, et « vu » part même si l'arrêt a échoué : sinon, une
/// seule erreur laissait le titre « à voir » sur tous les appareils.
pub(crate) async fn finished(server: &MediaServer, rating_key: &str, time_ms: u64, duration_ms: u64, session: &str, over: bool) -> Result<()> {
    let stop = || async {
        match tokio::time::timeout(REPORT_TIMEOUT, server.timeline(rating_key, "stopped", time_ms, duration_ms, session)).await {
            Ok(sent) => sent.map(drop),
            Err(_) => bail!("le serveur ne répond pas"),
        }
    };
    let mut sent = stop().await;
    if sent.is_err() {
        tokio::time::sleep(RETRY_AFTER).await;
        sent = stop().await;
    }
    if over || watched(time_ms, duration_ms) {
        server.set_watched(rating_key, true).await?;
    }
    sent
}
