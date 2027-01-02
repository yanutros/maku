use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::path::Path;

/// Configuration persistée dans le dossier de configuration de l'application.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Config {
    /// Identifiant unique de ce client auprès de Plex (X-Plex-Client-Identifier).
    pub client_id: String,
    pub plex_token: Option<String>,
    /// Plex Home : se connecter au dernier profil utilisé sans passer par le choix du profil (et son
    /// code PIN), comme l'option « Connexion automatique » des applications Plex. Propre à l'appareil.
    pub auto_sign_in: bool,
    pub server: Option<SavedServer>,
    /// Type du dernier serveur quitté (« plex », « jellyfin » ou « emby ») : l'écran de connexion le met en avant.
    pub last_kind: Option<String>,
    /// Serveurs utilisés : « plex », « jellyfin » ou « both » (écran de choix à chaque changement).
    /// Vide : fixé à la première connexion.
    pub server_kinds: Option<String>,
    /// Dernière connexion Jellyfin, gardée pour y revenir sans se reconnecter (30 jours au plus).
    pub jellyfin_saved: Option<SavedServer>,
    /// Date de la dernière utilisation de `jellyfin_saved` (secondes depuis 1970).
    pub jellyfin_saved_at: Option<u64>,
    /// Dernière connexion Emby, gardée à part : passer de Jellyfin à Emby ne fait perdre ni l'une ni l'autre.
    pub emby_saved: Option<SavedServer>,
    pub emby_saved_at: Option<u64>,
    /// Seerr s'ouvre avec le compte Plex de l'utilisateur, ou son compte Jellyfin.
    pub seerr_url: Option<String>,
    /// Cookies de session Seerr d'un compte Jellyfin (le mot de passe n'est jamais gardé).
    pub seerr_cookies: Option<String>,
    /// Adresse de Seerr reçue d'une invitation, où il reste à se connecter (identifiant et mot de passe). Le Seerr en
    /// place, s'il y en a un, sert jusque-là.
    pub seerr_pending: Option<String>,
    pub mpv_path: Option<String>,
    pub tracearr_url: Option<String>,
    /// Cookies de session Tracearr (« nom=valeur; … »), valables 30 jours.
    pub tracearr_cookies: Option<String>,
    /// Kavita (livres, BD, mangas) du serveur en cours : son adresse et la clé d'API du compte de l'utilisateur.
    pub kavita_url: Option<String>,
    pub kavita_key: Option<String>,
    /// Kavita fourni par Maku Server (un compte par utilisateur, géré par l'administrateur), et non saisi à la main.
    pub kavita_relay: bool,
    /// Clé d'API TMDB de l'utilisateur (facultative) : logos des titres que Plex n'a pas.
    pub tmdb_key: Option<String>,
    /// Seerr et Tracearr de chacun des autres serveurs (clé : voir `SavedServer::key`). Les champs
    /// `seerr_*` et `tracearr_*` ci-dessus sont ceux du serveur en cours ; ils sont échangés avec
    /// cette liste quand on change de serveur (voir `switch_services`).
    pub services: HashMap<String, Services>,
    /// Clé publique du Maku Server de chaque serveur (clé : voir `SavedServer::key`), retenue à la première
    /// rencontre : le jeton ne part ensuite qu'au relais qui sait signer avec elle (voir `maku_server`).
    pub relay_keys: HashMap<String, String>,
    /// Son et sous-titres choisis sur un titre (clé : serveur, puis titre ou série), repris à la lecture suivante
    /// (voir `tracks`).
    pub track_memory: HashMap<String, crate::tracks::Memory>,
    /// Mode unifié : tous les serveurs vus comme un seul (voir `unified`).
    pub unified: UnifiedConfig,
    /// Préférences de l'interface (couleur, fond, notes, accueil, menu…), copie de celles du navigateur intégré :
    /// elles y sont relues au démarrage, et ne se perdent ni quand ce stockage est vidé ou n'a pas été écrit à
    /// temps, ni entre deux versions de Maku (installée et de développement) qui ne le partagent pas.
    pub ui: BTreeMap<String, String>,
}

