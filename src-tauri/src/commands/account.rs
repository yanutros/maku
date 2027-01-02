//! Comptes et serveurs : connexion Plex (code PIN), Jellyfin et Emby, profils Plex Home, choix du serveur.

use crate::*;

#[tauri::command]
pub async fn plex_start_login(app: AppHandle, state: State<'_, AppState>, link: Option<bool>) -> CmdResult<LoginPin> {
    let link = link.unwrap_or(false);
    let pin = plex::create_pin(&state.http, &state.cfg().client_id, link).await?;
    if !link {
        app.opener().open_url(&pin.auth_url, None::<&str>)?;
    }
    Ok(pin)
}

#[tauri::command]
pub async fn plex_poll_login(state: State<'_, AppState>, pin_id: u64) -> CmdResult<bool> {
    let Some(token) = plex::check_pin(&state.http, &state.cfg().client_id, pin_id).await? else {
        return Ok(false);
    };
    state.update_cfg(|c| {
        c.plex_token = Some(token);
        // Un serveur Jellyfin en cours reste gardé pour y revenir.
        if let Some(s) = c.server.take().filter(|s| s.is_jellyfin()) {
            remember_saved(c, s);
        }
        c.last_kind = Some("plex".into());
        remember_server_kinds(c);
    })?;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    *state.seerr.lock().await = None;
    Ok(true)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HomeUsers {
    users: Vec<plex::HomeUser>,
    /// Profil connecté.
    current: Option<String>,
}

/// Profils du Plex Home (vide hors Plex Home), pour l'écran « Qui regarde ? ».
#[tauri::command]
pub async fn plex_home_users(state: State<'_, AppState>) -> CmdResult<HomeUsers> {
    let c = state.cfg();
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    let (users, current) = plex::home_users(&state.http, &c.client_id, &token).await?;
    Ok(HomeUsers { users, current })
}

/// Passe sur un autre profil du Plex Home. Le serveur en cours est gardé si ce profil y a accès
/// (avec son propre jeton : le serveur applique ses restrictions), sinon on repasse par le choix du serveur.
#[tauri::command]
pub async fn plex_switch_user(state: State<'_, AppState>, uuid: String, pin: Option<String>) -> CmdResult<()> {
    let c = state.cfg();
    let token = c.plex_token.clone().ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    let user_token = plex::switch_home_user(&state.http, &c.client_id, &token, &uuid, pin.as_deref()).await?;
    let saved = match c.server.as_ref().filter(|s| !s.is_jellyfin()) {
        Some(current) => {
            let res = plex::servers(&state.http, &c.client_id, &user_token)
                .await?
                .into_iter()
                .find(|r| r.client_identifier == current.machine_id);
            match res {
                Some(res) => {
                    let uri = plex::pick_connection(&state.http, &c.client_id, &res).await?;
                    Some(SavedServer {
                        name: res.name,
                        machine_id: res.client_identifier,
                        uri,
                        token: res.access_token.unwrap_or_else(|| user_token.clone()),
                        kind: String::new(),
                        ..Default::default()
                    })
                }
                None => None,
            }
        }
        None => c.server.clone(),
    };
    stop_player(&state);
    // Les bibliothèques partagées et l'état « vu » sont ceux du profil.
    state.unified.forget();
    state.update_cfg(|c| {
        c.plex_token = Some(user_token);
        c.server = saved;
        c.unified.plex.clear();
    })?;
    if state.cfg().unified.enabled {
        let _ = refresh_sources(&state, None).await;
    }
    // Seerr s'ouvre avec le compte Plex : il faut s'y reconnecter avec le nouveau profil.
    *state.seerr.lock().await = None;
    Ok(())
}

#[tauri::command]
pub fn set_auto_sign_in(state: State<'_, AppState>, on: bool) -> CmdResult<()> {
    state.update_cfg(|c| c.auto_sign_in = on)?;
    Ok(())
}

/// Enregistre le serveur Jellyfin (ou Emby) auquel on vient de se connecter : il devient le serveur de Maku.
/// `device` : l'appareil déclaré à la connexion.
pub(crate) fn save_jellyfin(state: &AppState, base: String, login: jellyfin::Login, emby: bool, device: String) -> anyhow::Result<String> {
    let name = login.server_name.clone();
    let emby = login.is_emby(emby);
    let saved = SavedServer {
        name: login.server_name,
        machine_id: login.server_id,
        uri: base,
        token: login.token,
        kind: if emby { "emby" } else { "jellyfin" }.into(),
        user_id: Some(login.user_id),
        user_name: login.user_name,
        thumb: login.thumb,
        device_id: Some(device),
        used_at: None,
    };
    // Reconnexion d'un compte déjà gardé : sa session précédente ne servira plus.
    let c = state.cfg();
    if let Some(old) = c.kept().find(|s| s.account_key() == saved.account_key() && s.token != saved.token) {
        close_session(state, &c.client_id, old.clone());
    }
    state.update_cfg(|c| {
        if c.unified.enabled && c.server.is_some() {
            // Un serveur de plus pour le mode unifié : celui en cours reste le principal.
            c.add_unified(saved);
            return;
        }
        remember_saved(c, saved.clone());
        c.server = Some(saved);
        remember_server_kinds(c);
    })?;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(name)
}

/// Ferme une session chez son serveur, sans faire attendre (il peut être éteint).
fn close_session(state: &AppState, client_id: &str, s: SavedServer) {
    if s.token.is_empty() {
        return;
    }
    let (http, client_id) = (state.http.clone(), client_id.to_owned());
    tauri::async_runtime::spawn(async move { jellyfin::logout(&http, &s.uri, s.device(&client_id), &s.token).await });
}

/// Appareil déclaré à une nouvelle connexion : un par compte, comme Jellyfin le demande. L'utilisateur n'a pas encore
/// d'identifiant à ce moment-là : son nom en tient lieu (résumé, jamais en clair), ou une valeur au hasard.
fn device_for(client_id: &str, username: Option<&str>) -> String {
    use sha2::Digest;
    let mark = match username {
        Some(name) => sha2::Sha256::digest(name.trim().to_lowercase()).iter().take(6).map(|b| format!("{b:02x}")).collect(),
        None => uuid::Uuid::new_v4().simple().to_string()[..12].to_owned(),
    };
    format!("{client_id}-{mark}")
}

/// Écran de choix : Plex avec le compte déjà connecté (on passe au choix du serveur Plex).
#[tauri::command]
pub fn resume_plex(state: State<'_, AppState>) -> CmdResult<()> {
    if state.cfg().plex_token.is_none() {
        return Err(anyhow!(crate::i18n::tr("app.notLoggedIn")).into());
    }
    // « Autre service » depuis les serveurs Plex ramène aux services, pas aux comptes du dernier serveur Jellyfin.
    state.update_cfg(|c| c.last_kind = Some("plex".into()))?;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Client d'un compte gardé, avant qu'il devienne le serveur de Maku.
fn kept_client(state: &AppState, client_id: &str, s: &SavedServer) -> jellyfin::JellyfinServer {
    jellyfin::JellyfinServer {
        http: state.http.clone(),
        base: s.uri.clone(),
        token: s.token.clone(),
        user_id: s.user_id.clone().unwrap_or_default(),
        client_id: s.device(client_id).to_owned(),
        tracks: Default::default(),
    }
}

/// Écran de choix : retour à un compte Jellyfin ou Emby gardé (`account`), après vérification que la session vit
/// encore. Sans précision : le dernier utilisé.
#[tauri::command]
pub async fn resume_jellyfin(state: State<'_, AppState>, account: Option<String>) -> CmdResult<()> {
    let c = state.cfg();
    let mut saved = remembered(&c, account.as_deref()).ok_or_else(|| anyhow!(crate::i18n::tr("jellyfin.sessionExpired")))?;
    match kept_client(&state, &c.client_id, &saved).account().await {
        Ok(a) => {
            saved.user_name = Some(a.username).filter(|n| !n.is_empty());
            saved.thumb = a.thumb;
        }
        Err(e) => {
            // Jeton refusé (session fermée dans Jellyfin) : le compte reste, son mot de passe est à redonner.
            let refused = e.downcast_ref::<reqwest::Error>().and_then(|e| e.status()).is_some_and(|s| s.as_u16() == 401);
            if refused {
                state.update_cfg(|c| update_account(c, &saved.account_key(), |s| s.token.clear()))?;
                return Err(anyhow!(crate::i18n::tr("jellyfin.sessionExpired")).into());
            }
            return Err(e.into());
        }
    }
    state.update_cfg(|c| {
        remember_saved(c, saved.clone());
        c.server = Some(saved);
    })?;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Les comptes Jellyfin et Emby gardés. Le nom et la photo de ceux d'une version précédente sont demandés à leur serveur ;
/// un serveur éteint ne fait pas attendre plus de trois secondes.
#[tauri::command]
pub async fn jellyfin_accounts(state: State<'_, AppState>) -> CmdResult<Vec<KeptAccount>> {
    let c = state.cfg();
    let unnamed = c.kept().filter(|s| s.user_name.is_none() && !s.token.is_empty());
    let found = futures::future::join_all(unnamed.map(|s| async {
        let client = kept_client(&state, &c.client_id, s);
        let a = tokio::time::timeout(Duration::from_secs(3), client.account()).await.ok()?.ok()?;
        Some((s.account_key(), a))
    }))
    .await;
    let found: Vec<_> = found.into_iter().flatten().filter(|(_, a)| !a.username.is_empty()).collect();
    if !found.is_empty() {
        state.update_cfg(|c| {
            for (key, a) in &found {
                update_account(c, key, |s| {
                    s.user_name = Some(a.username.clone());
                    s.thumb = a.thumb.clone();
                });
            }
        })?;
    }
    Ok(kept_accounts(&state.cfg()))
}

/// Écran de choix : retire un compte de cet appareil. Sa session est fermée chez le serveur ; rien n'y est supprimé.
#[tauri::command]
pub fn jellyfin_forget_account(state: State<'_, AppState>, account: String) -> CmdResult<Vec<KeptAccount>> {
    let c = state.cfg();
    let mut gone = None;
    state.update_cfg(|c| gone = forget_account(c, &account))?;
    if let Some(s) = gone {
        close_session(&state, &c.client_id, s);
    }
    Ok(kept_accounts(&state.cfg()))
}

/// Connexion à un serveur Jellyfin ou Emby (`emby`) par identifiant et mot de passe.
#[tauri::command]
pub async fn jellyfin_login(state: State<'_, AppState>, url: String, username: String, password: String, emby: Option<bool>) -> CmdResult<String> {
    let base = jellyfin::resolve_url(&state.http, &url).await;
    let device = device_for(&state.cfg().client_id, Some(&username));
    let login = jellyfin::login(&state.http, &base, &device, username.trim(), &password).await?;
    Ok(save_jellyfin(&state, base, login, emby.unwrap_or(false), device)?)
}

/// Quick Connect : demande un code à valider dans Jellyfin.
#[derive(Serialize)]
pub(crate) struct QuickCode {
    code: String,
    secret: String,
    /// Appareil qui a demandé le code : le même vient chercher la réponse.
    device: String,
}

#[tauri::command]
pub async fn jellyfin_quick_start(state: State<'_, AppState>, url: String) -> CmdResult<QuickCode> {
    let device = device_for(&state.cfg().client_id, None);
    let qc = jellyfin::quick_connect_start(&state.http, &jellyfin::resolve_url(&state.http, &url).await, &device).await?;
    Ok(QuickCode { code: qc.code, secret: qc.secret, device })
}

/// Le code Quick Connect est-il validé ? Si oui, Maku se connecte (renvoie `true`).
#[tauri::command]
pub async fn jellyfin_quick_poll(state: State<'_, AppState>, url: String, secret: String, device: String) -> CmdResult<bool> {
    let base = jellyfin::resolve_url(&state.http, &url).await;
    match jellyfin::quick_connect_poll(&state.http, &base, &device, &secret).await? {
        Some(login) => {
            save_jellyfin(&state, base, login, false, device)?;
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
pub async fn plex_logout(state: State<'_, AppState>) -> CmdResult<()> {
    // Les sessions Jellyfin et Emby (compte en cours et comptes gardés) sont fermées côté serveur.
    let c = state.cfg();
    let open = c.server.iter().chain(c.kept()).filter(|s| s.is_jellyfin() && !s.token.is_empty());
    futures::future::join_all(open.map(|s| jellyfin::logout(&state.http, &s.uri, s.device(&c.client_id), &s.token))).await;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    state.unified.forget();
    state.update_cfg(|c| {
        c.plex_token = None;
        c.server = None;
        c.last_kind = None;
        c.unified = Default::default();
        c.jellyfin_saved = None;
        c.jellyfin_saved_at = None;
        c.emby_saved = None;
        c.emby_saved_at = None;
        // Les sessions Seerr des comptes Jellyfin et Emby partent avec eux.
        c.seerr_cookies = None;
        for s in c.services.values_mut() {
            s.seerr_cookies = None;
        }
    })?;
    *state.seerr.lock().await = None;
    Ok(())
}

/// « Changer de compte Plex » : seul le compte Plex est oublié (on se reconnecte avec un autre) ; les
/// connexions Jellyfin et Emby gardées restent, comme les réglages Seerr et Tracearr de chaque serveur.
#[tauri::command]
pub async fn plex_switch_account(state: State<'_, AppState>) -> CmdResult<()> {
    *state.seerr.lock().await = None;
    state.unified.forget();
    state.update_cfg(|c| {
        c.plex_token = None;
        c.unified.plex.clear();
        leave_server(c);
    })?;
    state.choosing.store(false, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// « Changer de serveur » : retour à l'écran de choix Plex / Jellyfin, sans perdre les connexions.
#[tauri::command]
pub async fn plex_forget_server(state: State<'_, AppState>) -> CmdResult<()> {
    *state.seerr.lock().await = None;
    state.update_cfg(leave_server)?;
    // Plex seulement : directement la liste de ses serveurs, sans écran de choix.
    let plex_only = server_kinds(&state.cfg()) == "plex";
    state.choosing.store(!plex_only, std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

/// Photo de profil du compte affiché dans les Réglages : `data` en base64, ou rien pour la retirer. Plex : celle du
/// compte ; Jellyfin et Emby : celle de ce serveur. Renvoie le compte à jour.
#[tauri::command]
pub async fn set_profile_photo(state: State<'_, AppState>, data: Option<String>) -> CmdResult<plex_admin::Account> {
    let image = data.map(|d| read_image(Some(d), None)).transpose()?;
    let c = state.cfg();
    if let Ok(media::MediaServer::Jellyfin(j)) = state.main_server() {
        j.set_photo(image.as_deref()).await?;
        let account = j.account().await?;
        // L'écran « Qui regarde ? » garde la photo de chaque compte.
        if let Some(key) = c.account_key() {
            state.update_cfg(|c| update_account(c, &key, |s| s.thumb = account.thumb.clone()))?;
        }
        return Ok(account);
    }
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    plex_admin::set_photo(&state.http, plex::PLEX_TV, &c.client_id, &token, image.as_deref()).await?;
    Ok(plex_admin::account(&state.http, &c.client_id, &token).await?)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ServerSummary {
    name: String,
    machine_id: String,
    owned: bool,
    /// Nom du propriétaire (serveurs partagés) et photo de son compte Plex.
    owner: Option<String>,
    owner_thumb: Option<String>,
}

#[tauri::command]
pub async fn plex_servers(state: State<'_, AppState>) -> CmdResult<Vec<ServerSummary>> {
    let c = state.cfg();
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    let (servers, (own, friends)) = futures::join!(
        plex::servers(&state.http, &c.client_id, &token),
        plex::avatars(&state.http, &c.client_id, &token)
    );
    Ok(servers?
        .into_iter()
        .map(|r| {
            let owner_thumb = if r.owned {
                own.clone()
            } else {
                r.owner_id.and_then(|id| friends.iter().find(|(f, _)| *f == id).map(|(_, t)| t.clone()))
            };
            ServerSummary {
                name: r.name,
                machine_id: r.client_identifier,
                owned: r.owned,
                owner: (!r.owned).then_some(r.source_title).flatten(),
                owner_thumb,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn plex_select_server(state: State<'_, AppState>, machine_id: String) -> CmdResult<String> {
    let c = state.cfg();
    let token = c.plex_token.ok_or_else(|| anyhow!(crate::i18n::tr("app.notLoggedIn")))?;
    let res = plex::servers(&state.http, &c.client_id, &token)
        .await?
        .into_iter()
        .find(|r| r.client_identifier == machine_id)
        .ok_or_else(|| anyhow!(crate::i18n::tr("app.serverNotFound")))?;
    let uri = plex::pick_connection(&state.http, &c.client_id, &res).await?;
    let name = res.name.clone();
    let saved = SavedServer {
        name: res.name,
        machine_id,
        uri,
        token: res.access_token.unwrap_or(token),
        kind: String::new(),
        ..Default::default()
    };
    state.update_cfg(|c| c.server = Some(saved))?;
    Ok(name)
}

/// La meilleure adresse du serveur peut avoir changé (autre réseau, Wi-Fi ↔ 4G, adresse locale
/// devenue joignable) : on la revérifie et on la garde si elle diffère. `quick` : si l'adresse en
/// cours répond, on s'en contente (retour dans l'application) ; sinon on refait le tour des adresses,
/// comme au lancement. Renvoie vrai quand l'adresse a changé.
pub(crate) async fn refresh_connection(state: &AppState, quick: bool) -> anyhow::Result<bool> {
    let c = state.cfg();
    if c.unified.enabled {
        return refresh_sources(state, None).await;
    }
    let (Some(token), Some(saved)) = (c.plex_token, c.server) else { return Ok(false) };
    if saved.is_jellyfin() {
        return Ok(false);
    }
    if quick {
        // Sans jeton, et seulement si c'est bien ce serveur qui répond (voir `plex::answers_as`).
        let alive = plex::answers_as(&state.http, &c.client_id, &saved.uri, &saved.machine_id, Duration::from_secs(3)).await;
        if alive {
            return Ok(false);
        }
    }
    let Some(res) = plex::servers(&state.http, &c.client_id, &token)
        .await?
        .into_iter()
        .find(|r| r.client_identifier == saved.machine_id)
    else {
        return Ok(false);
    };
    let uri = plex::pick_connection(&state.http, &c.client_id, &res).await?;
    if uri == saved.uri {
        return Ok(false);
    }
    // Le tour des adresses a pris du temps : si l'on est passé entre-temps sur un autre serveur, il garde la sienne.
    let mut changed = false;
    state.update_cfg(|c| changed = c.set_plex_uri(&saved.machine_id, uri))?;
    Ok(changed)
}

/// Retour dans l'application, réseau revenu : l'adresse du serveur répond-elle toujours ? Sinon, Maku
/// en cherche une autre (vrai si elle a changé : la page se recharge).
#[tauri::command]
pub async fn reconnect_server(app: AppHandle, state: State<'_, AppState>) -> CmdResult<bool> {
    if state.cfg().unified.enabled {
        // Un serveur éteint ne doit pas retarder la page : elle sera prévenue si une adresse change.
        tauri::async_runtime::spawn(async move {
            let _ = refresh_unified(&app.state::<AppState>()).await;
        });
        return Ok(false);
    }
    Ok(refresh_connection(&state, true).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un appareil par compte : le même à chaque connexion de ce compte, sans son nom en clair.
    #[test]
    fn each_account_has_its_own_device() {
        let camille = device_for("maku", Some("Camille"));
        assert_eq!(camille, device_for("maku", Some(" camille ")));
        assert_ne!(camille, device_for("maku", Some("leo")));
        assert!(camille.starts_with("maku-") && !camille.to_lowercase().contains("camille"));
        assert_ne!(device_for("maku", None), device_for("maku", None));
    }
}
