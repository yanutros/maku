//! Lecture : vidéo (mpv ou lecteur natif d'Android), musique et sa file, progression envoyée au serveur, touches multimédia.

use crate::*;

#[derive(Serialize)]
pub(crate) struct NowPlaying {
    session: String,
    title: String,
    subtitle: Option<String>,
    /// Vidéo vue dans la fenêtre de Maku, avec ses commandes : incrustée (Windows, ou Linux et macOS par libmpv), ou dans la
    /// fenêtre de mpv placée dessous (`under`) ; sinon, fenêtre mpv séparée, que Maku pilote à distance.
    embedded: bool,
    /// Linux : mpv est en plein écran sous la fenêtre de Maku, qui doit passer par-dessus (voir `overlay`).
    under: bool,
}

#[derive(Serialize)]
pub(crate) struct MusicQueue {
    session: String,
    tracks: Vec<QueueTrack>,
    index: usize,
}

/// Arrête la lecture précédente (une seule à la fois, vidéo ou musique), et annule celle qui se prépare.
pub(crate) fn stop_player(state: &AppState) {
    let mut slot = state.player.lock().unwrap();
    state.play_turn.cancel();
    drop(slot.take());
}

/// Tour de lecture : lancer une vidéo ou une musique demande d'abord le fichier au serveur, ce qui prend du temps.
/// Si, pendant cette attente, l'utilisateur arrête la lecture ou en lance une autre, la première ne doit plus
/// démarrer : mpv jouerait sans interface pour l'arrêter, ou à la place de ce qui vient d'être choisi.
#[derive(Default)]
pub(crate) struct PlayTurn(std::sync::atomic::AtomicU64);

impl PlayTurn {
    /// Une lecture se prépare : elle remplace celles qui se préparaient.
    pub(crate) fn begin(&self) -> u64 {
        self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1
    }

    /// Arrêt demandé : plus aucune lecture en préparation ne doit démarrer.
    pub(crate) fn cancel(&self) {
        self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }

    /// La lecture préparée au tour `turn` est-elle toujours celle attendue ?
    pub(crate) fn is_current(&self, turn: u64) -> bool {
        self.0.load(std::sync::atomic::Ordering::SeqCst) == turn
    }
}

/// Message d'une lecture abandonnée parce qu'une autre l'a remplacée, ou qu'elle a été arrêtée entre-temps.
pub(crate) const SUPERSEDED: &str = "PLAYBACK_SUPERSEDED";

/// Remplace la lecture en cours par celle que `launch` démarre, si elle est toujours celle attendue.
pub(crate) fn start_player(state: &AppState, turn: u64, launch: impl FnOnce() -> anyhow::Result<PlayerControl>) -> anyhow::Result<()> {
    let mut slot = state.player.lock().unwrap();
    if !state.play_turn.is_current(turn) {
        return Err(anyhow!(SUPERSEDED));
    }
    drop(slot.take());
    *slot = Some(launch()?);
    Ok(())
}

