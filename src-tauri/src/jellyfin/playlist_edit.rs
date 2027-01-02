//! « Modifier » une playlist de Jellyfin ou d'Emby : son titre, son résumé et sa pochette. Le serveur ne laisse que son
//! administrateur changer une fiche ou une image ; le propriétaire d'une playlist peut seulement la renommer
//! (Jellyfin 10.9 et suivants). La fenêtre ne propose donc que ce que le compte a le droit de faire.

use anyhow::{bail, Result};
use reqwest::Method;
use serde_json::{json, Value};

use super::{str_of, JellyfinServer};
use crate::plex_admin::{EditField, EditInfo, ImageChoice};

/// Identifiant sûr à placer dans une adresse.
fn known(id: &str) -> Result<()> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        bail!(crate::i18n::tr_with("admin.notFound", &[("id", id)]));
    }
    Ok(())
}

/// Type d'une image d'après ses premiers octets (seuls ceux que `read_image` laisse passer).
pub(super) fn mime(bytes: &[u8]) -> &'static str {
    match bytes {
        [0xFF, 0xD8, ..] => "image/jpeg",
        [0x89, b'P', ..] => "image/png",
        _ => "image/webp",
    }
}

impl JellyfinServer {
    /// La fiche complète d'une playlist, telle que le serveur veut la recevoir en retour.
    async fn playlist_sheet(&self, playlist: &str) -> Result<Value> {
        known(playlist)?;
        let v = self.json(&format!("/Users/{}/Items/{playlist}", self.uid())).await?;
        if v["Type"].as_str() != Some("Playlist") {
            bail!(crate::i18n::tr("admin.notEditable"));
        }
        Ok(v)
    }

    /// Supprime un morceau, un album (leurs fichiers partent du disque) ou une playlist, si le serveur en donne le droit
    /// au compte. Rien d'autre ne se supprime ici.
    pub async fn delete_title(&self, id: &str) -> Result<()> {
        known(id)?;
        let v = self.json(&format!("/Users/{}/Items/{id}", self.uid())).await?;
        if !matches!(v["Type"].as_str(), Some("Audio" | "MusicAlbum" | "Playlist")) {
            bail!(crate::i18n::tr("admin.notDeletable"));
        }
        if v["CanDelete"].as_bool() == Some(false) {
            bail!(crate::i18n::tr("admin.deletionDenied"));
        }
        self.admin_call(Method::DELETE, &format!("/Items/{id}"), None).await.map(|_| ())
    }

    pub async fn playlist_info(&self, playlist: &str) -> Result<EditInfo> {
        let v = self.playlist_sheet(playlist).await?;
        let admin = self.is_admin().await?;
        let field = |name: &str, input: &str, value: &Value| EditField {
            name: name.into(),
            label: crate::i18n::tr(&format!("admin.fields.{name}")),
            input: input.into(),
            value: str_of(value).unwrap_or_default(),
            locked: false,
        };
        let mut fields = vec![field("title", "text", &v["Name"])];
        if admin {
            fields.push(field("summary", "long", &v["Overview"]));
        }
        Ok(EditInfo {
            rating_key: playlist.into(),
            kind: "playlist".into(),
            title: str_of(&v["Name"]).unwrap_or_default(),
            fields,
            genres: None,
            genres_locked: false,
            images: admin,
        })
    }

    /// `None` : ne change pas. L'administrateur renvoie la fiche entière, relue juste avant : le serveur remplace tout.
    pub async fn edit_playlist(&self, playlist: &str, title: Option<&str>, summary: Option<&str>) -> Result<()> {
        known(playlist)?;
        if self.is_admin().await? {
            let mut v = self.playlist_sheet(playlist).await?;
            if let Some(t) = title {
                v["Name"] = json!(t);
            }
            if let Some(s) = summary {
                v["Overview"] = json!(s);
            }
            self.admin_call(Method::POST, &format!("/Items/{playlist}"), Some(&v)).await?;
        } else if let Some(t) = title {
            self.admin_call(Method::POST, &format!("/Playlists/{playlist}"), Some(&json!({ "Name": t }))).await?;
        }
        Ok(())
    }

