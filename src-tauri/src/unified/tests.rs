use super::*;
use crate::jellyfin::JellyfinServer;
use crate::plex::PlexServer;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Faux serveur : chaque demande reçoit la réponse du plus long début de chemin connu (un nombre : ce refus-là ; 404
/// sinon). `stop` le fait
/// disparaître du réseau.
struct Fake {
    base: String,
    seen: Arc<Mutex<Vec<String>>>,
    task: tokio::task::JoinHandle<()>,
}

impl Fake {
    async fn start(routes: Vec<(&str, Value)>) -> Fake {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let routes: Vec<(String, Value)> = routes.into_iter().map(|(p, v)| (p.to_owned(), v)).collect();
        let log = seen.clone();
        let task = tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = vec![0u8; 16384];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let text = String::from_utf8_lossy(&buf[..n]).into_owned();
                let line = text.lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let path = line.split(' ').nth(1).unwrap_or_default().to_owned();
                log.lock().unwrap().push(line);
                let found = routes.iter().filter(|(p, _)| path.starts_with(p.as_str())).max_by_key(|(p, _)| p.len());
                let (status, body) = match found {
                    Some((_, v)) if v.is_u64() => (format!("{v} Refus"), "{}".into()),
                    Some((_, v)) => ("200 OK".to_owned(), v.to_string()),
                    None => ("404 Not Found".to_owned(), "{}".into()),
                };
                let answer = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
                let _ = s.write_all(answer.as_bytes()).await;
            }
        });
        Fake { base, seen, task }
    }

    async fn stop(&mut self) {
        self.task.abort();
        let _ = (&mut self.task).await;
    }

    fn asked(&self, what: &str) -> bool {
        self.seen.lock().unwrap().iter().any(|l| l.contains(what))
    }

    fn plex(&self, name: &str) -> Source {
        let http = reqwest::Client::new();
        source(name, "plex", MediaServer::Plex(PlexServer { http, base: self.base.clone(), token: "t".into(), client_id: "c".into(), tracks: Default::default() }))
    }

    fn jellyfin(&self, name: &str) -> Source {
        let http = reqwest::Client::new();
        let server = JellyfinServer { http, base: self.base.clone(), token: "t".into(), user_id: "u".into(), client_id: "c".into(), tracks: Default::default() };
        source(name, "jellyfin", MediaServer::Jellyfin(server))
    }
}

fn source(name: &str, brand: &'static str, server: MediaServer) -> Source {
    Source { tag: tag_of(name), key: name.into(), name: name.into(), brand, machine_id: name.into(), manage: false, server }
}

fn list(items: Vec<Value>) -> Value {
    json!({ "MediaContainer": { "totalSize": items.len(), "Metadata": items } })
}

fn sections(list: &[(&str, &str)]) -> Value {
    let of = |(key, kind): &(&str, &str)| json!({ "key": key, "type": kind, "title": format!("{kind} {key}") });
    json!({ "MediaContainer": { "Directory": list.iter().map(of).collect::<Vec<_>>() } })
}

fn film(key: &str, title: &str, year: u32, id: &str) -> Value {
    json!({ "ratingKey": key, "type": "movie", "title": title, "year": year, "Guid": [{ "id": id }],
            "Media": [{ "videoResolution": "1080", "Part": [{ "id": 1, "key": format!("/library/parts/{key}/file.mkv") }] }] })
}

/// `film` avec des champs en plus.
fn with(mut item: Value, more: Value) -> Value {
    item.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
    item
}

fn episode(key: &str, show: &str, season: &str, s: u32, e: u32) -> Value {
    with(film(key, &format!("Épisode {e}"), 2024, &format!("tvdb://{s}{e}")), json!({
        "type": "episode", "parentIndex": s, "index": e, "grandparentTitle": "Brume", "parentRatingKey": season, "grandparentRatingKey": show,
    }))
}

fn season(key: &str, show: &str, n: u32) -> Value {
    json!({ "ratingKey": key, "type": "season", "title": format!("Saison {n}"), "index": n, "parentTitle": "Brume", "parentRatingKey": show, "leafCount": 2 })
}

fn unified(sources: Vec<Source>) -> Unified {
    Unified::new(sources, None, Default::default())
}

fn id(server: &str, key: &str) -> String {
    format!("{}~{key}", tag_of(server))
}

fn keys(items: &[Item]) -> Vec<&str> {
    items.iter().map(|i| i.rating_key.as_str()).collect()
}

async fn until(what: impl Fn() -> bool) {
    for _ in 0..200 {
        if what() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("jamais arrivé");
}

/// Deux serveurs Plex et un Jellyfin : « Sable Rouge » est sur les trois, « Les Marées » chez Ami seulement.
async fn three() -> (Fake, Fake, Fake) {
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("1", "movie"), ("2", "show")])),
        ("/library/sections/1/all", list(vec![film("10", "Sable Rouge", 2026, "imdb://tt1"), film("11", "Cendres", 2020, "imdb://tt2")])),
        ("/library/sections/2/all", list(vec![])),
        ("/library/metadata/10", list(vec![film("10", "Sable Rouge", 2026, "imdb://tt1")])),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/library/sections", sections(&[("5", "movie"), ("6", "artist")])),
        ("/library/sections/5/all", list(vec![with(film("50", "Red Sand", 2026, "imdb://tt1"), json!({ "viewCount": 1, "lastViewedAt": 1700000000 })), film("51", "Les Marées", 2022, "imdb://tt3")])),
        ("/library/metadata/50", list(vec![film("50", "Red Sand", 2026, "imdb://tt1")])),
        ("/library/metadata/51", list(vec![film("51", "Les Marées", 2022, "imdb://tt3")])),
        ("/:/scrobble", json!({})),
        ("/identity", json!({ "MediaContainer": { "machineIdentifier": "ami" } })),
    ])
    .await;
    let jelly = Fake::start(vec![
        ("/Users/u/Views", json!({ "Items": [{ "Id": "f", "Name": "Films", "CollectionType": "movies", "Type": "CollectionFolder" }] })),
        ("/Users/u/Items?", json!({ "TotalRecordCount": 1, "Items": [{ "Id": "90", "Type": "Movie", "Name": "Sable rouge", "ProductionYear": 2026, "ProviderIds": { "Imdb": "tt1" }, "UserData": { "Played": false } }] })),
        ("/Users/u/PlayedItems/90", json!({})),
    ])
    .await;
    (home, friend, jelly)
}

