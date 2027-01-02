//! Apple TV : le mode qui réunit plusieurs serveurs (moteur dans `unified`), avec les règles de `commands::unified`.

use super::*;
use config::Member;
use unified::{tag_of, Source, Unified};

impl Core {
    /// Commandes du mode unifié ; `None` : la commande n'en est pas une.
    pub(super) async fn unified_command(&self, command: &str, a: &Args) -> Result<Option<Value>> {
        match command {
            // `check` : chaque serveur est appelé d'abord (il peut être revenu, ou avoir changé d'adresse).
            "unified" => {
                if a.check && self.cfg().unified.enabled {
                    let _ = self.refresh_unified().await;
                }
            }
            "unifiedSet" => {
                self.unified.forget();
                self.update(|c| c.unified.enabled = a.on)?;
                if a.on {
                    if let Err(e) = self.refresh_sources(None).await {
                        // plex.tv ne répond pas et aucun autre serveur n'est connu : rien à réunir.
                        if self.cfg().unified_members().len() < 2 {
                            self.update(|c| c.unified.enabled = false)?;
                            return Err(e);
                        }
                    }
                }
            }
            // Le serveur monte d'une place : un titre présent sur plusieurs se lit sur le premier.
            "unifiedUp" => self.update(|c| {
                let mut keys: Vec<String> = c.unified_members().iter().map(|m| m.server.key()).collect();
                if let Some(at) = keys.iter().position(|k| *k == a.key).filter(|at| *at > 0) {
                    keys.swap(at, at - 1);
                }
                c.unified.order = keys;
            })?,
            // Il en reste toujours un.
            "unifiedInclude" => self.update(|c| {
                c.unified.off.retain(|k| *k != a.key);
                let others = c.unified_members().iter().map(|m| m.server.key()).filter(|k| *k != a.key && !c.unified.off.contains(k)).count();
                if !a.on && others > 0 {
                    c.unified.off.push(a.key.clone());
                }
            })?,
            _ => return Ok(None),
        }
        Ok(Some(self.unified_status()))
    }

    fn unified_status(&self) -> Value {
        let c = self.cfg();
        let main = c.services_key();
        let server = |m: Member| {
            let (key, tag) = (m.server.key(), tag_of(&m.server.key()));
            json!({
                "name": m.server.name,
                "brand": m.server.brand(),
                "owned": m.owned,
                "owner": m.owner,
                "main": main.as_ref() == Some(&key),
                "on": !c.unified.off.contains(&key),
                "up": !self.unified.is_down(&tag),
                "refused": self.unified.is_refused(&tag),
                "key": key,
            })
        };
        json!({ "enabled": c.unified.enabled, "servers": c.unified_members().into_iter().map(server).collect::<Vec<_>>() })
    }

    /// Tous les serveurs à la fois, si ce mode est en service et qu'il en reste.
    pub(super) fn unified_server(&self, c: &Config) -> Option<Unified> {
        if !c.unified.enabled {
            return None;
        }
        let source = |m: Member| Source {
            tag: tag_of(&m.server.key()),
            key: m.server.key(),
            name: m.server.name.clone(),
            brand: m.server.brand(),
            machine_id: m.server.machine_id.clone(),
            manage: m.owned,
            server: self.client(c, m.server),
        };
        let sources: Vec<_> = c.unified_members().into_iter().filter(|m| !c.unified.off.contains(&m.server.key())).map(source).collect();
        (!sources.is_empty()).then(|| Unified::new(sources, c.services_key().as_deref(), self.unified.clone()))
    }

    /// Le vrai serveur d'un titre, l'identifiant du titre chez lui, et la clé du serveur.
    pub(super) fn title_server(&self, id: &str) -> Result<(MediaServer, String, String)> {
        match self.server()? {
            MediaServer::Unified(u) => {
                let (s, raw) = u.source_of(id)?;
                Ok((s.server.clone(), raw, s.key.clone()))
            }
            server => Ok((server, id.to_owned(), self.saved()?.key())),
        }
    }