#[tauri::command]
pub async fn play(
    app: AppHandle,
    state: State<'_, AppState>,
    rating_key: String,
    audio_stream: Option<u64>,
    subtitle_stream: Option<u64>,
    from_start: Option<bool>,
    max_kbps: Option<u32>,
    start_ms: Option<u64>,
    media_index: Option<usize>,
) -> CmdResult<NowPlaying> {
    let server = state.server()?;
    let turn = state.play_turn.begin();
    let session = uuid::Uuid::new_v4().simple().to_string();
    let mut info = match max_kbps {
        // Qualité réduite : mpv lit le flux converti par le serveur, pistes choisies et sous-titres incrustés.
        Some(kbps) => {
            let s = server.web_stream(&rating_key, media_index, audio_stream, subtitle_stream, Some(kbps), &session, false).await?;
            plex::PlayInfo {
                url: s.url,
                title: s.title,
                subtitle: s.subtitle,
                offset_ms: s.offset_ms,
                duration_ms: s.duration_ms,
                aid: None,
                sid: "auto".into(),
                sub_files: Vec::new(),
                sub_tracks: Vec::new(),
            }
        }
        None => server.play_info(&rating_key, media_index, audio_stream, subtitle_stream).await?,
    };
    if from_start == Some(true) {
        info.offset_ms = 0;
    }
    if let Some(ms) = start_ms {
        info.offset_ms = ms;
    }
    #[cfg(target_os = "macos")]
    let mpv = player::find_mpv_or_library(state.cfg().mpv_path.as_deref())?;
    #[cfg(not(target_os = "macos"))]
    let mpv = player::find_mpv(state.cfg().mpv_path.as_deref())?;
    if max_kbps.is_some() {
        // Seulement si elle est encore attendue : sinon, la lecture en place est celle qui l'a remplacée.
        let old = {
            let mut slot = state.player.lock().unwrap();
            if state.play_turn.is_current(turn) { slot.take() } else { None }
        };
        if let Some(old) = old {
            old.retire().await;
        }
    }
    if !state.play_turn.is_current(turn) {
        // Arrêtée ou remplacée pendant l'attente du serveur : la conversion demandée pour elle est libérée.
        if max_kbps.is_some() {
            let _ = server.stop_transcode(&session).await;
        }
        return Err(anyhow!(SUPERSEDED).into());
    }

    Ok(start_video(app, &state, turn, player::Reporter::Server(server), mpv, session, rating_key, info)?)
}

/// Lance mpv sur une vidéo, dans la fenêtre de Maku quand c'est possible (voir `play`), la progression allant à
/// `reporter` : au serveur, ou dans les téléchargements pour une vidéo lue hors ligne.
#[allow(clippy::too_many_arguments)]
pub(crate) fn start_video(
    app: AppHandle,
    state: &AppState,
    turn: u64,
    reporter: player::Reporter,
    mpv: std::path::PathBuf,
    session: String,
    rating_key: String,
    info: plex::PlayInfo,
) -> anyhow::Result<NowPlaying> {
    #[cfg(windows)]
    let parent = Some(
        app.get_webview_window("main")
            .ok_or_else(|| anyhow!(crate::i18n::tr("app.mainWindowNotFound")))?
            .hwnd()?
            .0 as isize,
    );
    #[cfg(not(windows))]
    let parent = None;
    let under = parent.is_none() && state.overlay;
    // Linux, macOS : le film est dessiné dans la fenêtre de Maku par libmpv, quand elle est là (voir `libmpv`). Le réglage
    // expérimental (`under`, mpv en plein écran sous la fenêtre) ne sert plus que si elle manque.
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    let (in_window, under) = crate::libmpv::modes(crate::libmpv::usable(), under);
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    let in_window = false;
    // Linux, plusieurs écrans : mpv ouvre sa fenêtre sur celui qui est à l'origine du bureau, pas forcément celui de
    // Maku. On lui donne le coin de l'écran où se trouve Maku : sa fenêtre s'y ouvre, et y passe en plein écran.
    let screen = if cfg!(target_os = "linux") && parent.is_none() {
        app.get_webview_window("main").and_then(|w| w.current_monitor().ok().flatten()).map(|m| (m.position().x, m.position().y))
    } else {
        None
    };

    let now = NowPlaying {
        session: session.clone(),
        title: info.title.clone(),
        subtitle: info.subtitle.clone(),
        embedded: parent.is_some() || under || in_window,
        under,
    };
    let entries = vec![Entry { rating_key, duration_ms: info.duration_ms, url: String::new() }];
    #[cfg(any(target_os = "linux", target_os = "macos"))]
    if in_window {
        start_player(state, turn, || player::launch_in_window(app, reporter, mpv, session, entries, info))?;
        return Ok(now);
    }
    start_player(state, turn, || player::launch(app, reporter, mpv, session, entries, Source::Video { info, parent, under, screen }))?;
    Ok(now)
}

/// Système d'exploitation (« windows », « linux », « macos », « android », « ios ») : sur mobile,
/// l'interface lit elle-même vidéo et musique au lieu de passer par mpv.
#[tauri::command]
pub fn platform() -> &'static str {
    std::env::consts::OS
}