/// Seerr et Tracearr d'un serveur : chacun a les siens.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Services {
    pub seerr_url: Option<String>,
    pub seerr_cookies: Option<String>,
    pub seerr_pending: Option<String>,
    pub tracearr_url: Option<String>,
    pub tracearr_cookies: Option<String>,
    pub kavita_url: Option<String>,
    pub kavita_key: Option<String>,
    pub kavita_relay: bool,
}

/// Réglages du mode unifié.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct UnifiedConfig {
    pub enabled: bool,
    /// Du serveur préféré au dernier (clé : voir `SavedServer::key`).
    pub order: Vec<String>,
    /// Serveurs que l'utilisateur laisse de côté.
    pub off: Vec<String>,
    /// Serveurs du compte Plex, d'après la dernière réponse de plex.tv.
    pub plex: Vec<Member>,
    /// Les autres comptes Jellyfin et Emby gardés, en plus des derniers utilisés (`jellyfin_saved`, `emby_saved`) :
    /// ceux de l'écran de choix, et ceux ajoutés depuis ce mode.
    pub others: Vec<SavedServer>,
}

/// Un serveur réuni par le mode unifié.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Member {
    pub server: SavedServer,
    /// Serveur Plex de l'utilisateur lui-même.
    #[serde(default)]
    pub owned: bool,
    /// Sinon, le nom de celui qui le partage.
    #[serde(default)]
    pub owner: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SavedServer {
    pub name: String,
    pub machine_id: String,
    pub uri: String,
    pub token: String,
    /// « jellyfin », « emby », ou vide pour Plex (les configurations d'avant Jellyfin n'ont pas ce champ).
    #[serde(default)]
    pub kind: String,
    /// Jellyfin : identifiant de l'utilisateur connecté.
    #[serde(default)]
    pub user_id: Option<String>,
    /// Jellyfin et Emby : nom et photo de l'utilisateur, pour l'écran de choix du compte.
    #[serde(default)]
    pub user_name: Option<String>,
    #[serde(default)]
    pub thumb: Option<String>,
    /// Jellyfin et Emby : appareil déclaré à la connexion, propre à chaque compte (un même appareil pour deux comptes
    /// d'un serveur : la connexion du second pouvait fermer celle du premier). Absent : celui de Maku.
    #[serde(default)]
    pub device_id: Option<String>,
    /// Dernière utilisation d'un compte rangé dans `UnifiedConfig::others` (secondes depuis 1970).
    #[serde(default)]
    pub used_at: Option<u64>,
}

impl SavedServer {
    /// Serveur Jellyfin ou Emby : même API, même client (`jellyfin.rs`).
    pub fn is_jellyfin(&self) -> bool {
        matches!(self.kind.as_str(), "jellyfin" | "emby")
    }

    pub fn is_emby(&self) -> bool {
        self.kind == "emby"
    }

    /// « plex », « jellyfin » ou « emby ».
    pub fn brand(&self) -> &'static str {
        match self.kind.as_str() {
            "jellyfin" => "jellyfin",
            "emby" => "emby",
            _ => "plex",
        }
    }

    /// Identité du serveur, pour lui garder ses propres Seerr et Tracearr.
    pub fn key(&self) -> String {
        let kind = if self.kind.is_empty() { "plex" } else { &self.kind };
        format!("{kind}:{}", self.machine_id)
    }

    /// Identité du compte sur ce serveur : deux comptes Jellyfin d'un même serveur ont chacun leurs Seerr, Tracearr et
    /// Kavita, ouverts à leur nom.
    pub fn account_key(&self) -> String {
        match self.user_id.as_deref().filter(|_| self.is_jellyfin()) {
            Some(user) => format!("{}#{user}", self.key()),
            None => self.key(),
        }
    }

    /// L'appareil sous lequel ce compte s'est connecté.
    pub fn device<'a>(&'a self, client_id: &'a str) -> &'a str {
        self.device_id.as_deref().unwrap_or(client_id)
    }
}

