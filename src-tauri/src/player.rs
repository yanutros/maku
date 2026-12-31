//! Lecture via mpv, piloté par son IPC JSON.
//!
//! Sous Windows, mpv dessine la vidéo dans la fenêtre de l'application (`--wid`) :
//! sa fenêtre est placée sous la webview, dont le fond devient transparent pendant
//! la lecture, si bien que la barre de contrôle HTML s'affiche par-dessus la vidéo.
//! On relaie les propriétés de mpv à l'interface et on remonte la progression à Plex.

use crate::ending::{finished, watched, REPORT_TIMEOUT};
use crate::media::MediaServer;
use crate::plex::PlayInfo;
use anyhow::{bail, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, oneshot};

/// Envoi de la progression en cours, mené à côté du suivi de mpv.
type Report<'a> = std::pin::Pin<Box<dyn std::future::Future<Output = Option<String>> + Send + 'a>>;

/// Où va la progression d'une lecture : au serveur, ou, pour un téléchargement lu hors ligne, dans la liste des
/// téléchargements, qui la renverra au serveur plus tard (`offline::Offline::sync`). La musique téléchargée n'en
/// garde pas (`Silent`), comme sur Android.
#[derive(Clone)]
pub enum Reporter {
    Server(MediaServer),
    Offline { store: std::sync::Arc<crate::offline::Offline>, id: String },
    Silent,
}

impl Reporter {
    /// Progression en cours d'un titre (voir `progress`).
    fn progress<'a>(&'a self, session: &'a str, rating_key: String, state: &'static str, position: f64, duration: f64) -> Option<Report<'a>> {
        match self {
            Self::Server(server) => Some(progress(server, session, rating_key, state, position, duration)),
            Self::Offline { store, id } => {
                store.set_progress(id, (position.max(0.0) * 1000.0) as u64, false);
                None
            }
            Self::Silent => None,
        }
    }

    /// Fin d'un titre (voir `finished`) : hors ligne, « vu » suit la même règle.
    async fn finished(&self, rating_key: &str, time_ms: u64, duration_ms: u64, session: &str, over: bool) -> Result<()> {
        match self {
            Self::Server(server) => finished(server, rating_key, time_ms, duration_ms, session, over).await,
            Self::Offline { store, id } => {
                store.set_progress(id, time_ms, over || watched(time_ms, duration_ms));
                Ok(())
            }
            Self::Silent => Ok(()),
        }
    }
}

/// Progression d'un titre envoyée au serveur, sans jamais dépasser `REPORT_TIMEOUT`. Rend le message de l'administrateur
/// s'il a arrêté la lecture.
fn progress<'a>(server: &'a MediaServer, id: &'a str, rating_key: String, state: &'static str, position: f64, duration: f64) -> Report<'a> {
    let to_ms = |s: f64| (s.max(0.0) * 1000.0) as u64;
    Box::pin(async move {
        match tokio::time::timeout(REPORT_TIMEOUT, server.timeline(&rating_key, state, to_ms(position), to_ms(duration), id)).await {
            Ok(Ok(ended)) => return ended,
            Ok(Err(e)) => eprintln!("Timeline Plex non envoyée : {}", crate::net::redact(&format!("{e:#}"))),
            Err(_) => eprintln!("Timeline Plex non envoyée : le serveur ne répond pas"),
        }
        None
    })
}

/// Temps laissé à la dernière progression quand on ferme Maku pendant une lecture.
const CLOSE_TIMEOUT: Duration = Duration::from_secs(3);

const MPV_EXE: &str = if cfg!(windows) { "mpv.exe" } else { "mpv" };
/// Propriétés mpv relayées à l'interface (événement `player-prop`).
const OBSERVED: &[&str] = &[
    "time-pos",
    "duration",
    "pause",
    "volume",
    "mute",
    "track-list",
    "aid",
    "sid",
    "paused-for-cache",
    "demuxer-cache-time",
    "playlist-pos",
    "loop-playlist",
    "loop-file",
    // Vrai dès que mpv affiche l'image : la page ne devient transparente qu'à ce moment-là.
    "vo-configured",
    // Largeur sur hauteur de l'image : les proportions du mini lecteur.
    "video-params/aspect",
    // Joints à un signalement fait pendant la vidéo : le décodeur en service, et les images perdues à l'affichage.
    "hwdec-current",
    "frame-drop-count",
];

trait IpcStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> IpcStream for T {}

/// Ordre transmis au suivi de la lecture : une commande mpv, ou une modification de la file musicale
/// (mpv et la liste des titres suivis changent ensemble, pour que la progression aille au bon titre).
enum Control {
    Mpv(Value),
    /// Titres à insérer à la position `at` de la file.
    Insert { entries: Vec<Entry>, urls: Vec<String>, at: usize },
    /// Titre déplacé de `from` à `to` (sa position finale).
    Move { from: usize, to: usize },
    /// Nouvel ordre des titres à venir : `order[k]` est la position d'avant du titre placé en `k` (bouton
    /// Aléatoire). Le titre en cours et ceux d'avant gardent leur place.
    Order(Vec<usize>),
    /// Le titre en cours est fini pour qui le regarde (générique commencé) : il sera marqué vu à son arrêt.
    Finished,
}

/// Lecture en cours. La lâcher (ou la remplacer) ferme mpv.
pub struct PlayerControl {
    commands: mpsc::UnboundedSender<Control>,
    _stop: oneshot::Sender<()>,
    /// Processus mpv, pour l'arrêter tout de suite à la fermeture de Maku (voir `close`).
    pid: Option<u32>,
    /// Se ferme quand le suivi est terminé, dernière progression envoyée (voir `close`).
    done: std::sync::mpsc::Receiver<()>,
}

impl PlayerControl {
    /// Envoie une commande mpv, par ex. `["seek", 10, "relative"]`.
    pub fn send(&self, args: Vec<Value>) -> Result<()> {
        self.control(Control::Mpv(json!({ "command": args })))
    }

    /// Insère des titres dans la file musicale, à la position `at` (au-delà : à la fin).
    pub fn insert(&self, entries: Vec<Entry>, urls: Vec<String>, at: usize) -> Result<()> {
        self.control(Control::Insert { entries, urls, at })
    }

    /// Déplace un titre de la file musicale de `from` à `to`.
    pub fn move_entry(&self, from: usize, to: usize) -> Result<()> {
        self.control(Control::Move { from, to })
    }

    /// Remet la file musicale dans un nouvel ordre (voir `Control::Order`).
    pub fn reorder(&self, order: Vec<usize>) -> Result<()> {
        self.control(Control::Order(order))
    }

    /// Le titre en cours est fini (voir `Control::Finished`).
    pub fn finished(&self) {
        let _ = self.commands.send(Control::Finished);
    }

    fn control(&self, c: Control) -> Result<()> {
        self.commands.send(c).ok().with_context(|| crate::i18n::tr("player.noPlayback"))
    }

    /// Fermeture de Maku pendant une lecture : mpv s'arrête sur-le-champ, puis la dernière progression a le temps de
    /// partir (3 s au plus). Sans cette attente, un épisode fini juste avant de fermer Maku pouvait rester « à voir ».
    pub fn close(self) {
        self.kill_now();
        // mpv dans la fenêtre de Maku (Linux) se ferme avec elle : rien à attendre ici.
        if self.pid.is_some() {
            drop(self._stop);
            wait_done(&self.done, CLOSE_TIMEOUT);
        }
    }

    /// Laisse la place à une version convertie : mpv s'arrête, et le serveur apprend la fin de cette lecture (3 s au
    /// plus) avant que la conversion ne soit demandée. Plex coupe les conversions de l'appareil en recevant cette fin :
    /// arrivée après, elle arrêtait la nouvelle, et l'écran restait noir.
    pub async fn retire(self) {
        let Self { _stop, done, .. } = self;
        drop(_stop);
        let _ = tauri::async_runtime::spawn_blocking(move || wait_done(&done, CLOSE_TIMEOUT)).await;
    }

    /// Arrête mpv sans attendre.
    fn kill_now(&self) {
        let Some(pid) = self.pid else { return };
        #[cfg(windows)]
        {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
            unsafe {
                let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
                if !process.is_null() {
                    TerminateProcess(process, 0);
                    CloseHandle(process);
                }
            }
        }
        #[cfg(unix)]
        {
            let _ = std::process::Command::new("kill").arg(pid.to_string()).status();
        }
    }
}

