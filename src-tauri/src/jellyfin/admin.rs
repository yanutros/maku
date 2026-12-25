//! Administration d'un serveur Jellyfin ou Emby (catégorie Admin, compte administrateur du serveur) : lectures en
//! cours, activité et alertes, informations et chemins du serveur, nombre de titres, tâches planifiées, actualisation
//! des médiathèques, redémarrage et extinction. Les deux serveurs partagent ces adresses ; Emby n'a pas
//! `/System/Info/Storage` (Jellyfin 10.11 et suivants) : ses chemins viennent alors de `/System/Info`, sans l'espace
//! disque.

use anyhow::{anyhow, bail, Result};
use reqwest::{Method, StatusCode};
use serde::Serialize;
use serde_json::Value;

use super::{iso_ms, plain_id, str_of, JellyfinServer};
use crate::plex_admin::{LibraryAction, LibrarySettings, ServerFolder, ServerSession};

/// Un dossier du serveur et la place sur le disque qui le porte (inconnue chez Emby et avant Jellyfin 10.11).
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerPath {
    /// `cache`, `imageCache`, `programData`, `log`, `metadata`, `transcode` ou `web` (traduit par l'interface).
    pub id: String,
    pub path: String,
    pub used_bytes: Option<u64>,
    pub free_bytes: Option<u64>,
}

/// Une bibliothèque dont l'accès se règle par compte.
#[derive(Serialize, Debug, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AccessFolder {
    /// Identifiant comparable (`plain_id`) à ceux de `ServerUser::libraries`.
    pub id: String,
    pub title: String,
    /// Type de Jellyfin (« movies », « tvshows », « music »…) ; Emby ne le dit pas ici.
    pub kind: Option<String>,
    /// Tel que le serveur l'attend dans la politique du compte.
    #[serde(skip)]
    raw: String,
}

/// La politique d'un compte, ses bibliothèques changées, tout le reste gardé tel quel (comme le tableau de bord de
/// Jellyfin). Une bibliothèque ouverte que le serveur ne liste pas (cachée) reste ouverte.
fn with_libraries(policy: &Value, folders: &[AccessFolder], all: bool, ids: &[String]) -> Option<Value> {
    let mut policy = policy.clone();
    let p = policy.as_object_mut()?;
    let mut enabled: Vec<Value> = Vec::new();
    if !all {
        enabled.extend(folders.iter().filter(|f| ids.contains(&f.id)).map(|f| Value::from(f.raw.clone())));
        // Tout était ouvert : la liste d'alors ne servait pas, elle ne dit rien.
        if p.get("EnableAllFolders").and_then(Value::as_bool) == Some(false) {
            let old = p.get("EnabledFolders").and_then(Value::as_array).cloned().unwrap_or_default();
            enabled.extend(old.into_iter().filter(|o| o.as_str().is_some_and(|o| !folders.iter().any(|f| f.id == plain_id(o)))));
        }
    }
    p.insert("EnableAllFolders".into(), all.into());
    p.insert("EnabledFolders".into(), enabled.into());
    // Ancien réglage de Jellyfin, que son tableau de bord vide aussi.
    if let Some(blocked) = p.get_mut("BlockedMediaFolders") {
        *blocked = Value::Null;
    }
    Some(policy)
}

/// Nombre de titres de tout le serveur (`/Items/Counts`).
#[derive(Serialize, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ItemCounts {
    pub movies: u64,
    pub series: u64,
    pub episodes: u64,
    pub albums: u64,
    pub songs: u64,
}

/// Le serveur vu par son administrateur : nom, version, système, ce qui l'attend, ses dossiers et ses titres.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ServerOverview {
    pub name: String,
    pub version: String,
    pub os: Option<String>,
    /// Une mise à jour ou une extension attend un redémarrage du serveur.
    pub pending_restart: bool,
    /// Une nouvelle version du serveur est disponible (Emby ; Jellyfin ne l'annonce pas).
    pub update_available: bool,
    pub paths: Vec<ServerPath>,
    pub counts: ItemCounts,
}

/// Une ligne du journal d'activité du serveur.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ActivityEntry {
    pub id: i64,
    pub name: String,
    pub overview: Option<String>,
    /// Type de l'évènement chez le serveur (`PluginInstalled`, `SessionStarted`…), pour son icône.
    pub kind: String,
    /// `Information`, `Warning` ou `Error`.
    pub severity: String,
    pub date_ms: u64,
    pub user_thumb: Option<String>,
}

/// L'activité des comptes (connexions, lectures) et les alertes du serveur lui-même (extensions installées ou mises
/// à jour, tâches en échec…), comme les deux colonnes du tableau de bord de Jellyfin.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub recent: Vec<ActivityEntry>,
    pub alerts: Vec<ActivityEntry>,
}

/// Une tâche planifiée du serveur.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ScheduledTask {
    pub id: String,
    pub name: String,
    pub category: String,
    pub description: Option<String>,
    /// En cours (ou en cours d'annulation).
    pub running: bool,
    /// Avancement de la tâche en cours, de 0 à 100.
    pub progress: Option<f64>,
    /// Fin de la dernière exécution, et son résultat (`Completed`, `Failed`, `Cancelled`, `Aborted`).
    pub last_end_ms: Option<u64>,
    pub last_status: Option<String>,
}

/// Identifiant passé dans une adresse (session, tâche) : des lettres, des chiffres et des tirets seulement.
fn safe_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Adresse du réseau local (ou de la machine elle-même) : la lecture se fait « en local ».
fn local_address(endpoint: &str) -> bool {
    // « 192.168.1.20 », « 192.168.1.20:5000 », « [fe80::1]:5000 » ou « ::ffff:10.0.0.4 ».
    let host = endpoint.trim();
    let host = host.strip_prefix('[').and_then(|h| h.split(']').next()).unwrap_or(host);
    let host = match host.parse::<std::net::IpAddr>() {
        Ok(ip) => ip,
        Err(_) => match host.rsplit_once(':').and_then(|(h, _)| h.parse().ok()) {
            Some(ip) => ip,
            None => return false,
        },
    };
    match host {
        std::net::IpAddr::V4(v4) => v4.is_private() || v4.is_loopback() || v4.is_link_local(),
        std::net::IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return v4.is_private() || v4.is_loopback() || v4.is_link_local();
            }
            let first = v6.segments()[0];
            v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
        }
    }
}

