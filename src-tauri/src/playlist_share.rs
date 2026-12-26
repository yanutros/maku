//! « Accorder l'accès… » d'une playlist, comme dans Plex : la partager avec un ami ou un membre de Plex Home, voir qui
//! l'a déjà, et la lui retirer. Tout passe par plex.tv avec le compte du propriétaire du serveur, seul à en avoir le droit.

use anyhow::{bail, Result};
use reqwest::Method;
use serde::Serialize;
use serde_json::{json, Value};

pub const PLEX_TV: &str = "https://plex.tv";

pub struct Sharing<'a> {
    pub http: &'a reqwest::Client,
    pub client_id: &'a str,
    /// Jeton du compte Plex (propriétaire du serveur).
    pub token: &'a str,
    /// Identifiant du serveur (`machineIdentifier`).
    pub machine: &'a str,
    /// `PLEX_TV`, ou le faux serveur des tests.
    pub api: &'a str,
}

/// Quelqu'un avec qui la playlist est, ou peut être, partagée.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    /// Compte plex.tv ; absent pour une adresse e-mail invitée qui n'en a pas encore.
    pub user_id: Option<u64>,
    pub name: String,
    pub username: String,
    pub thumb: Option<String>,
    pub home: bool,
    /// Le partage de cette playlist avec lui (pour le retirer) ; absent : il ne l'a pas.
    pub share_id: Option<u64>,
    /// Invitation pas encore acceptée.
    pub pending: bool,
}

fn text(v: &Value) -> Option<&str> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty())
}

/// L'adresse d'un élément partagé désigne-t-elle cette playlist de ce serveur ? (`…/playlists/12`, ou `…/12/items`.)
fn is_playlist(uri: &str, machine: &str, playlist: &str) -> bool {
    let Some((server, path)) = uri.strip_prefix("server://").and_then(|r| r.split_once('/')) else { return false };
    server == machine && path.split_once("/playlists/").is_some_and(|(_, id)| id.split(['/', '?']).next() == Some(playlist))
}

