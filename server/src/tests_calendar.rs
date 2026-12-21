//! Calendrier des sorties par le relais, face à un faux Plex, un faux Radarr et un faux Sonarr.

use super::*;
use axum::extract::Request;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use std::sync::atomic::{AtomicUsize, Ordering};

async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
    });
    format!("http://{addr}")
}

/// Faux Plex : seul le jeton « bon » ouvre la liste des bibliothèques.
async fn fake_plex() -> String {
    serve(
        Router::new()
            .route(
                "/library/sections",
                get(|h: HeaderMap| async move {
                    if h.get("x-plex-token").is_some_and(|t| t == "bon") {
                        StatusCode::OK
                    } else {
                        StatusCode::UNAUTHORIZED
                    }
                }),
            )
            .route("/identity", get(|| async { Json(json!({ "MediaContainer": { "machineIdentifier": "abc123" } })) })),
    )
    .await
}

/// Ce qu'un faux service a reçu : nombre d'appels, et la dernière requête (clé, plage demandée).
#[derive(Default)]
struct Seen {
    calls: AtomicUsize,
    last: std::sync::Mutex<String>,
}

/// Faux Radarr ou Sonarr : rend `body` à qui présente la clé `key`, et note ce qu'il reçoit.
async fn fake_arr(key: &'static str, body: Value, seen: Arc<Seen>) -> String {
    serve(Router::new().route(
        "/api/v3/calendar",
        get(move |req: Request| {
            let (body, seen) = (body.clone(), seen.clone());
            async move {
                seen.calls.fetch_add(1, Ordering::SeqCst);
                *seen.last.lock().unwrap() = req.uri().query().unwrap_or_default().to_owned();
                if req.headers().get("x-api-key").is_some_and(|k| k == key) {
                    Json(body).into_response()
                } else {
                    StatusCode::UNAUTHORIZED.into_response()
                }
            }
        }),
    ))
    .await
}

fn movies() -> Value {
    json!([
        {
            "title": "Les Échos du Nord", "year": 2026, "tmdbId": 9001, "runtime": 95, "hasFile": false, "monitored": true,
            "inCinemas": "2026-09-02T00:00:00Z", "digitalRelease": "2026-12-22T00:00:00Z", "physicalRelease": "2027-01-20T00:00:00Z",
            "path": "/data/films/Les Echos du Nord (2026)", "qualityProfileId": 4, "rootFolderPath": "/data/films",
            "images": [
                { "coverType": "fanart", "url": "/MediaCover/1/fanart.jpg", "remoteUrl": "https://image.example/fanart.jpg" },
                { "coverType": "poster", "url": "/MediaCover/1/poster.jpg?lastWrite=1", "remoteUrl": "https://image.example/echos.jpg" }
            ]
        },
        // Au cinéma dans la plage, mais sa sortie numérique est plus tard : il n'y figure pas.
        { "title": "Ondes Courtes", "year": 2026, "tmdbId": 9002, "hasFile": false, "inCinemas": "2026-12-23T00:00:00Z", "digitalRelease": "2027-03-01T00:00:00Z", "images": [] },
        // Pas encore de date de sortie numérique.
        { "title": "Mécanique Céleste", "year": 2026, "tmdbId": 9003, "hasFile": false, "inCinemas": "2026-12-24T00:00:00Z", "images": [] }
    ])
}

fn episodes() -> Value {
    let series = json!({
        "title": "Station Polaris", "year": 2024, "tvdbId": 7001, "tmdbId": 8001, "runtime": 52, "path": "/data/series/Station Polaris",
        "images": [{ "coverType": "poster", "url": "/MediaCover/3/poster.jpg", "remoteUrl": "https://image.example/polaris.jpg" }]
    });
    json!([
        { "seriesId": 3, "seasonNumber": 2, "episodeNumber": 5, "title": "Aurore", "airDateUtc": "2026-12-21T20:00:00Z", "hasFile": true, "monitored": true, "runtime": 0, "episodeFileId": 44, "series": series },
        { "seriesId": 3, "seasonNumber": 2, "episodeNumber": 6, "title": "TBA", "airDateUtc": "2026-12-24T20:00:00Z", "hasFile": false, "finaleType": "season", "runtime": 61, "series": series },
        // Sans heure de diffusion : rien à ranger.
        { "seriesId": 3, "seasonNumber": 2, "episodeNumber": 7, "title": "Sans date", "hasFile": false, "series": series }
    ])
}

struct Relay {
    base: String,
    http: reqwest::Client,
    radarr: Arc<Seen>,
    sonarr: Arc<Seen>,
}

