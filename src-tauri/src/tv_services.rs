//! Apple TV : Seerr, Tracearr et le calendrier, par le relais du serveur (Maku Server, plugin Maku de Jellyfin) ou à
//! leur propre adresse. Mêmes règles que `AppState` (lib.rs) : le jeton du serveur ne part qu'au relais reconnu.

use super::*;
use maku_server::{Decision, Relay};
use seerr::{DiscoverQuery, RequestOptions, Seerr, Slider};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;
use tracearr::{LoginState, Tracearr};

/// Le relais du serveur, ou son absence, vaut cinq minutes : le calendrier ne le cherche pas à chaque visite.
const FOUND_FOR: Duration = Duration::from_secs(300);

/// Sessions ouvertes chez les services, et ce qu'on sait du relais.
#[derive(Default)]
pub(super) struct Services {
    seerr: tokio::sync::Mutex<Option<Arc<Seerr>>>,
    seerr_failure: net::SharedFailure,
    tracearr: tokio::sync::Mutex<Option<Arc<Tracearr>>>,
    /// Le serveur ou le compte a changé : les sessions ouvertes sont celles de l'ancien.
    stale: [AtomicBool; 2],
    relays: maku_server::Known,
    found: Mutex<Option<(String, Instant, Option<String>)>>,
}

impl Services {
    pub(super) fn forget(&self) {
        self.stale.iter().for_each(|s| s.store(true, Ordering::Relaxed));
    }
}

fn trimmed(url: &str) -> String {
    url.trim().trim_end_matches('/').to_owned()
}

impl Core {
    /// Commandes des services ; `None` : la commande n'en est pas une.
    pub(super) async fn services(&self, command: &str, a: &Args) -> Result<Option<Value>> {
        let page = a.page.max(1);
        Ok(Some(match command {
            "services" => self.services_status(),
            "relayDiscover" => return self.relay_discover().await.map(|_| Some(self.services_status())),

            // ----- Seerr -----
            "seerrConfigure" => {
                self.seerr_configure(a).await?;
                self.services_status()
            }
            "seerrRow" => match a.key.as_str() {
                "requests" => to_json(self.seerr().await?.recent_requests().await?)?,
                "watchlist" => to_json(self.seerr().await?.watchlist().await?)?,
                row => {
                    let slider: Slider = serde_json::from_value(json!(row))?;
                    to_json(self.seerr().await?.slider(slider, page).await?)?
                }
            },
            "seerrGenres" => to_json(self.seerr().await?.discover_genres(&a.kind).await?)?,
            "seerrCompanies" => to_json(seerr::discover_companies(&a.kind))?,
            "seerrDiscover" => {
                let query: DiscoverQuery = serde_json::from_value(a.filter.clone().unwrap_or(json!({})))?;
                to_json(self.seerr().await?.discover(&a.kind, &query, page).await?)?
            }
            "seerrSearch" => to_json(self.seerr().await?.search(&a.query, page).await?)?,
            "seerrDetails" => to_json(self.seerr().await?.details(&a.kind, a.tmdb_id).await?)?,
            "seerrRelated" => to_json(self.seerr().await?.related(&a.kind, a.tmdb_id, "recommendations").await?)?,
            "seerrSeasons" => to_json(self.seerr().await?.tv_seasons(a.tmdb_id).await?)?,
            "seerrRequest" => {
                self.seerr().await?.create_request(&a.kind, a.tmdb_id, a.seasons.clone(), RequestOptions::default()).await?;
                Value::Null
            }

            // ----- Calendrier -----
            "calendar" => self.calendar(&a.from, &a.to).await?,

            // ----- Tracearr -----
            "tracearrConfigure" => {
                let url = trimmed(&a.url);
                if !url.is_empty() {
                    Tracearr::new(&url, None, None)?;
                }
                *self.services.tracearr.lock().await = None;
                self.forget_relay_key()?;
                self.update(|c| {
                    c.tracearr_url = (!url.is_empty()).then_some(url);
                    c.tracearr_cookies = None;
                })?;
                self.services_status()
            }
            // Compte Plex : le lien à ouvrir sur un téléphone, montré en code QR.
            "tracearrStart" => {
                let login = self.tracearr().await?.start_login().await?;
                json!({ "handle": login.handle, "authUrl": login.auth_url })
            }
            "tracearrPoll" => {
                let tracearr = self.tracearr().await?;
                let state = tracearr.check_login(&a.key).await?;
                if matches!(state, LoginState::Done) {
                    self.save_tracearr(&tracearr)?;
                }
                to_json(state)?
            }
            "tracearrLogin" => {
                self.tracearr_login(a).await?;
                self.services_status()
            }
            "tracearrLogout" => {
                if let Ok(tracearr) = self.tracearr().await {
                    tracearr.logout().await;
                }
                self.forget_tracearr().await?;
                self.services_status()
            }
            "stats" => self.stats(&a.key).await?,
            _ => return Ok(None),
        }))
    }

