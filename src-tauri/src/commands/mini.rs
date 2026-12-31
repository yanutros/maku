//! Mini lecteur (ordinateur, sous Windows) : la fenêtre de Maku devient une petite fenêtre sans cadre, toujours devant les
//! autres, qu'on pose où l'on veut ; puis elle reprend sa taille et sa place. La vidéo ne s'arrête pas : mpv dessine dans
//! cette même fenêtre et suit sa taille.

use crate::error::CmdResult;
use tauri::{AppHandle, State};
use serde::{Deserialize, Serialize};

/// Où le mini lecteur est posé : son coin en haut à gauche (pixels du bureau) et sa largeur (points, qui valent pour tous
/// les écrans).
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct MiniPlace {
    x: i32,
    y: i32,
    width: f64,
}

/// La fenêtre d'avant, à rendre. `None` : pas de mini lecteur.
#[derive(Default)]
pub struct MiniPlayer(#[cfg(desktop)] std::sync::Mutex<Option<Before>>);

#[cfg(desktop)]
struct Before {
    maximized: bool,
    /// Un cadre du système, là où Maku ne dessine pas le sien.
    framed: bool,
    size: tauri::PhysicalSize<u32>,
    position: tauri::PhysicalPosition<i32>,
}

#[cfg(any(desktop, test))]
mod shape {
    /// Le plus petit côté, en points : les commandes y tiennent.
    const SMALLEST: f64 = 150.0;
    /// Distance aux bords de l'écran, la première fois.
    const MARGIN: f64 = 24.0;

    /// Un écran, sans sa barre des tâches : place, taille (pixels du bureau) et échelle.
    #[derive(Clone, Copy)]
    pub struct Screen {
        pub x: i32,
        pub y: i32,
        pub width: u32,
        pub height: u32,
        pub scale: f64,
    }

    /// Largeur sur hauteur, entre une image de téléphone et un très grand écran : le reste est une erreur du fichier.
    pub fn sane(ratio: f64) -> f64 {
        if ratio.is_finite() && ratio > 0.0 { ratio.clamp(0.5, 3.0) } else { 16.0 / 9.0 }
    }

    /// La plus petite taille à ces proportions, en points.
    pub fn smallest(ratio: f64) -> (f64, f64) {
        let width = (SMALLEST * ratio).max(240.0);
        (width, width / ratio)
    }

    /// Le coin en bas à droite de l'écran, pour une fenêtre de cette taille.
    pub fn corner(s: &Screen, width: u32, height: u32) -> (i32, i32) {
        let margin = (MARGIN * s.scale) as i32;
        (s.x + s.width as i32 - width as i32 - margin, s.y + s.height as i32 - height as i32 - margin)
    }

    /// La fenêtre, ramenée tout entière dans l'écran.
    pub fn inside(s: &Screen, x: i32, y: i32, width: u32, height: u32) -> (i32, i32) {
        let put = |at: i32, from: i32, room: u32, size: u32| at.min(from + room as i32 - size as i32).max(from);
        (put(x, s.x, s.width, width), put(y, s.y, s.height, height))
    }

    /// L'écran où se trouve le milieu du haut du mini lecteur ; aucun s'il a été débranché depuis.
    pub fn screen_at(screens: &[Screen], x: i32, y: i32, width: f64) -> Option<Screen> {
        screens.iter().copied().find(|s| {
            let middle = x + (width * s.scale / 2.0) as i32;
            (s.x..s.x + s.width as i32).contains(&middle) && (s.y - 1..s.y + s.height as i32).contains(&y)
        })
    }

    /// Rectangle tiré par un bord ou un coin, remis aux proportions. `edge` : le bord tenu, tel que Windows le numérote
    /// (`WMSZ_*`). Le côté opposé ne bouge pas.
    #[cfg(any(windows, test))]
    pub fn keep(edge: u32, (left, top, right, bottom): (i32, i32, i32, i32), ratio: f64) -> (i32, i32, i32, i32) {
        const TOP: u32 = 3;
        const BOTTOM: u32 = 6;
        let (w, h) = ((right - left) as f64, (bottom - top) as f64);
        if edge == TOP || edge == BOTTOM {
            return (left, top, left + (h * ratio).round() as i32, bottom);
        }
        let h = (w / ratio).round() as i32;
        // 4 et 5 : les coins du haut.
        if edge == 4 || edge == 5 { (left, bottom - h, right, bottom) } else { (left, top, right, top + h) }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        const LEFT: Screen = Screen { x: 0, y: 0, width: 1920, height: 1040, scale: 1.0 };
        const RIGHT: Screen = Screen { x: 1920, y: 0, width: 2560, height: 1400, scale: 1.5 };

        #[test]
        fn tire_par_un_bord_ou_un_coin_il_garde_ses_proportions() {
            // Bord droit (2) et coin en bas à droite (8) : la largeur commande, le haut reste.
            for edge in [1, 2, 7, 8] {
                assert_eq!(keep(edge, (100, 100, 420, 500), 16.0 / 9.0), (100, 100, 420, 280), "{edge}");
            }
            // Coins du haut : le bas reste.
            for edge in [4, 5] {
                assert_eq!(keep(edge, (100, 100, 420, 500), 16.0 / 9.0), (100, 320, 420, 500), "{edge}");
            }
            // Haut et bas : la hauteur commande.
            for edge in [3, 6] {
                assert_eq!(keep(edge, (100, 100, 420, 400), 1.0), (100, 100, 400, 400), "{edge}");
            }
        }

        #[test]
        fn il_retrouve_son_ecran_ou_le_coin_du_premier() {
            let screens = [LEFT, RIGHT];
            assert_eq!(screen_at(&screens, 2000, 50, 400.0).map(|s| s.x), Some(1920));
            assert_eq!(screen_at(&screens, 40, 50, 400.0).map(|s| s.x), Some(0));
            // Écran débranché depuis.
            assert!(screen_at(&[LEFT], 2000, 50, 400.0).is_none());
            assert_eq!(corner(&LEFT, 400, 225), (1496, 791));
            assert_eq!(corner(&RIGHT, 600, 338), (1920 + 2560 - 600 - 36, 1400 - 338 - 36));
            // Jamais en partie dehors, et le coin en haut à gauche visible même s'il est plus grand que l'écran.
            assert_eq!(inside(&LEFT, 1800, 1000, 400, 225), (1520, 815));
            assert_eq!(inside(&LEFT, -50, -50, 4000, 3000), (0, 0));
        }

        #[test]
        fn proportions_et_tailles_raisonnables() {
            assert_eq!(sane(f64::NAN), 16.0 / 9.0);
            assert_eq!(sane(0.0), 16.0 / 9.0);
            assert_eq!(sane(40.0), 3.0);
            for ratio in [0.5, 1.0, 16.0 / 9.0, 2.39] {
                let (w, h) = smallest(ratio);
                assert!((w / h - ratio).abs() < 0.001 && w >= 240.0 && h >= SMALLEST - 0.001, "{ratio} : {w} × {h}");
            }
        }
    }
}

/// Garde les proportions pendant qu'on tire un bord : Windows propose un rectangle, et prend celui qu'on lui rend.
#[cfg(windows)]
mod hold {
    use std::sync::atomic::{AtomicU64, Ordering};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::WM_SIZING;

    /// Largeur sur hauteur (bits d'un `f64`) ; 0 : la fenêtre se tire librement.
    static RATIO: AtomicU64 = AtomicU64::new(0);

    unsafe extern "system" fn sizing(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, _data: usize) -> LRESULT {
        let ratio = f64::from_bits(RATIO.load(Ordering::Relaxed));
        if msg == WM_SIZING && ratio > 0.0 && lparam != 0 {
            // SAFETY : pour WM_SIZING, `lparam` est le rectangle proposé, à nous le temps du message.
            let r = unsafe { &mut *(lparam as *mut RECT) };
            (r.left, r.top, r.right, r.bottom) = super::shape::keep(wparam as u32, (r.left, r.top, r.right, r.bottom), ratio);
            return 1;
        }
        // SAFETY : le message suit son cours, avec les valeurs reçues.
        unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
    }

    /// `ratio` : les proportions à garder ; 0 pour ne plus rien garder. À appeler depuis le fil de la fenêtre.
    pub fn set(hwnd: isize, ratio: f64) {
        RATIO.store(ratio.to_bits(), Ordering::Relaxed);
        // SAFETY : la fenêtre principale existe ; la reposer avec le même numéro ne l'ajoute pas deux fois.
        unsafe { SetWindowSubclass(hwnd as HWND, Some(sizing), 1, 0) };
    }
}

/// Cache la fenêtre le temps qu'elle change de taille : Windows ne la montre plus, mais la page continue de se dessiner.
#[cfg(windows)]
mod veil {
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::time::Duration;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_CLOAK};

    /// Passé ce délai, la fenêtre revient d'elle-même : jamais invisible si la page ne répond pas.
    const LONGEST: Duration = Duration::from_millis(1500);
    static TURN: AtomicU32 = AtomicU32::new(0);

    fn cloak(hwnd: isize, on: bool) {
        let value = i32::from(on);
        // SAFETY : l'attribut est un booléen de quatre octets, lu pendant l'appel ; une fenêtre fermée depuis donne une erreur.
        unsafe { DwmSetWindowAttribute(hwnd as HWND, DWMWA_CLOAK as u32, (&raw const value).cast(), 4) };
    }

    pub fn set(hwnd: isize, on: bool) {
        let turn = TURN.fetch_add(1, Ordering::Relaxed) + 1;
        cloak(hwnd, on);
        if on {
            std::thread::spawn(move || {
                std::thread::sleep(LONGEST);
                if TURN.load(Ordering::Relaxed) == turn {
                    cloak(hwnd, false);
                }
            });
        }
    }
}