#[tokio::test]
async fn une_seule_bibliotheque_de_films_sans_doublon() {
    let (home, friend, jelly) = three().await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami"), jelly.jellyfin("salon")]);
    // Une bibliothèque par genre, d'où qu'elle vienne ; pas deux « Films ».
    let kinds: Vec<(String, String)> = u.sections().await.unwrap().into_iter().map(|s| (s.key, s.kind)).collect();
    assert_eq!(kinds, [("u:movie", "movie"), ("u:show", "show"), ("u:artist", "artist")].map(|(a, b)| (a.to_owned(), b.to_owned())));

    let page = u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    assert_eq!(page.total, 3);
    assert_eq!(keys(&page.items), [id("maison", "11"), id("ami", "51"), id("maison", "10")]);
    // Vu chez Ami : vu partout.
    assert!(page.items[2].watched);
    assert_eq!(page.items[2].origin.as_ref().unwrap().name, "maison");
    assert_eq!(page.items[1].origin.as_ref().unwrap().name, "ami");

    // La suite de la liste, puis un filtre par serveur.
    let rest = u.section_items(MOVIES, 2, 50, None, None, None, &[]).await.unwrap();
    assert_eq!((keys(&rest.items), rest.total), (vec![id("maison", "10").as_str()], 3));
    let only = |tag: String| vec![("server".to_owned(), tag)];
    let salon = u.section_items(MOVIES, 0, 50, None, None, None, &only(tag_of("salon"))).await.unwrap();
    assert_eq!(keys(&salon.items), [id("maison", "10")]);
    let letters: u32 = u.first_characters(MOVIES, None, None, &[]).await.unwrap().iter().map(|l| l.size).sum();
    assert_eq!(letters, 3);

    // Les serveurs où lire le titre, du préféré au dernier.
    let sources = u.title_sources(&id("maison", "10")).await.unwrap();
    assert_eq!(sources.iter().map(|s| (s.name.as_str(), s.rating_key.clone())).collect::<Vec<_>>(), [("maison", id("maison", "10")), ("ami", id("ami", "50")), ("salon", id("salon", "90"))]);
}

#[tokio::test]
async fn l_ordre_choisi_decide_du_serveur() {
    let (home, friend, jelly) = three().await;
    let u = unified(vec![jelly.jellyfin("salon"), friend.plex("ami"), home.plex("maison")]);
    let page = u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    assert_eq!(keys(&page.items), [id("maison", "11"), id("ami", "51"), id("salon", "90")]);
}

#[tokio::test]
async fn un_serveur_injoignable_ne_gene_pas_les_autres() {
    let (mut home, friend, jelly) = three().await;
    home.stop().await;
    let shared = Arc::new(Shared::default());
    let u = Unified::new(vec![home.plex("maison"), friend.plex("ami"), jelly.jellyfin("salon")], None, shared.clone());
    let started = Instant::now();
    let page = u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    assert_eq!(keys(&page.items), [id("ami", "51"), id("ami", "50")]);
    assert!(started.elapsed() < Duration::from_secs(10), "{:?}", started.elapsed());
    assert!(shared.is_down(&tag_of("maison")) && !shared.is_down(&tag_of("ami")));
    assert!(u.on_deck().await.is_err(), "les autres n'ont pas cette route dans ce test");

    // Personne ne répond : une erreur, et pas une liste vide.
    let alone = unified(vec![home.plex("maison")]);
    assert!(alone.section_items(MOVIES, 0, 50, None, None, None, &[]).await.is_err());
}

#[tokio::test]
async fn le_serveur_tombe_apres_coup_et_revient() {
    let (mut home, friend, jelly) = three().await;
    let shared = Arc::new(Shared::default());
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let count = calls.clone();
    let _ = shared.changed.set(Box::new(move || void(count.fetch_add(1, std::sync::atomic::Ordering::Relaxed))));
    let u = Unified::new(vec![friend.plex("ami"), home.plex("maison"), jelly.jellyfin("salon")], None, shared.clone());
    u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    home.stop().await;

    // La lecture demandée chez un serveur tombé part sur une autre copie.
    let info = u.play_info(&id("maison", "10"), None, None, None).await.unwrap();
    assert!(info.url.starts_with(&friend.base), "{}", info.url);
    // Et la progression suit : elle va au serveur qui lit vraiment.
    let (source, raw) = u.playing(&id("maison", "10")).unwrap();
    assert_eq!((source.name.as_str(), raw.as_str()), ("ami", "50"));
    assert!(shared.is_down(&tag_of("maison")));
    // Un titre qui n'est que là n'a pas d'autre copie.
    assert!(u.play_info(&id("maison", "11"), None, None, None).await.is_err());

    // « ami » répond à l'appel, « maison » toujours pas.
    u.set_aside(&u.sources[0]);
    assert_eq!(u.revive(false).await, ["maison"]);
    assert!(!shared.is_down(&tag_of("ami")));
    assert_eq!(calls.load(std::sync::atomic::Ordering::Relaxed), 1);
}

fn void<T>(_: T) {}