    /// Ce qui est réglé, sans adresse ni jeton.
    fn services_status(&self) -> Value {
        let c = self.cfg();
        json!({
            "seerr": c.seerr_url.is_some(),
            "tracearr": c.tracearr_url.is_some(),
            "tracearrConnected": c.tracearr_cookies.is_some(),
        })
    }

    /// Voir `AppState::relay_token`.
    async fn relay_token(&self, url: &str) -> Result<Option<Relay>> {
        let c = self.cfg();
        let key = c.server.as_ref().map(SavedServer::key);
        let pinned = key.as_ref().and_then(|k| c.relay_keys.get(k)).map(String::as_str);
        let decision = self.services.relays.token_for(&self.http, url, c.server.as_ref(), pinned, |token| jellyfin::authorization(&c.client_id, Some(token))).await;
        match decision {
            Decision::Direct => Ok(None),
            Decision::Send(relay, pin) => {
                if let (Some(pin), Some(key)) = (pin, key) {
                    self.update(|c| drop(c.relay_keys.insert(key, pin)))?;
                }
                Ok(Some(relay))
            }
            Decision::Refused => Err(anyhow!(i18n::tr("app.relayUntrusted"))),
        }
    }

    /// L'utilisateur donne ou retire lui-même une adresse : la clé du relais précédent est oubliée.
    fn forget_relay_key(&self) -> Result<()> {
        self.services.relays.forget();
        *self.services.found.lock().unwrap() = None;
        let Some(key) = self.cfg().services_key() else { return Ok(()) };
        self.update(|c| drop(c.relay_keys.remove(&key)))
    }

    /// Cherche le relais sur la machine du serveur, et remplit avec lui les adresses qui manquent (voir
    /// `commands::services::apply_relay`). Seerr seulement s'il s'ouvre sans mot de passe.
    async fn relay_discover(&self) -> Result<()> {
        let c = self.cfg();
        let Some(server) = c.server.clone().filter(|_| c.seerr_url.is_none() || c.tracearr_url.is_none()) else { return Ok(()) };
        let key = server.key();
        let Some(found) = maku_server::discover(&self.http, &server, c.relay_keys.get(&key).map(String::as_str)).await else { return Ok(()) };
        // Un autre serveur choisi pendant la recherche ne reçoit pas les services de celui-ci.
        let still = |c: &Config| c.services_key().as_ref() == Some(&key);
        self.update(|c| {
            if let Some(pin) = found.pin.filter(|_| still(c)) {
                c.relay_keys.insert(key.clone(), pin);
            }
        })?;
        let (base, info) = (found.base, found.info);
        if info.seerr && c.seerr_url.is_none() && (!server.is_jellyfin() || info.plugin) {
            let url = format!("{base}/seerr");
            let relay = if info.plugin { Relay::Plugin(jellyfin::authorization(&c.client_id, Some(&server.token))) } else { Relay::Server(server.token.clone()) };
            if let Ok(seerr) = Seerr::connect(&url, c.plex_token.clone(), None, Some(relay)).await {
                let mut slot = self.services.seerr.lock().await;
                if still(&self.cfg()) {
                    self.update(|c| c.set_seerr(Some(url), None))?;
                    *slot = Some(Arc::new(seerr));
                }
            }
        }
        if info.tracearr && c.tracearr_url.is_none() && still(&self.cfg()) {
            *self.services.tracearr.lock().await = None;
            self.update(|c| {
                c.tracearr_url = Some(format!("{base}/tracearr"));
                c.tracearr_cookies = None;
            })?;
        }
        Ok(())
    }

