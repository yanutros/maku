//! iPad et iPhone : confie la page au lecteur vidéo de l'application (`ios/Sources/MakuPlayer.swift`), qui affiche le
//! film sous elle. La classe Swift est cherchée par son nom : la bibliothèque Rust se construit ainsi sans elle.
use objc2::{msg_send, runtime::AnyClass, runtime::AnyObject};

pub fn attach(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let Some(player) = AnyClass::get(c"MakuPlayer") else {
            eprintln!("Maku : lecteur vidéo absent de cette construction, les vidéos passeront par le lecteur de la page");
            return;
        };
        let view = webview.inner().cast::<AnyObject>();
        // SAFETY: `view` est la WKWebView de Maku, en vie pendant cet appel, que Tauri fait sur le fil principal ;
        // `attach:` la prend pour seul argument et ne rend rien.
        unsafe {
            let _: () = msg_send![player, attach: view];
        }
    })
}
