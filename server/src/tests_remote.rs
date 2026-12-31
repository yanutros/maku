//! Musique entre appareils, face à un faux Jellyfin (deux comptes : « lea » et « max »).

use super::*;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use std::time::Instant;

const PC: &str = "appareil-pc";
const PHONE: &str = "appareil-tel";

async fn serve(router: Router) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>()).await.unwrap();
    });
    format!("http://{addr}")
}

/// Le compte d'un jeton « compte-appareil » : deux appareils d'un même compte n'ont pas le même jeton.
fn account(h: &HeaderMap) -> Option<&str> {
    let token = h.get("authorization")?.to_str().ok()?.split('"').nth(1)?;
    token.split('-').next().filter(|a| matches!(*a, "lea" | "max"))
}

async fn relay() -> String {
    let media = serve(
        Router::new()
            .route("/System/Info", get(|h: HeaderMap| async move { if account(&h).is_some() { StatusCode::OK } else { StatusCode::UNAUTHORIZED } }))
            .route("/System/Info/Public", get(|| async { Json(json!({ "Id": "abc123" })) }))
            .route(
                "/Users/Me",
                get(|h: HeaderMap| async move {
                    match account(&h) {
                        Some(a) => Json(json!({ "Id": format!("id{a}"), "Name": a })).into_response(),
                        None => StatusCode::UNAUTHORIZED.into_response(),
                    }
                }),
            ),
    )
    .await;
    let vars: HashMap<&str, String> = HashMap::from([("JELLYFIN_URL", media), ("SEERR_URL", "http://127.0.0.1:9".into())]);
    serve(app(Config::from_env(|k| vars.get(k).cloned()).unwrap()).unwrap()).await
}

struct Client {
    base: String,
    token: &'static str,
    http: reqwest::Client,
}

impl Client {
    fn new(base: &str, token: &'static str) -> Self {
        Client { base: base.into(), token, http: reqwest::Client::new() }
    }

    async fn post(&self, path: &str, body: Value) -> u16 {
        let r = self.http.post(format!("{}/maku/remote/{path}", self.base)).header("X-Maku-Token", self.token).json(&body).send().await.unwrap();
        r.status().as_u16()
    }

    async fn here(&self, device: &str, kind: &str, playing: Value) -> u16 {
        self.post("state", json!({ "device": device, "name": "Bureau", "kind": kind, "playing": playing })).await
    }

    async fn wait(&self, device: &str, since: u64) -> (u16, Value) {
        let r = self.http.get(format!("{}/maku/remote/wait?device={device}&since={since}", self.base)).header("X-Maku-Token", self.token).send().await.unwrap();
        (r.status().as_u16(), r.json().await.unwrap_or(Value::Null))
    }
}

fn song(title: &str) -> Value {
    json!({ "keys": ["1a2b3c4d~11", "1a2b3c4d~12"], "index": 1, "total": 2, "title": title, "artist": "Les Marées", "position": 12.5, "duration": 200.0, "volume": 80.0 })
}

#[tokio::test]
async fn le_telephone_voit_la_musique_du_pc_et_la_pilote() {
    let base = relay().await;
    let (pc, phone) = (Client::new(&base, "lea-pc"), Client::new(&base, "lea-tel"));
    assert_eq!(pc.here(PC, "pc", song("Port-Louis")).await, 204);
    assert_eq!(phone.here(PHONE, "phone", Value::Null).await, 204);

    let (status, seen) = phone.wait(PHONE, 0).await;
    assert_eq!(status, 200);
    assert_eq!(seen["devices"].as_array().unwrap().len(), 1, "l'appareil lui-même n'est pas dans la liste");
    let d = &seen["devices"][0];
    assert_eq!((d["id"].as_str(), d["kind"].as_str()), (Some(PC), Some("pc")));
    assert_eq!((d["playing"]["title"].as_str(), d["playing"]["position"].as_f64()), (Some("Port-Louis"), Some(12.5)));
    assert!(d["age"].as_u64().unwrap() < 5000);

    // Le PC attend ; la commande du téléphone le réveille aussitôt, une seule fois.
    let version = pc.wait(PC, 0).await.1["version"].as_u64().unwrap();
    let waiting = tokio::spawn({
        let pc = Client::new(&base, "lea-pc");
        async move { pc.wait(PC, version).await }
    });
    tokio::time::sleep(Duration::from_millis(150)).await;
    let sent = Instant::now();
    assert_eq!(phone.post("command", json!({ "from": PHONE, "to": PC, "action": "volume", "value": 35 })).await, 204);
    let got = waiting.await.unwrap().1;
    assert!(sent.elapsed() < Duration::from_secs(2), "{:?}", sent.elapsed());
    assert_eq!((got["commands"][0]["action"].as_str(), got["commands"][0]["value"].as_f64()), (Some("volume"), Some(35.0)));
    assert_eq!(got["commands"][0]["from"], PHONE);
    let again = tokio::time::timeout(Duration::from_millis(400), pc.wait(PC, version)).await;
    assert!(again.is_err(), "commande déjà donnée : rien de neuf");
}

