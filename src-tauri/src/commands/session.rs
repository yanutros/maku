//! Session et réglages de l'application : serveur retenu, chemin de mpv, ouverture de liens.

use crate::*;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Session {
    logged_in: bool,
    /// Connexions gardées pour l'écran de choix : compte Plex, comptes Jellyfin et Emby.
    plex_remembered: bool,
    accounts: Vec<KeptAccount>,
    /// Type du dernier serveur quitté : « plex », « jellyfin » ou « emby ».
    last_kind: Option<String>,
    /// « plex », « jellyfin » ou « both ».
    server_kinds: String,
    /// « plex » ou « jellyfin » (Emby compris : même API).
    server_kind: &'static str,
    /// Nom affiché du type de serveur : « Plex », « Jellyfin » ou « Emby ».
    server_brand: &'static str,
    server_name: Option<String>,
    /// Genre d'adresse du serveur en cours, pour le journal de diagnostic (sans l'hôte) : voir `net::describe_route`.
    server_route: Option<String>,
    /// Identité du serveur en cours (« plex:… », « jellyfin:… ») : l'interface y range ce qu'elle garde par
    /// bibliothèque, dont les numéros se répètent d'un serveur à l'autre.
    server_id: Option<String>,
    /// Identité du serveur principal : la même, sauf en mode unifié (sa couleur y sert par défaut).
    main_server_id: Option<String>,
    /// Compte en cours, parmi `accounts`.
    account_key: Option<String>,
    /// Mode unifié : tous les serveurs vus comme un seul.
    unified: bool,
    seerr_url: Option<String>,
    /// Adresse de Seerr reçue d'une invitation, où il reste à se connecter.
    seerr_pending: Option<String>,
    mpv_path: Option<String>,
    tracearr_url: Option<String>,
    tracearr_connected: bool,
    /// Kavita configuré pour ce serveur (sa clé n'est jamais renvoyée à la page).
    kavita_url: Option<String>,
    /// Kavita fourni par Maku Server (rien à régler pour l'utilisateur).
    kavita_relay: bool,
    /// Une clé TMDB est enregistrée (elle-même n'est jamais renvoyée à la page).
    tmdb: bool,
    /// Plex Home : connexion automatique au dernier profil, sans écran de choix.
    auto_sign_in: bool,
    /// Version d'un magasin (Microsoft Store, Google Play) : pas de mise à jour intégrée ni de dons
    /// par un lien externe, que leurs règles interdisent.
    store: bool,
}

/// Un compte Jellyfin ou Emby gardé, pour l'écran de choix. Son jeton n'est jamais renvoyé à la page.
#[derive(Debug, PartialEq, Serialize)]
pub(crate) struct KeptAccount {
    /// Identité du compte (voir `SavedServer::account_key`).
    key: String,
    /// Nom de l'utilisateur ; inconnu pour un compte gardé par une version précédente, jusqu'à `jellyfin_accounts`.
    user: Option<String>,
    thumb: Option<String>,
    server: String,
    url: String,
    /// Serveur Emby (sinon Jellyfin).
    emby: bool,
    /// Le mot de passe est à redonner : trente jours sans servir, ou session fermée par le serveur.
    expired: bool,
}

/// Une connexion Jellyfin gardée ne sert plus au-delà de 30 jours sans utilisation.
pub(crate) const JELLYFIN_REMEMBER_SECS: u64 = 30 * 24 * 3600;

pub(crate) fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Tous les comptes Jellyfin et Emby gardés, avec la date de leur dernière utilisation. Un compte ajouté depuis le mode
/// unifié n'en a pas : il y sert sans qu'on le choisisse, et ne s'oublie pas.
fn kept_with_date(c: &Config) -> impl Iterator<Item = (&SavedServer, u64)> {
    let last = |at: Option<u64>| at.unwrap_or(0);
    let others = c.unified.others.iter().map(|s| (s, s.used_at.unwrap_or(u64::MAX)));
    let current = c.account_key();
    let kept = c.jellyfin_saved.iter().map(move |s| (s, last(c.jellyfin_saved_at))).chain(c.emby_saved.iter().map(move |s| (s, last(c.emby_saved_at)))).chain(others);
    // Le compte en cours sert en ce moment même, depuis si longtemps qu'on l'ait choisi.
    kept.map(move |(s, at)| (s, if current.as_ref() == Some(&s.account_key()) { now_secs() } else { at }))
}

/// La connexion gardée sert-elle encore ?
fn usable(s: &SavedServer, at: u64) -> bool {
    !s.token.is_empty() && now_secs().saturating_sub(at) < JELLYFIN_REMEMBER_SECS
}