#[tokio::test]
async fn recherche_dans_une_bibliotheque_commune() {
    let (home, friend, jelly) = three().await;
    let u = unified(vec![friend.plex("ami"), home.plex("maison"), jelly.jellyfin("salon")]);
    u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    // Le film des trois serveurs n'y est qu'une fois.
    let found = u.search_section(MOVIES, "movie", "sable").await.unwrap();
    let mut titles: Vec<&str> = found.iter().map(|i| i.title.as_str()).collect();
    titles.sort_unstable();
    assert_eq!(titles, ["Cendres", "Les Marées", "Red Sand"]);
    // Chaque serveur cherche dans ses bibliothèques de films, et dans aucune autre.
    assert!(home.asked("/library/sections/1/all?type=1&title=sable") && friend.asked("/library/sections/5/all?type=1&title=sable"));
    assert!(jelly.asked("ParentId=f&searchTerm=sable"));
    assert!(!home.asked("/library/sections/2/all?type=") && !friend.asked("/library/sections/6/all?type="));
    // Un film trouvé là où l'on cherche des séries n'est pas montré.
    assert!(u.search_section(MOVIES, "show", "sable").await.unwrap().is_empty());
}

#[tokio::test]
async fn vu_est_envoye_a_tous_les_serveurs_du_titre() {
    let (home, friend, jelly) = three().await;
    let u = unified(vec![friend.plex("ami"), home.plex("maison"), jelly.jellyfin("salon")]);
    u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    u.set_watched(&id("ami", "50"), true).await.unwrap();
    assert!(friend.asked("/:/scrobble?identifier=com.plexapp.plugins.library&key=50"));
    until(|| home.asked("/:/scrobble?identifier=com.plexapp.plugins.library&key=10") && jelly.asked("POST /Users/u/PlayedItems/90")).await;
    // Le film qui n'est pas celui-là n'est pas touché.
    assert!(!friend.asked("key=51"));
}

/// « Brume » : la maison a la saison 1 (épisodes 1 et 2), l'ami les épisodes 1 à 3 et la saison 2.
async fn series() -> (Fake, Fake) {
    let show = |key: &str, leaves: u32| json!({ "ratingKey": key, "type": "show", "title": "Brume", "year": 2024, "leafCount": leaves, "viewedLeafCount": 0, "Guid": [{ "id": "tvdb://9" }] });
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("2", "show")])),
        ("/library/sections/2/all", list(vec![show("20", 2)])),
        ("/library/metadata/20", list(vec![show("20", 2)])),
        ("/library/metadata/20/children", list(vec![season("21", "20", 1)])),
        ("/library/metadata/20/allLeaves", list(vec![episode("211", "20", "21", 1, 1), episode("212", "20", "21", 1, 2)])),
        ("/library/metadata/21/children", list(vec![episode("211", "20", "21", 1, 1), episode("212", "20", "21", 1, 2)])),
        ("/library/metadata/212", list(vec![episode("212", "20", "21", 1, 2)])),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/library/sections", sections(&[("7", "show")])),
        ("/library/sections/7/all", list(vec![show("70", 4)])),
        ("/library/metadata/70", list(vec![show("70", 4)])),
        ("/library/metadata/70/children", list(vec![season("71", "70", 1), season("72", "70", 2)])),
        ("/library/metadata/70/allLeaves", list(vec![episode("711", "70", "71", 1, 1), episode("712", "70", "71", 1, 2), episode("713", "70", "71", 1, 3), episode("721", "70", "72", 2, 1)])),
        ("/library/metadata/71/children", list(vec![with(episode("711", "70", "71", 1, 1), json!({ "viewCount": 1 })), episode("712", "70", "71", 1, 2), episode("713", "70", "71", 1, 3)])),
        ("/library/metadata/72/children", list(vec![episode("721", "70", "72", 2, 1)])),
        ("/library/metadata/713", list(vec![episode("713", "70", "71", 1, 3)])),
    ])
    .await;
    (home, friend)
}

#[tokio::test]
async fn les_episodes_manquants_viennent_de_l_autre_serveur() {
    let (home, friend) = series().await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    let shows = u.section_items(SHOWS, 0, 50, None, None, None, &[]).await.unwrap();
    assert_eq!(keys(&shows.items), [id("maison", "20")]);

    let seasons = u.children(&id("maison", "20")).await.unwrap();
    assert_eq!(keys(&seasons), [id("maison", "21"), id("ami", "72")]);
    // La saison prise ailleurs reste dans la série ouverte.
    assert_eq!(seasons[1].show_key, Some(id("maison", "20")));

    let episodes = u.children(&id("maison", "21")).await.unwrap();
    assert_eq!(keys(&episodes), [id("maison", "211"), id("maison", "212"), id("ami", "713")]);
    assert!(episodes[0].watched, "vu chez Ami");
    assert_eq!((episodes[2].season_key.clone(), episodes[2].show_key.clone()), (Some(id("maison", "21")), Some(id("maison", "20"))));

    // La fiche de l'épisode pris ailleurs mène à la même série, et l'épisode suivant passe d'un serveur à l'autre.
    let detail = u.metadata(&id("ami", "713")).await.unwrap();
    assert_eq!(detail.item.show_key, Some(id("maison", "20")));
    let beside = u.adjacent(&id("maison", "212")).await.unwrap();
    assert_eq!((beside.prev, beside.next), (Some(id("maison", "211")), Some(id("ami", "713"))));
    let beside = u.adjacent(&id("ami", "713")).await.unwrap();
    assert_eq!((beside.prev, beside.next), (Some(id("maison", "212")), Some(id("ami", "721"))));

    let there: Vec<String> = u.title_sources(&id("maison", "212")).await.unwrap().into_iter().map(|s| s.name).collect();
    assert_eq!(there, ["maison", "ami"]);
}

/// Ouverte chez le deuxième serveur, la liste des serveurs commence quand même par le préféré.
#[tokio::test]
async fn les_serveurs_d_un_episode_vont_du_prefere_au_dernier() {
    let (home, friend) = series().await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    u.section_items(SHOWS, 0, 50, None, None, None, &[]).await.unwrap();
    u.children(&id("ami", "70")).await.unwrap();
    u.children(&id("ami", "71")).await.unwrap();
    let there: Vec<String> = u.title_sources(&id("ami", "711")).await.unwrap().into_iter().map(|s| s.name).collect();
    assert_eq!(there, ["maison", "ami"]);
}

