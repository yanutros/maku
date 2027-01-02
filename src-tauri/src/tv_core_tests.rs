use super::*;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// Faux serveur Jellyfin, avec des titres inventés. Rend son adresse et les demandes reçues.
async fn jellyfin() -> (String, Arc<Mutex<Vec<String>>>) {
    named("s1", "Essai").await
}

/// Le même, sous un autre nom. Il a aussi le plugin Maku, qui relaie un faux Seerr, un faux Tracearr et un calendrier.
/// Une demande qui porte le jeton du serveur est notée avec « + jeton ».
async fn named(id: &'static str, name: &'static str) -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            let log = log.clone();
            tokio::spawn(async move {
                let mut buf = vec![0; 16384];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]).into_owned();
                let line = request.lines().next().unwrap_or_default().trim_end_matches(" HTTP/1.1").to_owned();
                let head = request.split("\r\n\r\n").next().unwrap_or_default().to_lowercase();
                let signed = if head.contains("authorization: ") && head.contains("jeton-invente") { " + jeton" } else { "" };
                let path = line.split([' ', '?']).nth(1).unwrap_or_default().to_owned();
                let film = json!({ "Id": "f1", "Name": "La Dernière Orbite", "Type": "Movie", "RunTimeTicks": 900_000_000_u64, "UserData": { "PlaybackPositionTicks": 300_000_000_u64 },
                    "MediaSources": [{ "Id": "f1", "MediaStreams": [{ "Type": "Audio", "Index": 1, "Language": "eng" }, { "Type": "Audio", "Index": 2, "Language": "fre" }] }] });
                let body = match path.as_str() {
                    "/System/Info/Public" => json!({ "ServerName": name, "ProductName": "Jellyfin Server", "Version": "10.9.1", "Id": id }),
                    "/Users/AuthenticateByName" => json!({ "AccessToken": "jeton-invente", "ServerId": id, "User": { "Id": "u1" } }),
                    "/Users/u1/Views" => json!({ "Items": [{ "Id": "v1", "Name": "Films", "CollectionType": "movies" }, { "Id": "v2", "Name": "Musique", "CollectionType": "music" }] }),
                    p if p.starts_with("/Users/u1/Items/f1") => film,
                    "/Users/u1/Items/a1" => json!({ "Id": "a1", "Name": "Marées", "Type": "MusicAlbum" }),
                    "/Users/u1/Items" if line.contains("ParentId=a1") || line.contains("AlbumIds=a1") => json!({ "Items": (1..=4).map(|n| json!({ "Id": format!("t{n}"), "Name": format!("Piste {n}"), "Type": "Audio", "Album": "Marées", "AlbumId": "a1", "RunTimeTicks": 1_800_000_000_u64 })).collect::<Vec<_>>(), "TotalRecordCount": 4 }),
                    "/Users/u1/Items" if line.contains("MusicAlbum") => json!({ "Items": [{ "Id": "a1", "Name": "Marées", "Type": "MusicAlbum" }], "TotalRecordCount": 1 }),
                    "/Maku/maku/info" => json!({ "app": "maku-server", "server": "jellyfin", "id": id, "seerr": true, "tracearr": true, "calendar": true, "plugin": true }),
                    "/Maku/maku/calendar" => json!({ "items": [{ "kind": "movie", "title": "Les Vents d'Ardoise" }], "missing": [] }),
                    "/Maku/seerr/api/v1/auth/me" => json!({ "id": 1 }),
                    "/Maku/seerr/api/v1/discover/movies" => json!({ "results": [{ "id": 900_001, "mediaType": "movie", "title": "Sel et Cendre", "mediaInfo": { "status": 5 } }] }),
                    p if p.starts_with("/Users/u1/Items") => json!({ "Items": [film], "TotalRecordCount": 1 }),
                    _ => json!({ "Items": [] }),
                }
                .to_string();
                log.lock().unwrap().push(line + signed);
                // La session Tracearr a expiré.
                let status = if path.starts_with("/Maku/tracearr/") { "401 Unauthorized" } else { "200 OK" };
                let head = format!("HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = socket.write_all((head + &body).as_bytes()).await;
            });
        }
    });
    (base, seen)
}

fn core(config: &str) -> (Arc<Core>, Arc<Mutex<String>>) {
    let kept = Arc::new(Mutex::new(String::new()));
    let keep = kept.clone();
    (Arc::new(Core::new(config, Box::new(move |json| *keep.lock().unwrap() = json.to_owned())).unwrap()), kept)
}

async fn ask(core: &Arc<Core>, command: &str, args: Value) -> Value {
    serde_json::from_str(&core.clone().answer(command.into(), args.to_string()).await).unwrap()
}

