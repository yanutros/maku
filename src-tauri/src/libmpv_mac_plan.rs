//! macOS : ce que la bibliothèque de mpv reçoit, et où elle se trouve. C'est la partie de `libmpv_mac` qui ne touche
//! pas au système : elle est compilée pour les tests sur toutes les machines.

use anyhow::{anyhow, bail, Result};
use std::path::{Path, PathBuf};

/// Variable d'environnement qui garde mpv dans sa propre fenêtre, comme avant (« 1 »).
pub const OPT_OUT: &str = "MAKU_NO_LIBMPV";

/// Nom de la bibliothèque, construite par `scripts/fetch-libmpv-mac.mjs`.
pub const LIBRARY: &str = "libmpv.dylib";

/// L'environnement permet-il de dessiner le film dans la fenêtre ? `var` lit une variable d'environnement.
pub fn allowed(var: impl Fn(&str) -> Option<String>) -> bool {
    !var(OPT_OUT).is_some_and(|v| !matches!(v.trim(), "" | "0"))
}

/// Où va le film : dans la fenêtre de Maku par libmpv (premier), ou dans la fenêtre de mpv placée sous celle de Maku
/// (second, réglage de Linux, jamais actif ici). Même forme que `libmpv::modes` de Linux.
pub fn modes(usable: bool, overlay_setting: bool) -> (bool, bool) {
    (usable, overlay_setting && !usable)
}

/// Où chercher la bibliothèque : dans l'application (`Contents/Frameworks`, à côté de `Contents/MacOS` où est le
/// programme), puis, en développement seulement, dans le dossier où le script la construit.
pub fn candidates(exe: Option<&Path>, dev: Option<&Path>) -> Vec<PathBuf> {
    let bundled = exe.and_then(Path::parent).and_then(Path::parent).map(|contents| contents.join("Frameworks").join(LIBRARY));
    bundled.into_iter().chain(dev.map(|dir| dir.join(LIBRARY))).collect()
}

/// Taille en pixels de l'image que mpv rend, pour un calque de `width` × `height` points sur un écran de finesse
/// `scale` (2 sur un écran Retina). Jamais nulle : une fenêtre réduite ne doit pas donner une image sans surface.
pub fn drawable_size(width: f64, height: f64, scale: f64) -> (f64, f64) {
    let scale = if scale.is_finite() && scale > 0.0 { scale } else { 1.0 };
    let pixels = |points: f64| if points.is_finite() { (points * scale).round().max(1.0) } else { 1.0 };
    (pixels(width), pixels(height))
}

/// Ce que libmpv reçoit, tiré de la ligne de commande préparée pour le programme mpv (`player::prepare`) : les mêmes
/// réglages, pour que le film se lise de la même façon.
#[derive(Debug, PartialEq)]
pub struct Plan {
    /// Options (nom, valeur) à poser avant le démarrage.
    pub options: Vec<(String, String)>,
    /// Fichier de liste à charger ensuite : pour le programme, c'est un argument et non une option.
    pub playlist: Option<String>,
}

/// L'image est rendue par Maku, avec l'API de rendu de mpv (OpenGL) : « libmpv » est la sortie qui l'attend.
const OUTPUT: [(&str, &str); 1] = [("vo", "libmpv")];
/// Ce que Maku règle lui-même, ou qui choisirait une autre sortie : jamais repris de la ligne de commande.
const RESERVED: [&str; 4] = ["vo", "wid", "gpu-api", "gpu-context"];