impl Config {
    /// Identité du serveur en cours.
    pub fn services_key(&self) -> Option<String> {
        self.server.as_ref().map(SavedServer::key)
    }

    /// Compte en cours, au sens de ses Seerr, Tracearr et Kavita.
    pub fn account_key(&self) -> Option<String> {
        self.server.as_ref().map(SavedServer::account_key)
    }

    /// Tous les comptes Jellyfin et Emby gardés.
    pub fn kept(&self) -> impl Iterator<Item = &SavedServer> {
        self.jellyfin_saved.iter().chain(&self.emby_saved).chain(&self.unified.others)
    }

    /// Versions précédentes : les Seerr, Tracearr et Kavita d'un serveur Jellyfin ou Emby étaient rangés au nom du
    /// serveur. Un seul compte y était gardé : ils sont à lui.
    pub fn services_by_account(&mut self) {
        let known: Vec<_> = self.server.iter().chain(self.kept()).map(|s| (s.key(), s.account_key())).filter(|(k, a)| k != a).collect();
        for (key, account) in known {
            if let Some(s) = self.services.remove(&key) {
                self.services.entry(account).or_insert(s);
            }
        }
    }

    /// Tous les serveurs de l'utilisateur, du préféré au dernier : ceux du compte Plex, le serveur en cours, et les
    /// connexions Jellyfin et Emby gardées. Sans ordre choisi : ses serveurs Plex, Jellyfin et Emby, puis ceux des autres.
    pub fn unified_members(&self) -> Vec<Member> {
        let mut out: Vec<Member> = Vec::new();
        // Le serveur en cours d'abord : son adresse et son jeton sont les plus à jour.
        let current = self.server.iter().map(|s| {
            let shared = self.unified.plex.iter().find(|m| m.server.key() == s.key());
            Member { server: s.clone(), owned: shared.is_some_and(|m| m.owned), owner: shared.and_then(|m| m.owner.clone()) }
        });
        // Sans jeton : la session a été fermée par le serveur, il faut s'y reconnecter.
        let kept = self.kept().filter(|s| !s.token.is_empty()).map(|s| Member { server: s.clone(), owned: false, owner: None });
        for m in current.chain(self.unified.plex.iter().cloned()).chain(kept) {
            if !out.iter().any(|x| x.server.key() == m.server.key()) {
                out.push(m);
            }
        }
        let chosen = |m: &Member| self.unified.order.iter().position(|k| *k == m.server.key()).unwrap_or(usize::MAX);
        let own = |m: &Member| if m.owned { 0 } else if m.server.is_jellyfin() { 1 } else { 2 };
        out.sort_by_key(|m| (chosen(m), own(m)));
        out
    }

    /// Serveur Jellyfin ou Emby ajouté depuis le mode unifié : le serveur en cours ne change pas.
    pub fn add_unified(&mut self, server: SavedServer) {
        let (key, account) = (server.key(), server.account_key());
        self.unified.off.retain(|k| *k != key);
        // Nouvelle connexion à un serveur déjà connu : elle remplace l'ancienne partout où elle sert. Si c'était un
        // autre compte, il reste parmi les comptes gardés.
        let mut known = false;
        let mut displaced: Vec<SavedServer> = Vec::new();
        let places = [self.server.as_mut(), self.jellyfin_saved.as_mut(), self.emby_saved.as_mut()].into_iter().flatten();
        for s in places.filter(|s| s.key() == key) {
            let old = std::mem::replace(s, server.clone());
            known = true;
            if old.account_key() != account && !displaced.iter().any(|d| d.account_key() == old.account_key()) {
                displaced.push(old);
            }
        }
        let others = &mut self.unified.others;
        // Le mode unifié prend le premier compte d'un serveur : le nouveau passe devant.
        let place = others.iter().position(|o| o.key() == key);
        others.retain(|o| o.account_key() != account && !displaced.iter().any(|d| d.account_key() == o.account_key()));
        if !known {
            others.insert(place.unwrap_or(others.len()).min(others.len()), server);
        }
        others.extend(displaced);
    }