/// Le relais, avec un Radarr et un Sonarr ; `sonarr_key` : la clé que le relais présente à Sonarr (qui attend « cle-s »).
async fn relay_with(sonarr_key: &str) -> Relay {
    let plex = fake_plex().await;
    let (radarr, sonarr) = (Arc::new(Seen::default()), Arc::new(Seen::default()));
    let r = fake_arr("cle-r", movies(), radarr.clone()).await;
    let s = fake_arr("cle-s", episodes(), sonarr.clone()).await;
    let sonarr_key = sonarr_key.to_owned();
    let cfg = Config::from_env(|k| match k {
        "PLEX_URL" => Some(plex.clone()),
        "RADARR_URL" => Some(format!("{r}/")),
        "RADARR_KEY" => Some("cle-r".into()),
        "SONARR_URL" => Some(s.clone()),
        "SONARR_KEY" => Some(sonarr_key.clone()),
        _ => None,
    })
    .unwrap();
    Relay { base: serve(app(cfg).unwrap()).await, http: reqwest::Client::new(), radarr, sonarr }
}

async fn calendar(r: &Relay, query: &str, token: Option<&str>) -> reqwest::Response {
    let mut req = r.http.get(format!("{}/maku/calendar?{query}", r.base));
    if let Some(t) = token {
        req = req.header("X-Maku-Token", t);
    }
    req.send().await.unwrap()
}

const WEEK: &str = "start=2026-12-21&end=2026-12-27";

#[tokio::test]
async fn annonce_dans_info() {
    let r = relay_with("cle-s").await;
    let v: Value = r.http.get(format!("{}/maku/info", r.base)).send().await.unwrap().json().await.unwrap();
    assert_eq!(v["calendar"], true);
    assert_eq!((v["seerr"].as_bool(), v["kavita"].as_bool()), (Some(false), Some(false)));
}

#[tokio::test]
async fn refuse_sans_bon_jeton() {
    let r = relay_with("cle-s").await;
    assert_eq!(calendar(&r, WEEK, None).await.status(), 401);
    assert_eq!(calendar(&r, WEEK, Some("mauvais")).await.status(), 401);
    // Radarr et Sonarr ne sont pas interrogés pour un inconnu.
    assert_eq!((r.radarr.calls.load(Ordering::SeqCst), r.sonarr.calls.load(Ordering::SeqCst)), (0, 0));
}

#[tokio::test]
async fn rend_une_liste_nettoyee() {
    let r = relay_with("cle-s").await;
    let resp = calendar(&r, WEEK, Some("bon")).await;
    assert_eq!(resp.status(), 200);
    let text = resp.text().await.unwrap();
    // Ni chemin de dossier, ni profil, ni adresse d'image interne, ni clé.
    for secret in ["/data/", "path", "qualityProfile", "rootFolder", "MediaCover", "cle-r", "cle-s", "episodeFileId"] {
        assert!(!text.contains(secret), "{secret} : {text}");
    }
    let v: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(v["missing"], json!([]));
    let items = v["items"].as_array().unwrap();
    // Dans l'ordre des dates : l'épisode du 21, le film du 22, l'épisode du 24.
    assert_eq!(items.len(), 3, "{text}");
    assert_eq!(
        items[0],
        json!({
            "kind": "episode", "title": "Station Polaris", "year": 2024, "date": "2026-12-21T20:00:00Z", "poster": "https://image.example/polaris.jpg",
            "tmdbId": 8001, "tvdbId": 7001, "runtime": 52, "available": true, "season": 2, "episode": 5, "episodeTitle": "Aurore", "finale": null
        })
    );
    // Le film : à sa sortie numérique, en date seule.
    assert_eq!(
        items[1],
        json!({
            "kind": "movie", "title": "Les Échos du Nord", "year": 2026, "date": "2026-12-22", "poster": "https://image.example/echos.jpg",
            "tmdbId": 9001, "runtime": 95, "available": false
        })
    );
    // Final de saison ; un titre « TBA » n'en est pas un.
    assert_eq!((items[2]["finale"].as_str(), items[2]["episodeTitle"].as_str(), items[2]["runtime"].as_i64()), (Some("season"), None, Some(61)));
}