#[cfg(desktop)]
fn hold_ratio(window: &tauri::WebviewWindow, ratio: f64) {
    #[cfg(windows)]
    if let Ok(hwnd) = window.hwnd() {
        hold::set(hwnd.0 as isize, ratio);
    }
    #[cfg(not(windows))]
    let _ = (window, ratio);
}

#[cfg(desktop)]
fn screens(window: &tauri::WebviewWindow) -> tauri::Result<Vec<shape::Screen>> {
    // Celui de Maku en premier : le mini lecteur s'y ouvre la première fois.
    let all = window.current_monitor()?.into_iter().chain(window.available_monitors()?);
    Ok(all
        .map(|m| {
            let area = m.work_area();
            shape::Screen { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height, scale: m.scale_factor() }
        })
        .collect())
}

/// Pose la petite fenêtre : là où on l'avait laissée, sinon en bas à droite de l'écran.
#[cfg(desktop)]
fn lay(window: &tauri::WebviewWindow, ratio: f64, width: f64, place: Option<MiniPlace>) -> tauri::Result<()> {
    let screens = screens(window)?;
    let known = place.and_then(|p| Some((p, shape::screen_at(&screens, p.x, p.y, p.width)?)));
    let Some(screen) = known.map(|(_, s)| s).or(screens.first().copied()) else { return Ok(()) };
    let (min_w, min_h) = shape::smallest(ratio);
    let wanted = known.map_or(width, |(p, _)| p.width).max(min_w) * screen.scale;
    // Jamais plus grande que l'écran, dans un sens ni dans l'autre.
    let w = wanted.min(screen.width as f64 * 0.9).min(screen.height as f64 * 0.9 * ratio);
    let (w, h) = (w.round() as u32, (w / ratio).round() as u32);
    let (x, y) = match known {
        Some((p, _)) => shape::inside(&screen, p.x, p.y, w, h),
        None => shape::corner(&screen, w, h),
    };
    window.set_min_size(Some(tauri::LogicalSize::new(min_w, min_h)))?;
    // La place d'abord : sur un écran d'une autre échelle, Windows y adapte la taille en arrivant.
    window.set_position(tauri::PhysicalPosition::new(x, y))?;
    window.set_size(tauri::PhysicalSize::new(w, h))?;
    hold_ratio(window, ratio);
    Ok(())
}