    /// La pochette du moment (le serveur n'en propose pas d'autre pour une playlist).
    pub async fn playlist_covers(&self, playlist: &str) -> Result<Vec<ImageChoice>> {
        let v = self.playlist_sheet(playlist).await?;
        Ok(v["ImageTags"]["Primary"]
            .as_str()
            .map(|tag| ImageChoice { key: "current".into(), preview: self.image(playlist, "Primary", tag, 400), selected: true, provider: None })
            .into_iter()
            .collect())
    }

    /// Une image du web comme pochette. Celle du moment, choisie de nouveau, ne change rien.
    pub async fn set_playlist_cover(&self, playlist: &str, url: &str) -> Result<()> {
        known(playlist)?;
        if !url.starts_with("http") {
            return Ok(());
        }
        let path = format!("/Items/{playlist}/RemoteImages/Download?Type=Primary&ImageUrl={}", urlencoding::encode(url));
        self.admin_call(Method::POST, &path, None).await.map(|_| ())
    }

    /// Une image de l'appareil comme pochette : le serveur la veut en base64, avec son type.
    pub async fn upload_playlist_cover(&self, playlist: &str, bytes: &[u8]) -> Result<()> {
        use base64::Engine;
        known(playlist)?;
        let resp = self
            .send(Method::POST, &format!("/Items/{playlist}/Images/Primary"))
            .header(reqwest::header::CONTENT_TYPE, mime(bytes))
            .body(base64::engine::general_purpose::STANDARD.encode(bytes))
            .send()
            .await?;
        Self::admin_answer(resp).await.map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    /// Faux Jellyfin : une playlist « p1 », un film « f1 », un compte administrateur ou non ; garde les demandes
    /// (méthode et adresse, puis type et corps).
    async fn fake(admin: bool) -> (JellyfinServer, Arc<Mutex<Vec<(String, String, String)>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Vec::new()));
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut data = Vec::new();
                let mut buf = [0u8; 8192];
                // Tout le corps annoncé, qui peut arriver après les en-têtes.
                loop {
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    data.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&data).to_lowercase();
                    let want = text.split("content-length: ").nth(1).and_then(|r| r.lines().next()?.trim().parse::<usize>().ok()).unwrap_or(0);
                    if n == 0 || text.split_once("\r\n\r\n").is_some_and(|(_, b)| b.len() >= want) {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&data).into_owned();
                let line = text.lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let mime = text.lines().find_map(|l| l.to_lowercase().strip_prefix("content-type: ").map(str::to_owned)).unwrap_or_default();
                let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_owned()).unwrap_or_default();
                let answer = match line.as_str() {
                    "GET /Users/u1" => json!({ "Policy": { "IsAdministrator": admin } }).to_string(),
                    "GET /Users/u1/Items/p1" => json!({ "Id": "p1", "Type": "Playlist", "Name": "Matin", "Overview": "Doux", "Tags": ["calme"], "ImageTags": { "Primary": "t9" } }).to_string(),
                    "GET /Users/u1/Items/a1" => json!({ "Id": "a1", "Type": "MusicAlbum", "CanDelete": true }).to_string(),
                    "GET /Users/u1/Items/a2" => json!({ "Id": "a2", "Type": "Audio", "CanDelete": false }).to_string(),
                    "GET /Users/u1/Items/f1" => json!({ "Id": "f1", "Type": "Movie", "Name": "Phare" }).to_string(),
                    _ => String::new(),
                };
                if !line.starts_with("GET") {
                    log.lock().unwrap().push((line, mime, body));
                }
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{answer}", answer.len());
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = JellyfinServer { http: reqwest::Client::new(), base, token: "t".into(), user_id: "u1".into(), client_id: "c".into(), tracks: Default::default() };
        (server, seen)
    }

    /// Morceau, album ou playlist, quand le serveur en donne le droit ; ni un film, ni un identifiant douteux.
    #[tokio::test]
    async fn supprimer_un_titre() {
        let (server, seen) = fake(true).await;
        server.delete_title("a1").await.unwrap();
        server.delete_title("p1").await.unwrap();
        assert_eq!(server.delete_title("a2").await.unwrap_err().to_string(), crate::i18n::tr("admin.deletionDenied"));
        for id in ["f1", "", "a1/../f1", "a1?x"] {
            assert!(server.delete_title(id).await.is_err(), "{id}");
        }
        let lines: Vec<_> = seen.lock().unwrap().iter().map(|s| s.0.clone()).collect();
        assert_eq!(lines, ["DELETE /Items/a1", "DELETE /Items/p1"]);
    }

    /// L'administrateur change tout ; ce qu'il ne touche pas repart tel quel, car le serveur remplace la fiche entière.
    #[tokio::test]
    async fn l_administrateur_modifie_sa_playlist() {
        let (server, seen) = fake(true).await;
        let info = server.playlist_info("p1").await.unwrap();
        let fields: Vec<_> = info.fields.iter().map(|f| (f.name.as_str(), f.value.as_str())).collect();
        assert_eq!(fields, [("title", "Matin"), ("summary", "Doux")]);
        assert!(info.images);

        server.edit_playlist("p1", Some("Soir"), None).await.unwrap();
        let (line, _, body) = seen.lock().unwrap().remove(0);
        let sent: Value = serde_json::from_str(&body).unwrap();
        assert_eq!(line, "POST /Items/p1");
        assert_eq!((&sent["Name"], &sent["Overview"], &sent["Tags"][0]), (&json!("Soir"), &json!("Doux"), &json!("calme")));

        let covers = server.playlist_covers("p1").await.unwrap();
        assert!(covers.len() == 1 && covers[0].selected && covers[0].preview.contains("/Items/p1/Images/Primary") && covers[0].preview.contains("tag=t9"));
        server.set_playlist_cover("p1", &covers[0].key).await.unwrap();
        assert!(seen.lock().unwrap().is_empty());
        server.set_playlist_cover("p1", "https://images.test/a b.png").await.unwrap();
        assert_eq!(seen.lock().unwrap().remove(0).0, "POST /Items/p1/RemoteImages/Download?Type=Primary&ImageUrl=https%3A%2F%2Fimages.test%2Fa%20b.png");

        // L'image part en base64, sous son vrai type.
        for (bytes, kind) in [(&b"\x89PNG1"[..], "image/png"), (&[0xFF, 0xD8, 0xFF, 1], "image/jpeg"), (&b"RIFF0000WEBP"[..], "image/webp")] {
            use base64::Engine;
            server.upload_playlist_cover("p1", bytes).await.unwrap();
            let sent = seen.lock().unwrap().remove(0);
            assert_eq!(sent, ("POST /Items/p1/Images/Primary".into(), kind.into(), base64::engine::general_purpose::STANDARD.encode(bytes)));
        }
    }

    /// Un autre compte ne peut que renommer sa playlist : le reste ne lui est pas proposé.
    #[tokio::test]
    async fn un_autre_compte_ne_fait_que_renommer() {
        let (server, seen) = fake(false).await;
        let info = server.playlist_info("p1").await.unwrap();
        assert_eq!(info.fields.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["title"]);
        assert!(!info.images);
        server.edit_playlist("p1", Some("Soir"), None).await.unwrap();
        let sent = seen.lock().unwrap().remove(0);
        assert_eq!((sent.0.as_str(), sent.2.as_str()), ("POST /Playlists/p1", r#"{"Name":"Soir"}"#));
        server.edit_playlist("p1", None, None).await.unwrap();
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn seulement_une_playlist() {
        let (server, seen) = fake(true).await;
        assert!(server.playlist_info("f1").await.is_err());
        assert!(server.edit_playlist("f1", Some("x"), None).await.is_err());
        for id in ["", "p1/../f1", "p1?x=1"] {
            assert!(server.edit_playlist(id, Some("x"), None).await.is_err());
            assert!(server.set_playlist_cover(id, "https://images.test/a.png").await.is_err());
            assert!(server.upload_playlist_cover(id, b"\x89PNG").await.is_err());
        }
        assert!(seen.lock().unwrap().is_empty());
    }
}