    /// Seerr en service (`None` : désactivé), avec la session d'un compte Jellyfin ou Emby s'il y en a une. L'adresse
    /// d'une invitation restée en attente est oubliée : elle vient de servir, ou d'être remplacée.
    pub fn set_seerr(&mut self, url: Option<String>, cookies: Option<String>) {
        self.seerr_url = url;
        self.seerr_cookies = cookies;
        self.seerr_pending = None;
    }

    fn take_services(&mut self) -> Services {
        Services {
            seerr_url: self.seerr_url.take(),
            seerr_cookies: self.seerr_cookies.take(),
            seerr_pending: self.seerr_pending.take(),
            tracearr_url: self.tracearr_url.take(),
            tracearr_cookies: self.tracearr_cookies.take(),
            kavita_url: self.kavita_url.take(),
            kavita_key: self.kavita_key.take(),
            kavita_relay: std::mem::take(&mut self.kavita_relay),
        }
    }

    fn put_services(&mut self, s: Services) {
        self.seerr_url = s.seerr_url;
        self.seerr_cookies = s.seerr_cookies;
        self.seerr_pending = s.seerr_pending;
        self.tracearr_url = s.tracearr_url;
        self.tracearr_cookies = s.tracearr_cookies;
        self.kavita_url = s.kavita_url;
        self.kavita_key = s.kavita_key;
        self.kavita_relay = s.kavita_relay;
    }

    /// Le serveur en cours a changé (`old` : celui d'avant) : ses Seerr et Tracearr sont rangés, ceux
    /// du nouveau serveur reviennent. Sans serveur avant (première connexion, configuration d'une version
    /// précédente, réglages faits par invitation), le nouveau serveur garde ceux en place s'il n'en a pas.
    pub fn switch_services(&mut self, old: Option<String>) {
        let new = self.account_key();
        if old == new {
            return;
        }
        let current = self.take_services();
        let saved = new.as_ref().and_then(|k| self.services.remove(k));
        match old {
            Some(k) => {
                if current != Services::default() {
                    self.services.insert(k, current);
                }
                self.put_services(saved.unwrap_or_default());
            }
            None => self.put_services(saved.unwrap_or(current)),
        }
    }

    /// Nouvelle adresse du serveur Plex `machine_id`, s'il est toujours le serveur en cours. Renvoie vrai si elle a été
    /// enregistrée : un autre serveur (Plex, Jellyfin ou Emby) choisi entre-temps ne reçoit pas l'adresse de l'ancien.
    pub fn set_plex_uri(&mut self, machine_id: &str, uri: String) -> bool {
        match self.server.as_mut() {
            Some(s) if !s.is_jellyfin() && s.machine_id == machine_id => {
                s.uri = uri;
                true
            }
            _ => false,
        }
    }

    pub fn load(path: &Path) -> Self {
        let mut config: Config = match std::fs::read_to_string(path) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_else(|_| {
                // Fichier illisible (écriture coupée, version plus récente) : gardé à côté, pour ne pas perdre
                // les connexions qu'il contient quand la configuration neuve le remplacera.
                let _ = std::fs::copy(path, unreadable(path));
                Config::default()
            }),
            // Premier lancement : Seerr et Tracearr se configurent ensuite (à la main ou par invitation).
            Err(_) => Config::default(),
        };
        // Versions précédentes : une connexion Emby gardée à la place de celle de Jellyfin.
        if config.jellyfin_saved.as_ref().is_some_and(SavedServer::is_emby) && config.emby_saved.is_none() {
            config.emby_saved = config.jellyfin_saved.take();
            config.emby_saved_at = config.jellyfin_saved_at.take();
        }
        config.services_by_account();
        if config.client_id.is_empty() {
            config.client_id = uuid::Uuid::new_v4().to_string();
        }
        config
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)?;
        }
        // Écrit à côté puis renommé : une coupure pendant l'écriture laisse l'ancien fichier entier.
        let tmp = path.with_extension("json.tmp");
        write_private(&tmp, serde_json::to_string_pretty(self)?.as_bytes())?;
        std::fs::rename(&tmp, path)?;
        Ok(())
    }
}