/// File de lecture pour le lecteur intégré (mobile) : les titres et l'adresse de leur fichier.
#[tauri::command]
pub async fn music_queue(
    state: State<'_, AppState>,
    rating_key: String,
    keys: Option<Vec<String>>,
    start: Option<String>,
    shuffle: Option<bool>,
    radio: Option<bool>,
) -> CmdResult<MusicQueue> {
    let server = state.server()?;
    let (tracks, index) = music_queue::build(&server, &rating_key, keys, start, shuffle, radio.unwrap_or(false)).await?;
    Ok(MusicQueue { session: uuid::Uuid::new_v4().to_string(), tracks, index })
}

/// Vidéo pour le lecteur intégré (mobile) : flux HLS du transcodeur Plex. Jamais sur l'iPad ni l'iPhone, qui lisent
/// toujours le fichier d'origine : la demande y est refusée ici, quoi que fasse la page.
#[tauri::command]
pub async fn video_stream(
    state: State<'_, AppState>,
    rating_key: String,
    audio_stream: Option<u64>,
    subtitle_stream: Option<u64>,
    max_kbps: Option<u32>,
    media_index: Option<usize>,
    copy_video: Option<bool>,
) -> CmdResult<WebStream> {
    if cfg!(target_os = "ios") {
        return Err(anyhow::anyhow!(crate::i18n::tr("player.originalOnly")).into());
    }
    let session = uuid::Uuid::new_v4().simple().to_string();
    // `copy_video` : seul le son est illisible (lecteur Android) ; la vidéo d'origine est gardée.
    let copy = copy_video.unwrap_or(false) && max_kbps.is_none();
    Ok(state.server()?.web_stream(&rating_key, media_index, audio_stream, subtitle_stream, max_kbps, &session, copy).await?)
}

/// L'utilisateur vient de choisir un son ou des sous-titres, dans le lecteur ou sur la fiche : le choix est retenu
/// pour ce titre (la série entière, pour un épisode) et repris à la lecture suivante.
///
/// `kind` : « audio » ou « subtitle ». La piste est désignée par son identifiant sur le serveur (`stream`, 0 : aucun
/// sous-titre) ou, quand le lecteur ne connaît que les pistes du fichier, par sa langue (`lang`, « off » : aucun).
#[tauri::command]
pub async fn remember_track(state: State<'_, AppState>, rating_key: String, kind: String, stream: Option<u64>, lang: Option<String>) -> CmdResult<()> {
    let off = kind == "subtitle" && (stream == Some(0) || lang.as_deref() == Some(tracks::OFF));
    let (server, rating_key, server_key) = state.title_server(&rating_key)?;
    let (key, found) = match &server {
        media::MediaServer::Unified(_) => return Ok(()),
        media::MediaServer::Plex(p) => p.track_ref(&rating_key, stream.filter(|&s| s > 0)).await?,
        media::MediaServer::Jellyfin(j) => j.track_ref(&rating_key, stream.filter(|&s| s > 0)).await?,
    };
    let lang = if off { Some(tracks::OFF.to_owned()) } else { found.or_else(|| lang.as_deref().and_then(tracks::lang)) };
    // Piste sans langue connue : rien à retenir.
    let Some(lang) = lang else { return Ok(()) };
    let picked = if kind == "audio" { tracks::Picked::Audio(lang) } else { tracks::Picked::Subtitle(lang) };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    state.update_cfg(|c| tracks::remember(&mut c.track_memory, format!("{server_key}/{key}"), picked, now))?;
    Ok(())
}

/// Lecture native sur Android (ExoPlayer) : le fichier d'origine, sans conversion, avec les
/// pistes à choisir (numérotées comme pour mpv, à partir de 1 dans chaque type).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NativeVideo {
    session: String,
    url: String,
    title: String,
    subtitle: Option<String>,
    offset_ms: u64,
    duration_ms: u64,
    aid: Option<usize>,
    /// Numéro de sous-titre, « no » ou « auto ».
    sid: String,
    sub_files: Vec<plex::SubFile>,
}