#[cfg(desktop)]
fn place_of(window: &tauri::WebviewWindow) -> tauri::Result<MiniPlace> {
    let at = window.outer_position()?;
    Ok(MiniPlace { x: at.x, y: at.y, width: window.inner_size()?.width as f64 / window.scale_factor()? })
}

/// La fenêtre devient le mini lecteur. `ratio` : largeur sur hauteur de l'image ; `width` : sa largeur la première fois ;
/// `place` : là où il était la dernière fois. Rappelée pendant qu'il est ouvert, elle change ses proportions, là où il est
/// sans `place`.
#[tauri::command]
pub fn mini_open(window: tauri::WebviewWindow, mini: State<'_, MiniPlayer>, ratio: f64, width: f64, place: Option<MiniPlace>) -> CmdResult<()> {
    #[cfg(desktop)]
    {
        let ratio = shape::sane(ratio);
        let mut before = mini.0.lock().unwrap();
        if before.is_some() {
            return Ok(lay(&window, ratio, width, Some(place.unwrap_or(place_of(&window).map_err(anyhow::Error::from)?))).map_err(anyhow::Error::from)?);
        }
        let shrink = || -> tauri::Result<Before> {
            window.set_fullscreen(false)?;
            let maximized = window.is_maximized()?;
            if maximized {
                window.unmaximize()?;
            }
            let was = Before { maximized, framed: window.is_decorated()?, size: window.inner_size()?, position: window.outer_position()? };
            // Portée en haut de l'écran, elle ne s'y agrandit pas toute seule.
            window.set_maximizable(false)?;
            window.set_decorations(false)?;
            window.set_always_on_top(true)?;
            lay(&window, ratio, width, place)?;
            Ok(was)
        };
        *before = Some(shrink().map_err(anyhow::Error::from)?);
    }
    #[cfg(mobile)]
    let _ = (window, mini, ratio, width, place);
    Ok(())
}