#[tokio::test]
async fn connexion_gardee_puis_accueil_et_lecture() {
    let (base, seen) = jellyfin().await;
    let (first, kept) = core("");
    assert_eq!(ask(&first, "session", json!({})).await["ok"]["server"], Value::Null);
    let session = ask(&first, "login", json!({ "url": base, "username": "u", "password": "p" })).await;
    assert_eq!((session["ok"]["server"].as_str(), session["ok"]["brand"].as_str()), (Some("Essai"), Some("jellyfin")), "{session}");

    // Relancée avec ce que le trousseau a gardé, l'application est toujours connectée, sous le même identifiant.
    let (again, _) = core(&kept.lock().unwrap().clone());
    assert_eq!(again.cfg().client_id, first.cfg().client_id);
    let home = ask(&again, "home", json!({})).await;
    let rows: Vec<_> = home["ok"].as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap().to_owned()).collect();
    assert_eq!(rows, ["continue", "v1"], "la musique n'a pas de rangée : {home}");

    let play = ask(&again, "play", json!({ "key": "f1" })).await;
    assert!(play["ok"]["url"].as_str().unwrap().contains("/Videos/f1/stream"), "{play}");
    assert_eq!(play["ok"]["offsetMs"], 30_000);
    assert_eq!(ask(&again, "play", json!({ "key": "f1", "fromStart": true })).await["ok"]["offsetMs"], 0);

    // Fini au-delà de 90 % : marqué vu.
    ask(&again, "timeline", json!({ "key": "f1", "state": "stopped", "timeMs": 85_000, "durationMs": 90_000, "session": "s" })).await;
    let seen = seen.lock().unwrap();
    assert!(seen.iter().any(|l| l.starts_with("POST") && l.contains("PlayedItems/f1")), "{seen:?}");
    assert!(!seen.iter().any(|l| l.contains("m3u8") || l.contains("PlaybackInfo")), "aucune conversion demandée : {seen:?}");
}

#[tokio::test]
async fn erreurs_rendues_sans_jeton_ni_panne() {
    let (core, _) = core("");
    assert!(ask(&core, "home", json!({})).await["error"].is_string());
    assert!(ask(&core, "video_stream", json!({})).await["error"].as_str().unwrap().contains("commande inconnue"));
    assert!(serde_json::from_str::<Value>(&core.clone().answer("session".into(), "pas du json".into()).await).unwrap()["error"].is_string());
    core.update(|c| c.server = Some(SavedServer { name: "Essai".into(), machine_id: "s1".into(), uri: "http://127.0.0.1:1".into(), token: "jeton-invente".into(), kind: "jellyfin".into(), user_id: Some("u1".into()), ..Default::default() })).unwrap();
    let failed = ask(&core, "play", json!({ "key": "f1" })).await.to_string();
    assert!(failed.contains("error") && !failed.contains("jeton-invente"), "{failed}");
}

#[tokio::test]
async fn deconnexion_oublie_les_jetons() {
    let (base, _) = jellyfin().await;
    let (core, kept) = core("");
    ask(&core, "login", json!({ "url": base, "username": "u", "password": "p" })).await;
    assert!(kept.lock().unwrap().contains("jeton-invente"));
    ask(&core, "logout", json!({})).await;
    assert!(!kept.lock().unwrap().contains("jeton-invente"));
}

#[tokio::test]
async fn musique_une_file_dans_l_ordre_demande() {
    let (base, seen) = jellyfin().await;
    let (core, _) = core("");
    ask(&core, "login", json!({ "url": base, "username": "u", "password": "p" })).await;
    let home = ask(&core, "musicHome", json!({ "key": "v2" })).await;
    assert_eq!(home["ok"]["albums"][0]["title"], "Marées", "{home}");
    assert!(seen.lock().unwrap().iter().any(|l| l.contains("IncludeItemTypes=MusicAlbum")));

    // Depuis le troisième titre : l'album entier, ouvert à sa place.
    let queue = ask(&core, "queue", json!({ "key": "a1", "first": "t3" })).await;
    let keys = |q: &Value| -> Vec<String> { q["ok"]["tracks"].as_array().unwrap().iter().map(|t| t["ratingKey"].as_str().unwrap().to_owned()).collect() };
    assert_eq!((keys(&queue), &queue["ok"]["index"]), (["t1", "t2", "t3", "t4"].map(String::from).to_vec(), &json!(2)), "{queue}");
    // Le fichier d'origine, comme pour les films.
    assert!(queue["ok"]["tracks"][0]["url"].as_str().unwrap().contains("static=true"), "{queue}");
    // Dans le désordre, le titre choisi reste le premier, et aucun ne se perd.
    let mixed = ask(&core, "queue", json!({ "key": "a1", "first": "t3", "shuffle": true })).await;
    let mut order = keys(&mixed);
    assert_eq!((order[0].as_str(), &mixed["ok"]["index"]), ("t3", &json!(0)));
    order.sort();
    assert_eq!(order, ["t1", "t2", "t3", "t4"]);
}