#[tokio::test]
async fn chacun_ne_voit_que_ses_appareils() {
    let base = relay().await;
    let (lea, max) = (Client::new(&base, "lea-pc"), Client::new(&base, "max-tel"));
    lea.here(PC, "pc", song("Port-Louis")).await;
    max.here(PHONE, "phone", Value::Null).await;
    // Rien des appareils de l'autre compte, même en connaissant leur identifiant.
    let quiet = tokio::time::timeout(Duration::from_millis(400), max.wait(PHONE, 1)).await;
    assert!(quiet.is_err(), "{quiet:?}");
    assert_eq!(max.post("command", json!({ "from": PHONE, "to": PC, "action": "stop" })).await, 404);
    assert_eq!(max.wait(PC, 0).await.0, 409);
    // Le retirer non plus.
    assert_eq!(max.post("state", json!({ "device": PC, "kind": "pc", "gone": true })).await, 204);
    assert_eq!(lea.post("command", json!({ "from": PHONE, "to": PC, "action": "stop" })).await, 204);

    let stranger = Client::new(&base, "intrus-1");
    assert_eq!(stranger.here(PC, "pc", Value::Null).await, 401);
    assert_eq!(stranger.wait(PC, 0).await.0, 401);
    assert_eq!(stranger.post("command", json!({ "from": PHONE, "to": PC, "action": "stop" })).await, 401);
}

#[tokio::test]
async fn un_appareil_qui_part_disparait() {
    let base = relay().await;
    let (pc, phone) = (Client::new(&base, "lea-pc"), Client::new(&base, "lea-tel"));
    pc.here(PC, "pc", song("Port-Louis")).await;
    phone.here(PHONE, "phone", Value::Null).await;
    let version = phone.wait(PHONE, 0).await.1["version"].as_u64().unwrap();
    pc.post("state", json!({ "device": PC, "kind": "pc", "gone": true })).await;
    let seen = phone.wait(PHONE, version).await.1;
    assert_eq!(seen["devices"], json!([]));

    // Maku fermé d'un coup : son attente se coupe, et il disparaît bien avant la minute.
    pc.here(PC, "pc", song("Port-Louis")).await;
    let version = phone.wait(PHONE, seen["version"].as_u64().unwrap()).await.1["version"].as_u64().unwrap();
    let cut = tokio::time::timeout(Duration::from_millis(200), pc.wait(PC, version)).await;
    assert!(cut.is_err());
    let at = Instant::now();
    let seen = phone.wait(PHONE, version).await.1;
    assert_eq!(seen["devices"], json!([]));
    assert!((Duration::from_secs(6)..Duration::from_secs(16)).contains(&at.elapsed()), "{:?}", at.elapsed());
}

#[tokio::test]
async fn une_nouvelle_attente_remplace_la_precedente() {
    let base = relay().await;
    let pc = Client::new(&base, "lea-pc");
    pc.here(PC, "pc", Value::Null).await;
    let first = tokio::spawn({
        let pc = Client::new(&base, "lea-pc");
        async move { pc.wait(PC, 1).await }
    });
    tokio::time::sleep(Duration::from_millis(150)).await;
    let second = tokio::spawn({
        let pc = Client::new(&base, "lea-pc");
        async move { pc.wait(PC, 1).await }
    });
    let (_, old) = tokio::time::timeout(Duration::from_secs(2), first).await.unwrap().unwrap();
    assert_eq!(old["commands"], json!([]));
    pc.post("command", json!({ "from": PHONE, "to": PC, "action": "next" })).await;
    assert_eq!(second.await.unwrap().1["commands"][0]["action"], "next");
}

#[tokio::test]
async fn les_demandes_mal_formees_sont_refusees() {
    let base = relay().await;
    let pc = Client::new(&base, "lea-pc");
    // Pas encore annoncé (ou Maku Server redémarré) : l'appareil doit se présenter de nouveau.
    assert_eq!(pc.wait(PC, 0).await.0, 409);
    assert_eq!(pc.here("../x", "pc", Value::Null).await, 400);
    assert_eq!(pc.here(PC, "grille-pain", Value::Null).await, 400);
    assert_eq!(pc.here(PC, "pc", json!({ "keys": ["http://ailleurs/x?token=1"] })).await, 400);
    assert_eq!(pc.here(PC, "pc", json!({ "keys": vec!["1"; 301] })).await, 400);
    assert_eq!(pc.here(PC, "pc", json!({ "position": -1.0 })).await, 400);
    assert_eq!(pc.here(PC, "pc", json!({ "title": "x".repeat(70_000) })).await, 413);
    assert_eq!(pc.here(PC, "pc", Value::Null).await, 204);
    let to_pc = |action: &str| json!({ "from": PHONE, "to": PC, "action": action });
    assert_eq!(pc.post("command", to_pc("eval")).await, 400);
    assert_eq!(pc.post("command", json!({ "from": PHONE, "to": PC, "action": "volume", "value": 1e9 })).await, 400);
    assert_eq!(pc.post("command", json!({ "from": PHONE, "to": PC, "action": "play", "music": { "ratingKey": "../../x" } })).await, 400);

    // Un titre très long est coupé, sans caractère de contrôle.
    let phone = Client::new(&base, "lea-tel");
    phone.here(PHONE, "phone", Value::Null).await;
    pc.here(PC, "pc", json!({ "title": format!("a\u{0}b{}", "c".repeat(900)) })).await;
    let title = phone.wait(PHONE, 0).await.1["devices"][0]["playing"]["title"].as_str().unwrap().to_owned();
    assert!(title.starts_with("abc") && title.chars().count() == 300);

    // Au plus douze appareils par compte ; ceux de l'autre compte ne comptent pas.
    for i in 0..10 {
        assert_eq!(pc.here(&format!("appareil-{i}"), "tablet", Value::Null).await, 204);
    }
    assert_eq!(pc.here("appareil-de-trop", "tablet", Value::Null).await, 429);
    assert_eq!(Client::new(&base, "max-pc").here(PC, "pc", Value::Null).await, 204);
}

#[tokio::test]
async fn le_relais_annonce_la_musique_entre_appareils() {
    let base = relay().await;
    let info: Value = reqwest::get(format!("{base}/maku/info")).await.unwrap().json().await.unwrap();
    assert_eq!(info["remote"], true);
}