/// Cache la fenêtre avant qu'elle change de taille, puis la montre une fois la page redessinée : ni pochette étirée, ni page
/// rognée entre les deux.
#[tauri::command]
pub fn mini_veil(window: tauri::WebviewWindow, hidden: bool) -> CmdResult<()> {
    #[cfg(windows)]
    veil::set(window.hwnd().map_err(anyhow::Error::from)?.0 as isize, hidden);
    #[cfg(not(windows))]
    let _ = (window, hidden);
    Ok(())
}

/// La place du mini lecteur, à retenir ; `null` s'il n'est pas ouvert.
#[tauri::command]
pub fn mini_place(window: tauri::WebviewWindow, mini: State<'_, MiniPlayer>) -> CmdResult<Option<MiniPlace>> {
    #[cfg(desktop)]
    if mini.0.lock().unwrap().is_some() {
        return Ok(Some(place_of(&window).map_err(anyhow::Error::from)?));
    }
    #[cfg(mobile)]
    let _ = (window, mini);
    Ok(None)
}

/// La fenêtre de Maku redevient comme avant : taille, place, cadre, et agrandie si elle l'était.
#[tauri::command]
pub fn mini_close(app: AppHandle, window: tauri::WebviewWindow, mini: State<'_, MiniPlayer>) -> CmdResult<()> {
    #[cfg(desktop)]
    if let Some(was) = mini.0.lock().unwrap().take() {
        let grow = || -> tauri::Result<()> {
            hold_ratio(&window, 0.0);
            window.set_always_on_top(false)?;
            window.set_decorations(was.framed)?;
            window.set_maximizable(true)?;
            let smallest = app.config().app.windows.first().and_then(|w| Some(tauri::LogicalSize::new(w.min_width?, w.min_height?)));
            window.set_position(was.position)?;
            window.set_size(was.size)?;
            window.set_min_size(smallest)?;
            if was.maximized {
                window.maximize()?;
            }
            window.set_focus()
        };
        grow().map_err(anyhow::Error::from)?;
    }
    #[cfg(mobile)]
    let _ = (app, window, mini);
    Ok(())
}