#[tokio::test]
async fn une_serie_reste_ouverte_quand_son_serveur_tombe() {
    let (mut home, friend) = series().await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    u.section_items(SHOWS, 0, 50, None, None, None, &[]).await.unwrap();
    home.stop().await;
    let seasons = u.children(&id("maison", "20")).await.unwrap();
    assert_eq!(keys(&seasons), [id("ami", "71"), id("ami", "72")]);
    assert_eq!(u.metadata(&id("maison", "20")).await.unwrap().item.title, "Brume");
}

#[tokio::test]
async fn la_lecture_reprend_ou_l_autre_serveur_s_est_arrete() {
    let seen = |key: &str, offset: u64, at: u64| with(film(key, "Sable Rouge", 2026, "imdb://tt1"), json!({ "viewOffset": offset, "lastViewedAt": at }));
    let one = |section: &'static str, item: Value| {
        let key = item["ratingKey"].as_str().unwrap().to_owned();
        (section, key, item)
    };
    let mut servers = Vec::new();
    for (section, key, item) in [one("1", seen("10", 60_000, 1_700_000_000)), one("5", seen("50", 900_000, 1_700_009_000))] {
        let (all, page) = (format!("/library/sections/{section}/all"), format!("/library/metadata/{key}"));
        servers.push(Fake::start(vec![("/library/sections", sections(&[(section, "movie")])), (&all, list(vec![item.clone()])), (&page, list(vec![item]))]).await);
    }
    let u = unified(vec![servers[0].plex("maison"), servers[1].plex("ami")]);
    u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    // Arrêté en dernier chez Ami : la copie de la maison reprend là, et celle d'Ami aussi.
    assert_eq!(u.play_info(&id("maison", "10"), None, None, None).await.unwrap().offset_ms, 900_000);
    assert_eq!(u.play_info(&id("ami", "50"), None, None, None).await.unwrap().offset_ms, 900_000);
}

/// La deuxième version et la piste choisies sur un serveur ne disent rien de celles d'un autre.
#[tokio::test]
async fn une_autre_copie_se_lit_avec_ses_propres_versions() {
    let two = |key: &str| with(film(key, "Sable Rouge", 2026, "imdb://tt1"), json!({ "Media": [{ "Part": [{ "key": "/parts/un" }] }, { "Part": [{ "key": "/parts/deux" }] }] }));
    let server = |section: &'static str, key: &'static str| {
        let (all, page) = (format!("/library/sections/{section}/all"), format!("/library/metadata/{key}"));
        async move { Fake::start(vec![("/library/sections", sections(&[(section, "movie")])), (&all, list(vec![two(key)])), (&page, list(vec![two(key)]))]).await }
    };
    let (mut home, friend) = (server("1", "10").await, server("5", "50").await);
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap();
    assert!(u.play_info(&id("maison", "10"), Some(1), None, None).await.unwrap().url.contains("/parts/deux"));
    home.stop().await;
    let info = u.play_info(&id("maison", "10"), Some(1), Some(7), None).await.unwrap();
    assert!(info.url.starts_with(&friend.base) && info.url.contains("/parts/un"), "{}", info.url);
}

#[tokio::test]
async fn une_connexion_refusee_se_voit_et_s_oublie_avec_un_nouveau_jeton() {
    let (home, _, _) = three().await;
    let closed = Fake::start(vec![("/library/sections", json!(401))]).await;
    let shared = Arc::new(Shared::default());
    let u = Unified::new(vec![home.plex("maison"), closed.plex("ami")], None, shared.clone());
    assert_eq!(u.section_items(MOVIES, 0, 50, None, None, None, &[]).await.unwrap().total, 2);
    let (maison, ami) = (tag_of("maison"), tag_of("ami"));
    assert!(shared.is_refused(&ami) && !shared.is_refused(&maison));
    // Il répond : ce n'est pas une panne.
    assert!(!shared.is_down(&ami));

    // Les deux mis de côté ; « ami » change d'adresse : lui seul est réessayé tout de suite.
    u.mark_away(&["maison".to_owned(), "ami".to_owned()]);
    let moved = Fake::start(vec![]).await;
    Unified::new(vec![home.plex("maison"), moved.plex("ami")], None, shared.clone());
    assert!(shared.is_down(&maison) && !shared.is_down(&ami) && !shared.is_refused(&ami));
}

#[tokio::test]
async fn les_rangees_des_serveurs_sont_reunies() {
    let hub = |name: &str, title: &str, items: Vec<Value>| json!({ "hubIdentifier": name, "title": title, "Metadata": items });
    let added = |key: &str, title: &str, at: u64| with(film(key, title, 2024, &format!("imdb://{title}")), json!({ "addedAt": at }));
    let hubs = |list: Vec<Value>| json!({ "MediaContainer": { "Hub": list } });
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("1", "movie")])),
        ("/hubs/sections/1", hubs(vec![hub("movie.recentlyadded.1", "Ajoutés récemment", vec![added("1", "Orage", 300), added("2", "Cendres", 100)]), hub("movie.by.actor.1", "Avec Nora", vec![film("3", "Nora", 2001, "imdb://n")])])),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/library/sections", sections(&[("4", "movie")])),
        ("/hubs/sections/4", hubs(vec![hub("movie.recentlyadded.4", "Recently Added", vec![added("8", "Marées", 200), added("9", "Orage", 150)]), hub("movie.genre.4", "Du même genre", vec![film("7", "Autre", 2001, "imdb://a")])])),
    ])
    .await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    let rows = u.section_hubs(MOVIES).await.unwrap();
    let named: Vec<(&str, Vec<&str>)> = rows.iter().map(|h| (h.title.as_str(), h.items.iter().map(|i| i.title.as_str()).collect())).collect();
    // Les mêmes rangées n'en font qu'une, sans doublon et par date ; celles propres au serveur suivant sont laissées.
    assert_eq!(named, [("Ajoutés récemment", vec!["Orage", "Marées", "Cendres"]), ("Avec Nora", vec!["Nora"])]);
}