#[tauri::command]
pub async fn native_video(
    state: State<'_, AppState>,
    rating_key: String,
    audio_stream: Option<u64>,
    subtitle_stream: Option<u64>,
    from_start: Option<bool>,
    start_ms: Option<u64>,
    media_index: Option<usize>,
) -> CmdResult<NativeVideo> {
    let info = state.server()?.play_info(&rating_key, media_index, audio_stream, subtitle_stream).await?;
    Ok(NativeVideo {
        session: uuid::Uuid::new_v4().simple().to_string(),
        url: info.url,
        title: info.title,
        subtitle: info.subtitle,
        offset_ms: start_ms.unwrap_or(if from_start == Some(true) { 0 } else { info.offset_ms }),
        duration_ms: info.duration_ms,
        aid: info.aid,
        sid: info.sid,
        sub_files: info.sub_tracks,
    })
}

#[tauri::command]
pub async fn stop_transcode(state: State<'_, AppState>, session: String) -> CmdResult<()> {
    Ok(state.server()?.stop_transcode(&session).await?)
}

/// Progression envoyée par le lecteur intégré ; à l'arrêt, l'élément est marqué vu au-delà de 90 %, ou s'il est fini
/// (`watched` : son générique est commencé). Rend le message de l'administrateur s'il a arrêté la lecture.
#[tauri::command]
pub async fn report_timeline(
    state: State<'_, AppState>,
    rating_key: String,
    playback: String,
    time_ms: u64,
    duration_ms: u64,
    session: Option<String>,
    watched: Option<bool>,
) -> CmdResult<Option<String>> {
    let server = state.server()?;
    let session = session.unwrap_or_default();
    if playback == "stopped" {
        ending::finished(&server, &rating_key, time_ms, duration_ms, &session, watched == Some(true)).await?;
        return Ok(None);
    }
    Ok(server.timeline(&rating_key, &playback, time_ms, duration_ms, &session).await?)
}

/// Joue la musique d'un artiste, d'un album, d'une playlist ou un titre seul ; ou, avec `keys`,
/// une sélection de titres dans cet ordre. `start` : titre par lequel commencer ; `shuffle` : ordre aléatoire.
#[tauri::command]
pub async fn play_music(
    app: AppHandle,
    state: State<'_, AppState>,
    rating_key: String,
    keys: Option<Vec<String>>,
    start: Option<String>,
    shuffle: Option<bool>,
    radio: Option<bool>,
) -> CmdResult<MusicQueue> {
    let server = state.server()?;
    let turn = state.play_turn.begin();
    let (tracks, index) = music_queue::build(&server, &rating_key, keys, start, shuffle, radio.unwrap_or(false)).await?;
    Ok(launch_queue(app, &state, turn, server, tracks, index, 0)?)
}

/// Reprend ici la musique d'un autre appareil : les mêmes titres (`keys`), au même endroit. Sur ordinateur, mpv la lance ;
/// ailleurs, la page la joue elle-même (`launch` faux : la file seulement).
#[tauri::command]
pub async fn music_resume(app: AppHandle, state: State<'_, AppState>, keys: Vec<String>, index: usize, position_ms: u64, launch: bool) -> CmdResult<MusicQueue> {
    let server = state.server()?;
    let turn = launch.then(|| state.play_turn.begin());
    let (tracks, index) = music_queue::resume(&server, &keys, index).await?;
    match turn {
        Some(turn) => Ok(launch_queue(app, &state, turn, server, tracks, index, position_ms)?),
        None => Ok(MusicQueue { session: uuid::Uuid::new_v4().to_string(), tracks, index }),
    }
}

/// Des titres précis, pour montrer la file d'un autre appareil.
#[tauri::command]
pub async fn music_tracks_of(state: State<'_, AppState>, keys: Vec<String>) -> CmdResult<Vec<QueueTrack>> {
    Ok(state.server()?.tracks_of(&keys).await?)
}

