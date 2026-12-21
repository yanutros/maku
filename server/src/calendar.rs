//! Calendrier des sorties : ce que Radarr et Sonarr attendent, en lecture seule, pour tout utilisateur du serveur.
//!
//! Les clés d'API de Radarr et de Sonarr donnent tous les droits sur eux : elles restent au relais (`RADARR_KEY`,
//! `SONARR_KEY`). Le relais n'expose ni leur API ni leurs réglages, seulement une liste nettoyée : titre, date,
//! affiche (son adresse publique), numéro d'épisode, et si le fichier est déjà là. Ni chemin de dossier, ni profil.
//!
//! - `GET /maku/calendar?start=AAAA-MM-JJ&end=AAAA-MM-JJ` (jeton du serveur dans `X-Maku-Token`) : les sorties de ces
//!   jours-là, bornes comprises. Un film y figure à sa date de sortie numérique, celle où il devient disponible en
//!   ligne ; un film qui n'en a pas encore n'y figure pas.

use crate::auth::{self, Verdict};
use crate::{App, Shared};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Une réponse sert cinq minutes à tous les utilisateurs : Radarr et Sonarr ne sont pas interrogés à chaque visite.
const FRESH: Duration = Duration::from_secs(300);
/// Plages gardées en mémoire ; au-delà, le cache repart de zéro.
const MAX_ENTRIES: usize = 64;
/// Plage la plus longue qu'on puisse demander, en jours (un mois affiché, et sa marge).
const MAX_DAYS: i64 = 100;

#[derive(Default)]
pub struct Cache(Mutex<HashMap<(String, String), (Instant, Value)>>);

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// Jours écoulés depuis le 1er janvier 1970 pour une date « AAAA-MM-JJ », ou rien si elle n'en est pas une.
pub fn days(date: &str) -> Option<i64> {
    let b = date.as_bytes();
    if b.len() != 10 || b[4] != b'-' || b[7] != b'-' || !b.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit()) {
        return None;
    }
    let (y, m, d): (i64, i64, i64) = (date[0..4].parse().ok()?, date[5..7].parse().ok()?, date[8..10].parse().ok()?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    // Calendrier grégorien (algorithme « days from civil »).
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146_097 + doe - 719_468)
}

/// La date « AAAA-MM-JJ » d'un nombre de jours depuis 1970 (l'inverse de `days`).
pub fn date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// L'adresse publique de l'affiche (celle de TMDB ou de TheTVDB), jamais celle de Radarr ou de Sonarr.
fn poster(images: &Value) -> Option<&str> {
    images
        .as_array()?
        .iter()
        .find(|i| i["coverType"] == "poster")
        .and_then(|i| i["remoteUrl"].as_str())
        .filter(|u| u.starts_with("https://") && u.len() <= 500)
}

fn positive(v: &Value) -> Option<i64> {
    v.as_i64().filter(|n| *n > 0)
}

/// Un film de Radarr, à sa date de sortie numérique, si elle tombe dans la plage.
pub fn movie(m: &Value, first: i64, last: i64) -> Option<Value> {
    let day = m["digitalRelease"].as_str().and_then(|d| d.get(0..10))?;
    let n = days(day)?;
    if n < first || n > last {
        return None;
    }
    Some(json!({
        "kind": "movie",
        "title": m["title"].as_str().filter(|t| !t.is_empty())?,
        "year": positive(&m["year"]),
        "date": day,
        "poster": poster(&m["images"]),
        "tmdbId": positive(&m["tmdbId"]),
        "runtime": positive(&m["runtime"]),
        "available": m["hasFile"].as_bool().unwrap_or(false),
    }))
}

/// Un épisode de Sonarr, à son heure de diffusion.
pub fn episode(e: &Value) -> Option<Value> {
    let at = e["airDateUtc"].as_str().filter(|d| d.len() >= 19 && d.len() <= 32 && d.get(0..10).and_then(days).is_some())?;
    let series = &e["series"];
    let finale = e["finaleType"].as_str().filter(|f| matches!(*f, "season" | "series" | "midseason"));
    Some(json!({
        "kind": "episode",
        "title": series["title"].as_str().filter(|t| !t.is_empty())?,
        "year": positive(&series["year"]),
        "date": at,
        "poster": poster(&series["images"]),
        "tmdbId": positive(&series["tmdbId"]),
        "tvdbId": positive(&series["tvdbId"]),
        "runtime": positive(&e["runtime"]).or_else(|| positive(&series["runtime"])),
        "available": e["hasFile"].as_bool().unwrap_or(false),
        "season": e["seasonNumber"].as_i64()?,
        "episode": e["episodeNumber"].as_i64()?,
        "episodeTitle": e["title"].as_str().filter(|t| !t.is_empty() && *t != "TBA"),
        "finale": finale,
    }))
}

