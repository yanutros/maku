//! Sous-titres cherchés en ligne pendant la lecture, comme « Rechercher… » dans Plex : le serveur interroge son
//! fournisseur (OpenSubtitles le plus souvent), et le sous-titre choisi est ajouté au titre, sur le serveur.
//!
//! Ce module tient ce qui est commun aux serveurs : un résultat, les langues, et la piste ajoutée retrouvée dans la
//! fiche relue. Les appels eux-mêmes sont dans `plex.rs` et `jellyfin.rs`.

use crate::plex::Track;
use serde::Serialize;

/// Un résultat du fournisseur de sous-titres du serveur.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RemoteSubtitle {
    /// Identifiant que le serveur attend pour l'ajouter (sa clé chez Plex).
    pub id: String,
    pub name: String,
    /// Langue demandée (« fr », « pt-BR »).
    pub language: String,
    /// Format (« srt »).
    pub format: Option<String>,
    /// Fournisseur (« OpenSubtitles »).
    pub provider: Option<String>,
    /// Nombre de téléchargements chez le fournisseur.
    pub downloads: Option<u64>,
}

/// Un sous-titre du fichier, dans l'ordre où le lecteur numérote les siens (intégrés, puis externes).
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncTrack {
    /// Identifiant de la piste sur le serveur.
    pub id: u64,
    /// Le serveur sait caler cette piste sur les voix du film (`canAutoSync`).
    pub auto_sync: bool,
}

/// Ce que le serveur permet pour un titre : chercher (droit du compte), et avec quel texte de départ.
#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SearchInfo {
    pub allowed: bool,
    /// Texte de recherche proposé (le nom du fichier chez Plex) ; `None` : le serveur cherche d'après la fiche.
    pub query: Option<String>,
    /// Sous-titres du fichier, pour leur synchronisation automatique ; `None` : ce serveur ne la propose pas.
    pub tracks: Option<Vec<SyncTrack>>,
}

/// Un refus du serveur (401, 403) dit que c'est le droit du compte qui manque, et non une panne.
pub fn checked(answer: reqwest::Response) -> anyhow::Result<reqwest::Response> {
    if matches!(answer.status().as_u16(), 401 | 403) {
        anyhow::bail!(crate::i18n::tr("subtitles.notAllowed"));
    }
    Ok(answer.error_for_status()?)
}

/// Langues proposées : code ISO 639-1 (« pt-BR » pour le portugais du Brésil, à part chez les fournisseurs) et son
/// code ISO 639-2/B en trois lettres (« fre »), celui de Jellyfin et d'Emby. La liste de l'interface
/// (src/lib/subtitleSearch.ts) est la même.
const LANGUAGES: &[(&str, &str)] = &[
    ("fr", "fre"),
    ("en", "eng"),
    ("es", "spa"),
    ("pt", "por"),
    ("pt-BR", "pob"),
    ("de", "ger"),
    ("it", "ita"),
    ("nl", "dut"),
    ("ar", "ara"),
    ("bg", "bul"),
    ("ca", "cat"),
    ("cs", "cze"),
    ("da", "dan"),
    ("el", "gre"),
    ("et", "est"),
    ("eu", "baq"),
    ("fa", "per"),
    ("fi", "fin"),
    ("gl", "glg"),
    ("he", "heb"),
    ("hi", "hin"),
    ("hr", "hrv"),
    ("hu", "hun"),
    ("id", "ind"),
    ("is", "ice"),
    ("ja", "jpn"),
    ("ko", "kor"),
    ("lt", "lit"),
    ("lv", "lav"),
    ("ms", "may"),
    ("no", "nor"),
    ("pl", "pol"),
    ("ro", "rum"),
    ("ru", "rus"),
    ("sk", "slo"),
    ("sl", "slv"),
    ("sr", "scc"),
    ("sv", "swe"),
    ("th", "tha"),
    ("tr", "tur"),
    ("uk", "ukr"),
    ("vi", "vie"),
    ("zh", "chi"),
];

/// Le code en trois lettres d'une langue proposée ; `None` pour une langue que Maku ne propose pas (rien d'autre ne
/// part dans l'adresse).
pub fn three_letters(code: &str) -> Option<&'static str> {
    LANGUAGES.iter().find(|(two, _)| *two == code).map(|(_, three)| *three)
}

/// Une langue proposée, telle quelle (« fr », « pt-BR ») ; `None` sinon.
pub fn known(code: &str) -> Option<&'static str> {
    LANGUAGES.iter().find(|(two, _)| *two == code).map(|(two, _)| *two)
}