/// Copie d'une configuration illisible (`config.json.bad`).
fn unreadable(path: &Path) -> std::path::PathBuf {
    path.with_extension("json.bad")
}

/// Le fichier contient des jetons : lisible par son seul propriétaire (Linux, macOS, Android).
fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.create(true).write(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(kind: &str, id: &str) -> SavedServer {
        SavedServer { name: id.into(), machine_id: id.into(), uri: String::new(), token: "jeton".into(), kind: kind.into(), ..Default::default() }
    }

    fn account(id: &str, user: &str) -> SavedServer {
        SavedServer { user_id: Some(user.into()), token: format!("jeton-{user}"), ..server("jellyfin", id) }
    }

    /// Deux comptes d'un même serveur : la session Seerr et la clé Kavita de l'un ne servent jamais à l'autre.
    #[test]
    fn two_accounts_of_a_server_keep_their_own_services() {
        let mut c = Config { server: Some(account("jf1", "camille")), ..Default::default() };
        c.set_seerr(Some("https://seerr".into()), Some("s=camille".into()));
        c.kavita_key = Some("cle-camille".into());
        switch(&mut c, None);
        switch(&mut c, Some(account("jf1", "leo")));
        assert_eq!((c.seerr_url.as_deref(), c.seerr_cookies.as_deref(), c.kavita_key.as_deref()), (None, None, None));
        switch(&mut c, Some(account("jf1", "camille")));
        assert_eq!((c.seerr_cookies.as_deref(), c.kavita_key.as_deref()), (Some("s=camille"), Some("cle-camille")));
    }

    /// Réglages d'une version précédente, rangés au nom du serveur : ils vont au compte qui y était gardé.
    #[test]
    fn services_of_older_versions_go_to_their_account() {
        let mut c = Config { jellyfin_saved: Some(account("jf1", "camille")), ..Default::default() };
        let old = |url: &str| Services { seerr_url: Some(url.into()), ..Default::default() };
        c.services.insert("jellyfin:jf1".into(), old("https://a"));
        c.services.insert("plex:p1".into(), old("https://p"));
        c.services_by_account();
        assert_eq!(c.services.get("jellyfin:jf1#camille"), Some(&old("https://a")));
        assert_eq!(c.services.get("plex:p1"), Some(&old("https://p")));
        assert_eq!(c.services.len(), 2);
    }

    /// Mode unifié : se connecter à un serveur connu avec un autre compte prend sa place, sans oublier le premier.
    #[test]
    fn unified_sign_in_with_another_account_keeps_the_first() {
        let mut c = Config { server: Some(account("jf1", "camille")), jellyfin_saved: Some(account("jf1", "camille")), ..Default::default() };
        c.add_unified(account("jf1", "leo"));
        assert_eq!(c.server.as_ref().unwrap().user_id.as_deref(), Some("leo"));
        assert_eq!(c.unified.others, [account("jf1", "camille")]);
        assert_eq!(c.unified_members().len(), 1);
        // Et retour : toujours deux comptes, chacun une fois.
        c.add_unified(account("jf1", "camille"));
        assert_eq!(c.kept().map(|s| s.user_id.clone().unwrap()).collect::<Vec<_>>(), ["camille", "leo"]);
        // Un serveur connu seulement parmi les autres : le nouveau compte passe devant.
        c.add_unified(account("jf2", "zoe"));
        c.add_unified(account("jf2", "noe"));
        let jf2 = c.unified_members().into_iter().find(|m| m.server.machine_id == "jf2").unwrap();
        assert_eq!(jf2.server.user_id.as_deref(), Some("noe"));
        assert_eq!(c.kept().count(), 4);
        // Session fermée par le serveur : il n'est plus réuni, tant qu'on ne s'y reconnecte pas.
        for s in &mut c.unified.others {
            s.token.clear();
        }
        assert!(!c.unified_members().iter().any(|m| m.server.machine_id == "jf2"));
    }

    fn switch(c: &mut Config, to: Option<SavedServer>) {
        let old = c.account_key();
        c.server = to;
        c.switch_services(old);
    }

    /// Kavita est rangé avec Seerr et Tracearr : chaque serveur garde le sien.
    #[test]
    fn each_server_keeps_its_own_kavita() {
        let mut c = Config {
            server: Some(server("", "plex1")),
            kavita_url: Some("http://kavita-a".into()),
            kavita_key: Some("cle-a".into()),
            kavita_relay: true,
            ..Default::default()
        };
        switch(&mut c, Some(server("jellyfin", "jf1")));
        assert_eq!((c.kavita_url.as_deref(), c.kavita_key.as_deref(), c.kavita_relay), (None, None, false));
        switch(&mut c, Some(server("", "plex1")));
        assert_eq!((c.kavita_url.as_deref(), c.kavita_key.as_deref(), c.kavita_relay), (Some("http://kavita-a"), Some("cle-a"), true));
    }

    #[test]
    fn each_server_keeps_its_own_services() {
        let mut c = Config { server: Some(server("", "plex1")), seerr_url: Some("https://seerr-a".into()), tracearr_url: Some("https://tr-a".into()), ..Default::default() };
        // Emby : rien de configuré.
        switch(&mut c, Some(server("emby", "emby1")));
        assert_eq!((c.seerr_url.as_deref(), c.tracearr_url.as_deref()), (None, None));
        c.seerr_url = Some("https://seerr-b".into());
        c.seerr_cookies = Some("s=1".into());
        // Retour sur Plex : ses réglages reviennent.
        switch(&mut c, Some(server("", "plex1")));
        assert_eq!((c.seerr_url.as_deref(), c.tracearr_url.as_deref(), c.seerr_cookies.as_deref()), (Some("https://seerr-a"), Some("https://tr-a"), None));
        // Et ceux d'Emby aussi, en passant par l'écran de choix (aucun serveur).
        switch(&mut c, None);
        assert_eq!(c.seerr_url, None);
        switch(&mut c, Some(server("emby", "emby1")));
        assert_eq!((c.seerr_url.as_deref(), c.seerr_cookies.as_deref()), (Some("https://seerr-b"), Some("s=1")));
    }

    /// L'adresse de Seerr d'une invitation attend sa connexion sans déranger le Seerr en place, serveur par serveur.
    #[test]
    fn invited_seerr_waits_for_its_sign_in() {
        let mut c = Config { server: Some(server("emby", "emby1")), seerr_url: Some("https://ancien".into()), seerr_cookies: Some("s=1".into()), ..Default::default() };
        c.seerr_pending = Some("https://invite".into());
        assert_eq!((c.seerr_url.as_deref(), c.seerr_cookies.as_deref()), (Some("https://ancien"), Some("s=1")));
        switch(&mut c, Some(server("", "plex1")));
        assert_eq!(c.seerr_pending, None);
        switch(&mut c, Some(server("emby", "emby1")));
        assert_eq!(c.seerr_pending.as_deref(), Some("https://invite"));
        // Connecté : plus rien en attente.
        c.set_seerr(Some("https://invite".into()), Some("s=2".into()));
        assert_eq!((c.seerr_url.as_deref(), c.seerr_cookies.as_deref(), c.seerr_pending.as_deref()), (Some("https://invite"), Some("s=2"), None));
        // Désactivé avant même de s'être connecté : l'adresse en attente part aussi.
        c.seerr_pending = Some("https://autre".into());
        c.set_seerr(None, None);
        assert_eq!((c.seerr_url, c.seerr_cookies, c.seerr_pending), (None, None, None));
    }

    #[test]
    fn plex_address_only_for_the_same_server() {
        let mut c = Config { server: Some(server("", "plex1")), ..Default::default() };
        assert!(c.set_plex_uri("plex1", "https://nouvelle".into()));
        assert_eq!(c.server.as_ref().unwrap().uri, "https://nouvelle");
        // Passé sur un autre serveur Plex, ou sur Jellyfin (même identifiant ou non), pendant le tour des adresses.
        for other in [server("", "plex2"), server("jellyfin", "plex1"), server("emby", "e1")] {
            let mut c = Config { server: Some(SavedServer { uri: "http://la-sienne".into(), ..other }), ..Default::default() };
            assert!(!c.set_plex_uri("plex1", "https://ancienne".into()));
            assert_eq!(c.server.as_ref().unwrap().uri, "http://la-sienne");
        }
        assert!(!Config::default().set_plex_uri("plex1", "https://x".into()));
    }

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("maku-config-{name}-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn unreadable_config_is_kept_aside() {
        let dir = temp_dir("bad");
        let path = dir.join("config.json");
        // Écriture coupée en plein milieu.
        let cut = r#"{"client_id":"abc","plex_token":"jet"#;
        std::fs::write(&path, cut).unwrap();
        let loaded = Config::load(&path);
        assert!(loaded.plex_token.is_none());
        loaded.save(&path).unwrap();
        // L'ancien contenu n'est pas perdu : il reste à côté.
        assert_eq!(std::fs::read_to_string(dir.join("config.json.bad")).unwrap(), cut);
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn save_replaces_the_file_in_one_step() {
        let dir = temp_dir("save");
        let path = dir.join("config.json");
        let c = Config { client_id: "abc".into(), plex_token: Some("jeton".into()), ..Default::default() };
        c.save(&path).unwrap();
        c.save(&path).unwrap();
        let back = Config::load(&path);
        assert_eq!((back.client_id.as_str(), back.plex_token.as_deref()), ("abc", Some("jeton")));
        // Ni fichier de travail oublié, ni copie « illisible » d'un fichier sain.
        let mut names: Vec<_> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        names.sort();
        assert_eq!(names, ["config.json"]);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn first_server_adopts_existing_services() {
        // Configuration d'une version précédente, ou invitation appliquée avant de choisir un serveur.
        let mut c = Config { seerr_url: Some("https://seerr".into()), ..Default::default() };
        switch(&mut c, Some(server("", "plex1")));
        assert_eq!(c.seerr_url.as_deref(), Some("https://seerr"));
    }

    /// Mode unifié : chaque serveur une fois, les siens avant ceux des autres, sauf ordre choisi.
    #[test]
    fn unified_servers_come_in_order() {
        let member = |id: &str, owned: bool| Member { server: server("", id), owned, owner: (!owned).then(|| "Camille".to_owned()) };
        let mut c = Config { server: Some(SavedServer { token: "neuf".into(), ..server("", "ami") }), jellyfin_saved: Some(server("jellyfin", "salon")), ..Default::default() };
        c.unified.plex = vec![member("ami", false), member("maison", true)];
        c.add_unified(server("emby", "chalet"));
        let keys = |c: &Config| c.unified_members().iter().map(|m| m.server.machine_id.clone()).collect::<Vec<_>>();
        assert_eq!(keys(&c), ["maison", "salon", "chalet", "ami"]);
        // Le serveur en cours garde son jeton du moment, et le nom de celui qui le partage.
        let ami = c.unified_members().pop().unwrap();
        assert_eq!((ami.server.token.as_str(), ami.owner.as_deref()), ("neuf", Some("Camille")));
        // Un serveur jamais rangé vient après ceux que l'utilisateur a ordonnés.
        c.unified.order = vec![server("emby", "chalet").key(), server("", "ami").key()];
        assert_eq!(keys(&c), ["chalet", "ami", "maison", "salon"]);
    }

    /// Reconnexion à un serveur déjà connu : son jeton est remplacé, il n'apparaît pas deux fois et n'est plus de côté.
    #[test]
    fn adding_a_known_server_renews_it() {
        let mut c = Config { jellyfin_saved: Some(server("jellyfin", "salon")), ..Default::default() };
        c.unified.off = vec![server("jellyfin", "salon").key()];
        c.add_unified(SavedServer { token: "neuf".into(), ..server("jellyfin", "salon") });
        assert_eq!(c.jellyfin_saved.as_ref().unwrap().token, "neuf");
        assert!(c.unified.others.is_empty() && c.unified.off.is_empty());
    }
}
