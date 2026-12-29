//! L'appareil sur lequel Maku tourne, tel qu'il se présente aux serveurs (tableau de bord, Tracearr…) : sa sorte
//! (« Windows », « Fire TV », « Android phone »…) et son modèle quand le système le donne. Jamais son nom, qui est
//! souvent celui de son propriétaire.

use std::sync::OnceLock;

pub struct Device {
    /// En anglais, comme l'envoient les autres applications ; traduite à l'affichage (voir `label`).
    pub kind: String,
    pub model: Option<String>,
    /// Version du système, quand il la donne (Android).
    pub version: Option<String>,
}

/// Nom du système, écrit comme le font les autres applications.
pub fn platform() -> &'static str {
    match std::env::consts::OS {
        "android" => "Android",
        "ios" => "iOS",
        "tvos" => "tvOS",
        "macos" => "macOS",
        "windows" => "Windows",
        "linux" => "Linux",
        other => other,
    }
}

pub fn current() -> &'static Device {
    static CURRENT: OnceLock<Device> = OnceLock::new();
    CURRENT.get_or_init(detect)
}

impl Device {
    /// Nom envoyé aux serveurs : « Maku (Fire TV) ».
    pub fn name(&self) -> String {
        format!("Maku ({})", self.kind)
    }

    /// Modèle, ou à défaut la sorte d'appareil.
    pub fn model(&self) -> &str {
        self.model.as_deref().unwrap_or(&self.kind)
    }

    /// Le tout en un seul nom, pour les serveurs qui n'en gardent qu'un (Jellyfin, Emby). Sans virgule : elle sépare
    /// les champs de leur en-tête.
    pub fn full_name(&self) -> String {
        match &self.model {
            Some(model) => format!("Maku ({} - {})", self.kind, model.replace(',', ".")),
            None => self.name(),
        }
    }
}

/// Texte sans danger dans un en-tête, même entre guillemets.
#[cfg(any(target_os = "android", target_os = "ios", target_os = "tvos", target_os = "macos", test))]
fn clean(text: &str) -> Option<String> {
    let text: String = text.chars().filter(|c| c.is_ascii_alphanumeric() || " -_.+/,".contains(*c)).take(60).collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

/// Android : « sorte|modèle|version », donné par MainActivity au démarrage (voir `DeviceRules` dans PlaybackRules.kt).
#[cfg(any(target_os = "android", test))]
fn from_android(described: &str) -> Device {
    let mut parts = described.split('|');
    let mut next = || parts.next().and_then(clean);
    Device { kind: next().unwrap_or_else(|| "Android".into()), model: next(), version: next() }
}

/// Apple TV, avec son modèle (« AppleTV14,1 » ; le simulateur donne celui du Mac).
#[cfg(any(target_os = "tvos", test))]
fn from_tvos(model: Option<&str>) -> Device {
    Device { kind: "Apple TV".into(), model: model.filter(|m| m.starts_with("AppleTV")).and_then(clean), version: None }
}

/// iPhone ou iPad, d'après le modèle (« iPad14,1 »).
#[cfg(any(target_os = "ios", test))]
fn from_ios(model: Option<&str>) -> Device {
    let kind = match model {
        Some(m) if m.starts_with("iPad") => "iPad",
        Some(m) if m.starts_with("iPhone") => "iPhone",
        _ => "iOS",
    };
    Device { kind: kind.into(), model: model.filter(|_| kind != "iOS").and_then(clean), version: None }
}

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "tvos"))]
fn sysctl(name: &std::ffi::CStr) -> Option<String> {
    use std::ffi::{c_char, c_int, c_void};
    extern "C" {
        fn sysctlbyname(name: *const c_char, old: *mut c_void, old_len: *mut usize, new: *mut c_void, new_len: usize) -> c_int;
    }
    let mut buf = [0u8; 64];
    let mut len = buf.len();
    // SAFETY : `buf` et sa taille décrivent le même tampon, que l'appel ne dépasse pas.
    let done = unsafe { sysctlbyname(name.as_ptr(), buf.as_mut_ptr().cast(), &mut len, std::ptr::null_mut(), 0) };
    if done != 0 {
        return None;
    }
    Some(String::from_utf8_lossy(buf.get(..len)?).trim_end_matches('\0').to_owned())
}

#[cfg(target_os = "android")]
fn detect() -> Device {
    from_android(&std::env::var("MAKU_DEVICE").unwrap_or_default())
}

#[cfg(target_os = "ios")]
fn detect() -> Device {
    from_ios(sysctl(c"hw.machine").as_deref())
}

#[cfg(target_os = "tvos")]
fn detect() -> Device {
    from_tvos(sysctl(c"hw.machine").as_deref())
}

#[cfg(target_os = "macos")]
fn detect() -> Device {
    Device { kind: "Mac".into(), model: sysctl(c"hw.model").as_deref().and_then(clean), version: None }
}

#[cfg(not(any(target_os = "android", target_os = "ios", target_os = "tvos", target_os = "macos")))]
fn detect() -> Device {
    Device { kind: platform().into(), model: None, version: None }
}