/// Un compte réel derrière une ligne du journal (le serveur met des zéros pour ses propres évènements).
fn has_user(entry: &Value) -> bool {
    str_of(&entry["UserId"]).is_some_and(|id| id.chars().any(|c| c != '0' && c != '-'))
}

impl JellyfinServer {
    /// Demande d'administration : un refus du serveur (compte qui n'est pas administrateur) est dit comme tel.
    pub(super) async fn admin_call(&self, method: Method, path: &str, body: Option<&Value>) -> Result<Value> {
        let mut req = self.send(method, path);
        if let Some(b) = body {
            req = req.json(b);
        }
        Self::admin_answer(req.send().await?).await
    }

    pub(super) async fn admin_answer(resp: reqwest::Response) -> Result<Value> {
        match resp.status() {
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => bail!(crate::i18n::tr("admin.forbidden")),
            s if !s.is_success() => bail!(crate::i18n::tr_with("jellyfin.serverReplied", &[("status", &s.to_string())])),
            _ => {
                let text = resp.text().await.unwrap_or_default();
                Ok(serde_json::from_str(&text).unwrap_or(Value::Null))
            }
        }
    }

    /// Bibliothèques dont l'accès se règle par compte. Emby a sa propre liste, avec le `Guid` que veut la politique
    /// d'un compte (`Id` y est un simple numéro, qu'elle ignore) ; Jellyfin ne la connaît pas et répond 404.
    pub async fn access_folders(&self) -> Result<Vec<AccessFolder>> {
        let resp = self.send(Method::GET, "/Library/SelectableMediaFolders").send().await?;
        let (list, key) = if resp.status() == StatusCode::NOT_FOUND {
            (self.admin_call(Method::GET, "/Library/MediaFolders?IsHidden=false", None).await?["Items"].take(), "Id")
        } else {
            (resp.error_for_status()?.json::<Value>().await?, "Guid")
        };
        Ok(list
            .as_array()
            .into_iter()
            .flatten()
            .filter(|f| f["IsUserAccessConfigurable"].as_bool() != Some(false))
            .filter_map(|f| {
                let raw = str_of(&f[key])?;
                Some(AccessFolder { id: plain_id(&raw), title: str_of(&f["Name"])?, kind: str_of(&f["CollectionType"]), raw })
            })
            .collect())
    }