/// Attend la fin du suivi (son canal se ferme), `limit` au plus. Vrai s'il a fini à temps.
fn wait_done(done: &std::sync::mpsc::Receiver<()>, limit: Duration) -> bool {
    !matches!(done.recv_timeout(limit), Err(std::sync::mpsc::RecvTimeoutError::Timeout))
}

/// Windows : mpv est rattaché à un « objet tâche » de Maku, fermé par Windows quand Maku s'arrête
/// pour quelque raison que ce soit (fermeture, plantage, arrêt forcé) — et mpv avec lui. Sans cela,
/// la musique continuait après la fermeture de Maku, sans plus rien pour l'arrêter.
#[cfg(windows)]
fn tie_to_plexr(child: &Child) {
    use std::sync::OnceLock;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    // L'objet tâche n'est jamais fermé explicitement : il l'est à la fin du processus de Maku.
    static JOB: OnceLock<isize> = OnceLock::new();
    let job = *JOB.get_or_init(|| unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            return 0;
        }
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
        info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        SetInformationJobObject(
            job,
            JobObjectExtendedLimitInformation,
            &info as *const _ as *const std::ffi::c_void,
            std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        );
        job as isize
    });
    if job != 0 {
        if let Some(process) = child.raw_handle() {
            unsafe {
                AssignProcessToJobObject(job as _, process as _);
            }
        }
    }
}

#[derive(Serialize, Clone)]
struct PropEvent<'a> {
    name: &'a str,
    data: &'a Value,
}

/// Lecture arrêtée par l'administrateur du serveur, avec son message.
#[derive(Serialize, Clone)]
struct Terminated<'a> {
    session: &'a str,
    text: String,
}

/// Cherche mpv : chemin des réglages, à côté de l'exécutable, puis dans le PATH.
/// Le chemin indiqué dans les Réglages désigne-t-il mpv ? D'après le nom du fichier : Maku lance ce programme à
/// chaque lecture, et ne doit pas pouvoir être amené à en lancer un autre.
pub fn is_mpv_name(path: &std::path::Path) -> bool {
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_ascii_lowercase();
    // « io.mpv.Mpv » : le lanceur de mpv installé en Flatpak.
    matches!(name.as_str(), "mpv" | "mpv.exe" | "mpv.com" | "io.mpv.mpv")
}

pub fn find_mpv(configured: Option<&str>) -> Result<PathBuf> {
    if let Some(p) = configured.filter(|p| !p.trim().is_empty()) {
        let path = PathBuf::from(p.trim());
        if !is_mpv_name(&path) {
            bail!(crate::i18n::tr_with("player.notMpv", &[("path", &path.display().to_string())]));
        }
        if path.is_file() {
            return Ok(path);
        }
        bail!(crate::i18n::tr_with("player.mpvNotAtPath", &[("path", &path.display().to_string())]));
    }
    let mut candidates = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf())) {
        candidates.push(dir.join("mpv").join(MPV_EXE));
        candidates.push(dir.join(MPV_EXE));
    }
    if let Some(path) = std::env::var_os("PATH") {
        candidates.extend(std::env::split_paths(&path).map(|d| d.join(MPV_EXE)));
    }
    if cfg!(target_os = "macos") {
        // Une application lancée depuis le Finder n'hérite pas du PATH de Homebrew.
        candidates.push(PathBuf::from("/opt/homebrew/bin/mpv"));
        candidates.push(PathBuf::from("/usr/local/bin/mpv"));
        candidates.push(PathBuf::from("/Applications/mpv.app/Contents/MacOS/mpv"));
    }
    if cfg!(target_os = "linux") {
        candidates.push(PathBuf::from("/usr/bin/mpv"));
        candidates.push(PathBuf::from("/usr/local/bin/mpv"));
        // mpv installé en Flatpak : on passe par son lanceur exporté.
        candidates.push(PathBuf::from("/var/lib/flatpak/exports/bin/io.mpv.Mpv"));
    }
    if cfg!(windows) {
        candidates.push(PathBuf::from(r"C:\Program Files\mpv\mpv.exe"));
        // Emplacement de l'installeur winget « shinchiro.mpv ».
        candidates.push(PathBuf::from(r"C:\Program Files\MPV Player\mpv.exe"));
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(PathBuf::from(local).join("Programs").join("mpv").join(MPV_EXE));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.is_file())
        .with_context(|| crate::i18n::tr("player.mpvNotFound"))
}

fn ipc_path() -> String {
    let id = uuid::Uuid::new_v4().simple().to_string();
    if cfg!(windows) {
        format!(r"\\.\pipe\plexr-mpv-{id}")
    } else {
        std::env::temp_dir().join(format!("plexr-mpv-{id}.sock")).display().to_string()
    }
}