/// Le compte `key`, si sa connexion sert encore. Sans précision : le dernier utilisé.
pub(crate) fn remembered(c: &Config, key: Option<&str>) -> Option<SavedServer> {
    let mut found: Vec<_> = kept_with_date(c).filter(|(s, at)| usable(s, *at) && key.is_none_or(|k| s.account_key() == k)).collect();
    // « Sans date » n'est pas « le plus récent » ; à égalité, les derniers utilisés viennent en premier dans la liste.
    found.sort_by_key(|(_, at)| std::cmp::Reverse(if *at == u64::MAX { 0 } else { *at }));
    found.first().map(|(s, _)| (*s).clone())
}

pub(crate) fn kept_accounts(c: &Config) -> Vec<KeptAccount> {
    kept_with_date(c)
        .map(|(s, at)| KeptAccount {
            key: s.account_key(),
            user: s.user_name.clone(),
            thumb: s.thumb.clone(),
            server: s.name.clone(),
            url: s.uri.clone(),
            emby: s.is_emby(),
            expired: !usable(s, at),
        })
        .collect()
}

/// Garde la connexion Jellyfin ou Emby pour y revenir sans se reconnecter. Le compte qui avait cette place rejoint les
/// autres comptes gardés.
pub(crate) fn remember_saved(c: &mut Config, s: SavedServer) {
    let (key, current) = (s.account_key(), c.account_key());
    c.unified.others.retain(|o| o.account_key() != key);
    let (place, place_at) = if s.is_emby() { (&mut c.emby_saved, &mut c.emby_saved_at) } else { (&mut c.jellyfin_saved, &mut c.jellyfin_saved_at) };
    let before = place.replace(s);
    let before_at = place_at.replace(now_secs());
    if let Some(mut other) = before.filter(|o| o.account_key() != key) {
        // Le compte que l'on quitte vient de servir.
        other.used_at = Some(if current == Some(other.account_key()) { now_secs() } else { before_at.unwrap_or(0) });
        c.unified.others.push(other);
    }
}

/// Modifie un compte gardé, où qu'il soit.
pub(crate) fn update_account(c: &mut Config, key: &str, change: impl Fn(&mut SavedServer)) {
    let places = [c.server.as_mut(), c.jellyfin_saved.as_mut(), c.emby_saved.as_mut()].into_iter().flatten();
    places.chain(c.unified.others.iter_mut()).filter(|s| s.account_key() == key).for_each(change);
}

/// Oublie un compte gardé, avec ses Seerr, Tracearr et Kavita. Renvoie sa connexion, à fermer chez le serveur.
pub(crate) fn forget_account(c: &mut Config, key: &str) -> Option<SavedServer> {
    let found = c.kept().find(|s| s.account_key() == key).cloned()?;
    if c.jellyfin_saved.as_ref().is_some_and(|s| s.account_key() == key) {
        c.jellyfin_saved = None;
        c.jellyfin_saved_at = None;
    }
    if c.emby_saved.as_ref().is_some_and(|s| s.account_key() == key) {
        c.emby_saved = None;
        c.emby_saved_at = None;
    }
    c.unified.others.retain(|s| s.account_key() != key);
    // C'était le compte en cours : Maku n'a plus de serveur. Ses réglages, rangés en le quittant, partent ensuite.
    if c.account_key().as_deref() == Some(key) {
        c.server = None;
        c.switch_services(Some(key.to_owned()));
    }
    c.services.remove(key);
    Some(found)
}

/// Quitte le serveur en cours, en retenant son type ; une connexion Jellyfin ou Emby est gardée pour y revenir.
pub(crate) fn leave_server(c: &mut Config) {
    let Some(s) = c.server.take() else { return };
    c.last_kind = Some(if s.is_jellyfin() { s.kind.clone() } else { "plex".into() });
    if s.is_jellyfin() {
        remember_saved(c, s);
    }
}

/// Serveurs utilisés. Sans choix enregistré : d'après les connexions gardées.
pub(crate) fn server_kinds(c: &Config) -> String {
    c.server_kinds.clone().unwrap_or_else(|| {
        let jellyfin = remembered(c, None).is_some() || c.server.as_ref().is_some_and(|s| s.is_jellyfin());
        match (c.plex_token.is_some(), jellyfin) {
            (true, false) => "plex",
            (false, true) => "jellyfin",
            _ => "both",
        }
        .to_string()
    })
}

/// Première connexion : le type de serveur choisi devient celui de Maku (modifiable dans les Réglages).
pub(crate) fn remember_server_kinds(c: &mut Config) {
    if c.server_kinds.is_none() {
        c.server_kinds = Some(server_kinds(c));
    }
}