fn launch_queue(app: AppHandle, state: &AppState, turn: u64, server: media::MediaServer, tracks: Vec<QueueTrack>, index: usize, offset_ms: u64) -> anyhow::Result<MusicQueue> {
    #[cfg(target_os = "macos")]
    let mpv = player::find_mpv_or_library(state.cfg().mpv_path.as_deref())?;
    #[cfg(not(target_os = "macos"))]
    let mpv = player::find_mpv(state.cfg().mpv_path.as_deref())?;

    let session = uuid::Uuid::new_v4().to_string();
    let entries = tracks
        .iter()
        .map(|t| Entry { rating_key: t.rating_key.clone(), duration_ms: t.duration_ms, url: t.url.clone() })
        .collect();
    let urls = tracks.iter().map(|t| t.url.clone()).collect();
    let source = Source::Music { urls, start: index, offset_ms };
    // macOS : la bibliothèque de mpv embarquée lit la musique, sans le programme mpv (voir `libmpv`).
    #[cfg(target_os = "macos")]
    if crate::libmpv::usable() {
        start_player(state, turn, || player::launch_music_with_library(app, player::Reporter::Server(server), mpv, session.clone(), entries, source))?;
        return Ok(MusicQueue { session, tracks, index });
    }
    start_player(state, turn, || player::launch(app, player::Reporter::Server(server), mpv, session.clone(), entries, source))?;
    Ok(MusicQueue { session, tracks, index })
}

/// Titres d'un artiste, d'un album, d'une playlist ou titre seul, à ajouter à la file (mobile, diffusion).
#[tauri::command]
pub async fn music_tracks(state: State<'_, AppState>, rating_key: String) -> CmdResult<Vec<QueueTrack>> {
    Ok(state.server()?.queue(&rating_key).await?)
}

/// « Lire ensuite » / « Ajouter à la file d'attente » pendant la lecture par mpv : les titres de
/// `rating_key` entrent dans la file à la position `at`, sans interrompre le titre en cours.
#[tauri::command]
pub async fn player_queue_insert(state: State<'_, AppState>, rating_key: String, at: usize) -> CmdResult<Vec<QueueTrack>> {
    let tracks = state.server()?.queue(&rating_key).await?;
    let entries = tracks.iter().map(|t| Entry { rating_key: t.rating_key.clone(), duration_ms: t.duration_ms, url: t.url.clone() }).collect();
    let urls = tracks.iter().map(|t| t.url.clone()).collect();
    let player = state.player.lock().unwrap();
    player.as_ref().ok_or_else(|| anyhow!(crate::i18n::tr("app.noPlayback")))?.insert(entries, urls, at)?;
    Ok(tracks)
}

/// Déplace un titre de la file de mpv (glisser-déposer dans la file d'attente).
#[tauri::command]
pub fn player_queue_move(state: State<'_, AppState>, from: usize, to: usize) -> CmdResult<()> {
    let player = state.player.lock().unwrap();
    Ok(player.as_ref().ok_or_else(|| anyhow!(crate::i18n::tr("app.noPlayback")))?.move_entry(from, to)?)
}

/// Bouton Aléatoire du lecteur : la file de mpv prend le nouvel ordre (`order[k]` : position d'avant du titre en `k`).
#[tauri::command]
pub fn player_queue_order(state: State<'_, AppState>, order: Vec<usize>) -> CmdResult<()> {
    let player = state.player.lock().unwrap();
    Ok(player.as_ref().ok_or_else(|| anyhow!(crate::i18n::tr("app.noPlayback")))?.reorder(order)?)
}

/// Commande mpv envoyée par la barre de lecture, par ex. `["cycle", "pause"]`.
#[tauri::command]
pub fn player_command(state: State<'_, AppState>, args: Vec<Value>) -> CmdResult<()> {
    if !allowed_player_command(&args) {
        return Err(anyhow!("commande refusée").into());
    }
    let player = state.player.lock().unwrap();
    let control = player.as_ref().ok_or_else(|| anyhow!(crate::i18n::tr("app.noPlayback")))?;
    Ok(control.send(args)?)
}