#[cfg(windows)]
async fn connect_ipc(path: &str) -> Result<Box<dyn IpcStream>> {
    use tokio::net::windows::named_pipe::ClientOptions;
    for _ in 0..50 {
        if let Ok(client) = ClientOptions::new().open(path) {
            return Ok(Box::new(client));
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    bail!(crate::i18n::tr("player.ipcUnavailable"))
}

#[cfg(unix)]
async fn connect_ipc(path: &str) -> Result<Box<dyn IpcStream>> {
    for _ in 0..50 {
        if let Ok(stream) = tokio::net::UnixStream::connect(path).await {
            return Ok(Box::new(stream));
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    bail!(crate::i18n::tr("player.ipcUnavailable"))
}

#[cfg(windows)]
mod embed {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetClassNameW, SetWindowPos, HWND_BOTTOM, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
    };

    unsafe extern "system" fn find_mpv_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let mut name = [0u16; 32];
        let len = GetClassNameW(hwnd, name.as_mut_ptr(), name.len() as i32).max(0) as usize;
        if String::from_utf16_lossy(&name[..len]) == "mpv" {
            *(lparam as *mut isize) = hwnd as isize;
            return 0;
        }
        1
    }

    /// Place la fenêtre vidéo de mpv sous la webview. Renvoie `false` tant qu'elle n'existe pas.
    pub fn send_video_to_back(parent: isize) -> bool {
        let mut found: isize = 0;
        unsafe {
            EnumChildWindows(parent as HWND, Some(find_mpv_window), &mut found as *mut isize as LPARAM);
            if found == 0 {
                return false;
            }
            SetWindowPos(found as HWND, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        }
        true
    }
}

/// Élément de la file de lecture, pour remonter la progression à Plex.
pub struct Entry {
    pub rating_key: String,
    pub duration_ms: u64,
    /// Fichier lu par mpv (musique), pour remettre la file dans un autre ordre.
    pub url: String,
}

/// Ce que mpv doit lire.
pub enum Source {
    /// Une vidéo, intégrée dans la fenêtre `parent` (HWND) ; sans elle, mpv ouvre sa propre fenêtre. `under` : cette
    /// fenêtre est placée sous celle de Maku, qui garde les commandes (Linux, voir `overlay`).
    /// `screen` : le coin haut gauche de l'écran où ouvrir la fenêtre de mpv (celui de Maku), en pixels du bureau.
    Video { info: PlayInfo, parent: Option<isize>, under: bool, screen: Option<(i32, i32)> },
    /// Une file de titres audio, sans fenêtre, en commençant par l'indice `start`, à `offset_ms` de ce titre.
    Music { urls: Vec<String>, start: usize, offset_ms: u64 },
}

/// Fichier temporaire lisible par son seul propriétaire (Linux, macOS) : il contient des adresses avec leur jeton.
fn private_temp(name: &str, text: &str) -> Result<PathBuf> {
    use std::io::Write;
    let path = std::env::temp_dir().join(format!("plexr-{name}-{}", uuid::Uuid::new_v4().simple()));
    let mut options = std::fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&path)?.write_all(text.as_bytes())?;
    Ok(path)
}

/// Sous-titres externes, dans un fichier de réglages pour mpv (`--include`). La forme « %longueur%valeur » prend
/// l'adresse telle quelle, quels que soient ses caractères.
fn sub_files_conf(files: &[String]) -> String {
    files.iter().map(|f| format!("sub-files-append=%{}%{f}\n", f.len())).collect()
}

/// Volume et son coupé, tels que mpv les a annoncés en dernier. Chaque épisode (et chaque changement de qualité) ouvre
/// un nouveau mpv, qui repartait à son volume d'origine : il reçoit celui de la lecture d'avant.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Sound {
    /// `None` : rien n'a encore joué, mpv garde son volume.
    volume: Option<f64>,
    muted: bool,
}

impl Sound {
    const fn new() -> Self {
        Self { volume: None, muted: false }
    }

    /// Retient ce que mpv annonce.
    fn note(&mut self, name: &str, data: &Value) {
        match name {
            "volume" => self.volume = data.as_f64().or(self.volume),
            "mute" => self.muted = data.as_bool().unwrap_or(self.muted),
            _ => {}
        }
    }

    /// Réglages à donner au mpv suivant.
    fn args(&self) -> Vec<String> {
        let mut args: Vec<String> = self.volume.iter().map(|v| format!("--volume={v}")).collect();
        if self.muted {
            args.push("--mute=yes".into());
        }
        args
    }
}

/// Le son des vidéos, puis celui de la musique : une musique mise en sourdine ne baisse pas le film suivant. Gardés
/// jusqu'à la fermeture de Maku.
static SOUND: std::sync::Mutex<[Sound; 2]> = std::sync::Mutex::new([Sound::new(); 2]);

/// La commande mpv prête à être lancée, et ce qu'il faut pour suivre la lecture.
struct Prepared {
    cmd: Command,
    start: usize,
    offset_ms: u64,
    parent: Option<isize>,
    /// Fichiers temporaires à supprimer quand mpv s'arrête.
    temp: Vec<PathBuf>,
}

/// Prépare la commande mpv. Les adresses des fichiers portent le jeton du serveur : elles passent par des fichiers
/// temporaires privés, jamais par la ligne de commande, que les autres comptes de la machine peuvent lire.
fn prepare(mpv: &std::path::Path, pipe: &str, source: &Source, sound: Sound) -> Result<Prepared> {
    let mut cmd = Command::new(mpv);
    cmd.arg(format!("--input-ipc-server={pipe}"))
        .arg("--keep-open=no")
        .arg("--idle=no")
        // Pas de ligne d'état dans la console : les messages d'erreur restent affichés.
        .arg("--quiet")
        .args(sound.args())
        .kill_on_drop(true);
    let mut start = 0;
    let mut offset_ms = 0;
    let mut parent = None;
    let mut temp = Vec::new();
    let queue_failed = || crate::i18n::tr("player.queueWriteFailed");
    match source {
        Source::Video { info, parent: wid, under, screen } => {
            let playlist = private_temp("video.m3u", &format!("#EXTM3U\n{}\n", info.url)).with_context(queue_failed)?;
            cmd.arg(format!("--playlist={}", playlist.display()))
                .arg(format!("--title={}", info.title))
                .arg("--force-window=yes")
                .arg("--hwdec=auto-safe")
                .arg(format!("--sid={}", info.sid));
            if let Some(hwnd) = wid {
                cmd.arg(format!("--wid={hwnd}"));
            } else {
                cmd.arg("--fullscreen");
                // Sur l'écran de Maku : la fenêtre s'ouvre à son coin, et le bureau la met en plein écran là où elle
                // est. Sans cela, mpv choisit l'écran placé à l'origine du bureau. (Un bureau X11 n'a pas de position
                // négative ; mpv lirait d'ailleurs « -x » comme une distance au bord droit.)
                if let Some((x, y)) = screen.filter(|&(x, y)| x >= 0 && y >= 0) {
                    cmd.arg(format!("--geometry=+{x}+{y}"));
                }
            }
            // Vidéo incrustée, ou sous la fenêtre de Maku : l'interface de Maku fournit ses propres contrôles et
            // raccourcis. Fenêtre mpv séparée (Linux, macOS) : on garde ceux de mpv, Maku la pilote aussi.
            if wid.is_some() || *under {
                cmd.arg("--osc=no").arg("--input-default-bindings=no").arg("--osd-level=0").arg("--input-vo-keyboard=no").arg("--input-cursor=no");
            }
            if info.offset_ms > 0 {
                cmd.arg(format!("--start={}", info.offset_ms / 1000));
            }
            if let Some(aid) = info.aid {
                cmd.arg(format!("--aid={aid}"));
            }
            temp.push(playlist);
            if !info.sub_files.is_empty() {
                let conf = private_temp("subs.conf", &sub_files_conf(&info.sub_files)).with_context(queue_failed);
                match conf {
                    Ok(conf) => {
                        cmd.arg(format!("--include={}", conf.display()));
                        temp.push(conf);
                    }
                    Err(e) => {
                        remove_all(&temp);
                        return Err(e);
                    }
                }
            }
            offset_ms = info.offset_ms;
            parent = *wid;
        }
        Source::Music { urls, start: first, offset_ms: from } => {
            // Une longue file dépasserait la limite de la ligne de commande : on passe par une playlist.
            let path = private_temp("queue.m3u", &format!("#EXTM3U\n{}\n", urls.join("\n"))).with_context(queue_failed)?;
            cmd.arg(format!("--playlist={}", path.display()))
                .arg(format!("--playlist-start={first}"))
                .arg("--vid=no")
                .arg("--input-default-bindings=no")
                .arg("--force-window=no")
                .arg("--audio-display=no")
                // Sans blanc entre deux titres : le suivant est ouvert à l'avance et enchaîné sans coupure.
                .arg("--gapless-audio=weak")
                .arg("--prefetch-playlist=yes");
            // Seulement pour ce titre : `follow` l'efface dès qu'il joue, les suivants partent du début.
            if *from > 0 {
                cmd.arg(format!("--start={}", *from as f64 / 1000.0));
                offset_ms = *from;
            }
            start = *first;
            temp.push(path);
        }
    }
    Ok(Prepared { cmd, start, offset_ms, parent, temp })
}

fn remove_all(files: &[PathBuf]) {
    for path in files {
        let _ = std::fs::remove_file(path);
    }
}

/// mpv en cours de lecture : le programme lancé ou, sous Linux, sa bibliothèque qui dessine dans la fenêtre de Maku
/// (voir `libmpv`).
enum Running {
    Process(Child),
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    Window(crate::libmpv::Playback),
}

impl Running {
    async fn kill(&mut self) {
        match self {
            Running::Process(child) => {
                let _ = child.kill().await;
            }
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            Running::Window(playback) => playback.close().await,
        }
    }

    /// Attend la fin de mpv. La bibliothèque, elle, ne s'arrête pas seule : son canal fermé, la lecture est finie.
    async fn wait(&mut self) {
        match self {
            Running::Process(child) => {
                let _ = child.wait().await;
            }
            #[cfg(any(target_os = "linux", target_os = "macos"))]
            Running::Window(playback) => playback.close().await,
        }
    }
}

/// Lance mpv puis suit la lecture en tâche de fond. À la fin, l'événement
/// `player-stopped` porte `session_id`, pour ignorer une lecture déjà remplacée.
pub fn launch(
    app: AppHandle,
    reporter: Reporter,
    mpv: PathBuf,
    session_id: String,
    entries: Vec<Entry>,
    source: Source,
) -> Result<PlayerControl> {
    let pipe = ipc_path();
    let music = matches!(source, Source::Music { .. });
    let sound = SOUND.lock().unwrap()[usize::from(music)];
    let Prepared { mut cmd, start, offset_ms, parent, temp } = prepare(&mpv, &pipe, &source, sound)?;
    let own_window = matches!(source, Source::Video { parent: None, .. });
    let child = cmd.spawn().with_context(|| crate::i18n::tr_with("player.launchFailed", &[("path", &mpv.display().to_string())]));
    let child = match child {
        Ok(c) => c,
        Err(e) => {
            remove_all(&temp);
            return Err(e);
        }
    };

    #[cfg(windows)]
    tie_to_plexr(&child);
    let pid = child.id();
    let (commands, command_rx) = mpsc::unbounded_channel();
    let (stop, stop_rx) = oneshot::channel();
    let (finished_tx, done) = std::sync::mpsc::channel::<()>();
    tauri::async_runtime::spawn(async move {
        let mut session = Session { app: &app, reporter: &reporter, entries, parent, own_window, music, id: &session_id };
        if let Err(e) = session.follow(Running::Process(child), stop_rx, command_rx, &pipe, start, offset_ms).await {
            eprintln!("Suivi de lecture interrompu : {e:#}");
        }
        remove_all(&temp);
        drop(finished_tx);
        let _ = app.emit("player-stopped", &session_id);
    });
    Ok(PlayerControl { commands, _stop: stop, pid, done })
}

/// Linux, macOS : lit une vidéo dans la fenêtre de Maku, par libmpv (voir `libmpv`), puis suit la lecture comme
/// `launch`. Les réglages sont ceux préparés pour le programme mpv, et l'adresse du film reste dans son fichier privé.
#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn launch_in_window(app: AppHandle, reporter: Reporter, mpv: PathBuf, session_id: String, entries: Vec<Entry>, info: PlayInfo) -> Result<PlayerControl> {
    // « under » : sans les commandes ni les raccourcis de mpv, ceux de Maku sont par-dessus.
    launch_with_library(app, reporter, mpv, session_id, entries, Source::Video { info, parent: None, under: true, screen: None })
}