#[tokio::test]
async fn une_playlist_recoit_la_copie_de_son_serveur() {
    let track = |key: &str| json!({ "ratingKey": key, "type": "track", "title": "Pluie", "parentTitle": "Nuit", "grandparentTitle": "Lune" });
    let playlist = |key: &str| json!({ "ratingKey": key, "type": "playlist", "title": "Favoris", "leafCount": 12 });
    let home = Fake::start(vec![("/playlists", list(vec![playlist("30")])), ("/library/metadata/31", list(vec![track("31")]))]).await;
    let friend = Fake::start(vec![("/playlists", list(vec![playlist("40")]))]).await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    let all = u.playlist_choices().await.unwrap();
    // Deux « Favoris » ne sont pas la même : le nom du serveur les distingue.
    assert_eq!(keys(&all), [id("maison", "30"), id("ami", "40")]);
    assert!(all[1].subtitle.as_deref().unwrap().ends_with("ami"));
    // Le titre n'existe pas chez Ami : refus, et rien ne lui est envoyé.
    let e = u.add_to_playlist(&id("maison", "31"), &id("ami", "40")).await.unwrap_err();
    assert!(e.to_string().contains("ami"), "{e}");
    assert!(!friend.asked("PUT"));
}

/// « Apparaît dans » : par le titre, l'artiste de l'album ou celui du morceau (compilations), chez Plex et chez Jellyfin.
#[tokio::test]
async fn les_playlists_ou_figure_un_artiste_ou_un_morceau() {
    let playlist = |key: &str, n: u32| json!({ "ratingKey": key, "type": "playlist", "title": "Favoris", "leafCount": n });
    let track = |title: &str, artist: &str, own: &str| json!({ "type": "track", "title": title, "grandparentTitle": artist, "originalTitle": own });
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("3", "artist")])),
        ("/playlists?playlistType=audio&sectionID=3", list(vec![playlist("30", 1), playlist("31", 1), playlist("32", 1), playlist("33", 2)])),
        ("/playlists?playlistType=audio", list(vec![playlist("30", 1), playlist("31", 1), playlist("32", 1)])),
        ("/playlists/30/items", list(vec![track("Pluie", "Hérons du Nord", "")])),
        ("/playlists/31/items", list(vec![track("Autre", "Divers", "Les Hérons")])),
        ("/playlists/32/items", list(vec![track("Cherche", "Lune", "")])),
        ("/playlists/33/items", json!(500)),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/Users/u/Views", json!({ "Items": [{ "Id": "m", "Name": "Musique", "CollectionType": "music" }] })),
        ("/Users/u/Items", json!({ "Items": [{ "Id": "40", "Type": "Playlist", "Name": "Soir" }, { "Id": "41", "Type": "Playlist", "Name": "Matin" }, { "Id": "42", "Type": "Playlist", "Name": "Midi" }] })),
        ("/Playlists/40/Items", json!({ "Items": [{ "Name": "Héron blanc", "AlbumArtist": "Lune" }] })),
        ("/Playlists/41/Items", json!({ "Items": [{ "Name": "Brume", "AlbumArtist": "Divers", "Artists": ["Lune", "Heron"] }] })),
        ("/Playlists/42/Items", json!({ "Items": [{ "Name": "Brume", "AlbumArtist": "Lune", "Artists": ["Lune"] }] })),
    ])
    .await;
    let plex = home.plex("maison");
    let found = plex.server.playlists_with("3", "heron").await.unwrap();
    // Une playlist illisible (33) n'empêche pas de montrer les autres.
    assert_eq!(keys(&found), ["30", "31"]);
    // La recherche suivante ne relit que celle qui n'avait pas répondu.
    home.seen.lock().unwrap().clear();
    assert_eq!(keys(&plex.server.playlists_with("3", "lune").await.unwrap()), ["32"]);
    assert_eq!(home.seen.lock().unwrap().iter().filter(|l| l.contains("/items")).count(), 1);

    let u = unified(vec![plex, friend.jellyfin("ami")]);
    let all = u.playlists_with("u:artist", "heron").await.unwrap();
    assert_eq!(keys(&all), [id("maison", "30"), id("maison", "31"), id("ami", "40"), id("ami", "41")]);
    assert!(all[2].subtitle.as_deref().unwrap().ends_with("ami"));

    // Page d'un artiste : lui seul, pas ceux dont le nom contient le sien, ni un morceau qui porte son nom.
    assert_eq!(keys(&u.artist_playlists("Les Hérons").await.unwrap()), [id("maison", "31")]);
    assert!(u.artist_playlists("Pluie").await.unwrap().is_empty() && u.artist_playlists("Héron blanc").await.unwrap().is_empty());
    assert_eq!(keys(&u.artist_playlists("Héron").await.unwrap()), [id("ami", "41")]);
    assert_eq!(keys(&u.artist_playlists("Lune").await.unwrap()), [id("maison", "32"), id("ami", "40"), id("ami", "41"), id("ami", "42")]);
}

/// Un titre ajouté à une playlist change son nombre de titres : elle est relue tout de suite.
#[tokio::test]
async fn une_playlist_qui_change_est_relue() {
    let answer = |n: usize| {
        let mut playlist = merge::tests::item("a", "50", "playlist", "Favoris", None, &[]);
        playlist.subtitle = Some(format!("{n} titres"));
        crate::playlist_search::holding("essai", crate::playlist_search::Wanted::Text("orage"), vec![playlist], move |_| async move { Ok(crate::playlist_search::Names { titles: ["Pluie", "Orage"][..n].iter().map(|t| t.to_string()).collect(), ..Default::default() }) })
    };
    assert_eq!(answer(1).await.len(), 0);
    assert_eq!(answer(2).await.len(), 1);
}

