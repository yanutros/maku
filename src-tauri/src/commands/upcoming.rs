//! Épisodes d'une saison qui ne sont pas encore sortis, montrés à la suite de ceux du serveur. TMDB les connaît tous
//! (avec la clé de l'utilisateur, sinon par Seerr) ; Jellyfin et Emby gardent parfois les épisodes manquants ; Sonarr,
//! par Maku Server ou le plugin, donne l'heure exacte de diffusion.

use super::calendar::bases;
use crate::*;
use serde_json::json;

/// Au-delà, la page se passe des dates : elle est déjà affichée.
const PATIENCE: Duration = Duration::from_secs(10);
/// Écart admis entre la date de TMDB (pays d'origine) et celle de Sonarr : plus loin, les deux ne comptent pas les
/// épisodes de la même façon, et ce n'est pas le même.
const SAME_EPISODE_DAYS: i64 = 2;

#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Upcoming {
    pub episode: u32,
    pub title: Option<String>,
    pub summary: Option<String>,
    pub still: Option<String>,
    /// Jour de sortie (« AAAA-MM-JJ »).
    pub date: Option<String>,
    /// Heure de diffusion en temps universel, quand elle est connue.
    pub at: Option<String>,
}

fn text(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
}

/// « AAAA-MM-JJ », d'une date seule ou d'un instant.
fn day(v: &Value) -> Option<String> {
    let d = v.as_str()?.get(..10)?;
    number(d).map(|_| d.to_owned())
}