/// La piste que l'ajout vient de créer, d'après les sous-titres de la fiche avant (`before`) et après (`after`) : celle
/// dont l'identifiant est nouveau. Si plusieurs le sont (un serveur qui renumérote ses pistes en en ajoutant une), celle
/// dont le libellé manquait avant ; à libellés égaux, la dernière.
pub fn added_stream(before: &[Track], after: &[Track]) -> Option<u64> {
    let new: Vec<&Track> = after.iter().filter(|t| !before.iter().any(|b| b.id == t.id)).collect();
    if new.len() == 1 {
        return Some(new[0].id);
    }
    if after.len() <= before.len() {
        return None;
    }
    // Libellés en trop après l'ajout : le dernier qui dépasse le compte d'avant.
    let count = |list: &[Track], label: &str| list.iter().filter(|t| t.label == label).count();
    after.iter().rev().find(|t| count(after, &t.label) > count(before, &t.label)).map(|t| t.id)
}

/// Attend que la piste ajoutée apparaisse dans la fiche (`fetch` la relit), `attempts` fois au plus, à `delay`
/// d'intervalle : Plex télécharge le sous-titre après avoir répondu, Jellyfin relit le titre en arrière-plan. `hint` :
/// le numéro que le serveur a donné (Emby), retenu dès que la piste existe.
pub async fn wait_for_added<F, Fut>(before: &[Track], hint: Option<u64>, attempts: usize, delay: std::time::Duration, mut fetch: F) -> anyhow::Result<u64>
where
    F: FnMut() -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<Vec<Track>>>,
{
    for i in 0..attempts {
        if i > 0 {
            tokio::time::sleep(delay).await;
        }
        let after = fetch().await?;
        let found = match hint {
            Some(h) if after.len() > before.len() && after.iter().any(|t| t.id == h) => Some(h),
            _ => added_stream(before, &after),
        };
        if let Some(id) = found {
            return Ok(id);
        }
    }
    anyhow::bail!(crate::i18n::tr("subtitles.notAdded"))
}

/// Nom du fichier, sans son dossier (chemins du serveur, Windows ou Linux) : le texte de recherche proposé par Plex.
pub fn file_name(path: &str) -> Option<String> {
    path.rsplit(['/', '\\']).next().map(str::trim).filter(|n| !n.is_empty()).map(str::to_owned)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn track(id: u64, label: &str) -> Track {
        Track { id, label: label.into(), selected: false }
    }

    #[test]
    fn langues_proposees_seulement() {
        assert_eq!(three_letters("fr"), Some("fre"));
        assert_eq!(three_letters("pt"), Some("por"));
        assert_eq!(three_letters("pt-BR"), Some("pob"));
        assert_eq!(three_letters("xx"), None);
        assert_eq!(three_letters("fr&x=1"), None);
        assert_eq!(known("pt-BR"), Some("pt-BR"));
        assert_eq!(known("../"), None);
    }

    #[test]
    fn piste_ajoutee_retrouvee() {
        let before = [track(3, "Français (SRT)"), track(4, "Anglais (SRT)")];
        // Plex : une piste de plus, avec un nouvel identifiant.
        assert_eq!(added_stream(&before, &[track(3, "Français (SRT)"), track(4, "Anglais (SRT)"), track(9, "Portugais (SRT)")]), Some(9));
        // Une seule piste nouvelle, même si son libellé existait déjà et qu'elle n'est pas la dernière.
        assert_eq!(added_stream(&before, &[track(9, "Anglais (SRT)"), track(3, "Français (SRT)"), track(4, "Anglais (SRT)")]), Some(9));
        // Rien de nouveau (le serveur n'a pas encore fini) : aucune.
        assert_eq!(added_stream(&before, &before), None);
        // Pistes renumérotées (externes placées avant) : celle dont le libellé manquait.
        let after = [track(0, "Portugais (SRT)"), track(1, "Français (SRT)"), track(2, "Anglais (SRT)")];
        assert_eq!(added_stream(&before, &after), Some(0));
        // Deux fois le même libellé : la piste en trop est la dernière.
        let before = [track(1, "Français"), track(2, "Anglais")];
        let after = [track(2, "Français"), track(3, "Anglais"), track(4, "Français")];
        assert_eq!(added_stream(&before, &after), Some(4));
    }

    #[test]
    fn nom_du_fichier_sans_dossier() {
        assert_eq!(file_name("/data/films/Le Phare (2023)/Le Phare (2023) 1080p.mkv").as_deref(), Some("Le Phare (2023) 1080p.mkv"));
        assert_eq!(file_name(r"D:\Films\Le Phare.mkv").as_deref(), Some("Le Phare.mkv"));
        assert_eq!(file_name("/data/"), None);
    }
}