/// macOS : lit une file de musique par libmpv, sans le programme mpv (voir `libmpv`).
#[cfg(target_os = "macos")]
pub fn launch_music_with_library(app: AppHandle, reporter: Reporter, mpv: PathBuf, session_id: String, entries: Vec<Entry>, source: Source) -> Result<PlayerControl> {
    launch_with_library(app, reporter, mpv, session_id, entries, source)
}

/// macOS : le programme mpv, ou à défaut son nom seul quand la bibliothèque embarquée lit à sa place (voir
/// `libmpv`) : Maku fonctionne alors sans mpv installé. Le nom ne sert qu'à préparer les réglages.
#[cfg(target_os = "macos")]
pub fn find_mpv_or_library(custom: Option<&str>) -> Result<PathBuf> {
    program_or_library(find_mpv(custom), crate::libmpv::usable())
}

/// Sans programme mpv, la bibliothèque suffit si elle est utilisable ; sinon l'erreur d'origine est gardée.
#[cfg(any(target_os = "macos", test))]
fn program_or_library(program: Result<PathBuf>, library: bool) -> Result<PathBuf> {
    match program {
        Err(_) if library => Ok(PathBuf::from(MPV_EXE)),
        other => other,
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn launch_with_library(app: AppHandle, reporter: Reporter, mpv: PathBuf, session_id: String, entries: Vec<Entry>, source: Source) -> Result<PlayerControl> {
    let pipe = ipc_path();
    let music = matches!(source, Source::Music { .. });
    let sound = SOUND.lock().unwrap()[usize::from(music)];
    let Prepared { cmd, start, offset_ms, temp, .. } = prepare(&mpv, &pipe, &source, sound)?;
    let args: Vec<String> = cmd.as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
    let (commands, command_rx) = mpsc::unbounded_channel();
    let (stop, stop_rx) = oneshot::channel();
    let (finished_tx, done) = std::sync::mpsc::channel::<()>();
    tauri::async_runtime::spawn(async move {
        let _finished = finished_tx;
        match crate::libmpv::Playback::open(&app, &args).await {
            Ok(playback) => {
                let mut session = Session { app: &app, reporter: &reporter, entries, parent: None, own_window: false, music, id: &session_id };
                if let Err(e) = session.follow(Running::Window(playback), stop_rx, command_rx, &pipe, start, offset_ms).await {
                    eprintln!("Suivi de lecture interrompu : {e:#}");
                }
            }
            Err(e) => eprintln!("Lecture par libmpv impossible, le programme mpv reprendra : {e:#}"),
        }
        remove_all(&temp);
        let _ = app.emit("player-stopped", &session_id);
    });
    Ok(PlayerControl { commands, _stop: stop, pid: None, done })
}

/// Vidéo dans la fenêtre de mpv (Linux, macOS) : faut-il lui redemander le plein écran, maintenant que `name` vient
/// de changer ?
///
/// mpv est lancé avec « --fullscreen », mais sa fenêtre s'ouvre avant que le film soit chargé, et certains bureaux
/// (mpv 0.40 sous X11, constaté sur Fedora) la laissent alors en fenêtre, à côté de Maku. La demande est donc refaite
/// une fois, dès que mpv annonce la durée du film : il est chargé, la fenêtre a sa taille.
fn fullscreen_again(own_window: bool, done: bool, name: &str, data: &Value) -> bool {
    own_window && !done && name == "duration" && data.as_f64().is_some_and(|d| d > 0.0)
}

struct Session<'a> {
    app: &'a AppHandle,
    reporter: &'a Reporter,
    /// Titres de la file, dans l'ordre de mpv (la file peut changer pendant la lecture).
    entries: Vec<Entry>,
    parent: Option<isize>,
    /// Une vidéo dans la fenêtre de mpv, et non dans celle de Maku (voir `fullscreen_again`).
    own_window: bool,
    /// De la musique, et non une vidéo (voir `SOUND`).
    music: bool,
    /// Identifiant de la lecture, envoyé avec la progression (voir `PlexServer::timeline`).
    id: &'a str,
}

impl<'a> Session<'a> {
    /// Progression du titre `index`, à envoyer sans bloquer le suivi de mpv (voir `follow`).
    fn progress(&self, index: usize, state: &'static str, position: f64, duration: f64) -> Option<Report<'a>> {
        let entry = self.entries.get(index)?;
        self.reporter.progress(self.id, entry.rating_key.clone(), state, position, duration)
    }

    async fn follow(
        &mut self,
        mut child: Running,
        mut stop: oneshot::Receiver<()>,
        mut commands: mpsc::UnboundedReceiver<Control>,
        pipe: &str,
        start: usize,
        offset_ms: u64,
    ) -> Result<()> {
        let mut current = start.min(self.entries.len().saturating_sub(1));
        let mut position = offset_ms as f64 / 1000.0;
        let mut duration = self.duration_of(current);
        let mut over = false;

        match connect_ipc(pipe).await {
            Ok(stream) => {
                #[cfg(windows)]
                if let Some(parent) = self.parent {
                    tauri::async_runtime::spawn_blocking(move || {
                        for _ in 0..100 {
                            if embed::send_video_to_back(parent) {
                                break;
                            }
                            std::thread::sleep(Duration::from_millis(50));
                        }
                    });
                }
                #[cfg(not(windows))]
                let _ = self.parent;

                let (reader, mut writer) = tokio::io::split(stream);
                let mut observe = String::new();
                for (i, name) in OBSERVED.iter().enumerate() {
                    observe.push_str(&json!({ "command": ["observe_property", i + 1, name] }).to_string());
                    observe.push('\n');
                }
                writer.write_all(observe.as_bytes()).await?;

                let mut lines = BufReader::new(reader).lines();
                let mut paused = false;
                let mut last_time_event = Instant::now() - Duration::from_secs(1);
                let mut tick = tokio::time::interval(Duration::from_secs(10));
                tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                // La progression part à côté : un serveur lent ou injoignable ne doit geler ni la barre de lecture
                // ni les commandes (pause, déplacement), qui passent par cette même boucle. Un nouvel envoi
                // remplace celui qui n'a pas abouti.
                let mut reporting: Option<Report<'a>> = None;
                let mut fullscreen_asked = false;
                let mut resumed = self.music && offset_ms > 0;
                loop {
                    tokio::select! {
                        ended = async { reporting.as_mut().unwrap().await }, if reporting.is_some() => {
                            reporting = None;
                            // La page arrête la lecture et affiche le message.
                            if let Some(text) = ended {
                                let _ = self.app.emit("player-terminated", Terminated { session: self.id, text });
                            }
                        }
                        line = lines.next_line() => {
                            let Ok(Some(line)) = line else { break };
                            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
                            if msg["event"] != "property-change" {
                                continue;
                            }
                            let Some(name) = msg["name"].as_str() else { continue };
                            let data = &msg["data"];
                            if fullscreen_again(self.own_window, fullscreen_asked, name, data) {
                                fullscreen_asked = true;
                                let again = json!({ "command": ["set_property", "fullscreen", true] });
                                writer.write_all(format!("{again}\n").as_bytes()).await?;
                            }
                            match name {
                                "time-pos" => {
                                    if resumed && data.is_number() {
                                        resumed = false;
                                        let clear = json!({ "command": ["set_property", "start", "none"] });
                                        writer.write_all(format!("{clear}\n").as_bytes()).await?;
                                    }
                                    position = data.as_f64().unwrap_or(position);
                                    // La position change à chaque image : on limite à 4 mises à jour par seconde.
                                    if last_time_event.elapsed() < Duration::from_millis(250) {
                                        continue;
                                    }
                                    last_time_event = Instant::now();
                                }
                                "duration" => duration = data.as_f64().unwrap_or(duration),
                                "pause" => {
                                    paused = data.as_bool().unwrap_or(false);
                                    reporting = self.progress(current, if paused { "paused" } else { "playing" }, position, duration);
                                }
                                // Passage au titre suivant de la file : on clôt le précédent.
                                "playlist-pos" => {
                                    if let Some(next) = data.as_u64().map(|n| n as usize) {
                                        if next != current && next < self.entries.len() {
                                            // Borné lui aussi : le titre suivant joue déjà.
                                            let _ = tokio::time::timeout(REPORT_TIMEOUT, self.finish(current, position, duration, over)).await;
                                            over = false;
                                            current = next;
                                            position = 0.0;
                                            duration = self.duration_of(current);
                                        }
                                    }
                                }
                                "volume" | "mute" => SOUND.lock().unwrap()[usize::from(self.music)].note(name, data),
                                _ => {}
                            }
                            let _ = self.app.emit("player-prop", PropEvent { name, data });
                        }
                        Some(command) = commands.recv() => {
                            let lines = match command {
                                Control::Mpv(c) => vec![c],
                                Control::Finished => {
                                    over = true;
                                    continue;
                                }
                                Control::Insert { entries, urls, at } => {
                                    let at = at.min(self.entries.len());
                                    let lines = insert_commands(self.entries.len(), at, &urls);
                                    if at <= current && !self.entries.is_empty() {
                                        current += entries.len();
                                    }
                                    self.entries.splice(at..at, entries);
                                    lines
                                }
                                Control::Move { from, to } => {
                                    let len = self.entries.len();
                                    if from >= len || to >= len || from == to {
                                        continue;
                                    }
                                    let e = self.entries.remove(from);
                                    self.entries.insert(to, e);
                                    current = moved_index(current, from, to);
                                    vec![move_command(from, to)]
                                }
                                Control::Order(order) => {
                                    let Some(lines) = reorder_commands(&order, current, &self.entries) else {
                                        continue;
                                    };
                                    let mut old: Vec<Option<Entry>> = self.entries.drain(..).map(Some).collect();
                                    self.entries = order.iter().map(|&i| old[i].take().unwrap()).collect();
                                    lines
                                }
                            };
                            for line in lines {
                                writer.write_all(format!("{line}\n").as_bytes()).await?;
                            }
                        }
                        _ = tick.tick() => {
                            reporting = self.progress(current, if paused { "paused" } else { "playing" }, position, duration);
                        }
                        _ = &mut stop => {
                            child.kill().await;
                            break;
                        }
                    }
                }
            }
            Err(_) => {
                // Sans IPC on ne suit pas la progression, mais on attend la fin du lecteur.
                tokio::select! {
                    _ = child.wait() => {}
                    _ = &mut stop => { child.kill().await; }
                }
            }
        }
        child.wait().await;
        self.finish(current, position, duration, over || told_finished(&mut commands)).await;
        Ok(())
    }

    fn duration_of(&self, index: usize) -> f64 {
        self.entries.get(index).map_or(0.0, |e| e.duration_ms as f64 / 1000.0)
    }

    /// Fin d'un élément (voir `finished`).
    async fn finish(&self, index: usize, position: f64, duration: f64, over: bool) {
        let Some(entry) = self.entries.get(index) else { return };
        let to_ms = |s: f64| (s.max(0.0) * 1000.0) as u64;
        if let Err(e) = self.reporter.finished(&entry.rating_key, to_ms(position), to_ms(duration), self.id, over).await {
            eprintln!("Fin de lecture non envoyée : {}", crate::net::redact(&format!("{e:#}")));
        }
    }
}

/// « Fini » annoncé juste avant l'arrêt, et encore dans la file des ordres : l'arrêt a pu passer devant.
fn told_finished(commands: &mut mpsc::UnboundedReceiver<Control>) -> bool {
    let mut over = false;
    while let Ok(c) = commands.try_recv() {
        over |= matches!(c, Control::Finished);
    }
    over
}

/// Commande mpv qui déplace un titre de `from` à sa position finale `to` : mpv le place devant
/// l'élément visé, qui vers le bas est celui d'après.
fn move_command(from: usize, to: usize) -> Value {
    json!({ "command": ["playlist-move", from, if from < to { to + 1 } else { to }] })
}

/// Titres ajoutés à la file de mpv (longue de `len`) à la position `at` : chacun est ajouté à la fin,
/// puis remonté à sa place. Seul Rust envoie `loadfile`, jamais la page (voir `allowed_player_command`).
fn insert_commands(len: usize, at: usize, urls: &[String]) -> Vec<Value> {
    let mut out = Vec::new();
    for (i, url) in urls.iter().enumerate() {
        out.push(json!({ "command": ["loadfile", url, "append"] }));
        let (last, target) = (len + i, at + i);
        if target < last {
            out.push(json!({ "command": ["playlist-move", last, target] }));
        }
    }
    out
}

/// Commandes mpv qui mettent les titres à venir dans l'ordre `order` : ils sont retirés puis remis à la fin,
/// dans le nouvel ordre. Le titre en cours (`current`) et ceux d'avant ne bougent pas : mpv ne change jamais de
/// titre en cours de route (le déplacer titre par titre figeait une longue file et faisait sauter la barre).
/// `None` si l'ordre n'est pas une permutation de la file qui garde ces premiers titres à leur place.
fn reorder_commands(order: &[usize], current: usize, entries: &[Entry]) -> Option<Vec<Value>> {
    let len = entries.len();
    if order.len() != len || current >= len {
        return None;
    }
    let mut seen = vec![false; len];
    for (k, &i) in order.iter().enumerate() {
        if i >= len || std::mem::replace(&mut seen[i], true) || (k <= current && i != k) {
            return None;
        }
    }
    let head = current + 1;
    let mut lines = Vec::with_capacity(2 * (len - head));
    lines.extend((head..len).map(|_| json!({ "command": ["playlist-remove", head] })));
    lines.extend(order[head..].iter().map(|&i| json!({ "command": ["loadfile", entries[i].url, "append"] })));
    Some(lines)
}

/// Position du titre en cours après le déplacement d'un titre de `from` à `to`.
fn moved_index(current: usize, from: usize, to: usize) -> usize {
    if current == from {
        to
    } else if from < current && to >= current {
        current - 1
    } else if from > current && to <= current {
        current + 1
    } else {
        current
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sans_programme_mpv_la_bibliotheque_suffit() {
        let absent = || -> Result<PathBuf> { Err(anyhow::anyhow!("mpv introuvable")) };
        // macOS, bibliothèque embarquée utilisable : la lecture se prépare sans mpv installé.
        assert_eq!(program_or_library(absent(), true).unwrap(), PathBuf::from(MPV_EXE));
        // Sans elle, l'erreur d'origine reste : c'est elle qui explique comment installer mpv.
        assert_eq!(program_or_library(absent(), false).unwrap_err().to_string(), "mpv introuvable");
        // Un mpv trouvé (ou choisi dans les Réglages) est gardé tel quel, avec ou sans bibliothèque.
        for library in [true, false] {
            assert_eq!(program_or_library(Ok(PathBuf::from("/opt/mpv")), library).unwrap(), PathBuf::from("/opt/mpv"));
        }
    }

    /// Faux Jellyfin : note chaque demande (méthode, chemin, corps) et refuse les `refus` premières de chaque chemin cité.
    async fn faux_jellyfin(refus: &'static [(&'static str, usize)]) -> (crate::jellyfin::JellyfinServer, std::sync::Arc<std::sync::Mutex<Vec<(String, Value)>>>) {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let log: std::sync::Arc<std::sync::Mutex<Vec<(String, Value)>>> = Default::default();
        let seen = log.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let seen = seen.clone();
                tokio::spawn(async move {
                    use tokio::io::AsyncReadExt;
                    let mut data = Vec::new();
                    let mut buf = [0u8; 4096];
                    loop {
                        let n = s.read(&mut buf).await.unwrap_or(0);
                        data.extend_from_slice(&buf[..n]);
                        let text = String::from_utf8_lossy(&data).to_string();
                        let length = text.lines().find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
                        if n == 0 || text.find("\r\n\r\n").is_some_and(|end| data.len() >= end + 4 + length) {
                            break;
                        }
                    }
                    let text = String::from_utf8_lossy(&data).to_string();
                    let path = text.split_whitespace().nth(1).unwrap_or_default().to_owned();
                    let body = text.split_once("\r\n\r\n").and_then(|(_, b)| serde_json::from_str(b).ok()).unwrap_or(Value::Null);
                    let status = {
                        let mut seen = seen.lock().unwrap();
                        let before = seen.iter().filter(|r| r.0 == path).count();
                        seen.push((path.clone(), body));
                        if refus.iter().any(|(p, n)| *p == path && before < *n) { "503 Service Unavailable" } else { "204 No Content" }
                    };
                    let _ = s.write_all(format!("HTTP/1.1 {status}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await;
                });
            }
        });
        let server = crate::jellyfin::JellyfinServer {
            http: reqwest::Client::new(),
            base,
            token: "jeton".into(),
            user_id: "u1".into(),
            client_id: "appareil".into(),
            tracks: Default::default(),
        };
        (server, log)
    }

    const DEBUT: &str = "/Sessions/Playing";
    const PROGRES: &str = "/Sessions/Playing/Progress";
    const ARRET: &str = "/Sessions/Playing/Stopped";
    const VU: &str = "/Users/u1/PlayedItems/e1";

    fn chemins(log: &std::sync::Mutex<Vec<(String, Value)>>) -> Vec<String> {
        log.lock().unwrap().iter().map(|r| r.0.clone()).collect()
    }

    #[tokio::test]
    async fn video_telechargee_progression_gardee_sur_l_appareil() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        let store = std::sync::Arc::new(crate::offline::Offline::new(dir.clone()));
        let request: crate::offline::Request = serde_json::from_value(json!({
            "ratingKey": "12", "kind": "movie", "title": "Le Phare", "subtitle": null, "showTitle": null, "groupKey": null,
            "groupTitle": null, "index": null, "parentIndex": null, "quality": "original", "poster": null, "durationMs": 100_000, "url": null
        }))
        .unwrap();
        let id = store.add("plex_a", request).id;
        let state = |s: &crate::offline::Offline| s.list().into_iter().find(|d| d.id == id).map(|d| (d.position_ms, d.watched, d.pending)).unwrap();
        let reporter = Reporter::Offline { store: store.clone(), id: id.clone() };
        // Pendant la lecture : la position, rien à envoyer au serveur maintenant.
        assert!(reporter.progress("s", "12".into(), "playing", 30.0, 100.0).is_none());
        assert_eq!(state(&store), (30_000, false, true));
        // Arrêt avant 90 % : pas vu ; au-delà, ou générique commencé : vu.
        reporter.finished("12", 50_000, 100_000, "s", false).await.unwrap();
        assert_eq!(state(&store), (50_000, false, true));
        reporter.finished("12", 60_000, 100_000, "s", true).await.unwrap();
        assert!(state(&store).1);
        // Musique téléchargée : rien n'est noté.
        assert!(Reporter::Silent.progress("s", "12".into(), "playing", 1.0, 2.0).is_none());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn la_conversion_attend_la_fin_de_la_lecture_remplacee() {
        let (commands, _rx) = mpsc::unbounded_channel();
        let (stop, stopped) = oneshot::channel::<()>();
        let (tx, done) = std::sync::mpsc::channel::<()>();
        let told = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let server = told.clone();
        tokio::spawn(async move {
            let _ = stopped.await;
            tokio::time::sleep(Duration::from_millis(150)).await;
            server.store(true, std::sync::atomic::Ordering::SeqCst);
            drop(tx);
        });
        PlayerControl { commands, _stop: stop, pid: None, done }.retire().await;
        assert!(told.load(std::sync::atomic::Ordering::SeqCst), "le serveur a appris la fin d'abord");
    }

    #[tokio::test]
    async fn video_telechargee_vue_au_dela_de_90_pour_cent() {
        let dir = std::env::temp_dir().join(format!("maku-offline-{}", uuid::Uuid::new_v4().simple()));
        let store = std::sync::Arc::new(crate::offline::Offline::new(dir.clone()));
        let request: crate::offline::Request = serde_json::from_value(json!({
            "ratingKey": "12", "kind": "movie", "title": "Le Phare", "subtitle": null, "showTitle": null, "groupKey": null,
            "groupTitle": null, "index": null, "parentIndex": null, "quality": "original", "poster": null, "durationMs": 100_000, "url": null
        }))
        .unwrap();
        let id = store.add("plex_a", request).id;
        Reporter::Offline { store: store.clone(), id: id.clone() }.finished("12", 92_000, 100_000, "s", false).await.unwrap();
        assert!(store.list().iter().any(|d| d.id == id && d.watched && d.position_ms == 92_000));
        let _ = std::fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn jellyfin_debut_annonce_une_fois_par_lecture() {
        let (s, log) = faux_jellyfin(&[]).await;
        s.timeline("e1", "playing", 60_000, 100_000, "a").await.unwrap();
        s.timeline("e1", "paused", 70_000, 100_000, "a").await.unwrap();
        s.timeline("e1", "stopped", 80_000, 100_000, "a").await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, PROGRES, PROGRES, ARRET]);
        let seen = log.lock().unwrap().clone();
        assert_eq!((&seen[0].1["ItemId"], &seen[0].1["PlaySessionId"]), (&json!("e1"), &json!("a")));
        assert_eq!((&seen[2].1["IsPaused"], &seen[3].1["PositionTicks"]), (&json!(true), &json!(800_000_000u64)));
        // Relu plus tard, ou l'épisode suivant de la même lecture : un nouveau début.
        log.lock().unwrap().clear();
        s.timeline("e1", "playing", 1_000, 100_000, "a").await.unwrap();
        s.timeline("e2", "playing", 1_000, 100_000, "a").await.unwrap();
        // Vu hors ligne : seul l'arrêt est envoyé, plus tard ; il est daté lui aussi.
        s.timeline("e3", "stopped", 1_000, 100_000, "b").await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, PROGRES, DEBUT, PROGRES, DEBUT, ARRET]);
    }

    #[tokio::test]
    async fn jellyfin_debut_refuse_la_progression_part_quand_meme() {
        let (s, log) = faux_jellyfin(&[(DEBUT, 1)]).await;
        s.timeline("e1", "playing", 1_000, 100_000, "c").await.unwrap();
        s.timeline("e1", "playing", 2_000, 100_000, "c").await.unwrap();
        s.timeline("e1", "playing", 3_000, 100_000, "c").await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, PROGRES, DEBUT, PROGRES, PROGRES]);
    }

    #[tokio::test]
    async fn fin_de_lecture_renvoyee_une_fois_et_vu_dans_tous_les_cas() {
        // L'arrêt ne passe pas du premier coup : il est renvoyé, puis l'épisode est marqué vu.
        let (s, log) = faux_jellyfin(&[(ARRET, 1)]).await;
        finished(&MediaServer::Jellyfin(s), "e1", 95_000, 100_000, "d", false).await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, ARRET, ARRET, VU]);
        // Il ne passe pas du tout : l'épisode est marqué vu quand même, et l'erreur est rendue.
        let (s, log) = faux_jellyfin(&[(ARRET, 9)]).await;
        assert!(finished(&MediaServer::Jellyfin(s), "e1", 95_000, 100_000, "e", false).await.is_err());
        assert_eq!(chemins(&log), [DEBUT, ARRET, ARRET, VU]);
        // À moitié regardé : seulement l'arrêt.
        let (s, log) = faux_jellyfin(&[]).await;
        finished(&MediaServer::Jellyfin(s), "e1", 50_000, 100_000, "f", false).await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, ARRET]);
        // Fini pour qui le regarde (générique passé à 85 %) : vu, après l'arrêt qui pose la position.
        let (s, log) = faux_jellyfin(&[]).await;
        finished(&MediaServer::Jellyfin(s), "e1", 85_000, 100_000, "g", true).await.unwrap();
        assert_eq!(chemins(&log), [DEBUT, ARRET, VU]);
    }

    #[test]
    fn fini_annonce_juste_avant_l_arret() {
        let (tx, mut rx) = mpsc::unbounded_channel();
        assert!(!told_finished(&mut rx));
        tx.send(Control::Mpv(json!({}))).unwrap();
        tx.send(Control::Finished).unwrap();
        drop(tx);
        assert!(told_finished(&mut rx));
    }

    #[test]
    fn fermeture_attend_la_derniere_progression_mais_pas_trop() {
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(80));
            drop(tx);
        });
        assert!(wait_done(&rx, Duration::from_secs(3)), "le suivi a fini : on ferme");
        let (_tx, rx) = std::sync::mpsc::channel::<()>();
        assert!(!wait_done(&rx, Duration::from_millis(50)), "serveur muet : on ferme quand même");
    }

    #[test]
    fn plein_ecran_redemande_une_fois_le_film_charge() {
        let (duration, nothing) = (json!(5400.5), Value::Null);
        // Fenêtre de mpv à part : dès que la durée du film est connue, et une seule fois.
        assert!(fullscreen_again(true, false, "duration", &duration));
        assert!(!fullscreen_again(true, true, "duration", &duration));
        // Pas avant que le film soit chargé (durée encore inconnue), ni sur une autre annonce.
        assert!(!fullscreen_again(true, false, "duration", &nothing));
        assert!(!fullscreen_again(true, false, "duration", &json!(0.0)));
        assert!(!fullscreen_again(true, false, "time-pos", &duration));
        // Vidéo incrustée dans la fenêtre de Maku (Windows), ou musique : jamais.
        assert!(!fullscreen_again(false, false, "duration", &duration));
    }

    #[test]
    fn seul_mpv_est_accepte_comme_lecteur() {
        for ok in ["mpv", "/usr/bin/mpv", "/var/lib/flatpak/exports/bin/io.mpv.Mpv", "/Applications/mpv.app/Contents/MacOS/mpv"] {
            assert!(is_mpv_name(std::path::Path::new(ok)), "{ok}");
        }
        assert!(is_mpv_name(&PathBuf::from("dossier").join("MPV.EXE")));
        assert!(is_mpv_name(&PathBuf::from("dossier").join("mpv.com")));
        for refused in ["", "/bin/sh", "cmd.exe", "powershell.exe", "/tmp/mpv.sh", "mpv.exe.bat", "/usr/bin/mpv/../sh", "notmpv"] {
            assert!(!is_mpv_name(std::path::Path::new(refused)), "{refused}");
        }
        // Un chemin enregistré qui ne désigne pas mpv n'est jamais lancé.
        assert!(find_mpv(Some(std::env::current_exe().unwrap().to_str().unwrap())).is_err());
    }

    /// Arguments de la commande, et contenu des fichiers temporaires (supprimés ensuite).
    fn prepared(source: &Source) -> (Vec<String>, Vec<String>) {
        prepared_with(source, Sound::new())
    }

    fn prepared_with(source: &Source, sound: Sound) -> (Vec<String>, Vec<String>) {
        let p = prepare(std::path::Path::new("mpv"), "pipe", source, sound).unwrap();
        let args = p.cmd.as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        let files = p.temp.iter().map(|f| std::fs::read_to_string(f).unwrap()).collect();
        #[cfg(unix)]
        for f in &p.temp {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(f).unwrap().permissions().mode() & 0o777, 0o600, "{}", f.display());
        }
        remove_all(&p.temp);
        (args, files)
    }

    #[test]
    fn l_episode_suivant_garde_le_volume() {
        let sound_args = |sound| {
            let (args, _) = prepared_with(&Source::Music { urls: vec!["http://10.0.0.2/a".into()], start: 0, offset_ms: 0 }, sound);
            args.into_iter().filter(|a| a.starts_with("--volume") || a.starts_with("--mute")).collect::<Vec<_>>()
        };
        // Première lecture : mpv garde son propre volume.
        let mut sound = Sound::new();
        assert!(sound_args(sound).is_empty());
        // Réglé pendant l'épisode : le suivant s'ouvre au même volume.
        sound.note("volume", &json!(100.0));
        sound.note("volume", &json!(35.0));
        sound.note("mute", &json!(false));
        assert_eq!(sound_args(sound), ["--volume=35"]);
        // mpv se ferme sans valeur, ou annonce autre chose : rien n'est perdu.
        sound.note("volume", &Value::Null);
        sound.note("time-pos", &json!(12.0));
        assert_eq!(sound_args(sound), ["--volume=35"]);
        // Son coupé : il le reste, et revient au même volume une fois rétabli.
        sound.note("mute", &json!(true));
        assert_eq!(sound_args(sound), ["--volume=35", "--mute=yes"]);
        sound.note("mute", &Value::Null);
        assert!(sound.muted);
        sound.note("mute", &json!(false));
        assert_eq!(sound_args(sound), ["--volume=35"]);
    }

    #[test]
    fn aucun_jeton_sur_la_ligne_de_commande_de_mpv() {
        let info = PlayInfo {
            url: "http://10.0.0.2:32400/library/parts/1/file.mkv?X-Plex-Token=SECRET".into(),
            title: "Un film".into(),
            subtitle: None,
            offset_ms: 90_000,
            duration_ms: 3_600_000,
            aid: Some(2),
            sid: "no".into(),
            sub_files: vec!["http://10.0.0.2:32400/library/streams/7?X-Plex-Token=SECRET".into(), "http://10.0.0.2:32400/library/streams/8?X-Plex-Token=SECRET&a=b c".into()],
            sub_tracks: Vec::new(),
        };
        let (args, files) = prepared(&Source::Video { info: info.clone(), parent: None, under: false, screen: None });
        assert!(!args.iter().any(|a| a.starts_with("--geometry")), "{args:?}");
        // Plusieurs écrans : la fenêtre de mpv s'ouvre au coin de celui de Maku. Jamais avec une position négative,
        // ni quand la vidéo est incrustée (elle suit alors la fenêtre de Maku).
        let geometry = |parent, screen| {
            let (args, files) = prepared(&Source::Video { info: info.clone(), parent, under: false, screen });
            for f in files {
                let _ = std::fs::remove_file(f);
            }
            args.into_iter().find(|a| a.starts_with("--geometry"))
        };
        assert_eq!(geometry(None, Some((1200, 0))).as_deref(), Some("--geometry=+1200+0"));
        assert_eq!(geometry(None, Some((0, 1080))).as_deref(), Some("--geometry=+0+1080"));
        assert_eq!(geometry(None, Some((-1920, 0))), None);
        assert_eq!(geometry(Some(42), Some((1200, 0))), None);
        // Sous la fenêtre de Maku (Linux) : plein écran, sans les commandes ni les raccourcis de mpv, et sans « --wid ».
        let (under, under_files) = prepared(&Source::Video { info: info.clone(), parent: None, under: true, screen: Some((1200, 0)) });
        assert!(under.contains(&"--geometry=+1200+0".to_string()), "{under:?}");
        for f in under_files {
            let _ = std::fs::remove_file(f);
        }
        assert!(under.contains(&"--fullscreen".to_string()) && under.contains(&"--osc=no".to_string()) && under.contains(&"--input-default-bindings=no".to_string()), "{under:?}");
        assert!(!under.iter().any(|a| a.starts_with("--wid")), "{under:?}");
        // Incrustée (Windows) : dans la fenêtre donnée, sans demander le plein écran à mpv.
        let (embedded, embedded_files) = prepared(&Source::Video { info, parent: Some(42), under: false, screen: None });
        for f in embedded_files {
            let _ = std::fs::remove_file(f);
        }
        assert!(embedded.contains(&"--wid=42".to_string()) && embedded.contains(&"--osc=no".to_string()) && !embedded.contains(&"--fullscreen".to_string()), "{embedded:?}");
        // Fenêtre mpv séparée : ses commandes sont gardées.
        assert!(args.contains(&"--fullscreen".to_string()) && !args.contains(&"--osc=no".to_string()), "{args:?}");
        assert!(args.iter().all(|a| !a.contains("SECRET") && !a.contains("10.0.0.2")), "{args:?}");
        assert!(args.iter().any(|a| a.starts_with("--playlist=")) && args.iter().any(|a| a.starts_with("--include=")), "{args:?}");
        assert!(args.contains(&"--start=90".to_string()) && args.contains(&"--aid=2".to_string()) && args.contains(&"--sid=no".to_string()), "{args:?}");
        // Le fichier et ses sous-titres sont dans les fichiers privés, la longueur de chaque adresse devant elle.
        assert_eq!(files[0], "#EXTM3U\nhttp://10.0.0.2:32400/library/parts/1/file.mkv?X-Plex-Token=SECRET\n");
        assert_eq!(
            files[1],
            "sub-files-append=%59%http://10.0.0.2:32400/library/streams/7?X-Plex-Token=SECRET\nsub-files-append=%65%http://10.0.0.2:32400/library/streams/8?X-Plex-Token=SECRET&a=b c\n"
        );

        let urls = vec!["http://10.0.0.2:32400/a.flac?X-Plex-Token=SECRET".to_string(), "http://10.0.0.2:32400/b.flac?X-Plex-Token=SECRET".to_string()];
        let (args, files) = prepared(&Source::Music { urls: urls.clone(), start: 1, offset_ms: 0 });
        assert!(args.iter().all(|a| !a.contains("SECRET")), "{args:?}");
        assert!(args.contains(&"--playlist-start=1".to_string()), "{args:?}");
        assert!(!args.iter().any(|a| a.starts_with("--start")), "{args:?}");
        // Reprise d'un autre appareil : à la même seconde.
        let (resumed, _) = prepared(&Source::Music { urls, start: 1, offset_ms: 83_250 });
        assert!(resumed.contains(&"--start=83.25".to_string()), "{resumed:?}");
        assert_eq!(files[0].lines().count(), 3);
    }

    /// Linux, film dans la fenêtre de Maku : libmpv reçoit les réglages préparés pour le programme, sans ce qui
    /// touche à la fenêtre de mpv, et l'adresse du film reste dans le fichier privé.
    #[cfg(target_os = "linux")]
    #[test]
    fn film_dans_la_fenetre_memes_reglages_sans_jeton() {
        let info = PlayInfo {
            url: "http://10.0.0.2:32400/library/parts/1/file.mkv?X-Plex-Token=SECRET".into(),
            title: "Un film".into(),
            subtitle: None,
            offset_ms: 90_000,
            duration_ms: 3_600_000,
            aid: Some(2),
            sid: "no".into(),
            sub_files: vec!["http://10.0.0.2:32400/library/streams/7?X-Plex-Token=SECRET".into()],
            sub_tracks: Vec::new(),
        };
        let (args, files) = prepared(&Source::Video { info, parent: None, under: true, screen: None });
        let plan = crate::libmpv::plan(&args).unwrap();
        let get = |name: &str| plan.options.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str());
        assert!(plan.options.iter().all(|(n, v)| !n.contains("SECRET") && !v.contains("SECRET") && !v.contains("10.0.0.2")), "{plan:?}");
        assert!(files[0].contains("SECRET") && plan.playlist.is_some());
        // Dessiné dans Maku, piloté par le canal JSON, avec les commandes de Maku et non celles de mpv.
        assert_eq!((get("vo"), get("input-ipc-server"), get("osc"), get("input-default-bindings")), (Some("libmpv"), Some("pipe"), Some("no"), Some("no")));
        // Reprise, pistes et sous-titres externes comme pour le programme.
        assert_eq!((get("start"), get("aid"), get("sid"), get("hwdec")), (Some("90"), Some("2"), Some("no"), Some("auto-safe")));
        assert!(get("include").is_some());
        assert_eq!((get("fullscreen"), get("geometry"), get("force-window")), (None, None, None));
    }

    /// Serveur qui accepte la connexion et ne répond jamais.
    async fn silent_server() -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((conn, _)) = listener.accept().await {
                held.push(conn);
            }
        });
        base
    }

    #[tokio::test]
    async fn arret_de_l_administrateur_rendu_avec_son_message() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            // D'abord une réponse ordinaire, puis l'arrêt.
            for extra in ["", r#","terminationCode":2006,"terminationText":"En pause depuis trop longtemps.""#] {
                let (mut s, _) = listener.accept().await.unwrap();
                let _ = s.read(&mut [0u8; 4096]).await;
                let body = format!(r#"{{"MediaContainer":{{"size":0{extra}}}}}"#);
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len());
                let _ = s.write_all((head + &body).as_bytes()).await;
            }
        });
        let server = MediaServer::Plex(crate::plex::PlexServer { http: reqwest::Client::new(), base, token: "t".into(), client_id: "c".into(), tracks: Default::default() });
        let send = || progress(&server, "session", "42".into(), "playing", 12.0, 3600.0);
        assert_eq!(send().await, None);
        assert_eq!(send().await.as_deref(), Some("En pause depuis trop longtemps."));
    }

    #[tokio::test(start_paused = true)]
    async fn progression_abandonnee_si_le_serveur_ne_repond_pas() {
        // Même client que l'application : sans la limite propre à la progression, l'envoi attendrait 30 s.
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().unwrap();
        let server = MediaServer::Plex(crate::plex::PlexServer { http, base: silent_server().await, token: "t".into(), client_id: "c".into(), tracks: Default::default() });
        let started = tokio::time::Instant::now();
        progress(&server, "session", "42".into(), "playing", 12.0, 3600.0).await;
        assert!(started.elapsed() <= REPORT_TIMEOUT, "{:?}", started.elapsed());
    }

    /// Simule la file de mpv pour vérifier les commandes envoyées.
    fn apply(list: &mut Vec<String>, commands: &[Value]) {
        for c in commands {
            let c = &c["command"];
            match c[0].as_str().unwrap() {
                "loadfile" => list.push(c[1].as_str().unwrap().to_owned()),
                "playlist-remove" => {
                    list.remove(c[1].as_u64().unwrap() as usize);
                }
                "playlist-move" => {
                    let (a, b) = (c[1].as_u64().unwrap() as usize, c[2].as_u64().unwrap() as usize);
                    let e = list.remove(a);
                    list.insert(if a < b { b - 1 } else { b }, e);
                }
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn deplacer_dans_la_file() {
        for (from, to) in [(0, 3), (3, 0), (1, 2), (2, 1), (0, 4), (4, 0)] {
            let mut list: Vec<String> = (0..5).map(|i| i.to_string()).collect();
            let mut expected = list.clone();
            let e = expected.remove(from);
            expected.insert(to, e);
            apply(&mut list, &[move_command(from, to)]);
            assert_eq!(list, expected, "{from} → {to}");
        }
        assert_eq!(moved_index(2, 2, 0), 0);
        assert_eq!(moved_index(2, 0, 4), 1);
        assert_eq!(moved_index(2, 4, 0), 3);
        assert_eq!(moved_index(2, 3, 4), 2);
    }

    #[test]
    fn inserer_dans_la_file() {
        let mut list: Vec<String> = ["a", "b", "c"].map(String::from).to_vec();
        let urls = ["x", "y"].map(String::from);
        apply(&mut list, &insert_commands(3, 1, &urls));
        assert_eq!(list, ["a", "x", "y", "b", "c"]);
        let mut list: Vec<String> = ["a", "b"].map(String::from).to_vec();
        apply(&mut list, &insert_commands(2, 2, &urls));
        assert_eq!(list, ["a", "b", "x", "y"]);
    }

    #[test]
    fn remettre_la_suite_dans_un_ordre() {
        let entries: Vec<Entry> = (0..6).map(|i| Entry { rating_key: i.to_string(), duration_ms: 0, url: i.to_string() }).collect();
        let order = [0, 1, 4, 2, 5, 3];
        let mut list: Vec<String> = (0..6).map(|i| i.to_string()).collect();
        apply(&mut list, &reorder_commands(&order, 1, &entries).unwrap());
        assert_eq!(list, order.map(|i| i.to_string()));
        // Le titre en cours (ou un d'avant) déplacé, ou pas une permutation de la file : rien.
        assert!(reorder_commands(&[1, 0, 2, 3, 4, 5], 1, &entries).is_none());
        assert!(reorder_commands(&[0, 1, 2, 2, 4, 5], 1, &entries).is_none());
        assert!(reorder_commands(&[0, 1], 0, &entries).is_none());
    }
}