    /// Ouvre à un compte toutes les bibliothèques, ou celles de `ids` seulement. Le serveur remplace toute la
    /// politique du compte : elle est relue, seules ses bibliothèques changent.
    pub async fn set_libraries(&self, user_id: &str, all: bool, ids: &[String]) -> Result<()> {
        if user_id.is_empty() || !user_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            bail!(crate::i18n::tr("users.unknown"));
        }
        let folders = self.access_folders().await?;
        let user = self.admin_call(Method::GET, &format!("/Users/{user_id}"), None).await?;
        let policy = with_libraries(&user["Policy"], &folders, all, ids).ok_or_else(|| anyhow!(crate::i18n::tr("users.unknown")))?;
        self.admin_call(Method::POST, &format!("/Users/{user_id}/Policy"), Some(&policy)).await.map(|_| ())
    }

    /// Le compte connecté administre-t-il le serveur ? (`Policy.IsAdministrator`.)
    pub async fn is_admin(&self) -> Result<bool> {
        let v = self.json(&format!("/Users/{}", self.uid())).await?;
        Ok(v["Policy"]["IsAdministrator"].as_bool().unwrap_or(false))
    }

    /// Lectures en cours de tous les comptes : titre, avancement, appareil, débit, conversion ou lecture directe.
    pub async fn server_sessions(&self) -> Result<Vec<ServerSession>> {
        let v = self.admin_call(Method::GET, "/Sessions?ActiveWithinSeconds=960", None).await?;
        Ok(v.as_array().into_iter().flatten().filter(|s| s["NowPlayingItem"].is_object()).map(|s| self.server_session(s)).collect())
    }

    fn server_session(&self, s: &Value) -> ServerSession {
        let item = &s["NowPlayingItem"];
        let text = |v: &Value| v.as_str().unwrap_or_default().to_owned();
        let (title, subtitle, music) = match item["Type"].as_str().unwrap_or_default() {
            "Episode" => (
                str_of(&item["SeriesName"]).unwrap_or_else(|| text(&item["Name"])),
                Some(crate::i18n::tr_with(
                    "admin.episodeLine",
                    &[
                        ("season", &item["ParentIndexNumber"].as_u64().unwrap_or(0).to_string()),
                        ("episode", &item["IndexNumber"].as_u64().unwrap_or(0).to_string()),
                        ("title", &text(&item["Name"])),
                    ],
                )),
                false,
            ),
            "Audio" => {
                let artist = str_of(&item["AlbumArtist"]).or_else(|| str_of(&item["Artists"][0])).unwrap_or_default();
                let album = text(&item["Album"]);
                let line = [artist, album].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" — ");
                (text(&item["Name"]), Some(line).filter(|l| !l.is_empty()), true)
            }
            _ => (text(&item["Name"]), item["ProductionYear"].as_u64().map(|y| y.to_string()), false),
        };
        let play = &s["PlayState"];
        let transcoding = &s["TranscodingInfo"];
        let transcode = play["PlayMethod"].as_str() == Some("Transcode");
        // Débit : celui de la conversion, sinon celui du fichier lu tel quel (en bits par seconde).
        let bitrate = transcoding["Bitrate"]
            .as_u64()
            .filter(|_| transcode)
            .or_else(|| item["Bitrate"].as_u64())
            .or_else(|| {
                let sum: u64 = item["MediaStreams"].as_array().into_iter().flatten().filter_map(|m| m["BitRate"].as_u64()).sum();
                (sum > 0).then_some(sum)
            });
        let user_id = text(&s["UserId"]);
        let player = [text(&s["DeviceName"]), text(&s["Client"])].into_iter().filter(|x| !x.is_empty()).collect::<Vec<_>>().join(" · ");
        ServerSession {
            session_id: text(&s["Id"]),
            user: text(&s["UserName"]),
            user_thumb: s["UserPrimaryImageTag"]
                .as_str()
                .filter(|_| !user_id.is_empty())
                .map(|tag| format!("{}/Users/{user_id}/Images/Primary?maxWidth=96&tag={tag}", self.base)),
            title,
            subtitle,
            poster: self.to_item(item).poster,
            progress_ms: play["PositionTicks"].as_u64().unwrap_or(0) / 10_000,
            duration_ms: item["RunTimeTicks"].as_u64().unwrap_or(0) / 10_000,
            state: if play["IsPaused"].as_bool() == Some(true) { "paused" } else { "playing" }.into(),
            player,
            local: local_address(s["RemoteEndPoint"].as_str().unwrap_or_default()),
            transcode,
            bandwidth_kbps: bitrate.map(|b| b / 1000),
            music,
        }
    }

    /// Message affiché chez celui qui regarde (quelques secondes, par-dessus la lecture).
    pub async fn send_message(&self, session_id: &str, text: &str) -> Result<()> {
        if !safe_id(session_id) {
            bail!(crate::i18n::tr("admin.sessionGone"));
        }
        let text = text.trim();
        if text.is_empty() {
            return Ok(());
        }
        let header = crate::i18n::tr("admin.messageHeader");
        let body = serde_json::json!({ "Header": header, "Text": text, "TimeoutMs": 15000 });
        // Paramètres aussi dans l'adresse : Emby les y lit, Jellyfin lit le corps.
        let path = format!(
            "/Sessions/{session_id}/Message?Header={}&Text={}&TimeoutMs=15000",
            urlencoding::encode(&header),
            urlencoding::encode(text)
        );
        self.admin_call(Method::POST, &path, Some(&body)).await.map(|_| ())
    }

    /// Arrête une lecture, après le message s'il y en a un (il s'affiche avant que la lecture ne se ferme).
    pub async fn stop_session(&self, session_id: &str, reason: &str) -> Result<()> {
        if !safe_id(session_id) {
            bail!(crate::i18n::tr("admin.sessionGone"));
        }
        if !reason.trim().is_empty() {
            self.send_message(session_id, reason).await?;
        }
        self.admin_call(Method::POST, &format!("/Sessions/{session_id}/Playing/Stop"), None).await.map(|_| ())
    }

    /// Nom, version et système du serveur, ses dossiers avec la place sur leur disque, et le nombre de ses titres.
    pub async fn server_overview(&self) -> Result<ServerOverview> {
        let (info, storage, counts) = futures::join!(
            self.admin_call(Method::GET, "/System/Info", None),
            self.admin_call(Method::GET, "/System/Info/Storage", None),
            self.admin_call(Method::GET, "/Items/Counts", None),
        );
        let info = info?;
        let counts = counts.unwrap_or_default();
        let count = |k: &str| counts[k].as_u64().unwrap_or(0);
        Ok(ServerOverview {
            name: str_of(&info["ServerName"]).unwrap_or_default(),
            version: str_of(&info["Version"]).unwrap_or_default(),
            os: str_of(&info["OperatingSystemDisplayName"]).or_else(|| str_of(&info["OperatingSystem"])),
            pending_restart: info["HasPendingRestart"].as_bool().unwrap_or(false),
            update_available: info["HasUpdateAvailable"].as_bool().unwrap_or(false),
            paths: storage.ok().map(|s| storage_paths(&s)).filter(|p| !p.is_empty()).unwrap_or_else(|| info_paths(&info)),
            counts: ItemCounts {
                movies: count("MovieCount"),
                series: count("SeriesCount"),
                episodes: count("EpisodeCount"),
                albums: count("AlbumCount"),
                songs: count("SongCount"),
            },
        })
    }

    /// Activité des comptes et alertes du serveur, les plus récentes d'abord.
    pub async fn activity(&self) -> Result<Activity> {
        let path = |users: bool| format!("/System/ActivityLog/Entries?StartIndex=0&Limit=20&HasUserId={users}");
        let (users, system) = (path(true), path(false));
        let (recent, alerts) = futures::join!(self.admin_call(Method::GET, &users, None), self.admin_call(Method::GET, &system, None));
        // Le filtre est refait ici : un serveur qui ne connaît pas `HasUserId` rend tout dans les deux listes.
        let entries = |v: &Value, users: bool| -> Vec<ActivityEntry> {
            v["Items"].as_array().into_iter().flatten().filter(|e| has_user(e) == users).take(10).map(|e| self.activity_entry(e)).collect()
        };
        Ok(Activity { recent: entries(&recent?, true), alerts: entries(&alerts?, false) })
    }

    fn activity_entry(&self, e: &Value) -> ActivityEntry {
        let user = str_of(&e["UserId"]).filter(|_| has_user(e));
        ActivityEntry {
            id: e["Id"].as_i64().unwrap_or(0),
            name: str_of(&e["Name"]).unwrap_or_default(),
            overview: str_of(&e["ShortOverview"]).or_else(|| str_of(&e["Overview"])),
            kind: str_of(&e["Type"]).unwrap_or_default(),
            severity: str_of(&e["Severity"]).unwrap_or_else(|| "Information".into()),
            date_ms: str_of(&e["Date"]).and_then(|d| iso_ms(&d)).unwrap_or(0),
            user_thumb: user
                .zip(str_of(&e["UserPrimaryImageTag"]))
                .map(|(id, tag)| format!("{}/Users/{id}/Images/Primary?maxWidth=96&tag={tag}", self.base)),
        }
    }

    /// Tâches planifiées visibles du serveur, par catégorie puis par nom.
    pub async fn scheduled_tasks(&self) -> Result<Vec<ScheduledTask>> {
        let v = self.admin_call(Method::GET, "/ScheduledTasks?IsHidden=false", None).await?;
        let mut tasks: Vec<ScheduledTask> = v
            .as_array()
            .into_iter()
            .flatten()
            .filter(|t| t["IsHidden"].as_bool() != Some(true))
            .filter_map(|t| {
                let state = t["State"].as_str().unwrap_or("Idle");
                let running = state != "Idle";
                Some(ScheduledTask {
                    id: str_of(&t["Id"])?,
                    name: str_of(&t["Name"]).unwrap_or_default(),
                    category: str_of(&t["Category"]).unwrap_or_default(),
                    description: str_of(&t["Description"]),
                    running,
                    progress: t["CurrentProgressPercentage"].as_f64().filter(|_| running),
                    last_end_ms: str_of(&t["LastExecutionResult"]["EndTimeUtc"]).and_then(|d| iso_ms(&d)),
                    last_status: str_of(&t["LastExecutionResult"]["Status"]),
                })
            })
            .collect();
        tasks.sort_by(|a, b| a.category.to_lowercase().cmp(&b.category.to_lowercase()).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
        Ok(tasks)
    }

    /// Lance une tâche planifiée tout de suite.
    pub async fn run_task(&self, id: &str) -> Result<()> {
        if !safe_id(id) {
            return Err(anyhow!(crate::i18n::tr("jellyfin.unknownTask")));
        }
        self.admin_call(Method::POST, &format!("/ScheduledTasks/Running/{id}"), None).await.map(|_| ())
    }

    /// Analyse de toutes les médiathèques (nouveaux fichiers, fichiers disparus, métadonnées manquantes).
    pub async fn refresh_libraries(&self) -> Result<()> {
        self.admin_call(Method::POST, "/Library/Refresh", None).await.map(|_| ())
    }

    /// Entretien d'une médiathèque. Pas de corbeille ni d'analyse des fichiers ici : le serveur fait les deux tout seul.
    pub async fn library_action(&self, key: &str, action: LibraryAction) -> Result<()> {
        if !safe_id(key) {
            bail!(crate::i18n::tr("admin.libraryNotFound"));
        }
        // Métadonnées : celles qui manquent. Tout remplacer effacerait les corrections faites à la main.
        let mode = match action {
            LibraryAction::Scan => "Default",
            LibraryAction::Metadata => "FullRefresh",
            LibraryAction::Delete => {
                let name = self.virtual_folder(key).await?.title;
                let path = format!("/Library/VirtualFolders?name={}&refreshLibrary=true", urlencoding::encode(&name));
                return self.admin_call(Method::DELETE, &path, None).await.map(|_| ());
            }
            LibraryAction::Analyze | LibraryAction::EmptyTrash => bail!(crate::i18n::tr("jellyfin.notYet")),
        };
        let path = format!("/Items/{key}/Refresh?Recursive=true&MetadataRefreshMode={mode}&ImageRefreshMode={mode}&ReplaceAllMetadata=false&ReplaceAllImages=false");
        self.admin_call(Method::POST, &path, None).await.map(|_| ())
    }

    /// Nom et dossiers d'une médiathèque.
    pub async fn virtual_folder(&self, key: &str) -> Result<LibrarySettings> {
        let plain = |id: &str| id.replace('-', "").to_lowercase();
        let list = self.admin_call(Method::GET, "/Library/VirtualFolders", None).await?;
        let found = list.as_array().into_iter().flatten().find(|f| f["ItemId"].as_str().is_some_and(|id| plain(id) == plain(key)));
        let f = found.ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))?;
        let name = str_of(&f["Name"]).ok_or_else(|| anyhow!(crate::i18n::tr("admin.libraryNotFound")))?;
        Ok(LibrarySettings {
            title: name,
            folders: f["Locations"].as_array().into_iter().flatten().filter_map(str_of).collect(),
            options: Vec::new(),
        })
    }

    /// Change le nom et les dossiers d'une médiathèque (Jellyfin). Les dossiers d'abord : le nom sert d'adresse.
    pub async fn library_edit(&self, key: &str, title: &str, folders: &[String]) -> Result<()> {
        let old = self.virtual_folder(key).await?;
        let name = urlencoding::encode(&old.title).into_owned();
        for path in folders.iter().filter(|f| !old.folders.contains(f)) {
            let body = serde_json::json!({ "Name": old.title, "PathInfo": { "Path": path } });
            self.admin_call(Method::POST, "/Library/VirtualFolders/Paths?refreshLibrary=true", Some(&body)).await?;
        }
        for path in old.folders.iter().filter(|f| !folders.contains(f)) {
            let path = format!("/Library/VirtualFolders/Paths?name={name}&path={}&refreshLibrary=true", urlencoding::encode(path));
            self.admin_call(Method::DELETE, &path, None).await?;
        }
        if title != old.title {
            let path = format!("/Library/VirtualFolders/Name?name={name}&newName={}&refreshLibrary=true", urlencoding::encode(title));
            self.admin_call(Method::POST, &path, None).await?;
        }
        Ok(())
    }

    /// Dossiers du serveur : ceux de `path`, ou ses disques.
    pub async fn server_folders(&self, path: Option<&str>) -> Result<Vec<ServerFolder>> {
        let path = match path {
            Some(p) => format!("/Environment/DirectoryContents?path={}&includeFiles=false&includeDirectories=true", urlencoding::encode(p)),
            None => "/Environment/Drives".into(),
        };
        let list = self.admin_call(Method::GET, &path, None).await?;
        Ok(list
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|f| Some(ServerFolder { title: str_of(&f["Name"])?, path: str_of(&f["Path"])? }))
            .collect())
    }

    pub async fn restart_server(&self) -> Result<()> {
        self.admin_call(Method::POST, "/System/Restart", None).await.map(|_| ())
    }

    pub async fn shutdown_server(&self) -> Result<()> {
        self.admin_call(Method::POST, "/System/Shutdown", None).await.map(|_| ())
    }
}