/// Modifier une playlist : chez le serveur qui l'a, et lui seul.
#[tokio::test]
async fn une_playlist_se_modifie_chez_son_serveur() {
    let sheet = || list(vec![json!({ "ratingKey": "40", "type": "playlist", "title": "Favoris" })]);
    let home = Fake::start(vec![("/library/metadata/40", sheet()), ("/playlists/40", list(vec![]))]).await;
    let friend = Fake::start(vec![("/library/metadata/40", sheet()), ("/playlists/40", list(vec![]))]).await;
    let u = unified(vec![home.plex("maison"), friend.plex("ami")]);
    let playlist = id("ami", "40");
    assert_eq!(u.playlist_info(&playlist).await.unwrap().title, "Favoris");
    u.edit_playlist(&playlist, Some("Soir"), None).await.unwrap();
    u.set_playlist_cover(&playlist, "/b").await.unwrap();
    u.upload_playlist_cover(&playlist, b"\x89PNG").await.unwrap();
    u.playlist_covers(&playlist).await.unwrap();
    assert!(friend.asked("PUT /playlists/40?title=Soir") && friend.asked("PUT /library/metadata/40/poster?url=%2Fb") && friend.asked("POST /library/metadata/40/posters"));
    assert!(home.seen.lock().unwrap().is_empty());
}

/// Une collection intelligente est montrée comme une autre : ses règles ne se modifient que sans ce mode.
#[tokio::test]
async fn une_collection_intelligente_ne_se_modifie_pas_ici() {
    let home = Fake::start(vec![("/library/metadata/60", list(vec![json!({ "ratingKey": "60", "type": "collection", "title": "Nuits", "smart": true })]))]).await;
    let source = home.plex("maison");
    assert!(source.server.metadata("60").await.unwrap().item.smart, "le serveur la dit intelligente");
    assert!(!unified(vec![source]).metadata(&id("maison", "60")).await.unwrap().item.smart);
}

#[test]
fn les_identifiants_portent_la_marque_de_leur_serveur() {
    assert_eq!(tag_of("plex:abc").len(), 8);
    assert_ne!(tag_of("plex:abc"), tag_of("plex:abd"));
    assert_eq!(split("1a2b3c4d~45~Nora"), Some(("1a2b3c4d", "45~Nora")));
    assert_eq!(split("4567"), None);
    assert_eq!(split("ami~4567"), None);
    // Sans marque (lien de Seerr, de Tracearr) : le serveur principal, même s'il n'est pas le préféré.
    let of = |name: &str| source(name, "plex", MediaServer::Plex(PlexServer { http: reqwest::Client::new(), base: format!("http://{name}"), token: "t".into(), client_id: "c".into(), tracks: Default::default() }));
    let u = Unified::new(vec![of("ami"), of("maison")], Some("maison"), Default::default());
    assert_eq!(u.source_of("45").unwrap().0.name, "maison");
    assert_eq!(u.source_of(&id("ami", "45")).unwrap().0.name, "ami");
    assert!(u.source_of(&id("parti", "45")).is_err());
}

#[test]
fn les_memes_rangees_portent_le_meme_nom() {
    let name = |identifier: &str| hub_id(&Hub { title: "Titre".into(), identifier: identifier.into(), items: vec![] });
    for (id, common) in [("movie.recentlyadded.12", "added"), ("music.recent.added.3", "added"), ("jellyfin.recent", "added"), ("tv.inprogress.2", "inprogress"), ("jellyfin.inprogress", "inprogress"), ("movie.toprated.1", "toprated")] {
        assert_eq!(name(id), (common.to_owned(), true), "{id}");
    }
    assert!(!name("movie.by.actor.1").1);
}