impl Sharing<'_> {
    async fn call(&self, method: Method, path: &str, body: Option<&Value>) -> Result<String> {
        let mut req = self
            .http
            .request(method, format!("{}{path}", self.api))
            .header("X-Plex-Token", self.token)
            .header("X-Plex-Client-Identifier", self.client_id)
            .header("X-Plex-Product", "Maku");
        // Les anciennes adresses (/api/) répondent en XML, les nouvelles (/api/v2/) en JSON.
        if path.starts_with("/api/v2/") {
            req = req.header("Accept", "application/json");
        }
        if let Some(b) = body {
            req = req.json(b);
        }
        let resp = req.send().await?;
        let status = resp.status();
        let answer = resp.text().await.unwrap_or_default();
        if !status.is_success() {
            // plex.tv explique son refus (compte inconnu, déjà partagé…).
            let reason = serde_json::from_str::<Value>(&answer).ok().and_then(|v| text(&v["errors"][0]["message"]).map(str::to_owned));
            bail!(reason.unwrap_or_else(|| format!("plex.tv : {status}")));
        }
        Ok(answer)
    }

    /// Les partages de la playlist dans une liste de plex.tv.
    async fn shares(&self, path: &str, playlist: &str, pending: bool) -> Result<Vec<Person>> {
        let list: Value = serde_json::from_str(&self.call(Method::GET, path, None).await?)?;
        let mut out = Vec::new();
        for source in list.as_array().into_iter().flatten() {
            let who = &source["invited"];
            let email = text(&source["invitedEmail"]).or_else(|| text(&who["email"]));
            let username = text(&who["username"]).or(email).unwrap_or_default();
            for item in source["sharedItems"].as_array().into_iter().flatten() {
                let (Some(share_id), Some(uri)) = (item["id"].as_u64(), item["uri"].as_str()) else { continue };
                if !is_playlist(uri, self.machine, playlist) {
                    continue;
                }
                out.push(Person {
                    user_id: who["id"].as_u64(),
                    name: text(&who["title"]).unwrap_or(username).to_owned(),
                    username: username.to_owned(),
                    thumb: text(&who["thumb"]).map(str::to_owned),
                    home: who["home"].as_bool() == Some(true),
                    share_id: Some(share_id),
                    pending: pending || source["status"].as_str().is_some_and(|s| s != "accepted"),
                });
            }
        }
        Ok(out)
    }

    /// Les amis et les membres de Plex Home du compte, et ceux qui ont déjà la playlist : ces derniers d'abord.
    pub async fn people(&self, playlist: &str) -> Result<Vec<Person>> {
        let (accounts, owned, waiting) = tokio::join!(
            self.call(Method::GET, "/api/users", None),
            self.shares("/api/v2/shared_sources/owned?includeItems=true", playlist, false),
            self.shares("/api/v2/shared_sources/owned/pending?includeItems=true", playlist, true),
        );
        let accounts = accounts?;
        let mut with: Vec<Person> = Vec::new();
        // Une invitation en attente peut figurer dans les deux listes. Sans la seconde, il ne manque que des attentes.
        for p in owned?.into_iter().chain(waiting.unwrap_or_default()) {
            if !with.iter().any(|w| w.share_id == p.share_id) {
                with.push(p);
            }
        }
        let doc = roxmltree::Document::parse(&accounts)?;
        for u in doc.descendants().filter(|n| n.has_tag_name("User")) {
            let Some(id) = u.attribute("id").and_then(|v| v.parse::<u64>().ok()) else { continue };
            let attr = |name: &str| u.attribute(name).map(str::trim).filter(|v| !v.is_empty());
            let username = attr("username").or(attr("email")).unwrap_or_default().to_owned();
            let account = Person {
                user_id: Some(id),
                name: attr("title").map_or_else(|| username.clone(), str::to_owned),
                username,
                thumb: attr("thumb").map(str::to_owned),
                home: u.attribute("home") == Some("1"),
                share_id: None,
                pending: false,
            };
            match with.iter_mut().find(|p| p.user_id == Some(id)) {
                Some(p) => *p = Person { share_id: p.share_id, pending: p.pending, ..account },
                None => with.push(account),
            }
        }
        with.sort_by_cached_key(|p| (p.share_id.is_none(), p.name.to_lowercase()));
        Ok(with)
    }

    /// Partage la playlist : avec un compte connu (`user_id`), ou une adresse e-mail ou un nom d'utilisateur Plex (`who`).
    pub async fn grant(&self, playlist: &str, title: &str, user_id: Option<u64>, who: Option<&str>) -> Result<()> {
        let uri = format!("server://{}/com.plexapp.plugins.library/playlists/{playlist}", self.machine);
        let mut body = json!({ "items": [{ "uri": uri, "type": "playlist", "title": title }], "skipFriendship": true });
        match (user_id, who.map(str::trim).filter(|w| !w.is_empty())) {
            (Some(id), _) => body["invitedId"] = id.into(),
            (None, Some(who)) => body["invitedEmail"] = who.into(),
            (None, None) => bail!(crate::i18n::tr("users.needWho")),
        }
        self.call(Method::POST, "/api/v2/shared_items", Some(&body)).await.map(|_| ())
    }

    /// Retire la playlist à quelqu'un. `share_id` doit être un partage de cette playlist : rien d'autre ne se retire ici.
    pub async fn revoke(&self, playlist: &str, share_id: u64) -> Result<()> {
        if !self.people(playlist).await?.iter().any(|p| p.share_id == Some(share_id)) {
            return Ok(());
        }
        self.call(Method::DELETE, &format!("/api/v2/shared_items/{share_id}"), None).await.map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const USERS: &str = r#"<MediaContainer><User id="7" title="Zoé" username="zoe" email="zoe@exemple.fr" thumb="" home="0"/><User id="8" title="Alix" username="" home="1"/></MediaContainer>"#;
    const OWNED: &str = r#"[
        {"id":1,"status":"accepted","invited":{"id":7,"username":"zoe","title":"zoe"},"sharedItems":[
            {"id":70,"uri":"server://m1/com.plexapp.plugins.library/playlists/12","type":"playlist"},
            {"id":71,"uri":"server://m1/com.plexapp.plugins.library/playlists/123","type":"playlist"},
            {"id":72,"uri":"server://m2/com.plexapp.plugins.library/playlists/12","type":"playlist"},
            {"id":73,"uri":"server://m1/com.plexapp.plugins.library/library/metadata/12","type":"movie"}]}]"#;
    const WAITING: &str = r#"[{"id":2,"status":"pending","invitedEmail":"max@exemple.fr","sharedItems":[
            {"id":80,"uri":"server://m1/com.plexapp.plugins.library/playlists/12/items","type":"playlist"}]}]"#;

    type Seen = std::sync::Arc<std::sync::Mutex<Vec<(String, String)>>>;

    /// plex.tv, en faux : rend les listes ci-dessus et note ce qui est envoyé.
    async fn fake() -> (String, Seen) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let api = format!("http://{}", listener.local_addr().unwrap());
        let seen = Seen::default();
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut raw = Vec::new();
                let mut buf = [0u8; 4096];
                let request = loop {
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    raw.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&raw).into_owned();
                    let length = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:")?.trim().parse::<usize>().ok()).unwrap_or(0);
                    if n == 0 || text.split_once("\r\n\r\n").is_some_and(|(_, b)| b.len() >= length) {
                        break text;
                    }
                };
                let line = request.lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let body = request.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).unwrap_or_default();
                let (status, answer) = match line.as_str() {
                    "GET /api/users" => ("200 OK", USERS),
                    "GET /api/v2/shared_sources/owned?includeItems=true" => ("200 OK", OWNED),
                    "GET /api/v2/shared_sources/owned/pending?includeItems=true" => ("200 OK", WAITING),
                    _ if body.contains("inconnu") => ("404 Not Found", r#"{"errors":[{"code":1,"message":"Compte introuvable"}]}"#),
                    _ => ("200 OK", "[]"),
                };
                if !line.starts_with("GET") {
                    log.lock().unwrap().push((line, body));
                }
                let resp = format!("HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        (api, seen)
    }

    #[tokio::test]
    async fn qui_a_la_playlist() {
        let (api, _) = fake().await;
        let http = reqwest::Client::new();
        let sharing = Sharing { http: &http, client_id: "c", token: "t", machine: "m1", api: &api };
        let people = sharing.people("12").await.unwrap();
        let short: Vec<_> = people.iter().map(|p| (p.name.as_str(), p.user_id, p.share_id, p.pending, p.home)).collect();
        // Ceux qui l'ont d'abord ; le nom donné par la liste des amis l'emporte ; ni l'autre playlist, ni l'autre serveur.
        assert_eq!(
            short,
            [
                ("max@exemple.fr", None, Some(80), true, false),
                ("Zoé", Some(7), Some(70), false, false),
                ("Alix", Some(8), None, false, true),
            ]
        );
    }

    #[tokio::test]
    async fn accorder_et_retirer() {
        let (api, seen) = fake().await;
        let http = reqwest::Client::new();
        let sharing = Sharing { http: &http, client_id: "c", token: "t", machine: "m1", api: &api };
        sharing.grant("12", "Matin", Some(8), None).await.unwrap();
        sharing.grant("12", "Matin", None, Some(" lou ")).await.unwrap();
        assert!(sharing.grant("12", "Matin", None, Some("  ")).await.is_err());
        assert_eq!(sharing.grant("12", "Matin", None, Some("inconnu")).await.unwrap_err().to_string(), "Compte introuvable");
        sharing.revoke("12", 70).await.unwrap();
        // 71 est une autre playlist : elle ne se retire pas depuis celle-ci.
        sharing.revoke("12", 71).await.unwrap();

        let seen = seen.lock().unwrap();
        let items = json!([{ "uri": "server://m1/com.plexapp.plugins.library/playlists/12", "type": "playlist", "title": "Matin" }]);
        let body = |i: usize| serde_json::from_str::<Value>(&seen[i].1).unwrap();
        assert_eq!(body(0), json!({ "items": items, "skipFriendship": true, "invitedId": 8 }));
        assert_eq!(body(1), json!({ "items": items, "skipFriendship": true, "invitedEmail": "lou" }));
        let lines: Vec<_> = seen.iter().map(|(l, _)| l.as_str()).collect();
        assert_eq!(lines, ["POST /api/v2/shared_items", "POST /api/v2/shared_items", "POST /api/v2/shared_items", "DELETE /api/v2/shared_items/70"]);
    }
}