/// Rang d'un jour, pour compter l'écart entre deux dates.
fn number(day: &str) -> Option<i64> {
    let mut parts = day.split('-').map(|p| p.parse::<i64>().ok());
    let (y, m, d) = (parts.next()??, parts.next()??, parts.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let shifted = (m + 9) % 12;
    Some(365 * y + y.div_euclid(4) - y.div_euclid(100) + y.div_euclid(400) + (153 * shifted + 2) / 5 + d)
}

/// Une saison de TMDB, lue chez lui (`air_date`) ou par Seerr (`airDate`).
fn from_tmdb(season: &Value) -> Vec<Upcoming> {
    let either = |e: &Value, a: &str, b: &str| if e[a].is_null() { e[b].clone() } else { e[a].clone() };
    let list = season["episodes"].as_array().map(Vec::as_slice).unwrap_or_default();
    list.iter()
        .filter_map(|e| {
            let still = text(&either(e, "still_path", "stillPath"));
            Some(Upcoming {
                episode: either(e, "episode_number", "episodeNumber").as_u64()? as u32,
                title: text(&e["name"]),
                summary: text(&e["overview"]),
                still: still.map(|s| if s.starts_with('/') { format!("https://image.tmdb.org/t/p/w500{s}") } else { s }),
                date: day(&either(e, "air_date", "airDate")),
                at: None,
            })
        })
        .collect()
}

/// L'heure de Sonarr sur les épisodes connus ; sans autre source, ses épisodes seuls.
fn with_hours(mut known: Vec<Upcoming>, calendar: &Value, tmdb_id: u64, season: u32) -> Vec<Upcoming> {
    let alone = known.is_empty();
    for i in calendar["items"].as_array().into_iter().flatten() {
        if i["kind"] != "episode" || i["tmdbId"].as_u64() != Some(tmdb_id) || i["season"].as_u64() != Some(season.into()) {
            continue;
        }
        let (Some(episode), Some(at), Some(date)) = (i["episode"].as_u64(), text(&i["date"]), day(&i["date"])) else { continue };
        let episode = episode as u32;
        if alone {
            known.push(Upcoming { episode, title: text(&i["episodeTitle"]), date: Some(date), at: Some(at), ..Default::default() });
        } else if let Some(e) = known.iter_mut().find(|e| e.episode == episode) {
            let near = |d: &String| Some((number(d)? - number(&date)?).abs() <= SAME_EPISODE_DAYS);
            if e.date.as_ref().is_none_or(|d| near(d) == Some(true)) {
                e.date = Some(date);
                e.at = Some(at);
            }
        }
    }
    known.sort_by_key(|e| e.episode);
    known
}

/// Ce que TMDB dit de la saison : par la clé de l'utilisateur, sinon par Seerr.
async fn season_of(state: &AppState, c: &Config, tmdb_id: u64, season: u32) -> Vec<Upcoming> {
    if let Some(key) = c.tmdb_key.as_deref() {
        let path = format!("/tv/{tmdb_id}/season/{season}?language={}", i18n::language());
        if let Ok(Ok(r)) = plex::tmdb_get(&state.http, key, &path).send().await.map(|r| r.error_for_status()) {
            let found = from_tmdb(&r.json().await.unwrap_or_default());
            if !found.is_empty() {
                return found;
            }
        }
    }
    let Ok(seerr) = state.seerr().await else { return Vec::new() };
    seerr.tv_season(tmdb_id, season).await.map(|v| from_tmdb(&v)).unwrap_or_default()
}

/// Le calendrier de Sonarr du `start` au `end`, ou rien.
async fn hours(state: &AppState, c: &Config, start: &str, end: &str) -> Value {
    let Some(server) = c.server.clone() else { return Value::Null };
    for base in bases(state, c, &server, |o| o.calendar).await.unwrap_or_default() {
        // Seulement le relais de ce serveur : le jeton ne part pas ailleurs.
        let Some(relay) = state.relay_token(&format!("{base}/kavita")).await.ok().flatten() else { continue };
        if let Ok(Some(found)) = maku_server::calendar(&state.http, &base, relay, start, end).await {
            return found;
        }
    }
    Value::Null
}

/// Les épisodes connus de la saison `season` de la série `show_key` ; la page garde ceux qui ne sont ni sortis ni sur
/// le serveur. Du `start` au `end` (cent jours au plus) : ce qui est demandé au calendrier. Rien n'est une panne ici :
/// une source absente ou muette ne donne simplement pas de dates.
#[tauri::command]
pub async fn upcoming_episodes(state: State<'_, AppState>, show_key: String, season: u32, start: String, end: String) -> CmdResult<Vec<Upcoming>> {
    let c = state.cfg();
    let (server, key, _) = state.title_server(&show_key)?;
    let search = async {
        let id = server.trailer(&key).await.ok().filter(|s| s.tmdb_kind == Some("tv")).and_then(|s| s.tmdb_id?.parse::<u64>().ok());
        let mut found = Vec::new();
        if let Some(id) = id {
            let (known, calendar) = tokio::join!(season_of(&state, &c, id, season), async {
                // Un relais lent ne retient pas les dates de TMDB.
                tokio::time::timeout(PATIENCE / 2, hours(&state, &c, &start, &end)).await.unwrap_or_default()
            });
            found = with_hours(known, &calendar, id, season);
        }
        if let (true, media::MediaServer::Jellyfin(j)) = (found.is_empty(), &server) {
            let missing = j.missing_episodes(&key, season).await.unwrap_or_default();
            found = missing.into_iter().map(|(episode, title, summary, still, date)| Upcoming { episode, title, summary, still, date: day(&json!(date)), at: None }).collect();
        }
        found
    };
    Ok(tokio::time::timeout(PATIENCE, search).await.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn une_saison_de_tmdb_se_lit_chez_lui_comme_par_seerr() {
        let direct = json!({ "episodes": [
            { "episode_number": 3, "name": "La Digue", "overview": "", "air_date": "2027-01-07", "still_path": "/d.jpg" },
            { "episode_number": 4, "name": "", "overview": "Le vent tourne.", "air_date": null, "still_path": null },
            { "name": "sans numéro" }
        ] });
        let seerr = json!({ "episodes": [
            { "episodeNumber": 3, "name": "La Digue", "overview": "", "airDate": "2027-01-07", "stillPath": "/d.jpg" },
            { "episodeNumber": 4, "name": "", "overview": "Le vent tourne.", "airDate": "" }
        ] });
        let found = from_tmdb(&direct);
        assert_eq!(found, from_tmdb(&seerr));
        assert_eq!(found.len(), 2);
        assert_eq!(found[0], Upcoming { episode: 3, title: Some("La Digue".into()), still: Some("https://image.tmdb.org/t/p/w500/d.jpg".into()), date: Some("2027-01-07".into()), ..Default::default() });
        assert_eq!((found[1].title.as_deref(), found[1].summary.as_deref(), found[1].date.as_deref()), (None, Some("Le vent tourne."), None));
        assert!(from_tmdb(&Value::Null).is_empty());
    }

    #[test]
    fn l_heure_de_sonarr_va_au_bon_episode() {
        let known = || from_tmdb(&json!({ "episodes": [
            { "episode_number": 3, "air_date": "2027-01-31" }, { "episode_number": 4, "air_date": "2027-03-01" }, { "episode_number": 5 }, { "episode_number": 6, "air_date": "2027-03-15" }
        ] }));
        let item = |id: u64, season: u32, episode: u32, date: &str| json!({ "kind": "episode", "tmdbId": id, "season": season, "episode": episode, "date": date });
        let calendar = json!({ "items": [
            item(7, 2, 3, "2027-02-01T02:00:00Z"),
            // Quatre jours d'écart : la numérotation n'est pas la même.
            item(7, 2, 4, "2027-03-05T02:00:00Z"),
            item(7, 2, 5, "2027-03-08T02:00:00Z"),
            // Une autre série, une autre saison, un film.
            item(8, 2, 6, "2027-03-15T02:00:00Z"),
            item(7, 1, 6, "2027-03-15T02:00:00Z"),
            json!({ "kind": "movie", "tmdbId": 7, "season": 2, "episode": 6, "date": "2027-03-15" }),
        ] });
        let found = with_hours(known(), &calendar, 7, 2);
        let seen: Vec<_> = found.iter().map(|e| (e.episode, e.date.as_deref(), e.at.is_some())).collect();
        assert_eq!(seen, [(3, Some("2027-02-01"), true), (4, Some("2027-03-01"), false), (5, Some("2027-03-08"), true), (6, Some("2027-03-15"), false)]);
        // Ni clé TMDB ni Seerr : les épisodes de Sonarr, dans l'ordre.
        let alone = with_hours(Vec::new(), &json!({ "items": [item(7, 2, 5, "2027-03-08T02:00:00Z"), item(7, 2, 3, "2027-02-01T02:00:00Z")] }), 7, 2);
        assert_eq!(alone.iter().map(|e| e.episode).collect::<Vec<_>>(), [3, 5]);
        // Pas de calendrier : les dates de TMDB restent.
        assert_eq!(with_hours(known(), &Value::Null, 7, 2), known());
    }

    #[test]
    fn jours_comptes_d_un_mois_et_d_une_annee_a_l_autre() {
        let gap = |a: &str, b: &str| number(b).unwrap() - number(a).unwrap();
        assert_eq!((gap("2026-12-31", "2027-01-01"), gap("2027-02-28", "2027-03-01"), gap("2028-02-28", "2028-03-01")), (1, 1, 2));
        assert!(number("2027-13-01").is_none() && number("bientôt").is_none());
    }
}