#[tokio::test]
async fn mode_unifie_un_serveur_de_plus_puis_un_de_moins() {
    let ((first, _), (second, seen)) = (named("s1", "Salon").await, named("s2", "Chalet").await);
    let (core, kept) = core("");
    ask(&core, "login", json!({ "url": first, "username": "u", "password": "p" })).await;
    assert_eq!(ask(&core, "unifiedSet", json!({ "on": true })).await["ok"]["enabled"], true);
    // Un serveur ajouté rejoint les autres ; celui en cours reste le principal.
    let session = ask(&core, "login", json!({ "url": second, "username": "u", "password": "p" })).await;
    assert_eq!((&session["ok"]["server"], &session["ok"]["unified"]), (&json!("Salon"), &json!(true)));
    let names = |v: &Value| -> Vec<String> { v["ok"]["servers"].as_array().unwrap().iter().map(|s| format!("{}{}{}", s["name"].as_str().unwrap(), if s["main"] == true { " principal" } else { "" }, if s["on"] == true { "" } else { " exclu" })).collect() };
    assert_eq!(names(&ask(&core, "unified", json!({})).await), ["Salon principal", "Chalet"]);

    // L'accueil interroge aussi le second.
    seen.lock().unwrap().clear();
    let home = ask(&core, "home", json!({})).await;
    assert!(home["ok"].is_array(), "{home}");
    assert!(!seen.lock().unwrap().is_empty());

    assert_eq!(names(&ask(&core, "unifiedUp", json!({ "key": "jellyfin:s2" })).await), ["Chalet", "Salon principal"]);
    assert_eq!(names(&ask(&core, "unifiedInclude", json!({ "key": "jellyfin:s1", "on": false })).await), ["Chalet", "Salon principal exclu"]);
    // Le dernier ne peut pas être laissé de côté.
    assert_eq!(names(&ask(&core, "unifiedInclude", json!({ "key": "jellyfin:s2", "on": false })).await), ["Chalet", "Salon principal exclu"]);

    ask(&core, "logout", json!({})).await;
    assert!(!kept.lock().unwrap().contains("jeton-invente"), "les jetons des deux serveurs sont oubliés");
}

#[tokio::test]
async fn services_trouves_par_le_plugin_de_jellyfin() {
    let (base, seen) = jellyfin().await;
    let (core, kept) = core("");
    ask(&core, "login", json!({ "url": base, "username": "u", "password": "p" })).await;
    assert_eq!(ask(&core, "services", json!({})).await["ok"], json!({ "seerr": false, "tracearr": false, "tracearrConnected": false }));
    // Le calendrier n'attend pas que Seerr soit réglé.
    let calendar = ask(&core, "calendar", json!({ "from": "2026-11-02", "to": "2026-11-08" })).await;
    assert_eq!(calendar["ok"]["items"][0]["title"], "Les Vents d'Ardoise", "{calendar}");

    assert_eq!(ask(&core, "relayDiscover", json!({})).await["ok"], json!({ "seerr": true, "tracearr": true, "tracearrConnected": false }));
    let row = ask(&core, "seerrRow", json!({ "key": "popularMovies" })).await;
    assert_eq!((&row["ok"][0]["title"], &row["ok"][0]["status"]), (&json!("Sel et Cendre"), &json!(5)), "{row}");
    assert!(seen.lock().unwrap().iter().filter(|l| l.contains("/Maku/seerr/")).all(|l| l.ends_with("+ jeton")), "le plugin reconnaît le compte au jeton");

    // Session Tracearr expirée : ce n'est pas une erreur, l'écran propose de se reconnecter.
    let stats = ask(&core, "stats", json!({ "key": "Europe/Paris" })).await;
    assert_eq!((stats.get("ok"), stats.get("error")), (Some(&Value::Null), None), "{stats}");

    // Un autre serveur a ses propres services ; revenir au premier les retrouve.
    let saved = core.cfg().server;
    core.update(|c| c.server = None).unwrap();
    assert_eq!(ask(&core, "services", json!({})).await["ok"]["seerr"], false);
    core.update(|c| c.server = saved).unwrap();
    assert_eq!(ask(&core, "services", json!({})).await["ok"]["seerr"], true);
    assert!(kept.lock().unwrap().contains("/Maku/seerr"));
}

#[tokio::test]
async fn le_jeton_ne_part_pas_au_relais_d_un_autre_serveur() {
    let ((mine, _), (other, seen)) = (named("s1", "Salon").await, named("s2", "Chalet").await);
    let (core, _) = core("");
    ask(&core, "login", json!({ "url": mine, "username": "u", "password": "p" })).await;
    let refused = ask(&core, "seerrConfigure", json!({ "url": format!("{other}/Maku/seerr"), "username": "u", "password": "p" })).await;
    assert!(refused["error"].is_string(), "{refused}");
    assert_eq!(ask(&core, "services", json!({})).await["ok"]["seerr"], false);
    assert!(!seen.lock().unwrap().iter().any(|l| l.contains("+ jeton") || l.contains("/Maku/seerr/")), "{seen:?}");
}
