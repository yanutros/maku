//! Photo de profil du compte connecté, chez Jellyfin et Emby : elle appartient au serveur, qui peut en refuser le
//! changement (« Autoriser l'utilisateur à modifier ses préférences », réglé par l'administrateur pour chaque compte).

use super::*;
use reqwest::{Method, StatusCode};

/// Le compte peut-il changer sa photo ? Un serveur qui ne le dit pas décidera lui-même à l'envoi.
pub(super) fn photo_right(policy: &Value) -> bool {
    policy["IsAdministrator"].as_bool() == Some(true) || policy["EnableUserPreferenceAccess"].as_bool() != Some(false)
}

impl JellyfinServer {
    /// Remplace la photo (`Some`, en base64 avec son type), ou la retire (`None`).
    pub async fn set_photo(&self, image: Option<&[u8]>) -> Result<()> {
        use base64::Engine;
        let body = image.map(|bytes| (playlist_edit::mime(bytes), base64::engine::general_purpose::STANDARD.encode(bytes)));
        let call = |path: String| {
            let req = self.send(if body.is_some() { Method::POST } else { Method::DELETE }, &path);
            match &body {
                Some((mime, data)) => req.header(reqwest::header::CONTENT_TYPE, *mime).body(data.clone()),
                None => req,
            }
            .send()
        };
        // Jellyfin depuis la 10.9 ; Emby et les Jellyfin plus anciens ne connaissent que l'autre adresse.
        let mut resp = call(format!("/UserImage?userId={}", self.user_id)).await?;
        if matches!(resp.status(), StatusCode::NOT_FOUND | StatusCode::METHOD_NOT_ALLOWED) {
            resp = call(format!("/Users/{}/Images/Primary", self.user_id)).await?;
        }
        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => bail!(crate::i18n::tr("photo.denied")),
            s if !s.is_success() => bail!(crate::i18n::tr_with("jellyfin.serverReplied", &[("status", &s.to_string())])),
            _ => Ok(()),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_http::{fake, Seen};

    async fn server(answer: fn(&str) -> u16) -> (JellyfinServer, Seen) {
        let (base, seen) = fake(answer).await;
        (JellyfinServer { http: Client::new(), base, token: "t".into(), user_id: "u1".into(), client_id: "c".into(), tracks: Default::default() }, seen)
    }

    #[test]
    fn droit_de_changer_sa_photo() {
        let right = |p: Value| photo_right(&p);
        assert!(right(serde_json::json!({ "EnableUserPreferenceAccess": true })));
        assert!(!right(serde_json::json!({ "EnableUserPreferenceAccess": false })));
        assert!(right(serde_json::json!({ "EnableUserPreferenceAccess": false, "IsAdministrator": true })));
        assert!(right(serde_json::json!({})));
    }

    /// Jellyfin récent : une seule demande. Emby (404) : l'autre adresse, avec la même image.
    #[tokio::test]
    async fn photo_envoyee_puis_retiree() {
        let (jellyfin, seen) = server(|_| 204).await;
        jellyfin.set_photo(Some(&[0xFF, 0xD8, 0xFF, 1])).await.unwrap();
        jellyfin.set_photo(None).await.unwrap();
        let sent = std::mem::take(&mut *seen.lock().unwrap());
        assert_eq!(sent.iter().map(|s| s.0.as_str()).collect::<Vec<_>>(), ["POST /UserImage?userId=u1", "DELETE /UserImage?userId=u1"]);
        assert_eq!((sent[0].1.as_str(), sent[0].2.as_slice()), ("image/jpeg", &b"/9j/AQ=="[..]));

        let (emby, seen) = server(|line| if line.contains("/UserImage") { 404 } else { 204 }).await;
        emby.set_photo(Some(b"\x89PNG1")).await.unwrap();
        emby.set_photo(None).await.unwrap();
        let sent = std::mem::take(&mut *seen.lock().unwrap());
        assert_eq!((sent[1].0.as_str(), sent[1].1.as_str(), sent[1].2.as_slice()), ("POST /Users/u1/Images/Primary", "image/png", &b"iVBORzE="[..]));
        assert_eq!(sent[3].0, "DELETE /Users/u1/Images/Primary");
    }

    /// Un refus se dit, et n'est pas retenté ailleurs.
    #[tokio::test]
    async fn photo_refusee_par_le_serveur() {
        let (server, seen) = server(|_| 403).await;
        assert_eq!(server.set_photo(Some(b"\x89PNG1")).await.unwrap_err().to_string(), crate::i18n::tr("photo.denied"));
        assert_eq!(seen.lock().unwrap().len(), 1);
    }
}