    /// Session Seerr, ouverte à la première demande puis réutilisée. Les rangées de Découvrir la demandent toutes en
    /// même temps : si Seerr ne répond pas, un seul échec suffit à toutes.
    async fn seerr(&self) -> Result<Arc<Seerr>> {
        let asked = Instant::now();
        let mut slot = self.services.seerr.lock().await;
        if self.services.stale[0].swap(false, Ordering::Relaxed) {
            *slot = None;
        } else if let Some(message) = self.services.seerr_failure.since(asked) {
            return Err(anyhow!(message));
        }
        if let Some(seerr) = slot.as_ref() {
            return Ok(seerr.clone());
        }
        let opened = Arc::new(self.open_seerr().await.inspect_err(|e| self.services.seerr_failure.note(e))?);
        *slot = Some(opened.clone());
        Ok(opened)
    }

    async fn open_seerr(&self) -> Result<Seerr> {
        let c = self.cfg();
        let url = c.seerr_url.ok_or_else(|| anyhow!(i18n::tr("app.seerrNotConfigured")))?;
        // La session Seerr d'un compte Jellyfin ne sert qu'avec le serveur Jellyfin.
        let cookies = c.seerr_cookies.as_deref().filter(|_| c.server.as_ref().is_some_and(SavedServer::is_jellyfin));
        let relay = self.relay_token(&url).await?;
        Seerr::connect(&url, c.plex_token.clone(), cookies, relay).await
    }

    /// Adresse vide : Seerr désactivé. Avec Plex, le compte suffit ; avec Jellyfin et Emby, l'identifiant et le mot de
    /// passe ouvrent une session, et seule la session est gardée.
    async fn seerr_configure(&self, a: &Args) -> Result<()> {
        let url = trimmed(&a.url);
        let mut slot = self.services.seerr.lock().await;
        self.forget_relay_key()?;
        if url.is_empty() {
            *slot = None;
            return self.update(|c| c.set_seerr(None, None));
        }
        let relay = self.relay_token(&url).await?;
        let c = self.cfg();
        let jellyfin = c.server.as_ref().is_some_and(SavedServer::is_jellyfin);
        let (seerr, cookies) = if jellyfin && !matches!(relay, Some(Relay::Plugin(_))) {
            let seerr = Seerr::connect_jellyfin(&url, a.username.trim(), &a.password, relay).await?;
            let cookies = seerr.saved_cookies();
            (seerr, cookies)
        } else {
            (Seerr::connect(&url, c.plex_token, None, relay).await?, None)
        };
        self.services.stale[0].store(false, Ordering::Relaxed);
        *slot = Some(Arc::new(seerr));
        self.update(|c| c.set_seerr(Some(url), cookies))
    }

    async fn tracearr(&self) -> Result<Arc<Tracearr>> {
        let mut slot = self.services.tracearr.lock().await;
        if self.services.stale[1].swap(false, Ordering::Relaxed) {
            *slot = None;
        }
        if let Some(tracearr) = slot.as_ref() {
            return Ok(tracearr.clone());
        }
        let c = self.cfg();
        let url = c.tracearr_url.ok_or_else(|| anyhow!(i18n::tr("app.tracearrNotConfigured")))?;
        let relay = self.relay_token(&url).await?;
        let tracearr = Arc::new(Tracearr::new(&url, c.tracearr_cookies.as_deref(), relay)?);
        *slot = Some(tracearr.clone());
        Ok(tracearr)
    }

