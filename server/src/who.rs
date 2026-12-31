//! À qui est un jeton du serveur multimédia : son compte, demandé à plex.tv, à Jellyfin ou à Emby.

use crate::auth::{self, Verdict};
use crate::{App, Kind};
use anyhow::{anyhow, bail, Context, Result};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// L'identité d'un jeton est gardée 10 minutes, comme sa validité.
const WHO_FOR: Duration = Duration::from_secs(600);

#[derive(Default)]
pub struct Cache(Mutex<HashMap<String, (Who, Instant)>>);

/// Qui porte un jeton du serveur multimédia.
#[derive(Clone, Debug, PartialEq)]
pub struct Who {
    pub id: String,
    pub name: String,
    /// Propriétaire (Plex) ou administrateur (Jellyfin, Emby) du serveur.
    pub admin: bool,
}

/// Qui porte ce jeton : `Ok(None)` s'il n'est pas un utilisateur du serveur, une erreur si le serveur ne répond pas.
/// `account` : avec Plex, le jeton du compte plex.tv de l'utilisateur (`X-Maku-Plex`).
async fn who(app: &App, token: &str, account: Option<&str>) -> Result<Option<Who>> {
    match auth::check(app, token).await {
        Verdict::Allowed => {}
        Verdict::Denied => return Ok(None),
        Verdict::Unavailable => bail!("media server unreachable"),
    }
    let key = format!("{token}|{}", account.unwrap_or_default());
    if let Some((w, at)) = app.who.0.lock().unwrap().get(&key) {
        if at.elapsed() < WHO_FOR {
            return Ok(Some(w.clone()));
        }
    }
    let w = match app.cfg.kind {
        Kind::Plex => match plex_who(app, account.unwrap_or(token)).await? {
            Some(w) => w,
            None => return Ok(None),
        },
        Kind::Jellyfin | Kind::Emby => media_who(app, token).await?,
    };
    let mut cache = app.who.0.lock().unwrap();
    if cache.len() > 2000 {
        cache.clear();
    }
    cache.insert(key, (w.clone(), Instant::now()));
    Ok(Some(w))
}

/// Plex : le compte plex.tv de ce jeton, s'il a accès à ce serveur, et s'il le possède. Le jeton d'un serveur partagé
/// (celui d'un ami, `X-Maku-Token`) n'ouvre pas plex.tv : Maku joint donc celui du compte (`X-Maku-Plex`), qu'il confie
/// déjà au relais pour se connecter à Seerr. Un compte qui n'a pas ce serveur parmi les siens n'est pas reconnu.
async fn plex_who(app: &App, token: &str) -> Result<Option<Who>> {
    let get = |path: &str| {
        app.http
            .get(format!("{}{path}", app.cfg.plextv))
            .header("X-Plex-Token", token)
            .header("X-Plex-Client-Identifier", "maku-server")
            .header("X-Plex-Product", "Maku Server")
            .header("Accept", "application/json")
            .timeout(Duration::from_secs(15))
            .send()
    };
    let (user, resources) = tokio::join!(get("/api/v2/user"), get("/api/v2/resources?includeHttps=1"));
    let user = user.context("plex.tv injoignable")?;
    if matches!(user.status().as_u16(), 401 | 403) {
        return Ok(None);
    }
    let user: Value = user.error_for_status()?.json().await?;
    let id = user["id"].as_i64().ok_or_else(|| anyhow!("plex.tv : compte sans numéro"))?;
    let name = ["title", "friendlyName", "username"].iter().find_map(|f| user[*f].as_str().filter(|s| !s.is_empty())).unwrap_or("").to_owned();
    let server = auth::server_id(app).await;
    let resources: Value = resources.context("plex.tv injoignable")?.error_for_status()?.json().await?;
    let Some(server) = server else { bail!("media server unreachable") };
    let Some(mine) = resources.as_array().into_iter().flatten().find(|r| r["clientIdentifier"].as_str() == Some(server.as_str())) else {
        return Ok(None);
    };
    Ok(Some(Who { id: format!("plex:{id}"), name, admin: mine["owned"].as_bool() == Some(true) }))
}

/// Jellyfin et Emby : l'utilisateur du jeton, et s'il administre le serveur.
async fn media_who(app: &App, token: &str) -> Result<Who> {
    let req = app.http.get(format!("{}/Users/Me", app.cfg.media));
    let req = match app.cfg.kind {
        Kind::Jellyfin => req.header("Authorization", format!("MediaBrowser Token=\"{token}\"")),
        _ => req.header("X-Emby-Token", token),
    };
    let me: Value = req.header("Accept", "application/json").timeout(Duration::from_secs(10)).send().await?.error_for_status()?.json().await?;
    let id = me["Id"].as_str().ok_or_else(|| anyhow!("utilisateur sans identifiant"))?;
    Ok(Who {
        id: format!("{}:{id}", app.cfg.kind.name()),
        name: me["Name"].as_str().unwrap_or("").to_owned(),
        admin: me["Policy"]["IsAdministrator"].as_bool() == Some(true),
    })
}

pub fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// L'utilisateur des en-têtes d'un appel, ou la réponse à rendre.
pub async fn caller(app: &App, headers: &HeaderMap) -> Result<Who, Box<Response>> {
    let token = headers.get(crate::proxy::TOKEN_HEADER).and_then(|v| v.to_str().ok()).unwrap_or_default();
    let account = headers.get(crate::proxy::PLEX_HEADER).and_then(|v| v.to_str().ok()).filter(|v| !v.is_empty() && v.len() <= 512);
    match who(app, token, account).await {
        Ok(Some(w)) => Ok(w),
        Ok(None) => Err(Box::new(error(StatusCode::UNAUTHORIZED, "not a user of this server"))),
        Err(_) => Err(Box::new(error(StatusCode::BAD_GATEWAY, "media server unreachable"))),
    }
}