/// Appareil d'une lecture, à montrer à l'administrateur : « Fire TV · AFTKA · Maku ». Les anciennes versions de Maku se
/// nommaient toutes « Maku (PC) » : leur système (`platform`) est alors ce qu'on sait de mieux.
pub fn label(title: &str, product: &str, platform: &str, device: &str) -> String {
    let mut parts: Vec<String> = vec![];
    if product == "Maku" || product == "Plexr" {
        let named = title.split_once(" (").and_then(|(app, rest)| rest.strip_suffix(')').filter(|_| app == "Maku" || app == "Plexr"));
        let kind = match named {
            Some("PC") | Some("Android") | None => match platform.to_ascii_lowercase().as_str() {
                "android" => "Android",
                "ios" => "iOS",
                "macos" => "Mac",
                "windows" => "Windows",
                "linux" => "Linux",
                _ => "",
            },
            Some(kind) => kind,
        };
        parts.push(match kind {
            "Android phone" => crate::i18n::tr("admin.devices.phone"),
            "Android tablet" => crate::i18n::tr("admin.devices.tablet"),
            kind => kind.to_owned(),
        });
        if device != kind && device != "Maku" {
            parts.push(device.to_owned());
        }
    } else {
        parts.push(title.to_owned());
    }
    parts.push(product.to_owned());
    parts.retain(|p| !p.is_empty());
    parts.join(" · ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appareil_android() {
        let tv = from_android("Fire TV|AFTKA|11");
        assert_eq!(tv.version.as_deref(), Some("11"));
        assert_eq!((tv.name().as_str(), tv.model(), tv.full_name().as_str()), ("Maku (Fire TV)", "AFTKA", "Maku (Fire TV - AFTKA)"));
        // Un modèle ne peut ni fermer les guillemets d'un en-tête, ni en casser la ligne.
        let odd = from_android("Android phone|Truc\" , Token=\"x\r\né 9+");
        assert_eq!(odd.model(), "Truc , Tokenx 9+");
        // Rien reçu de MainActivity.
        let unknown = from_android("");
        assert_eq!((unknown.name().as_str(), unknown.model(), unknown.full_name().as_str()), ("Maku (Android)", "Android", "Maku (Android)"));
    }

    #[test]
    fn appareil_ios() {
        assert_eq!(from_ios(Some("iPad14,1")).name(), "Maku (iPad)");
        assert_eq!(from_ios(Some("iPhone15,2")).full_name(), "Maku (iPhone - iPhone15.2)");
        assert_eq!(from_ios(None).name(), "Maku (iOS)");
        assert_eq!(from_ios(Some("arm64")).full_name(), "Maku (iOS)", "simulateur : pas de modèle");
    }

    #[test]
    fn appareil_tvos() {
        assert_eq!(from_tvos(Some("AppleTV14,1")).full_name(), "Maku (Apple TV - AppleTV14.1)");
        assert_eq!(from_tvos(Some("x86_64")).full_name(), "Maku (Apple TV)", "simulateur : pas de modèle");
    }

    /// Ce que reçoivent vraiment les serveurs : plus de « Maku (PC) » pour tout le monde.
    #[test]
    fn appareil_envoye_aux_serveurs() {
        let here = current();
        assert!(["Windows", "Linux", "Mac"].contains(&here.kind.as_str()), "{}", here.kind);
        let plex = crate::plex::with_plex_headers(reqwest::Client::new().get("http://127.0.0.1/"), "c", None).build().unwrap();
        assert_eq!(plex.headers()["X-Plex-Device-Name"].to_str().unwrap(), format!("Maku ({})", here.kind));
        assert_eq!(plex.headers()["X-Plex-Device"].to_str().unwrap(), here.model());
        assert_eq!(plex.headers()["X-Plex-Model"].to_str().unwrap(), here.model());
        assert!(["Windows", "Linux", "macOS"].contains(&plex.headers()["X-Plex-Platform"].to_str().unwrap()));
        let jellyfin = crate::jellyfin::authorization("c", Some("t"));
        assert!(jellyfin.contains(&format!(r#"Device="{}", DeviceId="c""#, here.full_name())), "{jellyfin}");
    }

    #[test]
    fn appareil_montre_a_l_administrateur() {
        assert_eq!(label("Maku (Fire TV)", "Maku", "android", "AFTKA"), "Fire TV · AFTKA · Maku");
        assert_eq!(label("Maku (Android phone)", "Maku", "android", "Samsung SM-S918B"), format!("{} · Samsung SM-S918B · Maku", crate::i18n::tr("admin.devices.phone")));
        assert_eq!(label("Maku (Android tablet)", "Maku", "android", ""), format!("{} · Maku", crate::i18n::tr("admin.devices.tablet")));
        assert_eq!(label("Maku (Windows)", "Maku", "windows", "Windows"), "Windows · Maku");
        assert_eq!(label("Maku (Android Auto)", "Maku", "Android", ""), "Android Auto · Maku");
        // Anciennes versions : toutes « Maku (PC) », mais leur système est juste.
        for (platform, shown) in [("android", "Android"), ("ios", "iOS"), ("macos", "Mac"), ("windows", "Windows"), ("linux", "Linux")] {
            assert_eq!(label("Maku (PC)", "Maku", platform, ""), format!("{shown} · Maku"));
        }
        assert_eq!(label("Plexr (PC)", "Plexr", "android", ""), "Android · Plexr");
        // Conversion lancée par une ancienne version : le serveur ne connaît que le profil demandé.
        assert_eq!(label("Chrome", "Maku", "Chrome", "Maku"), "Maku");
        // Les autres applications restent telles qu'elles se présentent.
        assert_eq!(label("TV du salon", "Plex for Samsung", "Tizen", "Samsung TV"), "TV du salon · Plex for Samsung");
        assert_eq!(label("", "Plex Web", "Chrome", ""), "Plex Web");
    }
}