    /// Les cookies de session, renouvelés au fil des demandes.
    fn save_tracearr(&self, tracearr: &Tracearr) -> Result<()> {
        let cookies = tracearr.saved_cookies();
        if cookies == self.cfg().tracearr_cookies {
            return Ok(());
        }
        self.update(|c| c.tracearr_cookies = cookies)
    }

    async fn forget_tracearr(&self) -> Result<()> {
        *self.services.tracearr.lock().await = None;
        self.update(|c| c.tracearr_cookies = None)
    }

    /// Jellyfin : Quick Connect, validé par Maku. Emby : l'identifiant et le mot de passe, qui ne sont pas gardés.
    async fn tracearr_login(&self, a: &Args) -> Result<()> {
        let tracearr = self.tracearr().await?;
        let server = self.saved()?;
        if server.is_emby() {
            tracearr.emby_login(&server.name, a.username.trim(), &a.password).await?;
        } else {
            let MediaServer::Jellyfin(jellyfin) = self.main_server()? else { bail!(i18n::tr("tracearr.jellyfinOnly")) };
            tracearr.jellyfin_login(&server.name, &jellyfin).await?;
        }
        self.save_tracearr(&tracearr)
    }

    /// `null` : la session a expiré, il faut se reconnecter.
    async fn stats(&self, timezone: &str) -> Result<Value> {
        let tracearr = self.tracearr().await?;
        let (media, saved) = (self.main_server().ok(), self.cfg().server);
        match tracearr.dashboard(media.as_ref(), saved.as_ref(), timezone).await {
            Ok(dashboard) => {
                self.save_tracearr(&tracearr)?;
                to_json(dashboard)
            }
            Err(e) if e.to_string() == "SESSION_EXPIRED" => {
                self.forget_tracearr().await?;
                Ok(Value::Null)
            }
            Err(e) => Err(e),
        }
    }

    /// Voir `commands::calendar`. `null` : ce serveur n'a pas de relais qui propose le calendrier.
    async fn calendar(&self, from: &str, to: &str) -> Result<Value> {
        let c = self.cfg();
        let Some(server) = c.server.clone() else { return Ok(Value::Null) };
        for base in self.calendar_bases(&c, &server).await? {
            // Seulement le relais de ce serveur : le jeton ne part pas ailleurs.
            let Some(relay) = self.relay_token(&format!("{base}/kavita")).await.ok().flatten() else { continue };
            if let Some(found) = maku_server::calendar(&self.http, &base, relay, from, to).await? {
                return Ok(found);
            }
        }
        Ok(Value::Null)
    }

    async fn calendar_bases(&self, c: &Config, server: &SavedServer) -> Result<Vec<String>> {
        let set = [c.seerr_url.as_deref(), c.tracearr_url.as_deref()];
        let mut bases: Vec<String> = set.into_iter().flatten().filter_map(maku_server::relay_base).map(str::to_owned).collect();
        bases.dedup();
        if !bases.is_empty() {
            return Ok(bases);
        }
        let key = server.key();
        if let Some((_, _, base)) = self.services.found.lock().unwrap().as_ref().filter(|(k, at, _)| *k == key && at.elapsed() < FOUND_FOR) {
            return Ok(base.iter().cloned().collect());
        }
        let found = maku_server::discover(&self.http, server, c.relay_keys.get(&key).map(String::as_str)).await;
        if let Some(pin) = found.as_ref().and_then(|f| f.pin.clone()) {
            self.update(|c| drop(c.relay_keys.insert(key.clone(), pin)))?;
        }
        let base = found.filter(|f| f.info.calendar).map(|f| f.base);
        *self.services.found.lock().unwrap() = Some((key, Instant::now(), base.clone()));
        Ok(base.into_iter().collect())
    }
}