#[tokio::test]
async fn demande_un_jour_de_marge_et_garde_la_reponse() {
    let r = relay_with("cle-s").await;
    assert_eq!(calendar(&r, WEEK, Some("bon")).await.status(), 200);
    let radarr = r.radarr.last.lock().unwrap().clone();
    assert!(radarr.contains("start=2026-12-20T00%3A00%3A00Z") && radarr.contains("end=2026-12-28T23%3A59%3A59Z"), "{radarr}");
    assert!(!radarr.contains("includeSeries"), "{radarr}");
    let sonarr = r.sonarr.last.lock().unwrap().clone();
    assert!(sonarr.contains("includeSeries=true") && sonarr.contains("start=2026-12-20T00"), "{sonarr}");
    // Une deuxième visite dans les cinq minutes ne les interroge pas de nouveau ; une autre plage, si.
    assert_eq!(calendar(&r, WEEK, Some("bon")).await.status(), 200);
    assert_eq!((r.radarr.calls.load(Ordering::SeqCst), r.sonarr.calls.load(Ordering::SeqCst)), (1, 1));
    assert_eq!(calendar(&r, "start=2026-12-28&end=2027-01-03", Some("bon")).await.status(), 200);
    assert_eq!(r.radarr.calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn un_service_en_panne_n_empeche_pas_l_autre() {
    // Sonarr refuse la clé du relais.
    let r = relay_with("mauvaise-cle").await;
    let v: Value = calendar(&r, WEEK, Some("bon")).await.json().await.unwrap();
    assert_eq!(v["missing"], json!(["sonarr"]));
    assert_eq!(v["items"].as_array().unwrap().len(), 1);
    // Une réponse incomplète n'est pas gardée : la visite suivante réessaie.
    calendar(&r, WEEK, Some("bon")).await;
    assert_eq!(r.sonarr.calls.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn refuse_les_plages_invalides() {
    let r = relay_with("cle-s").await;
    for query in ["", "start=2026-12-21", "start=2026-12-21&end=hier", "start=2026-12-27&end=2026-12-21", "start=2026-01-01&end=2026-12-31", "start=2026-13-01&end=2026-13-02", "start=2026-12-21T00:00:00Z&end=2026-12-27"] {
        assert_eq!(calendar(&r, query, Some("bon")).await.status(), 400, "{query}");
    }
    assert_eq!(r.radarr.calls.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn absent_sans_radarr_ni_sonarr() {
    let plex = fake_plex().await;
    let cfg = Config::from_env(|k| match k {
        "PLEX_URL" => Some(plex.clone()),
        "SEERR_URL" => Some("http://127.0.0.1:9".into()),
        _ => None,
    })
    .unwrap();
    let base = serve(app(cfg).unwrap()).await;
    let http = reqwest::Client::new();
    assert_eq!(http.get(format!("{base}/maku/calendar?{WEEK}")).header("X-Maku-Token", "bon").send().await.unwrap().status(), 404);
    let v: Value = http.get(format!("{base}/maku/info")).send().await.unwrap().json().await.unwrap();
    assert_eq!(v["calendar"], false);
}

#[test]
fn dates() {
    assert_eq!(calendar::days("1970-01-01"), Some(0));
    assert_eq!(calendar::days("2026-12-21"), Some(20_808));
    assert_eq!(calendar::days("2024-02-29").map(calendar::date).as_deref(), Some("2024-02-29"));
    for d in [-1, 0, 59, 11_016, 20_808, 20_819] {
        assert_eq!(calendar::days(&calendar::date(d)), Some(d));
    }
    assert_eq!(calendar::date(20_808 + 11), "2027-01-01");
    assert_eq!(calendar::days("2026-1-01"), None);
    assert_eq!(calendar::days("2026/12/21"), None);
}

#[test]
fn configuration() {
    let env = |pairs: &'static [(&'static str, &'static str)]| move |k: &str| pairs.iter().find(|(n, _)| *n == k).map(|(_, v)| (*v).to_owned());
    // Radarr seul suffit à lancer le relais ; l'adresse et la clé vont ensemble.
    let c = Config::from_env(env(&[("PLEX_URL", "http://p"), ("RADARR_URL", "http://r:7878/"), ("RADARR_KEY", "abc123")])).unwrap();
    assert_eq!(c.radarr, Some(("http://r:7878".into(), "abc123".into())));
    assert_eq!(c.sonarr, None);
    assert!(Config::from_env(env(&[("PLEX_URL", "http://p"), ("SONARR_URL", "http://s:8989")])).is_err());
    assert!(Config::from_env(env(&[("PLEX_URL", "http://p"), ("SONARR_KEY", "abc")])).is_err());
    assert!(Config::from_env(env(&[("PLEX_URL", "http://p"), ("RADARR_URL", "http://r"), ("RADARR_KEY", "a b")])).is_err());
}