/// Les morceaux ne sont jamais lus en entier : chaque serveur donne ceux de la lettre, à leur place dans sa liste.
#[tokio::test]
async fn les_morceaux_d_une_lettre_viennent_de_chaque_serveur() {
    let track = |key: &str, title: &str| json!({ "ratingKey": key, "type": "track", "title": title, "grandparentTitle": "Les Nuits Pastel" });
    let names = list([("12 h", None), ("Aube", None), ("The Lampions", Some("Lampions")), ("Lune", None), ("Mai", None)].map(|(t, s)| json!({ "title": t, "titleSort": s })).to_vec());
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("3", "artist")])),
        // Plex compte les morceaux par l'initiale de leur artiste : ce décompte ne donne pas leur place.
        ("/library/sections/3/firstCharacter?type=10", json!({ "MediaContainer": { "Directory": [{ "key": "N", "title": "N", "size": 5 }] } })),
        ("/library/sections/3/firstCharacter?type=8", json!({ "MediaContainer": { "Directory": [{ "key": "N", "title": "N", "size": 1 }] } })),
        ("/library/sections/3/all?sort=titleSort&type=10&includeFields=title,titleSort&", names),
        ("/library/sections/3/all", list(vec![track("30", "Lampions"), track("31", "Lune")])),
    ])
    .await;
    let jelly = Fake::start(vec![
        ("/Users/u/Views", json!({ "Items": [{ "Id": "m", "Name": "Musique", "CollectionType": "music", "Type": "CollectionFolder" }] })),
        ("/Users/u/Items?", json!({ "TotalRecordCount": 3, "Items": [{ "Id": "1", "SortName": "aube" }, { "Id": "2", "SortName": "lisière" }, { "Id": "3", "SortName": "été" }] })),
        ("/Users/u/Items?ParentId=m&Recursive=true&IncludeItemTypes=Audio&StartIndex=1&Limit=1&", json!({ "TotalRecordCount": 3, "Items": [{ "Id": "2", "Type": "Audio", "Name": "Lisière" }] })),
    ])
    .await;
    let u = unified(vec![home.plex("maison"), jelly.jellyfin("salon")]);
    let letters = u.first_characters(MUSIC, Some(10), None, &[]).await.unwrap();
    let letters: Vec<(&str, u32)> = letters.iter().map(|l| (l.letter.as_str(), l.size)).collect();
    assert_eq!(letters, [("#", 1), ("A", 2), ("E", 1), ("L", 3), ("M", 1)]);

    let filter = [("letter".to_owned(), "L".to_owned())];
    let page = u.section_items(MUSIC, 0, 120, Some(10), None, None, &filter).await.unwrap();
    assert_eq!(page.total, 3);
    assert_eq!(page.items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Lampions", "Lisière", "Lune"]);
    // Les morceaux d'avant ne sont pas lus.
    assert!(home.asked("X-Plex-Container-Start=2&X-Plex-Container-Size=2"), "{:?}", home.seen.lock().unwrap());
    // La suite commence dans la lettre, et le décompte n'est pas redemandé.
    let rest = u.section_items(MUSIC, 2, 120, Some(10), None, None, &filter).await.unwrap();
    assert_eq!(rest.items.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Lune"]);
    assert_eq!(home.seen.lock().unwrap().iter().filter(|l| l.contains("includeFields")).count(), 1);
    // Les artistes : le décompte de Plex, qui suit leur liste.
    let MediaServer::Plex(plex) = home.plex("maison").server else { unreachable!() };
    let artists = plex.first_characters("3", Some(8), None, &[]).await.unwrap();
    assert_eq!(artists.iter().map(|l| (l.letter.as_str(), l.size)).collect::<Vec<_>>(), [("N", 1)]);
}

/// Page d'un artiste présent sur deux serveurs : les disques des deux, et les titres de celui qui en connaît la popularité.
#[tokio::test]
async fn page_d_un_artiste() {
    let artist = |key: &str, title: &str| json!({ "ratingKey": key, "type": "artist", "title": title, "librarySectionID": 6 });
    let album = |key: &str, title: &str, format: &str| json!({ "ratingKey": key, "type": "album", "title": title, "parentTitle": "Phare", "parentRatingKey": "20", "thumb": "/t", "year": 2024, "Format": [{ "tag": format }] });
    let track = |key: &str, title: &str, count: u32| json!({ "ratingKey": key, "type": "track", "title": title, "parentTitle": "Disque", "ratingCount": count });
    let hubs = |id: &str, l: Vec<Value>| json!({ "MediaContainer": { "Hub": [{ "title": "Proches", "hubIdentifier": id, "Metadata": l }] } });
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("6", "artist")])),
        ("/library/sections/6/all", list(vec![artist("20", "Phare"), artist("50", "Quai")])),
        ("/library/sections/6/all?type=9", list(vec![album("21", "Disque", "Album")])),
        ("/library/sections/6/all?type=10", list(vec![track("1", "Sans rang", 0)])),
        ("/library/metadata/20", list(vec![artist("20", "Phare")])),
        ("/library/metadata/20/children", list(vec![])),
        ("/library/metadata/20/related", hubs("artist.similar", vec![artist("50", "Quai")])),
        ("/library/metadata/20/nearest", json!(404)),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/library/sections", sections(&[("6", "artist")])),
        ("/library/sections/6/all", list(vec![artist("90", "Phare"), artist("95", "Quai")])),
        ("/library/sections/6/all?type=9", list(vec![album("91", "Disque", "Album"), album("92", "Lueur", "Single")])),
        ("/library/sections/6/all?type=10", list(vec![track("8", "Comète", 90), track("9", "Rivages", 10)])),
        ("/library/metadata/90", list(vec![artist("90", "Phare")])),
        ("/library/metadata/90/children", list(vec![])),
        ("/library/metadata/90/related", hubs("artist.similar", vec![artist("95", "Quai")])),
        ("/library/metadata/90/nearest", json!(404)),
    ])
    .await;
    let u = unified(vec![home.plex("Maison"), friend.plex("Ami")]);
    let phare = id("Maison", "20");
    let extras = u.artist_extras(&phare).await.unwrap();
    assert_eq!((keys(&extras.popular), extras.ranked), (vec![id("Ami", "8").as_str(), id("Ami", "9").as_str()], true));
    // Le même proche des deux côtés n'est montré qu'une fois.
    assert_eq!(keys(&extras.similar), [id("Maison", "50")]);
    let discs = u.children(&phare).await.unwrap();
    assert_eq!(discs.iter().map(|d| (d.title.as_str(), d.release)).collect::<Vec<_>>(), [("Disque", None), ("Lueur", Some("single"))]);
}

#[tokio::test]
async fn son_des_titres_demande_au_serveur_qui_les_a() {
    let song = |key: &str, codec: &str| json!({ "ratingKey": key, "type": "track", "Media": [{ "audioCodec": codec, "bitrate": 320 }] });
    let home = Fake::start(vec![("/library/metadata/1,2", list(vec![song("1", "mp3"), song("2", "flac")]))]).await;
    let friend = Fake::start(vec![("/library/metadata/1", list(vec![song("1", "opus")]))]).await;
    let mute = Fake::start(vec![("/library/metadata/1", json!(404))]).await;
    let u = unified(vec![home.plex("Maison"), friend.plex("Ami"), mute.plex("Muet")]);
    let formats = u.audio_formats(&[id("Maison", "1"), id("Ami", "1"), id("Muet", "1"), id("Maison", "2")]).await.unwrap();
    let codec = |k: String| formats.get(&k).and_then(|f| f.codec.clone());
    assert_eq!((codec(id("Maison", "1")).as_deref(), codec(id("Maison", "2")).as_deref(), codec(id("Ami", "1")).as_deref()), (Some("mp3"), Some("flac"), Some("opus")));
    // Un serveur qui refuse ne prive pas les autres.
    assert_eq!(formats.len(), 3);
}