/// Réglages : « plex », « jellyfin » ou « both ».
#[tauri::command]
pub fn set_server_kinds(state: State<'_, AppState>, kinds: String) -> CmdResult<()> {
    if !matches!(kinds.as_str(), "plex" | "jellyfin" | "both") {
        return Err(anyhow!("{kinds}").into());
    }
    state.update_cfg(|c| c.server_kinds = Some(kinds))?;
    Ok(())
}

#[tauri::command]
pub fn get_session(state: State<'_, AppState>) -> Session {
    let c = state.cfg();
    let choosing = state.choosing.load(std::sync::atomic::Ordering::Relaxed);
    Session {
        logged_in: !choosing && (c.plex_token.is_some() || c.server.as_ref().is_some_and(|s| s.is_jellyfin())),
        plex_remembered: c.plex_token.is_some(),
        server_kinds: server_kinds(&c),
        last_kind: c.last_kind.clone(),
        accounts: kept_accounts(&c),
        server_kind: if c.server.as_ref().is_some_and(|s| s.is_jellyfin()) { "jellyfin" } else { "plex" },
        server_brand: match c.server.as_ref() {
            Some(s) if s.is_emby() => "Emby",
            Some(s) if s.is_jellyfin() => "Jellyfin",
            _ => "Plex",
        },
        main_server_id: c.services_key(),
        account_key: c.account_key(),
        // Les bibliothèques communes ne sont celles d'aucun serveur.
        server_id: if c.unified.enabled { Some("unified".into()) } else { c.services_key() },
        unified: c.unified.enabled,
        server_route: c.server.as_ref().map(|s| net::describe_route(&s.uri)),
        server_name: c.server.map(|s| s.name),
        seerr_url: c.seerr_url,
        seerr_pending: c.seerr_pending,
        mpv_path: c.mpv_path,
        tracearr_url: c.tracearr_url,
        tracearr_connected: c.tracearr_cookies.is_some(),
        kavita_relay: c.kavita_relay && c.kavita_url.is_some(),
        kavita_url: c.kavita_url.filter(|_| c.kavita_key.is_some()),
        tmdb: c.tmdb_key.is_some(),
        auto_sign_in: c.auto_sign_in,
        store: update::from_store(),
    }
}

/// Ouvre une page web (bande-annonce, fiche IMDb…) dans le navigateur.
#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> CmdResult<()> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(anyhow!(crate::i18n::tr_with("app.urlRefused", &[("url", &url)])).into());
    }
    app.opener().open_url(&url, None::<&str>)?;
    Ok(())
}