    /// Relit chez plex.tv les serveurs du compte et leurs adresses : tous (`only` absent), ou seulement ceux-là. Vrai si
    /// une adresse a changé. Un serveur qui ne répond à aucune garde la dernière connue.
    pub(super) async fn refresh_sources(&self, only: Option<&[String]>) -> Result<bool> {
        let c = self.cfg();
        let Some(token) = c.plex_token.clone() else { return Ok(false) };
        let list = plex::servers(&self.http, &c.client_id, &token).await?;
        let picked = futures::future::join_all(list.iter().map(|r| async {
            let key = format!("plex:{}", r.client_identifier);
            match only {
                Some(keys) if !keys.contains(&key) => None,
                _ => Some(plex::pick_connection(&self.http, &c.client_id, r).await.ok()),
            }
        }))
        .await;
        let known = |id: &str| c.unified_members().into_iter().find(|m| m.server.key() == format!("plex:{id}")).map(|m| m.server.uri);
        let (mut changed, mut away, mut fresh) = (false, Vec::new(), Vec::new());
        for (r, picked) in list.into_iter().zip(picked) {
            let before = known(&r.client_identifier);
            if picked == Some(None) {
                away.push(format!("plex:{}", r.client_identifier));
            }
            let found = picked.flatten();
            changed |= found.is_some() && found != before;
            // Jamais joint : une de ses adresses, qui ne répondra pas tout de suite mais permet de le réessayer.
            let Some(uri) = found.or(before).or_else(|| r.connections.first().map(|c| c.uri.clone())) else { continue };
            fresh.push(Member {
                owned: r.owned,
                owner: (!r.owned).then_some(r.source_title).flatten(),
                server: SavedServer { name: r.name, machine_id: r.client_identifier, uri, token: r.access_token.unwrap_or_else(|| token.clone()), kind: String::new(), ..Default::default() },
            });
        }
        if self.cfg().plex_token.as_deref() != Some(token.as_str()) {
            // Autre compte ou autre profil pendant l'attente : cette liste n'est pas la sienne.
            return Ok(false);
        }
        self.update(|c| {
            for m in &fresh {
                c.set_plex_uri(&m.server.machine_id, m.server.uri.clone());
            }
            c.unified.plex = fresh;
        })?;
        if let MediaServer::Unified(u) = self.server()? {
            u.mark_away(&away);
            if changed {
                self.unified.notify();
            }
        }
        Ok(changed)
    }

    /// Tous les serveurs sont appelés ; l'adresse de ceux qui ne répondent pas est cherchée de nouveau. Vrai si une a
    /// changé ; erreur si plus aucun ne répond.
    pub(super) async fn refresh_unified(&self) -> Result<bool> {
        let MediaServer::Unified(u) = self.server()? else { return Ok(false) };
        let away = u.revive(true).await;
        if away.is_empty() {
            return Ok(false);
        }
        let all = away.len() == u.sources.len();
        match self.refresh_sources(Some(&away)).await {
            Ok(true) => Ok(true),
            _ if all => Err(anyhow!(i18n::tr("unified.noReply"))),
            _ => Ok(false),
        }
    }

    /// En tâche de fond : les serveurs laissés de côté sont rappelés de temps en temps, de moins en moins souvent tant
    /// qu'ils restent absents.
    pub(super) async fn watch_unified(self: Arc<Self>) {
        let mut wait = 30;
        loop {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            if !self.cfg().unified.enabled || !self.unified.any_down() {
                wait = 30;
                continue;
            }
            let Ok(MediaServer::Unified(u)) = self.server() else { continue };
            let away = u.revive(false).await;
            if !away.is_empty() && self.refresh_sources(Some(&away)).await.is_ok_and(|moved| moved) {
                let _ = u.revive(false).await;
            }
            wait = if self.unified.any_down() { (wait * 2).min(300) } else { 30 };
        }
    }
}