/// La file d'un autre appareil : chaque titre à son serveur, en une demande, avec sa marque.
#[tokio::test]
async fn titres_precis_demandes_au_serveur_qui_les_a() {
    let song = |key: &str, title: &str| json!({ "ratingKey": key, "type": "track", "title": title, "parentRatingKey": "7", "Media": [{ "Part": [{ "key": format!("/f/{key}") }] }] });
    let home = Fake::start(vec![("/library/metadata/1,2", list(vec![song("1", "Comète"), song("2", "Rivages")]))]).await;
    let friend = Fake::start(vec![("/library/metadata/1", list(vec![song("1", "Quai")]))]).await;
    let mute = Fake::start(vec![("/library/metadata/1", json!(404))]).await;
    let u = unified(vec![home.plex("Maison"), friend.plex("Ami"), mute.plex("Muet")]);
    let found = u.tracks_of(&[id("Maison", "1"), id("Ami", "1"), id("Muet", "1"), id("Maison", "2")]).await.unwrap();
    let title = |k: String| found.iter().find(|t| t.rating_key == k).map(|t| t.title.as_str());
    assert_eq!((title(id("Maison", "1")), title(id("Maison", "2")), title(id("Ami", "1"))), (Some("Comète"), Some("Rivages"), Some("Quai")));
    assert_eq!((found.len(), found[0].album_key.is_some()), (3, true));
}

/// Styles de musique : ceux des albums, réunis d'un serveur à l'autre, et les albums d'un style.
#[tokio::test]
async fn les_styles_de_musique_sont_reunis_et_ouvrent_leurs_albums() {
    let album = |key: &str, title: &str| json!({ "ratingKey": key, "type": "album", "title": title, "parentTitle": "Hérons", "thumb": format!("/t/{key}") });
    let genres = |list: &[(&str, &str)]| json!({ "MediaContainer": { "Directory": list.iter().map(|(key, title)| json!({ "key": key, "title": title })).collect::<Vec<_>>() } });
    let home = Fake::start(vec![
        ("/library/sections", sections(&[("3", "artist")])),
        // Sans type, Plex donne les genres des artistes : ils ne sont pas ceux des albums.
        ("/library/sections/3/genre", genres(&[("90", "Artistes seulement")])),
        ("/library/sections/3/genre?type=9", genres(&[("13", "(None)"), ("12", "Folk"), ("11", "Jazz"), ("14", "Ambient")])),
        ("/library/sections/3/all", list(vec![album("50", "Nuit"), album("51", "Aube"), album("52", "Brise")])),
        ("/library/sections/3/all?genre=11&type=9", list(vec![album("50", "Nuit")])),
        ("/library/sections/3/all?genre=12&type=9", list(vec![album("51", "Aube")])),
        ("/library/sections/3/all?genre=13&type=9", list(vec![album("52", "Brise")])),
        ("/library/sections/3/all?genre=14&type=9", list(vec![album("52", "Brise")])),
        ("/library/sections/3/all?sort=titleSort&type=9&genre=11", list(vec![album("50", "Nuit")])),
        ("/library/sections/3/all?sort=titleSort&type=9&genre=12", list(vec![album("51", "Aube")])),
    ])
    .await;
    let friend = Fake::start(vec![
        ("/Users/u/Views", json!({ "Items": [{ "Id": "m", "Name": "Musique", "CollectionType": "music" }] })),
        ("/MusicGenres", json!({ "Items": [{ "Name": "Jazz" }] })),
        ("/Items/Filters", json!({ "Genres": ["Jazz"] })),
        ("/Users/u/Items", json!({ "Items": [{ "Id": "60", "Type": "MusicAlbum", "Name": "Marée", "AlbumArtist": "Lune" }], "TotalRecordCount": 1 })),
    ])
    .await;
    let u = unified(vec![home.plex("maison"), friend.jellyfin("ami")]);
    let styles = u.genres(MUSIC, Some(9)).await.unwrap();
    // Le plus fourni d'abord (Jazz : un album sur chaque serveur), puis par nom ; « (None) » n'est pas un style.
    assert_eq!(styles.iter().map(|g| (g.title.as_str(), g.count)).collect::<Vec<_>>(), [("Jazz", 0), ("Ambient", 1), ("Folk", 1)]);
    let jazz = u.section_items(MUSIC, 0, 50, Some(9), Some(&styles[0].id), None, &[]).await.unwrap();
    let mut titles: Vec<&str> = jazz.items.iter().map(|i| i.title.as_str()).collect();
    titles.sort_unstable();
    assert_eq!(titles, ["Marée", "Nuit"]);
    assert!(friend.asked("/Items/Filters?UserId=u&ParentId=m&IncludeItemTypes=MusicAlbum"));
}

/// Un titre arrive sur un serveur : les listes en mémoire sont relues. Rien de neuf, ou un serveur parti : elles restent.
#[tokio::test]
async fn un_ajout_fait_relire_les_listes() {
    let marks = |n: u32| json!({ "MediaContainer": { "Directory": [{ "key": "1", "type": "movie", "title": "Films", "contentChangedAt": n }] } });
    let films = || list(vec![film("10", "Sable Rouge", 2026, "imdb://tt1")]);
    let home = Fake::start(vec![("/library/sections", marks(1)), ("/library/sections/1/all", films())]).await;
    let mut friend = Fake::start(vec![("/library/sections", marks(5)), ("/library/sections/1/all", films())]).await;
    let u = unified(vec![home.plex("Maison"), friend.plex("Ami")]);
    let page = || u.section_items("u:movie", 0, 50, None, None, None, &[]);
    let reads = || home.seen.lock().unwrap().iter().filter(|l| l.contains("/library/sections/1/all")).count();
    assert_eq!(u.library_marks().await.unwrap().len(), 2);
    page().await.unwrap();
    let before = reads();
    u.library_marks().await.unwrap();
    friend.stop().await;
    assert_eq!(u.library_marks().await.unwrap().len(), 1);
    page().await.unwrap();
    assert_eq!(reads(), before);
    // La marque retenue n'est plus celle du serveur.
    u.shared.marks.lock().unwrap().insert(format!("{}|1", tag_of("Maison")), "avant".into());
    u.library_marks().await.unwrap();
    page().await.unwrap();
    assert!(reads() > before);
}