/// Le calendrier d'un des deux services, ou rien s'il ne répond pas.
async fn fetch(app: &App, service: &(String, String), query: &[(&str, String)]) -> Option<Vec<Value>> {
    let (base, key) = service;
    let r = app
        .http
        .get(format!("{base}/api/v3/calendar"))
        .query(query)
        .header("X-Api-Key", key)
        .header("Accept", "application/json")
        .timeout(Duration::from_secs(20))
        .send()
        .await
        .ok()?;
    if !r.status().is_success() {
        return None;
    }
    r.json::<Vec<Value>>().await.ok()
}

pub async fn list(State(app): State<Shared>, headers: HeaderMap, Query(q): Query<HashMap<String, String>>) -> Response {
    if app.cfg.radarr.is_none() && app.cfg.sonarr.is_none() {
        return error(StatusCode::NOT_FOUND, "not found");
    }
    let token = headers.get(crate::proxy::TOKEN_HEADER).and_then(|v| v.to_str().ok()).unwrap_or_default();
    match auth::check(&app, token).await {
        Verdict::Allowed => {}
        Verdict::Denied => return error(StatusCode::UNAUTHORIZED, "not a user of this server"),
        Verdict::Unavailable => return error(StatusCode::BAD_GATEWAY, "media server unreachable"),
    }
    let (Some(start), Some(end)) = (q.get("start"), q.get("end")) else { return error(StatusCode::BAD_REQUEST, "start and end are required") };
    let (Some(first), Some(last)) = (days(start), days(end)) else { return error(StatusCode::BAD_REQUEST, "dates must be YYYY-MM-DD") };
    if last < first || last - first > MAX_DAYS {
        return error(StatusCode::BAD_REQUEST, "invalid range");
    }
    let cache_key = (start.clone(), end.clone());
    if let Some((at, v)) = app.calendar.0.lock().unwrap().get(&cache_key) {
        if at.elapsed() < FRESH {
            return Json(v.clone()).into_response();
        }
    }
    // Un jour de marge de chaque côté : un épisode diffusé tard le soir en temps universel est déjà le lendemain
    // pour certains, et l'inverse. Maku range chaque épisode dans son jour à lui.
    let from = format!("{}T00:00:00Z", date(first - 1));
    let to = format!("{}T23:59:59Z", date(last + 1));
    let range = [("start", from), ("end", to)];
    let movies = async {
        match &app.cfg.radarr {
            Some(s) => fetch(&app, s, &range).await.map(|l| l.iter().filter_map(|m| movie(m, first, last)).collect::<Vec<_>>()),
            None => Some(Vec::new()),
        }
    };
    let episodes = async {
        let mut query = range.to_vec();
        query.push(("includeSeries", "true".into()));
        match &app.cfg.sonarr {
            Some(s) => fetch(&app, s, &query).await.map(|l| l.iter().filter_map(episode).collect::<Vec<_>>()),
            None => Some(Vec::new()),
        }
    };
    let (movies, episodes) = tokio::join!(movies, episodes);
    if movies.is_none() && episodes.is_none() {
        return error(StatusCode::BAD_GATEWAY, "radarr and sonarr unreachable");
    }
    // Un des deux ne répond pas : l'autre est rendu quand même, et Maku le dit.
    let mut missing = Vec::new();
    if movies.is_none() {
        missing.push("radarr");
    }
    if episodes.is_none() {
        missing.push("sonarr");
    }
    let complete = missing.is_empty();
    let mut items: Vec<Value> = movies.unwrap_or_default().into_iter().chain(episodes.unwrap_or_default()).collect();
    items.sort_by(|a, b| a["date"].as_str().cmp(&b["date"].as_str()));
    let out = json!({ "items": items, "missing": missing });
    if complete {
        let mut cache = app.calendar.0.lock().unwrap();
        if cache.len() >= MAX_ENTRIES {
            cache.clear();
        }
        cache.insert(cache_key, (Instant::now(), out.clone()));
    }
    Json(out).into_response()
}