/// Traduit les arguments de mpv (« --nom=valeur », « --nom ») en options de libmpv. Ce qui concerne la fenêtre de
/// mpv est écarté : il n'y en a plus. Un argument qui n'est pas une option (un fichier) est refusé : l'adresse du
/// film ne passe que par le fichier de liste. Une musique (« --vid=no ») n'a pas d'image : pas de sortie vidéo.
pub fn plan(args: &[String]) -> Result<Plan> {
    const WINDOW_ONLY: [&str; 3] = ["fullscreen", "geometry", "force-window"];
    let mut plan = Plan { options: Vec::new(), playlist: None };
    for arg in args {
        let option = arg.strip_prefix("--").filter(|o| !o.is_empty()).ok_or_else(|| anyhow!("argument de mpv inattendu"))?;
        let (name, value) = option.split_once('=').unwrap_or((option, "yes"));
        match name {
            "playlist" => plan.playlist = Some(value.to_owned()),
            // Le programme mpv reçoit sa liste au lancement et s'arrête à la fin (« idle=no »). La bibliothèque la
            // reçoit après son démarrage : sans rien à lire, « no » l'arrêterait aussitôt. « once » attend la
            // liste, puis s'arrête de même à la fin.
            "idle" if value == "no" => plan.options.push(("idle".into(), "once".into())),
            _ if RESERVED.contains(&name) => bail!("option de mpv inattendue : {name}"),
            _ if WINDOW_ONLY.contains(&name) => {}
            _ => plan.options.push((name.to_owned(), value.to_owned())),
        }
    }
    let output: &[(&str, &str)] = if has_video(&plan) { &OUTPUT } else { &[("vo", "null")] };
    plan.options.splice(0..0, output.iter().map(|(n, v)| (n.to_string(), v.to_string())));
    Ok(plan)
}