#[tauri::command]
pub fn set_mpv_path(state: State<'_, AppState>, path: Option<String>) -> CmdResult<()> {
    let path = path.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    // Ce programme sera lancé à chaque lecture : rien d'autre que mpv n'est enregistré.
    if let Some(p) = path.as_deref().filter(|p| !player::is_mpv_name(std::path::Path::new(p))) {
        return Err(anyhow!(crate::i18n::tr_with("player.notMpv", &[("path", p)])).into());
    }
    state.update_cfg(|c| c.mpv_path = path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn server(kind: &str) -> SavedServer {
        SavedServer { name: "s".into(), machine_id: "m".into(), uri: "http://h".into(), token: "t".into(), kind: kind.into(), ..Default::default() }
    }

    #[test]
    fn le_dernier_serveur_quitte_est_retenu() {
        for (kind, last) in [("", "plex"), ("jellyfin", "jellyfin"), ("emby", "emby")] {
            let mut c = Config { server: Some(server(kind)), ..Default::default() };
            leave_server(&mut c);
            assert_eq!(c.last_kind.as_deref(), Some(last));
            assert!(c.server.is_none());
            assert_eq!(remembered(&c, None).map(|s| s.kind), (!kind.is_empty()).then(|| kind.to_owned()));
            // Rien à quitter : le dernier reste le même.
            leave_server(&mut c);
            assert_eq!(c.last_kind.as_deref(), Some(last));
        }
    }

    fn compte(kind: &str, machine: &str, user: &str) -> SavedServer {
        SavedServer { machine_id: machine.into(), user_id: Some(user.into()), user_name: Some(user.into()), token: format!("jeton-{user}"), ..server(kind) }
    }

    fn gardes(c: &Config) -> Vec<String> {
        let mut noms: Vec<_> = kept_accounts(c).into_iter().filter_map(|a| a.user).collect();
        noms.sort();
        noms
    }

    #[test]
    fn plusieurs_comptes_sont_gardes_chacun_une_fois() {
        let mut c = Config::default();
        // Deux comptes d'un même serveur, un troisième ailleurs, et un Emby.
        for (kind, machine, user) in [("jellyfin", "a", "camille"), ("jellyfin", "a", "leo"), ("jellyfin", "b", "zoe"), ("emby", "e", "noe"), ("jellyfin", "a", "camille")] {
            c.server = Some(compte(kind, machine, user));
            leave_server(&mut c);
        }
        assert_eq!(gardes(&c), ["camille", "leo", "noe", "zoe"]);
        assert!(kept_accounts(&c).iter().all(|a| !a.expired));
        // Chacun se retrouve avec son propre jeton ; sans précision, le dernier utilisé.
        assert_eq!(remembered(&c, Some("jellyfin:a#leo")).unwrap().token, "jeton-leo");
        c.emby_saved_at = Some(now_secs() - 60);
        assert_eq!(remembered(&c, None).unwrap().user_id.as_deref(), Some("camille"));
        assert_eq!(remembered(&c, Some("jellyfin:a#inconnu")), None);
        // Nouvelle connexion d'un compte connu : son jeton est remplacé, il n'apparaît pas deux fois.
        remember_saved(&mut c, SavedServer { token: "neuf".into(), ..compte("jellyfin", "a", "leo") });
        assert_eq!(gardes(&c), ["camille", "leo", "noe", "zoe"]);
        assert_eq!(remembered(&c, Some("jellyfin:a#leo")).unwrap().token, "neuf");
    }

    #[test]
    fn un_compte_ancien_reste_affiche_mais_redemande_son_mot_de_passe() {
        let mut c = Config::default();
        remember_saved(&mut c, compte("jellyfin", "a", "camille"));
        c.jellyfin_saved_at = Some(now_secs() - JELLYFIN_REMEMBER_SECS - 1);
        // En rejoignant les autres comptes, il garde sa date.
        remember_saved(&mut c, compte("jellyfin", "b", "leo"));
        let expire = |c: &Config, user: &str| kept_accounts(c).iter().find(|a| a.user.as_deref() == Some(user)).unwrap().expired;
        assert!(expire(&c, "camille") && !expire(&c, "leo"));
        assert_eq!(remembered(&c, Some("jellyfin:a#camille")), None);
        // Session fermée par le serveur.
        update_account(&mut c, "jellyfin:b#leo", |s| s.token.clear());
        assert!(expire(&c, "leo"));
        assert_eq!(remembered(&c, None), None);
    }

    #[test]
    fn oublier_un_compte_laisse_les_autres() {
        let mut c = Config::default();
        for user in ["camille", "leo", "zoe"] {
            remember_saved(&mut c, compte("jellyfin", "a", user));
            c.services.insert(format!("jellyfin:a#{user}"), Default::default());
        }
        assert_eq!(forget_account(&mut c, "jellyfin:a#leo").unwrap().token, "jeton-leo");
        assert_eq!(forget_account(&mut c, "jellyfin:a#zoe").unwrap().token, "jeton-zoe");
        assert_eq!(gardes(&c), ["camille"]);
        assert_eq!(c.services.keys().collect::<Vec<_>>(), ["jellyfin:a#camille"]);
        assert!(forget_account(&mut c, "jellyfin:a#leo").is_none());
    }

    /// Ouvert depuis des mois sans jamais en changer : ce compte n'est pas « à reconnecter », ni là ni une fois quitté.
    #[test]
    fn le_compte_en_cours_n_expire_pas() {
        let mut c = Config::default();
        remember_saved(&mut c, compte("jellyfin", "a", "camille"));
        c.server = Some(compte("jellyfin", "a", "camille"));
        c.jellyfin_saved_at = Some(1);
        assert!(!kept_accounts(&c)[0].expired);
        remember_saved(&mut c, compte("jellyfin", "a", "leo"));
        c.server = Some(compte("jellyfin", "a", "leo"));
        assert!(kept_accounts(&c).iter().all(|a| !a.expired));
    }

    #[test]
    fn oublier_le_compte_en_cours_n_en_laisse_rien() {
        let mut c = Config::default();
        remember_saved(&mut c, compte("jellyfin", "a", "camille"));
        c.server = Some(compte("jellyfin", "a", "camille"));
        c.seerr_cookies = Some("s=camille".into());
        assert!(forget_account(&mut c, "jellyfin:a#camille").is_some());
        assert!(c.server.is_none() && c.seerr_cookies.is_none() && c.services.is_empty());
    }

    /// Ce que la page reçoit ne contient aucun jeton.
    #[test]
    fn la_page_ne_recoit_pas_les_jetons() {
        let mut c = Config::default();
        remember_saved(&mut c, compte("jellyfin", "a", "camille"));
        assert!(!serde_json::to_string(&kept_accounts(&c)).unwrap().contains("jeton"));
    }
}