/// Dossiers d'après `/System/Info/Storage` (Jellyfin 10.11 et suivants), avec la place sur leur disque.
fn storage_paths(v: &Value) -> Vec<ServerPath> {
    [
        ("cache", "CacheFolder"),
        ("imageCache", "ImageCacheFolder"),
        ("programData", "ProgramDataFolder"),
        ("log", "LogFolder"),
        ("metadata", "InternalMetadataFolder"),
        ("transcode", "TranscodingTempFolder"),
        ("web", "WebFolder"),
    ]
    .into_iter()
    .filter_map(|(id, key)| {
        let f = &v[key];
        Some(ServerPath { id: id.into(), path: str_of(&f["Path"])?, used_bytes: f["UsedSpace"].as_u64(), free_bytes: f["FreeSpace"].as_u64() })
    })
    .collect()
}

/// Dossiers d'après `/System/Info` (Emby, Jellyfin plus ancien), sans l'espace disque.
fn info_paths(v: &Value) -> Vec<ServerPath> {
    [
        ("cache", "CachePath"),
        ("programData", "ProgramDataPath"),
        ("log", "LogPath"),
        ("metadata", "InternalMetadataPath"),
        ("transcode", "TranscodingTempPath"),
        ("web", "WebPath"),
    ]
    .into_iter()
    .filter_map(|(id, key)| Some(ServerPath { id: id.into(), path: str_of(&v[key])?, used_bytes: None, free_bytes: None }))
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::Client;
    use std::sync::{Arc, Mutex};

    /// Une demande reçue par le faux serveur : méthode et adresse, puis le corps.
    type Seen = Arc<Mutex<Vec<(String, String)>>>;

    /// Faux Jellyfin (ou Emby) : `routes` donne, pour le début d'une adresse, le statut et la réponse. Garde les
    /// demandes reçues avec leur corps.
    /// Politique envoyée au serveur pour `u2`, et adresses lues.
    async fn access(emby: bool, policy: Value, all: bool, ids: &[&str]) -> (Value, Vec<String>) {
        let mut routes = vec![
            ("/Users/u2/Policy", 204, Value::Null),
            ("/Users/u2", 200, serde_json::json!({ "Policy": policy })),
            ("/Library/MediaFolders", 200, serde_json::json!({ "Items": [
                { "Id": "aa11", "Name": "Films", "CollectionType": "movies" }, { "Id": "bb22", "Name": "Séries" } ] })),
        ];
        if emby {
            routes.push(("/Library/SelectableMediaFolders", 200, serde_json::json!([
                { "Id": "3", "Guid": "AA-11", "Name": "Films" }, { "Id": "4", "Guid": "BB-22", "Name": "Séries" },
                { "Id": "5", "Guid": "CC-33", "Name": "Fixe", "IsUserAccessConfigurable": false } ])));
        }
        let (server, seen) = fake(routes).await;
        let ids: Vec<String> = ids.iter().map(|s| s.to_string()).collect();
        server.set_libraries("u2", all, &ids).await.unwrap();
        let seen = seen.lock().unwrap();
        let sent = seen.iter().find(|(l, _)| l == "POST /Users/u2/Policy").unwrap();
        (serde_json::from_str(&sent.1).unwrap(), seen.iter().map(|(l, _)| l.clone()).collect())
    }

    #[tokio::test]
    async fn bibliotheques_d_un_compte() {
        // Jellyfin : tout était ouvert, une seule reste. Le reste de la politique est renvoyé tel quel, la liste
        // d'avant (sans effet alors) est oubliée.
        let before = serde_json::json!({ "EnableAllFolders": true, "EnabledFolders": ["vieux"], "BlockedMediaFolders": ["x"], "MaxParentalRating": 12 });
        let (sent, _) = access(false, before, false, &["aa11", "inconnue"]).await;
        assert_eq!(sent, serde_json::json!({ "EnableAllFolders": false, "EnabledFolders": ["aa11"], "BlockedMediaFolders": null, "MaxParentalRating": 12 }));
        // Une bibliothèque ouverte mais cachée le reste ; « Séries » se ferme.
        let before = serde_json::json!({ "EnableAllFolders": false, "EnabledFolders": ["bb22", "cachee"] });
        let (sent, _) = access(false, before, false, &["aa11"]).await;
        assert_eq!(sent["EnabledFolders"], serde_json::json!(["aa11", "cachee"]));
        // Toutes, y compris les prochaines.
        let (sent, _) = access(false, serde_json::json!({ "EnableAllFolders": false, "EnabledFolders": ["bb22"] }), true, &[]).await;
        assert_eq!(sent, serde_json::json!({ "EnableAllFolders": true, "EnabledFolders": [] }));
        // Emby : le Guid, tel qu'il l'écrit, jamais le numéro.
        let before = serde_json::json!({ "EnableAllFolders": true, "EnabledFolders": [], "ExcludedSubFolders": ["s"] });
        let (sent, seen) = access(true, before, false, &["bb22", "cc33"]).await;
        assert_eq!(sent, serde_json::json!({ "EnableAllFolders": false, "EnabledFolders": ["BB-22"], "ExcludedSubFolders": ["s"] }));
        assert!(!seen.iter().any(|l| l.contains("/Library/MediaFolders")));
    }

    #[tokio::test]
    async fn bibliotheques_d_un_compte_refus() {
        // Liste d'Emby en panne : rien n'est écrit, surtout pas des numéros lus ailleurs.
        let (server, seen) = fake(vec![("/Library/SelectableMediaFolders", 500, Value::Null), ("/", 200, serde_json::json!({ "Items": [], "Policy": {} }))]).await;
        assert!(server.set_libraries("u2", false, &[]).await.is_err());
        assert!(server.set_libraries("../x", false, &[]).await.is_err());
        // Compte sans politique lisible : rien non plus.
        let (muet, vu) = fake(vec![("/Library/MediaFolders", 200, serde_json::json!({ "Items": [] })), ("/Users/u2", 200, serde_json::json!({}))]).await;
        assert!(muet.set_libraries("u2", true, &[]).await.is_err());
        assert!(!seen.lock().unwrap().iter().chain(vu.lock().unwrap().iter()).any(|(l, _)| l.starts_with("POST")));
    }

    async fn fake(routes: Vec<(&'static str, u16, Value)>) -> (JellyfinServer, Seen) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen: Seen = Default::default();
        let log = seen.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 8192];
                // L'en-tête, puis le corps annoncé par Content-Length.
                loop {
                    let n = s.read(&mut chunk).await.unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf);
                    if let Some(end) = text.find("\r\n\r\n") {
                        let len = text[..end]
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                            .unwrap_or(0);
                        if buf.len() >= end + 4 + len {
                            break;
                        }
                    }
                }
                let text = String::from_utf8_lossy(&buf).to_string();
                let line = text.lines().next().unwrap_or_default().replace(" HTTP/1.1", "");
                let body = text.split_once("\r\n\r\n").map(|(_, b)| b.to_string()).unwrap_or_default();
                log.lock().unwrap().push((line.clone(), body));
                let path = line.split_once(' ').map(|(_, p)| p).unwrap_or_default();
                let (status, reply) = routes
                    .iter()
                    .find(|(prefix, _, _)| path.starts_with(prefix))
                    .map(|(_, s, v)| (*s, v.to_string()))
                    .unwrap_or((404, String::new()));
                let resp = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}",
                    reply.len()
                );
                let _ = s.write_all(resp.as_bytes()).await;
            }
        });
        let server = JellyfinServer { http: Client::new(), base, token: "t".into(), user_id: "u1".into(), client_id: "c".into(), tracks: Default::default() };
        (server, seen)
    }

    fn requests(seen: &Seen) -> Vec<String> {
        seen.lock().unwrap().iter().map(|(l, _)| l.clone()).collect()
    }

    #[tokio::test]
    async fn administrateur_d_apres_la_politique_du_compte() {
        let (admin, _) = fake(vec![("/Users/u1", 200, serde_json::json!({ "Policy": { "IsAdministrator": true } }))]).await;
        assert!(admin.is_admin().await.unwrap());
        let (member, _) = fake(vec![("/Users/u1", 200, serde_json::json!({ "Policy": { "IsAdministrator": false } }))]).await;
        assert!(!member.is_admin().await.unwrap());
    }

    #[tokio::test]
    async fn lectures_en_cours_avec_debit_et_mode_de_lecture() {
        let sessions = serde_json::json!([
            // Un épisode converti, regardé à distance.
            {
                "Id": "s1", "UserId": "a1", "UserName": "Lou", "UserPrimaryImageTag": "ut",
                "DeviceName": "Salon", "Client": "Jellyfin Android TV", "RemoteEndPoint": "203.0.113.9",
                "PlayState": { "PositionTicks": 6_000_000_000u64, "IsPaused": false, "PlayMethod": "Transcode" },
                "TranscodingInfo": { "Bitrate": 4_200_000 },
                "NowPlayingItem": { "Id": "e1", "Type": "Episode", "Name": "Le phare", "SeriesName": "Marées", "SeriesId": "sr", "SeriesPrimaryImageTag": "st",
                                    "ParentIndexNumber": 2, "IndexNumber": 5, "RunTimeTicks": 30_000_000_000u64 }
            },
            // Un morceau lu tel quel, en pause, sur le réseau local.
            {
                "Id": "s2", "UserId": "a2", "UserName": "Sam", "DeviceName": "Téléphone", "Client": "Maku",
                "RemoteEndPoint": "192.168.1.20",
                "PlayState": { "PositionTicks": 900_000_000u64, "IsPaused": true, "PlayMethod": "DirectPlay" },
                "NowPlayingItem": { "Id": "t1", "Type": "Audio", "Name": "Écume", "AlbumArtist": "Les Vagues", "Album": "Large",
                                    "AlbumId": "al", "AlbumPrimaryImageTag": "at", "RunTimeTicks": 2_000_000_000u64,
                                    "MediaStreams": [{ "Type": "Audio", "BitRate": 320_000 }] }
            },
            // Une session ouverte sans lecture : ignorée.
            { "Id": "s3", "UserName": "Lou", "PlayState": {} }
        ]);
        let (server, seen) = fake(vec![("/Sessions", 200, sessions)]).await;
        let list = server.server_sessions().await.unwrap();
        assert_eq!(requests(&seen), ["GET /Sessions?ActiveWithinSeconds=960"]);
        assert_eq!(list.len(), 2);
        let (ep, song) = (&list[0], &list[1]);
        assert_eq!((ep.session_id.as_str(), ep.user.as_str(), ep.title.as_str()), ("s1", "Lou", "Marées"));
        assert!(ep.subtitle.as_deref().unwrap().contains('5'), "{:?}", ep.subtitle);
        assert_eq!((ep.progress_ms, ep.duration_ms, ep.state.as_str()), (600_000, 3_000_000, "playing"));
        assert_eq!(ep.player, "Salon · Jellyfin Android TV");
        assert!(ep.transcode && !ep.local && !ep.music);
        assert_eq!(ep.bandwidth_kbps, Some(4200));
        assert!(ep.poster.as_deref().unwrap().contains("/Items/sr/Images/Primary"), "{:?}", ep.poster);
        assert!(ep.user_thumb.as_deref().unwrap().ends_with("/Users/a1/Images/Primary?maxWidth=96&tag=ut"));

        assert_eq!((song.title.as_str(), song.subtitle.as_deref(), song.state.as_str()), ("Écume", Some("Les Vagues — Large"), "paused"));
        assert!(!song.transcode && song.local && song.music);
        assert_eq!(song.bandwidth_kbps, Some(320));
        assert!(song.poster.as_deref().unwrap().contains("/Items/al/Images/Primary"));
        assert_eq!(song.user_thumb, None);
    }

    #[test]
    fn adresses_locales_ou_distantes() {
        for local in ["192.168.1.20", "10.0.0.4:5000", "172.20.1.1", "127.0.0.1", "[fe80::1]:8096", "::1", "fd12::3", "::ffff:10.0.0.4"] {
            assert!(local_address(local), "{local}");
        }
        for remote in ["203.0.113.9", "8.8.8.8:443", "[2001:db8::1]:8096", "", "nimporte"] {
            assert!(!local_address(remote), "{remote}");
        }
    }

    #[tokio::test]
    async fn arreter_une_lecture_avec_un_message_puis_un_message_seul() {
        let (server, seen) = fake(vec![("/Sessions/", 204, Value::Null)]).await;
        server.stop_session("s1", "Le serveur redémarre").await.unwrap();
        server.send_message("s2", "Bonne séance").await.unwrap();
        // Message vide : rien n'est envoyé.
        server.send_message("s2", "  ").await.unwrap();
        // Identifiant douteux : refusé avant tout envoi.
        assert!(server.stop_session("s1/../System/Shutdown", "").await.is_err());
        assert!(server.send_message("", "x").await.is_err());

        let seen = seen.lock().unwrap();
        let lines: Vec<&str> = seen.iter().map(|(l, _)| l.as_str()).collect();
        assert_eq!(lines.len(), 3, "{lines:?}");
        // Le message part avant l'arrêt, pour s'afficher chez celui qui regarde.
        assert!(lines[0].starts_with("POST /Sessions/s1/Message?"), "{}", lines[0]);
        assert!(lines[0].contains("Text=Le%20serveur%20red%C3%A9marre"), "{}", lines[0]);
        let body: Value = serde_json::from_str(&seen[0].1).unwrap();
        assert_eq!(body["Text"], "Le serveur redémarre");
        assert!(body["Header"].as_str().is_some_and(|h| !h.is_empty()));
        assert_eq!(lines[1], "POST /Sessions/s1/Playing/Stop");
        assert!(lines[2].starts_with("POST /Sessions/s2/Message?"));
    }

    #[tokio::test]
    async fn infos_chemins_et_titres_du_serveur_jellyfin() {
        let (server, seen) = fake(vec![
            ("/System/Info/Storage", 200, serde_json::json!({
                "CacheFolder": { "Path": "/cache", "UsedSpace": 300, "FreeSpace": 700 },
                "LogFolder": { "Path": "/config/log", "UsedSpace": 10, "FreeSpace": 90 },
                "WebFolder": { "Path": "/web" }
            })),
            ("/System/Info", 200, serde_json::json!({
                "ServerName": "Grenier", "Version": "10.11.2", "OperatingSystemDisplayName": "Linux",
                "HasPendingRestart": true, "CachePath": "/ancien"
            })),
            ("/Items/Counts", 200, serde_json::json!({ "MovieCount": 12, "SeriesCount": 3, "EpisodeCount": 40, "AlbumCount": 7, "SongCount": 90 })),
        ])
        .await;
        let o = server.server_overview().await.unwrap();
        assert_eq!((o.name.as_str(), o.version.as_str(), o.os.as_deref()), ("Grenier", "10.11.2", Some("Linux")));
        assert!(o.pending_restart && !o.update_available);
        assert_eq!(o.counts, ItemCounts { movies: 12, series: 3, episodes: 40, albums: 7, songs: 90 });
        assert_eq!(
            o.paths,
            [
                ServerPath { id: "cache".into(), path: "/cache".into(), used_bytes: Some(300), free_bytes: Some(700) },
                ServerPath { id: "log".into(), path: "/config/log".into(), used_bytes: Some(10), free_bytes: Some(90) },
                ServerPath { id: "web".into(), path: "/web".into(), used_bytes: None, free_bytes: None },
            ]
        );
        let mut lines = requests(&seen);
        lines.sort();
        assert_eq!(lines, ["GET /Items/Counts", "GET /System/Info", "GET /System/Info/Storage"]);
    }

    #[tokio::test]
    async fn emby_sans_espace_disque_les_chemins_viennent_des_infos() {
        let (server, _) = fake(vec![
            ("/System/Info/Storage", 404, Value::Null),
            ("/System/Info", 200, serde_json::json!({
                "ServerName": "Cave", "Version": "4.9.1", "HasUpdateAvailable": true,
                "CachePath": "/var/cache/emby", "LogPath": "/var/log/emby", "ProgramDataPath": "/var/lib/emby"
            })),
            ("/Items/Counts", 200, serde_json::json!({ "MovieCount": 1 })),
        ])
        .await;
        let o = server.server_overview().await.unwrap();
        assert!(o.update_available && !o.pending_restart);
        assert_eq!(o.counts.movies, 1);
        let paths: Vec<(&str, &str, Option<u64>)> = o.paths.iter().map(|p| (p.id.as_str(), p.path.as_str(), p.free_bytes)).collect();
        assert_eq!(paths, [("cache", "/var/cache/emby", None), ("programData", "/var/lib/emby", None), ("log", "/var/log/emby", None)]);
    }

    #[tokio::test]
    async fn activite_des_comptes_et_alertes_du_serveur() {
        let entries = serde_json::json!({ "Items": [
            { "Id": 3, "Name": "Lou s'est connecté", "Type": "SessionStarted", "Severity": "Information", "Date": "2026-11-05T20:12:34.0000000Z",
              "UserId": "a1", "UserPrimaryImageTag": "ut" },
            { "Id": 2, "Name": "Extension Sous-titres installée", "Type": "PluginInstalled", "Severity": "Information",
              "Date": "2026-11-04T10:00:00Z", "UserId": "00000000000000000000000000000000", "ShortOverview": "Version 2.1" },
            { "Id": 1, "Name": "Échec de la tâche", "Type": "ScheduledTaskFailed", "Severity": "Error", "Date": "2026-11-03T10:00:00Z" }
        ]});
        let (server, seen) = fake(vec![("/System/ActivityLog/Entries", 200, entries)]).await;
        let a = server.activity().await.unwrap();
        // Le serveur a tout rendu dans les deux listes : Maku trie lui-même.
        assert_eq!(a.recent.iter().map(|e| e.id).collect::<Vec<_>>(), [3]);
        assert_eq!(a.alerts.iter().map(|e| e.id).collect::<Vec<_>>(), [2, 1]);
        let lou = &a.recent[0];
        assert_eq!(lou.date_ms, 1_793_909_554_000);
        assert!(lou.user_thumb.as_deref().unwrap().ends_with("/Users/a1/Images/Primary?maxWidth=96&tag=ut"));
        assert_eq!((a.alerts[0].overview.as_deref(), a.alerts[0].kind.as_str(), a.alerts[0].user_thumb.as_deref()), (Some("Version 2.1"), "PluginInstalled", None));
        assert_eq!(a.alerts[1].severity, "Error");
        let mut lines = requests(&seen);
        lines.sort();
        assert_eq!(
            lines,
            [
                "GET /System/ActivityLog/Entries?StartIndex=0&Limit=20&HasUserId=false",
                "GET /System/ActivityLog/Entries?StartIndex=0&Limit=20&HasUserId=true"
            ]
        );
    }

    #[tokio::test]
    async fn taches_planifiees_et_lancement() {
        let tasks = serde_json::json!([
            { "Id": "t2", "Name": "Analyser la médiathèque", "Category": "Médiathèque", "State": "Running", "CurrentProgressPercentage": 42.5 },
            { "Id": "t1", "Name": "Nettoyer le cache", "Category": "Maintenance", "State": "Idle", "Description": "Supprime les vieux fichiers",
              // Une tâche au repos peut garder l'avancement de sa dernière exécution : il n'est pas montré.
              "CurrentProgressPercentage": 100.0,
              "LastExecutionResult": { "EndTimeUtc": "2026-11-05T20:12:34Z", "Status": "Failed" } },
            { "Id": "t3", "Name": "Cachée", "Category": "Maintenance", "State": "Idle", "IsHidden": true }
        ]);
        let (server, seen) = fake(vec![("/ScheduledTasks/Running/", 204, Value::Null), ("/ScheduledTasks", 200, tasks)]).await;
        let list = server.scheduled_tasks().await.unwrap();
        assert_eq!(list.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(), ["t1", "t2"]);
        assert_eq!((list[0].running, list[0].progress, list[0].last_status.as_deref(), list[0].last_end_ms), (false, None, Some("Failed"), Some(1_793_909_554_000)));
        assert_eq!((list[1].running, list[1].progress), (true, Some(42.5)));
        server.run_task("t1").await.unwrap();
        assert!(server.run_task("t1?x=1").await.is_err());
        assert_eq!(requests(&seen), ["GET /ScheduledTasks?IsHidden=false", "POST /ScheduledTasks/Running/t1"]);
    }

    #[tokio::test]
    async fn actualiser_redemarrer_eteindre() {
        let (server, seen) = fake(vec![("/Library/Refresh", 204, Value::Null), ("/System/", 204, Value::Null)]).await;
        server.refresh_libraries().await.unwrap();
        server.restart_server().await.unwrap();
        server.shutdown_server().await.unwrap();
        assert_eq!(requests(&seen), ["POST /Library/Refresh", "POST /System/Restart", "POST /System/Shutdown"]);
    }

    #[tokio::test]
    async fn entretien_et_modification_d_une_mediatheque() {
        let folders = serde_json::json!([
            { "Name": "Séries", "ItemId": "b2", "Locations": [] },
            { "Name": "Films & docs", "ItemId": "A1", "Locations": ["/media/a", "/media/b"] }
        ]);
        let dirs = serde_json::json!([{ "Name": "Films", "Path": "/media/Films", "Type": "Directory" }]);
        let (server, seen) = fake(vec![
            ("/Items/", 204, Value::Null),
            ("/Library/VirtualFolders", 200, folders),
            ("/Library/VirtualFolders?", 204, Value::Null),
            ("/Library/VirtualFolders/", 204, Value::Null),
            ("/Environment/", 200, dirs),
        ])
        .await;
        server.library_action("a1", LibraryAction::Scan).await.unwrap();
        server.library_action("a1", LibraryAction::Metadata).await.unwrap();
        server.library_action("a1", LibraryAction::Delete).await.unwrap();
        for refused in ["", "a1/../b2", "zz"] {
            assert!(server.library_action(refused, LibraryAction::Delete).await.is_err());
        }
        // Ce qui n'est pas un identifiant n'entre pas dans l'adresse.
        assert!(server.library_action("a1/../b2", LibraryAction::Scan).await.is_err());
        assert!(server.library_action("a1", LibraryAction::EmptyTrash).await.is_err());
        server.library_edit("a1", "Cinéma", &["/media/b".into(), "/media/c".into()]).await.unwrap();
        assert_eq!(server.server_folders(None).await.unwrap()[0].path, "/media/Films");
        server.server_folders(Some("/media")).await.unwrap();
        let sent: Vec<String> = requests(&seen).into_iter().filter(|l| l != "GET /Library/VirtualFolders").collect();
        let refresh = |mode: &str| format!("POST /Items/a1/Refresh?Recursive=true&MetadataRefreshMode={mode}&ImageRefreshMode={mode}&ReplaceAllMetadata=false&ReplaceAllImages=false");
        assert_eq!(
            sent,
            [
                refresh("Default").as_str(),
                refresh("FullRefresh").as_str(),
                "DELETE /Library/VirtualFolders?name=Films%20%26%20docs&refreshLibrary=true",
                "POST /Library/VirtualFolders/Paths?refreshLibrary=true",
                "DELETE /Library/VirtualFolders/Paths?name=Films%20%26%20docs&path=%2Fmedia%2Fa&refreshLibrary=true",
                "POST /Library/VirtualFolders/Name?name=Films%20%26%20docs&newName=Cin%C3%A9ma&refreshLibrary=true",
                "GET /Environment/Drives",
                "GET /Environment/DirectoryContents?path=%2Fmedia&includeFiles=false&includeDirectories=true"
            ]
        );
    }

    #[tokio::test]
    async fn refus_du_serveur_dit_comme_tel() {
        let (server, _) = fake(vec![("/System/Restart", 403, Value::Null), ("/Library/Refresh", 500, Value::Null)]).await;
        let refused = server.restart_server().await.unwrap_err().to_string();
        assert_eq!(refused, crate::i18n::tr("admin.forbidden"));
        let failed = server.refresh_libraries().await.unwrap_err().to_string();
        assert!(failed.contains("500"), "{failed}");
    }
}