/// Le plan a-t-il une image à montrer ? Non pour la musique (« vid=no »).
pub fn has_video(plan: &Plan) -> bool {
    !plan.options.iter().any(|(name, value)| name == "vid" && value == "no")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|a| a.to_string()).collect()
    }

    fn get<'a>(plan: &'a Plan, name: &str) -> Option<&'a str> {
        plan.options.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
    }

    #[test]
    fn film_options_de_libmpv_tirees_de_la_ligne_de_commande() {
        let plan = plan(&args(&["--input-ipc-server=/tmp/s.sock", "--idle=no", "--quiet", "--playlist=/tmp/liste.m3u", "--title=Un film = deux", "--force-window=yes", "--fullscreen", "--geometry=+1200+0", "--osc=no", "--start=90", "--hwdec=auto-safe"])).unwrap();
        // Le fichier de liste est chargé à part : l'adresse du film n'est dans aucune option.
        assert_eq!(plan.playlist.as_deref(), Some("/tmp/liste.m3u"));
        // L'image est rendue par Maku (OpenGL), et non par Vulkan ; le canal JSON est celui du suivi de la lecture.
        assert_eq!((get(&plan, "vo"), get(&plan, "gpu-api"), get(&plan, "gpu-context")), (Some("libmpv"), None, None));
        assert!(has_video(&plan));
        assert_eq!(get(&plan, "input-ipc-server"), Some("/tmp/s.sock"));
        // La liste arrive après le démarrage : mpv l'attend (« once »), puis s'arrête à la fin comme le programme.
        assert_eq!(get(&plan, "idle"), Some("once"));
        // Une option sans valeur est activée ; une valeur garde ses « = ».
        assert_eq!(get(&plan, "quiet"), Some("yes"));
        assert_eq!(get(&plan, "title"), Some("Un film = deux"));
        assert_eq!((get(&plan, "osc"), get(&plan, "start"), get(&plan, "hwdec")), (Some("no"), Some("90"), Some("auto-safe")));
        // Rien de ce qui règle la fenêtre de mpv : il n'y en a plus.
        for gone in ["fullscreen", "geometry", "force-window", "playlist", "wid"] {
            assert_eq!(get(&plan, gone), None, "{gone}");
        }
    }

    #[test]
    fn musique_sans_sortie_video() {
        let plan = plan(&args(&["--input-ipc-server=/tmp/s.sock", "--idle=no", "--playlist=/tmp/file.m3u", "--playlist-start=3", "--vid=no", "--force-window=no", "--gapless-audio=weak"])).unwrap();
        assert!(!has_video(&plan));
        // Rien à rendre : mpv ne doit ouvrir ni fenêtre ni sortie vidéo.
        assert_eq!(get(&plan, "vo"), Some("null"));
        assert_eq!((get(&plan, "playlist-start"), get(&plan, "gapless-audio"), get(&plan, "idle")), (Some("3"), Some("weak"), Some("once")));
        assert_eq!(plan.playlist.as_deref(), Some("/tmp/file.m3u"));
    }

    #[test]
    fn argument_qui_n_est_pas_une_option_refuse() {
        // Une adresse de film passée telle quelle, une autre sortie vidéo ou un autre calque : jamais.
        for bad in [&["http://serveur/film.mkv?jeton=SECRET"][..], &["--"], &["--idle=no", "film.mkv"], &["--vo=gpu"], &["--wid=42"], &["--gpu-context=macvk"], &["--gpu-api=opengl"]] {
            assert!(plan(&args(bad)).is_err(), "{bad:?}");
        }
        // Sans fichier de liste, le plan est rendu sans rien à lire : la lecture le refuse.
        assert_eq!(plan(&args(&["--idle=no"])).unwrap().playlist, None);
    }

    #[test]
    fn bibliotheque_cherchee_dans_l_application_puis_en_developpement() {
        let exe = Path::new("/Applications/Maku.app/Contents/MacOS/Maku");
        assert_eq!(candidates(Some(exe), None), vec![PathBuf::from("/Applications/Maku.app/Contents/Frameworks/libmpv.dylib")]);
        // En développement, le dossier du script vient après : une application empaquetée garde la sienne.
        assert_eq!(
            candidates(Some(Path::new("/src/maku/src-tauri/target/debug/plexr")), Some(Path::new("/src/maku/src-tauri/mpv-mac"))),
            vec![PathBuf::from("/src/maku/src-tauri/target/Frameworks/libmpv.dylib"), PathBuf::from("/src/maku/src-tauri/mpv-mac/libmpv.dylib")]
        );
        // Jamais le dossier courant ni le PATH : seulement ces deux endroits.
        assert_eq!(candidates(None, None), Vec::<PathBuf>::new());
        assert_eq!(candidates(Some(Path::new("/plexr")), None), Vec::<PathBuf>::new());
    }

    #[test]
    fn image_a_la_taille_de_la_fenetre_en_pixels() {
        // Écran Retina : deux pixels par point. Sans cela, le film n'occuperait qu'un quart de la fenêtre.
        assert_eq!(drawable_size(1400.0, 900.0, 2.0), (2800.0, 1800.0));
        assert_eq!(drawable_size(1400.0, 900.0, 1.0), (1400.0, 900.0));
        // Pixels entiers, et jamais une image sans surface (fenêtre réduite, finesse inconnue).
        assert_eq!(drawable_size(835.5, 420.25, 1.5), (1253.0, 630.0));
        assert_eq!(drawable_size(0.0, 0.0, 2.0), (1.0, 1.0));
        assert_eq!(drawable_size(800.0, 600.0, 0.0), (800.0, 600.0));
        assert_eq!(drawable_size(f64::NAN, 600.0, f64::NAN), (1.0, 600.0));
    }

    #[test]
    fn film_dans_la_fenetre_selon_l_environnement() {
        let env = |vars: &'static [(&'static str, &'static str)]| move |name: &str| vars.iter().find(|(n, _)| *n == name).map(|(_, v)| v.to_string());
        assert!(allowed(env(&[])));
        assert!(allowed(env(&[("MAKU_NO_LIBMPV", "0")])));
        assert!(allowed(env(&[("MAKU_NO_LIBMPV", " ")])));
        assert!(!allowed(env(&[("MAKU_NO_LIBMPV", "1")])));
        // libmpv utilisable l'emporte ; le réglage de Linux ne compte que sans elle.
        assert_eq!((modes(true, true), modes(true, false), modes(false, true), modes(false, false)), ((true, false), (true, false), (false, true), (false, false)));
    }
}