/// Commandes que l'interface peut envoyer à mpv : les commandes de lecture, rien d'autre. mpv sait aussi
/// lancer des programmes (`run`, `subprocess`), ouvrir ou écrire des fichiers (`loadfile`, `write-watch-later-config`…) :
/// ces commandes-là ne viennent que du code Rust, jamais de la page.
pub(crate) fn allowed_player_command(args: &[Value]) -> bool {
    const PROPERTIES: [&str; 11] =
        ["volume", "mute", "loop-playlist", "loop-file", "playlist-pos", "aid", "sid", "sub-color", "sub-scale", "sub-align-y", "sub-delay"];
    let arg = |i: usize| args.get(i).and_then(Value::as_str);
    let scalar = |i: usize| args.get(i).is_some_and(|v| v.is_number() || v.is_string() || v.is_boolean());
    match (arg(0), args.len()) {
        (Some("cycle"), 2) => matches!(arg(1), Some("pause" | "mute")),
        (Some("seek"), 2) => args[1].is_number(),
        (Some("seek"), 3) => args[1].is_number() && matches!(arg(2), Some("relative" | "absolute")),
        (Some("add"), 3) => arg(1) == Some("volume") && args[2].is_number(),
        (Some("playlist-next" | "playlist-prev"), 1) => true,
        (Some("set_property"), 3) => arg(1).is_some_and(|p| PROPERTIES.contains(&p)) && scalar(2),
        _ => false,
    }
}

/// La vidéo lue par mpv est finie (générique commencé) : elle sera marquée vue à son arrêt.
#[tauri::command]
pub fn player_finished(state: State<'_, AppState>) {
    if let Some(player) = state.player.lock().unwrap().as_ref() {
        player.finished();
    }
}

#[tauri::command]
pub fn player_stop(state: State<'_, AppState>) {
    stop_player(&state);
}

/// Linux : ce qui joue, pour les touches multimédia et les commandes du bureau (MPRIS) ; `None`
/// quand plus rien ne joue. Ailleurs, rien à faire : les touches arrivent directement à la page.
#[tauri::command]
pub async fn media_update(app: AppHandle, state: State<'_, AppState>, json: Option<String>) -> CmdResult<()> {
    #[cfg(target_os = "linux")]
    if let Some(keys) = app.try_state::<MediaKeys>() {
        let update = match json.as_deref().map(serde_json::from_str::<mpris::State>) {
            Some(Ok(mut playing)) => {
                // La pochette est publiée à tout le bureau : une copie locale, pas l'adresse du serveur et son jeton.
                let dir = app.path().app_cache_dir().map_err(anyhow::Error::from)?.join("mpris");
                playing.art = local_art(&state.http, &dir, &playing.art).await.unwrap_or_default();
                mpris::Update::State(playing)
            }
            _ => mpris::Update::Stop,
        };
        let _ = keys.0.send(update);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = (app, state, json);
    Ok(())
}

/// Pochette publiée par MPRIS (Linux) : tout programme de la session la lit. L'adresse du serveur porte son jeton ;
/// l'image est donc copiée dans `dir`, et c'est l'adresse de ce fichier (« file://… ») qui est publiée. Une seule
/// pochette est gardée ; sans image (serveur injoignable, trop grosse), rien n'est publié.
#[cfg_attr(not(any(target_os = "linux", test)), allow(dead_code))]
pub(crate) async fn local_art(http: &reqwest::Client, dir: &std::path::Path, url: &str) -> Option<String> {
    use sha2::{Digest, Sha256};
    const MAX_BYTES: usize = 8 * 1024 * 1024;
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return None;
    }
    let digest = Sha256::digest(url.as_bytes());
    let name = format!("{}.img", digest.iter().take(12).map(|b| format!("{b:02x}")).collect::<String>());
    let path = dir.join(&name);
    if !path.is_file() {
        let resp = http.get(url).timeout(Duration::from_secs(8)).send().await.ok()?.error_for_status().ok()?;
        let bytes = resp.bytes().await.ok()?;
        if bytes.is_empty() || bytes.len() > MAX_BYTES {
            return None;
        }
        std::fs::create_dir_all(dir).ok()?;
        // La pochette du titre précédent ne sert plus.
        for old in std::fs::read_dir(dir).ok()?.flatten() {
            let _ = std::fs::remove_file(old.path());
        }
        std::fs::write(&path, &bytes).ok()?;
    }
    reqwest::Url::from_file_path(&path).ok().map(|u| u.to_string())
}

/// Linux : le lecteur MPRIS, à qui l'interface envoie ce qui joue.
#[cfg(target_os = "linux")]
pub(crate) struct MediaKeys(pub(crate) tokio::sync::mpsc::UnboundedSender<mpris::Update>);
