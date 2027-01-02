import { invoke } from "@tauri-apps/api/core";
import { notePlay } from "./playlistPlays";
import { listen } from "@tauri-apps/api/event";
import { api, errorText, type QueueTrack, type Track } from "./api";
import { t } from "./i18n";
import { device } from "./device";
import { nav, notify, toast } from "./nav.svelte";
import { conversionFor, fileKey, forgetConversion, rememberConversion } from "./player/converted";
import { current, shown, hasEndScreen, loadUpNext, player, type MpvTrack, type NativeInfo, type PlayOptions, type Previews } from "./player/state.svelte";
import { bridge, diag, nativeVideo, originalOnly, passthroughMode, setPassthroughMode } from "./player/bridge";
import { SIZE_KEY, SYNC_KEY, saveSubtitleOffset, saveSubtitleSize, saveSubtitleSync, subStyle, subtitleAbility, subtitleOffset, subtitleStream } from "./player/subtitles.svelte";
import { serverLost } from "./serverCheck";
import { cast, castCommand, sendToCast, type CastDevice } from "./player/cast.svelte";
import { hush, release, remote, remoteAdd, remoteCommand, remoteMove, remotePlay, remoteShuffle, remoteStop } from "./player/remote.svelte";
import "./player/notification.svelte";
import { subtitleSearchInfo } from "./subtitleSearch";
import { rememberTrack } from "./trackPrefs";

// L'état, le pont Android et Chromecast vivent dans player/ ; on les réexporte pour que l'interface continue
// de tout importer d'ici.
export * from "./player/state.svelte";
export * from "./player/bridge";
export * from "./player/cast.svelte";
export * from "./player/remote.svelte";

/** « Passer le générique » d'un épisode qui a une suite : la lecture s'interrompt sur l'écran de fin. */
export function openEndScreen() {
  if (!player.paused) mpv("cycle", "pause");
  player.endScreen = true;
}

/**
 * La vidéo est finie pour qui la regarde : l'écran de fin est ouvert, ou son dernier générique est commencé. Sans cela,
 * « Passer le générique » puis l'épisode suivant laissait « à voir » tout épisode dont le générique commence avant 90 %.
 * Un générique annoncé trop tôt (repère faux) ne compte pas.
 */
function isFinished(): boolean {
  if (!player.video || restarting) return false;
  if (player.endScreen) return true;
  const credits = (player.markers ?? []).filter((m) => m.kind === "credits").slice(-1)[0];
  const ms = player.duration * 1000;
  return !!credits && ms > 0 && credits.startMs >= ms * 0.7 && player.position * 1000 >= credits.startMs;
}

/** Ordinateur : prévient le suivi de mpv, avant de l'arrêter, que la vidéo est finie (il la marquera vue). */
function tellFinished() {
  if (!player.web && player.active && isFinished()) invoke("player_finished").catch(() => {});
}

/** Fin d'une vidéo : l'écran de fin s'il y a un épisode suivant, sinon l'arrêt. */
function videoEnded() {
  if (hasEndScreen()) player.endScreen = true;
  else stop();
}

// ---------- Fin d'une lecture vidéo par le lecteur du système (Android, iOS, TV) ----------
// Sur ordinateur, mpv signale sa fermeture par l'événement `player-stopped`. Le lecteur du système n'en émet pas :
// sans ce signal, la saison ou l'accueil gardaient l'épisode tout juste terminé « à voir » jusqu'à la réouverture
// de la page.
const playbackEndedListeners = new Set<() => void>();

/** Appelle `cb` à la fin d'une vidéo lue par le lecteur du système ; renvoie de quoi se désabonner. */
export function onPlaybackEnded(cb: () => void): () => void {
  playbackEndedListeners.add(cb);
  return () => void playbackEndedListeners.delete(cb);
}

function notifyPlaybackEnded() {
  for (const cb of playbackEndedListeners) cb();
}

// ---------- Sous-titres : apparence, décalage, synchronisation (player/subtitles.svelte.ts) ----------

/** Réglages déjà envoyés au lecteur de cette vidéo : seul ce qui change repart. */
let subtitlesSent: Record<string, string | number> = {};

const playingFile = () => fileKey(nav.serverId, player.ratingKey, player.mediaIndex);

/** Le décalage du sous-titre affiché, en ms ; positif : il arrive plus tard. */
export const subtitleShift = () => subtitleOffset(playingFile());

export function shiftSubtitles(ms: number) {
  saveSubtitleOffset(playingFile(), ms);
}

/**
 * Donne au lecteur l'apparence et le décalage choisis. mpv part de ses propres réglages : tant que rien n'est choisi, rien
 * ne lui est envoyé, et ceux de l'utilisateur (mpv.conf) restent.
 */
function applySubtitles() {
  if (!player.active || !player.video || !player.tracks.length || player.transcoded) return;
  const { color, position, size } = subStyle;
  const shift = subtitleShift();
  const send = (name: string, value: string | number, initial?: string | number) => {
    if ((subtitlesSent[name] ?? initial) === value) return;
    subtitlesSent[name] = value;
    if (player.native) bridge?.videoCommand?.(name, String(value));
    else void mpv("set_property", name, value);
  };
  if (player.native) {
    // Un sous-titre qui a sa mise en forme garde sa place.
    send("subStyle", JSON.stringify({ color, size, position: subtitleAbility().position ? position : "bottom" }));
    send("subDelay", shift);
  } else if (!player.web) {
    send("sub-color", color, "#ffffff");
    send("sub-scale", size / 100, 1);
    send("sub-align-y", position, "bottom");
    send("sub-delay", shift / 1000, 0);
  }
}

// Un choix, une autre piste, une autre vidéo : le lecteur suit.
$effect.root(() => {
  $effect(applySubtitles);
});

/** Le Rust lit ce réglage dans sa copie des préférences, qui suit avec un léger retard : ici, la relance l'attend. */
const tellRust = (key: string, value: string) => invoke("ui_pref_set", { key, value });

/** Taille des sous-titres. Vidéo convertie : ils font partie de l'image, la conversion repart avec la nouvelle taille. */
export async function setSubtitleSize(size: number) {
  saveSubtitleSize(size);
  if (!player.active || !player.transcoded) return;
  await tellRust(SIZE_KEY, String(size));
  await restart();
}

/**
 * Synchronisation automatique (Plex) : le serveur cale le sous-titre sur les voix. Il est d'abord essayé, pour dire un
 * refus tout de suite ; la vidéo repart ensuite au même endroit, avec le sous-titre calé (ou d'origine).
 */
export async function setSubtitleSync(on: boolean) {
  const { ratingKey, mediaIndex } = player;
  const stream = subtitleStream();
  const turn = playTurn;
  if (on && stream !== null) await invoke("subtitle_sync_check", { ratingKey, mediaIndex, stream });
  saveSubtitleSync(on);
  await tellRust(SYNC_KEY, on ? "1" : "0");
  if (stream !== null && turn === playTurn) await setServerStream("subtitle", stream);
}

/** Libère la conversion du serveur lancée pour mpv (qualité réduite sur ordinateur). */
function endTranscode() {
  if (!player.web && player.transcoded && player.session) invoke("stop_transcode", { session: player.session }).catch(() => {});
}

/**
 * Tour de lecture : il avance à chaque lecture lancée et à chaque arrêt. Lancer une lecture attend d'abord le
 * serveur ; si, pendant cette attente, l'utilisateur arrête ou lance autre chose, la réponse qui arrive enfin n'est
 * plus celle attendue : elle ne doit ni démarrer (le son jouerait sans rien pour l'arrêter), ni remplacer ce qui a été
 * choisi depuis, ni refermer son lecteur en échouant.
 */
let playTurn = 0;

/** Erreur de mpv pour une lecture arrêtée ou remplacée pendant sa préparation (voir `PlayTurn`, playback.rs). */
const superseded = (e: unknown) => String(e).includes("PLAYBACK_SUPERSEDED");

function reset(video: boolean) {
  playTurn++;
  subtitlesSent = {};
  tellFinished();
  endTranscode();
  web.teardown();
  Object.assign(player, {
    active: true,
    video,
    embedded: true,
    under: false,
    native: false,
    transcoded: false,
    autoConverted: false,
    networkConverted: false,
    serverAudio: [],
    serverSubs: [],
    subSearch: null,
    session: "",
    ratingKey: "",
    prevKey: null,
    nextKey: null,
    upNext: null,
    endScreen: false,
    stalled: null,
    title: "",
    subtitle: null,
    buffering: true,
    position: 0,
    duration: 0,
    markers: [],
    previews: null,
    bufferedUntil: 0,
    rebuffers: 0,
    dropped: 0,
    hwdec: null,
    videoReady: false,
    aspect: 0,
    paused: false,
    tracks: [],
    queue: [],
    index: 0,
    leaving: null,
    repeat: false,
    repeatOne: false,
    shuffled: false,
    expanded: false,
    offline: "",
    launches: player.launches + 1,
  });
  unshuffled = null;
}

/** Session de la musique jouée depuis les téléchargements. */
export const OFFLINE_MUSIC = "offline-music";

/** Vidéo téléchargée : le fichier de l'appareil, lu sans le serveur (lecteur natif d'Android, mpv sur ordinateur). */
export function playOffline(d: { id: string; ratingKey: string; title: string; subtitle: string | null; showTitle: string | null; durationMs: number; positionMs: number; watched: boolean }, path: string) {
  reset(true);
  Object.assign(player, {
    ratingKey: d.ratingKey,
    title: d.showTitle ?? d.title,
    subtitle: d.showTitle ? d.title : d.subtitle,
    duration: d.durationMs / 1000,
    native: true,
    offline: d.id,
  });
  // Ordinateur : mpv lit le fichier, dans la fenêtre de Maku comme une vidéo du serveur ; la reprise et la progression
  // sont réglées côté Rust (offline.rs, `offline_play`).
  if (!player.web) {
    player.native = false;
    const turn = playTurn;
    invoke<{ session: string; title: string; subtitle: string | null; embedded: boolean; under: boolean }>("offline_play", { id: d.id }).then(
      (now) => {
        if (turn === playTurn) Object.assign(player, now);
      },
      (e) => {
        if (turn !== playTurn || superseded(e)) return;
        player.active = false;
        toast(errorText(e), true);
      },
    );
    return;
  }
  // Vu jusqu'au bout : on repart du début.
  const offsetMs = d.watched || d.positionMs > d.durationMs * 0.95 ? 0 : d.positionMs;
  web.startNative({ session: "", url: "file://" + path, title: player.title, subtitle: player.subtitle, offsetMs, durationMs: d.durationMs, aid: null, sid: "auto", subFiles: [] }, { audioStream: null, subtitleStream: null });
}

/** Musique téléchargée : une file de titres lus depuis l'appareil (protocole « asset » de Tauri, mpv sur ordinateur). */
export function playOfflineMusic(tracks: QueueTrack[], index: number, ids: string[]) {
  release(true);
  reset(false);
  player.session = OFFLINE_MUSIC;
  player.queue = tracks;
  player.index = index;
  player.duration = (tracks[index]?.durationMs ?? 0) / 1000;
  if (player.web) return web.playTrack(index);
  // Ordinateur : mpv lit les fichiers de l'appareil, comme une file venue du serveur.
  const turn = playTurn;
  invoke("offline_play_music", { ids, index }).catch((e) => {
    if (turn !== playTurn || superseded(e)) return;
    player.active = false;
    toast(errorText(e), true);
  });
}

export async function play(ratingKey: string, opts: PlayOptions = {}) {
  // La musique d'un autre appareil y continue ; elle reviendra dans la barre après la vidéo.
  release();
  // Une vidéo se regarde ici : la musique diffusée sur un appareil s'arrête.
  if (cast.device) {
    invoke("cast_stop").catch(() => {});
    cast.device = null;
  }
  reset(true);
  player.ratingKey = ratingKey;
  // Épisodes voisins et repères (intro, générique), chargés à part : la lecture démarre sans les attendre.
  invoke<{ prev: string | null; next: string | null }>("plex_adjacent", { ratingKey }).then(
    (a) => {
      if (player.ratingKey !== ratingKey) return;
      Object.assign(player, { prevKey: a.prev, nextKey: a.next });
      if (a.next) loadUpNext(ratingKey, a.next);
    },
    () => {},
  );
  invoke<{ kind: string; startMs: number; endMs: number }[]>("plex_markers", { ratingKey }).then(
    (m) => {
      if (player.ratingKey === ratingKey) player.markers = m;
    },
    () => {},
  );
  const streams = {
    audioStream: opts.audioStream ?? null,
    subtitleStream: opts.subtitleStream ?? null,
  };
  player.streams = streams;
  const mediaIndex = opts.mediaIndex ?? 0;
  player.mediaIndex = mediaIndex;
  // « Rechercher des sous-titres » : seulement si le compte a le droit d'en ajouter sur ce serveur.
  subtitleSearchInfo(ratingKey, mediaIndex).then(
    (s) => {
      if (player.ratingKey === ratingKey && player.mediaIndex === mediaIndex) player.subSearch = s;
    },
    () => {},
  );
  invoke<Previews | null>("video_previews", { ratingKey, mediaIndex }).then(
    (p) => {
      if (player.ratingKey === ratingKey && player.mediaIndex === mediaIndex) player.previews = p;
    },
    () => {},
  );
  const maxKbps = originalOnly ? null : player.quality || null;
  const startMs = opts.startMs ?? null;
  const turn = playTurn;
  /** Arrêtée ou remplacée pendant l'attente : la conversion que le serveur vient de lancer pour elle est libérée. */
  const stale = (session?: string) => {
    if (turn === playTurn) return false;
    if (session) invoke("stop_transcode", { session }).catch(() => {});
    return true;
  };
  try {
    // Qualité réduite : le serveur convertit, et le lecteur natif d'Android lit son flux.
    if (player.web && nativeVideo && maxKbps) {
      const s = await convert({ ratingKey, ...streams, maxKbps, mediaIndex });
      if (stale(s.session)) return;
      Object.assign(player, { session: s.session, title: s.title, subtitle: s.subtitle, duration: s.durationMs / 1000, native: true });
      markTranscoded();
      diag(`Maku : qualité réduite choisie (${maxKbps} kb/s), le serveur convertit`);
      web.startNativeStream(s.url, startMs ?? (opts.fromStart ? 0 : s.offsetMs), streams);
      return;
    }
    // Android, fichier que cet appareil n'a déjà pas pu lire tel quel : la conversion d'office, sans nouvel essai.
    const remembered = player.web && nativeVideo && !originalOnly ? conversionFor(fileKey(nav.serverId, ratingKey, mediaIndex)) : null;
    if (remembered) {
      const s = await convert({ ratingKey, ...streams, maxKbps: null, mediaIndex, copyVideo: remembered === "audio" });
      if (stale(s.session)) return;
      Object.assign(player, { session: s.session, title: s.title, subtitle: s.subtitle, duration: s.durationMs / 1000, native: true, autoConverted: true });
      markTranscoded();
      diag(`Maku : fichier déjà converti sur cet appareil (${remembered === "audio" ? "son seulement" : "image et son"}), le serveur convertit d'office`);
      web.startNativeStream(s.url, startMs ?? (opts.fromStart ? 0 : s.offsetMs), streams, remembered === "audio");
      return;
    }
    // Android, iPad et iPhone : le fichier d'origine, lu par le lecteur natif (le serveur ne convertit qu'en secours
    // sur Android, et jamais sur l'iPad et l'iPhone).
    if (player.web && nativeVideo) {
      const s = await invoke<NativeInfo>("native_video", { ratingKey, ...streams, fromStart: opts.fromStart ?? false, startMs, mediaIndex });
      if (stale()) return;
      Object.assign(player, { session: s.session, title: s.title, subtitle: s.subtitle, duration: s.durationMs / 1000, native: true });
      web.startNative(s, streams);
      return;
    }
    if (player.web) {
      const s = await convert({ ratingKey, ...streams, maxKbps, mediaIndex });
      if (stale(s.session)) return;
      Object.assign(player, { session: s.session, title: s.title, subtitle: s.subtitle, duration: s.durationMs / 1000 });
      markTranscoded();
      web.startVideo(s.url, (startMs ?? (opts.fromStart ? 0 : s.offsetMs)) / 1000);
      return;
    }
    const now = await invoke<{ session: string; title: string; subtitle: string | null; embedded: boolean; under: boolean }>("play", {
      ratingKey,
      ...streams,
      fromStart: opts.fromStart ?? false,
      maxKbps,
      startMs,
      mediaIndex,
    });
    if (stale()) return;
    Object.assign(player, now);
    if (maxKbps) markTranscoded();
  } catch (e) {
    // L'échec d'une lecture remplacée ne referme pas le lecteur de celle qui l'a remplacée.
    if (turn !== playTurn) return;
    player.active = false;
    if (superseded(e)) return;
    throw e;
  }
}

/** Fin de la lecture précédente, en route vers le serveur (téléphone, tablette). */
let farewell: Promise<unknown> = Promise.resolve();

/**
 * Demande une version convertie, une fois la fin de la lecture précédente reçue par le serveur (3 s au plus) : Plex coupe
 * les conversions de l'appareil en la recevant. Arrivée après, elle arrêtait la nouvelle, et l'écran restait noir.
 */
async function convert(args: Record<string, unknown>) {
  await Promise.race([farewell, new Promise((r) => setTimeout(r, 3000))]);
  return invoke<WebStreamInfo>("video_stream", args);
}

interface WebStreamInfo {
  session: string;
  url: string;
  title: string;
  subtitle: string | null;
  offsetMs: number;
  durationMs: number;
}

/** Vidéo convertie : ses pistes se choisissent parmi celles du serveur, en relançant la conversion. */
function markTranscoded() {
  player.transcoded = true;
  const key = player.ratingKey;
  const index = player.mediaIndex;
  invoke<{ audioTracks: Track[]; subtitleTracks: Track[]; versions: { audioTracks: Track[]; subtitleTracks: Track[] }[] }>(
    "plex_metadata",
    { ratingKey: key },
  ).then(
    (d) => {
      if (player.ratingKey !== key) return;
      const v = d.versions[index] ?? d;
      player.serverAudio = v.audioTracks;
      player.serverSubs = v.subtitleTracks;
    },
    () => {},
  );
}

/** Relance la vidéo en cours au même endroit, avec d'autres pistes ou une autre qualité. */
/** La vidéo est relancée au même endroit (autre piste, autre qualité) : ce n'est pas la fin d'une lecture. */
let restarting = false;

function restart(streams = player.streams) {
  if (!player.video || !player.ratingKey) return;
  const { ratingKey, prevKey, nextKey, upNext, markers, mediaIndex, previews, subSearch, title, subtitle, duration, position } = player;
  const startMs = Math.round(player.position * 1000);
  restarting = true;
  const done = play(ratingKey, { ...streams, startMs, mediaIndex });
  restarting = false;
  // Le titre, la progression, les épisodes voisins, les repères et les aperçus ne changent pas : pas de clignotement.
  Object.assign(player, { prevKey, nextKey, upNext, markers, previews, subSearch, title, subtitle, duration, position });
  return done;
}

/** Change la qualité de lecture (retenue pour les vidéos suivantes) et relance la vidéo en cours. */
export function setQuality(kbps: number) {
  if (kbps === player.quality) return;
  player.quality = kbps;
  try {
    localStorage.setItem("maku.quality", String(kbps));
  } catch {
    // Stockage indisponible : le choix vaut pour cette session.
  }
  return restart();
}

/**
 * Vidéo convertie parce que cet appareil ne lisait pas le fichier tel quel : on l'oublie, et la vidéo repart au même
 * endroit avec le fichier d'origine (« Originale » dans le menu de qualité).
 */
export function playOriginal() {
  if (!player.video || !player.ratingKey) return;
  forgetConversion(fileKey(nav.serverId, player.ratingKey, player.mediaIndex));
  diag("Maku : retour au fichier d'origine, demandé dans le menu de qualité");
  return restart();
}

/** Vidéo convertie : change de piste audio ou de sous-titres (0 : aucun) en relançant la conversion. */
export function setServerStream(kind: "audio" | "subtitle", id: number) {
  const streams = { ...player.streams };
  if (kind === "audio") streams.audioStream = id;
  else streams.subtitleStream = id;
  return restart(streams);
}

/**
 * Sous-titres tout juste ajoutés au titre sur le serveur (« Rechercher des sous-titres ») : la vidéo repart au même
 * endroit avec cette piste, que mpv, le lecteur d'Android ou la conversion du serveur chargent comme les autres. Le
 * choix est retenu, comme celui d'une piste du menu.
 */
export function useAddedSubtitle(stream: number) {
  rememberTrack(player.ratingKey, "subtitle", { stream });
  return setServerStream("subtitle", stream);
}

/**
 * Joue un artiste, un album, une playlist ou un titre ; `start` : titre par lequel commencer ;
 * `keys` : une sélection de titres à enchaîner (par ex. « Titres du moment »).
 */
export async function playMusic(
  ratingKey: string,
  opts: { start?: string; shuffle?: boolean; keys?: string[]; radio?: boolean } = {},
) {
  const wasExpanded = player.expanded && !player.video;
  notePlay(ratingKey);
  // Comme avec Chromecast : la nouvelle musique part sur l'appareil qui joue.
  if (remote.target) {
    remotePlay({ ratingKey, keys: opts.keys ?? [], start: opts.start ?? null, shuffle: opts.shuffle ?? false, radio: opts.radio ?? false });
    return;
  }
  const leaving = current() && { queue: shown().queue, index: shown().index };
  const { position, duration } = player;
  reset(false);
  if (leaving) Object.assign(player, { leaving, position, duration });
  player.shuffled = false;
  unshuffled = null;
  // Téléviseur : le lecteur plein écran s'ouvre, comme dans Plex.
  player.expanded = wasExpanded || device.tv;
  const turn = playTurn;
  try {
    const q = await invoke<{ session: string; tracks: QueueTrack[]; index: number }>(
      player.web || cast.device ? "music_queue" : "play_music",
      {
        ratingKey,
        keys: opts.keys ?? null,
        start: opts.start ?? null,
        shuffle: opts.shuffle ?? false,
        radio: opts.radio ?? false,
      },
    );
    // Arrêtée ou remplacée pendant l'attente du serveur : rien ne démarre.
    if (turn !== playTurn) return;
    player.session = q.session;
    player.queue = q.tracks;
    player.index = q.index;
    player.leaving = null;
    player.position = 0;
    player.duration = (q.tracks[q.index]?.durationMs ?? 0) / 1000;
    if (cast.device) await sendToCast(cast.device, q.index, 0);
    else if (player.web) web.playTrack(q.index);
  } catch (e) {
    if (turn !== playTurn) return;
    player.active = false;
    if (superseded(e)) return;
    throw e;
  }
}

/** La musique d'un autre appareil continue ici : la même file, au même endroit, avec sa répétition. */
export async function resumeMusic(keys: string[], start: number, position: number) {
  const { repeat, repeatOne, shuffled, expanded } = player;
  const leaving = player.queue.length && !player.video ? { queue: player.queue, index: player.index } : null;
  const { duration } = player;
  reset(false);
  Object.assign(player, { leaving, position, duration, expanded, shuffled });
  unshuffled = null;
  const turn = playTurn;
  const local = player.web || !!cast.device;
  try {
    const q = await invoke<{ session: string; tracks: QueueTrack[]; index: number }>("music_resume", {
      keys,
      index: start,
      positionMs: Math.round(position * 1000),
      launch: !local,
    });
    if (turn !== playTurn) return;
    Object.assign(player, { session: q.session, queue: q.tracks, index: q.index, leaving: null, duration: (q.tracks[q.index]?.durationMs ?? 0) / 1000 });
    if (cast.device) await sendToCast(cast.device, q.index, position);
    else if (player.web) {
      web.playTrack(q.index);
      web.command(["seek", position, "absolute"]);
      player.position = position;
    }
    if (repeat) mpv("set_property", "loop-playlist", "inf");
    if (repeatOne) mpv("set_property", "loop-file", "inf");
    Object.assign(player, { repeat, repeatOne });
  } catch (e) {
    if (turn !== playTurn || superseded(e)) return;
    player.active = false;
    throw e;
  }
}

/**
 * Bouton Répéter, comme dans Plex : un appui répète la file, un deuxième le titre en cours, un troisième
 * arrête de répéter.
 */
export function cycleRepeat() {
  const all = !player.repeat && !player.repeatOne;
  const one = player.repeat && !player.repeatOne;
  // Le bouton change tout de suite ; mpv (ou l'appareil) confirme ensuite le même état.
  player.repeat = all;
  player.repeatOne = one;
  mpv("set_property", "loop-playlist", all ? "inf" : "no");
  mpv("set_property", "loop-file", one ? "inf" : "no");
}

/** Libellé du bouton Répéter : ce qu'il fait en ce moment. */
export const repeatLabel = () => t(player.repeatOne ? "musicBar.repeatOne" : player.repeat ? "musicBar.repeatQueue" : "musicBar.repeat");

/** Ordre de la file avant l'aléatoire (clés des titres), pour le retrouver en le désactivant. */
let unshuffled: string[] | null = null;

/**
 * Bouton Aléatoire du lecteur : les titres à venir passent dans un ordre au hasard (le titre en cours et ceux
 * déjà écoutés restent à leur place) ; un second appui remet les titres à venir dans l'ordre d'origine.
 */
export function toggleShuffle() {
  if (remote.target) return remoteShuffle();
  const queue = player.queue;
  const head = player.index + 1;
  if (queue.length - head < 2 && !player.shuffled) {
    player.shuffled = !player.shuffled;
    return;
  }
  const rest = [...Array(queue.length - head).keys()].map((i) => i + head);
  if (!player.shuffled) {
    unshuffled = queue.map((t) => t.ratingKey);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
  } else {
    // Les titres à venir reprennent leur ordre d'avant ; ceux ajoutés depuis restent après, dans l'ordre actuel.
    const rank = new Map<string, number>();
    (unshuffled ?? []).forEach((k, i) => rank.has(k) || rank.set(k, i));
    const at = (i: number) => rank.get(queue[i].ratingKey) ?? Number.MAX_SAFE_INTEGER;
    rest.sort((a, b) => at(a) - at(b) || a - b);
    unshuffled = null;
  }
  reorderQueue([...Array(head).keys(), ...rest]);
  player.shuffled = !player.shuffled;
}

/** Nouvel ordre de la file (`order[k]` : position d'avant du titre placé en `k`), le titre en cours ne bougeant pas. */
function reorderQueue(order: number[]) {
  const old = player.queue.slice();
  player.queue = order.map((i) => old[i]);
  if (cast.device) invoke("cast_queue_order", { order }).catch(() => {});
  else if (!player.web) invoke("player_queue_order", { order }).catch(() => {});
}

/** Une musique est en cours (ou en pause) : la file peut s'allonger sans l'interrompre. */
/** La pochette d'un album vient d'être changée : ses morceaux déjà dans la file d'attente prennent la nouvelle. */
export async function albumCoverChanged(albumKey: string) {
  if (!player.queue.some((q) => q.albumKey === albumKey)) return;
  const cover = await api.metadata(albumKey).then((a) => a.poster, () => null);
  if (cover) for (const q of player.queue) if (q.albumKey === albumKey) q.cover = cover;
}

export const musicPlaying = () => player.active && !player.video && player.queue.length > 0;

/**
 * « Lire ensuite » (`next`) ou « Ajouter à la file d'attente » : les titres d'un titre, d'un album, d'un
 * artiste ou d'une playlist entrent dans la file sans couper le titre en cours. Sans musique en cours,
 * la lecture démarre avec eux.
 */
export async function addToQueue(ratingKey: string, next: boolean) {
  if (!musicPlaying()) {
    await playMusic(ratingKey);
    return;
  }
  const at = next ? player.index + 1 : player.queue.length;
  let tracks: QueueTrack[];
  if (remote.target) {
    // La file affichée suit celle de l'autre appareil, dès qu'il l'a complétée.
    remoteAdd({ ratingKey, next });
    tracks = await invoke<QueueTrack[]>("music_tracks", { ratingKey });
    toast(next ? t("queue.playNextDone", { count: tracks.length }) : t("queue.addedDone", { count: tracks.length }));
    return;
  }
  if (!player.web && !cast.device) {
    tracks = await invoke<QueueTrack[]>("player_queue_insert", { ratingKey, at });
  } else {
    tracks = await invoke<QueueTrack[]>("music_tracks", { ratingKey });
    if (cast.device) {
      const items = tracks.map((q) => ({ url: q.url, title: q.title, artist: q.artist, album: q.album, cover: q.cover }));
      await invoke("cast_queue_insert", { tracks: items, at });
    }
  }
  player.queue.splice(Math.min(at, player.queue.length), 0, ...tracks);
  toast(next ? t("queue.playNextDone", { count: tracks.length }) : t("queue.addedDone", { count: tracks.length }));
}

/** Glisser-déposer dans la file d'attente : le titre `from` passe à la position `to`. */
export function moveInQueue(from: number, to: number) {
  const len = player.queue.length;
  if (from === to || from < 0 || to < 0 || from >= len || to >= len) return;
  const [moved] = player.queue.splice(from, 1);
  player.queue.splice(to, 0, moved);
  const i = player.index;
  player.index = i === from ? to : from < i && to >= i ? i - 1 : from > i && to <= i ? i + 1 : i;
  if (remote.target) remoteMove(from, to);
  else if (cast.device) invoke("cast_queue_move", { from, to }).catch(() => {});
  else if (!player.web) invoke("player_queue_move", { from, to }).catch(() => {});
}

/** Dernier saut dans la vidéo : le chargement qui le suit est normal. */
let jumpedAt = -Infinity;
const AFTER_JUMP = 5000;

/** L'image attend la suite, ou repart. `buffering` est déjà vrai au démarrage : seul un arrêt en cours de route compte. */
function setBuffering(on: boolean) {
  if (on && !player.buffering && performance.now() - jumpedAt > AFTER_JUMP) player.rebuffers++;
  player.buffering = on;
}

/** Commande au lecteur, au format mpv (par ex. `["cycle", "pause"]`), quel que soit le moteur. */
export function mpv(...args: unknown[]) {
  if (args[0] === "seek") jumpedAt = performance.now();
  if (remote.target && !player.video) return Promise.resolve(remoteCommand(args));
  if (cast.device && !player.video) return Promise.resolve(castCommand(args));
  if (player.web) return Promise.resolve(web.command(args));
  return invoke<void>("player_command", { args }).catch(() => {});
}

/**
 * Vidéo figée (Android). Si le son partait tel quel vers la sortie audio avec le réglage automatique, c'est lui
 * qui bloque sur certaines TV : Maku retient « Décodé ici » pour cet appareil et relance aussitôt, avec un court
 * message à la place de celui du blocage.
 * Sinon, le message propose de réessayer, de passer 10 s ou de décoder le son.
 */
export function onStalled(s: { at: number; passthrough: boolean; bitstream?: boolean } | false) {
  if (s && s.bitstream && passthroughMode() === "auto") {
    setPassthroughMode("off");
    diag("Maku : lecture figée avec le son envoyé tel quel, « Décodé ici » est retenu sur cet appareil");
    notify({ kind: "info", title: t("player.decodeRemembered") });
    unstall("decodeAudio");
    return;
  }
  player.stalled = s ? { at: s.at / 1000, passthrough: s.passthrough } : null;
}

/** Lecteur natif : passe la vidéo en cours à la conversion du serveur, au même endroit (voir `fallback`). */
let transcodeNow: (() => void) | null = null;

/**
 * Vidéo figée (Android) : relancer au même endroit, décoder le son ici plutôt que l'envoyer à l'ampli, ou faire
 * convertir l'image et le son par le serveur (le fichier d'origine que l'appareil n'arrive pas à lire).
 */
export function unstall(how: "retry" | "decodeAudio" | "transcode") {
  player.stalled = null;
  if (how === "transcode") {
    diag(`Maku : conversion par le serveur demandée pendant le blocage (à ${Math.round(player.position)} s)`);
    transcodeNow?.();
    return;
  }
  if (player.native) bridge?.videoCommand?.(how, "");
}

/**
 * L'administrateur du serveur a arrêté cette lecture (tableau de bord, règle de pause…) : elle s'arrête, avec son message.
 * Sans cela, le serveur refuse le fichier et la vidéo se fige.
 */
function terminated(text: string) {
  diag("Maku : lecture arrêtée par l'administrateur du serveur");
  stop();
  notify({ kind: "error", title: t("player.terminatedTitle"), text: text || t("player.terminatedText") });
}

export function stop() {
  // La musique d'un autre appareil : c'est là-bas qu'elle s'arrête.
  if (remote.target) {
    remoteStop();
    hush(remote.target);
    release();
    return;
  }
  playTurn++;
  tellFinished();
  if (cast.device) {
    invoke("cast_stop").catch(() => {});
    cast.device = null;
  }
  endTranscode();
  if (player.web) web.teardown();
  else invoke("player_stop").catch(() => {});
  player.active = false;
  player.expanded = false;
}

// ---------- Chromecast (cast.rs) et AirPlay ----------
// L'état et les commandes de l'appareil sont dans player/cast.svelte.ts ; ici, ce qui touche la lecture locale.

export function showAirPlay() {
  web.airPlay();
}

/**
 * Envoie la musique en cours sur un appareil Chromecast, au même titre et au même endroit ; avec `null`,
 * la reprend sur cet appareil. La lecture locale s'arrête sans fermer le lecteur.
 */
export async function castTo(target: CastDevice | null) {
  const { index, position } = player;
  if (target) {
    if (!player.active || player.video || cast.device?.id === target.id) return;
    const wasCasting = !!cast.device;
    if (!wasCasting) stopLocal();
    await sendToCast(target, index, position);
    return;
  }
  if (!cast.device) return;
  invoke("cast_stop").catch(() => {});
  cast.device = null;
  if (!player.active || !player.queue.length) return;
  if (player.web) {
    web.playTrack(index);
    web.command(["seek", position, "absolute"]);
    return;
  }
  // Ordinateur : mpv repart avec la même file, sur le titre en cours.
  const q = await invoke<{ session: string; tracks: QueueTrack[]; index: number }>("play_music", {
    ratingKey: "",
    keys: player.queue.map((x) => x.ratingKey),
    start: player.queue[index]?.ratingKey ?? null,
    shuffle: false,
    radio: false,
  });
  Object.assign(player, { session: q.session, queue: q.tracks, index: q.index });
  setTimeout(() => invoke("player_command", { args: ["seek", position, "absolute"] }).catch(() => {}), 900);
}

/** Arrête la lecture locale sans fermer le lecteur (la diffusion prend le relais). */
function stopLocal() {
  endTranscode();
  if (player.web) web.teardown();
  else {
    // mpv signale sa fermeture : une session vide la fait ignorer.
    player.session = "";
    invoke("player_stop").catch(() => {});
  }
}

/** Titre précédent, ou retour au début du titre s'il joue depuis plus de 3 s. */
export function previous() {
  if (player.position > 3 || player.index === 0) mpv("seek", 0, "absolute");
  else mpv("playlist-prev");
}

export function next() {
  mpv("playlist-next");
}

// ---------- Lecteur intégré du système (mobile, TV) ----------

/** Lecture par les éléments <video> / <audio> de la page, avec le suivi Plex. */
const web = (() => {
  let media: HTMLMediaElement | null = null;
  let videoEl: HTMLVideoElement | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let hls: { destroy(): void } | null = null;
  let pending: { url: string; offset: number } | null = null;
  let reportTimer: ReturnType<typeof setInterval> | undefined;
  let reportedKey = "";
  let unbind: (() => void) | null = null;
  // Musique sans blanc : le titre suivant est chargé dans un second élément pendant la fin du titre en cours,
  // puis lancé juste avant la dernière milliseconde (le passage d'un élément à l'autre ne laisse pas de trou).
  let nextEl: HTMLAudioElement | null = null;
  let nextIndex = -1;
  /** Adresse chargée dans `nextEl`, telle que demandée : `nextEl.src` la rend normalisée, donc différente. */
  let nextUrl = "";
  let handoff: ReturnType<typeof setTimeout> | undefined;

  const followingIndex = () =>
    player.repeatOne ? -1 : player.index < player.queue.length - 1 ? player.index + 1 : player.repeat && player.queue.length > 1 ? 0 : -1;

  /** Pendant les 20 dernières secondes d'un titre : le suivant se charge, et l'enchaînement se prépare. */
  function prepareNext(el: HTMLMediaElement) {
    if (player.video || el !== audioEl || !Number.isFinite(el.duration)) return;
    const left = el.duration - el.currentTime;
    if (left > 20) return;
    const ni = followingIndex();
    if (ni < 0) return;
    // La file a pu changer (titre ajouté ou déplacé) : le suivant préparé doit être le bon.
    if (nextIndex !== ni || !nextEl || nextUrl !== player.queue[ni].url) {
      nextEl ??= new Audio();
      nextEl.preload = "auto";
      nextUrl = player.queue[ni].url;
      nextEl.src = nextUrl;
      nextEl.load();
      nextIndex = ni;
    }
    // Dernier quart de seconde, titre suivant prêt : on le lance à l'instant où celui-ci finit.
    if (left < 0.35 && !handoff && !el.paused && nextEl.readyState >= 3) {
      const from = player.index;
      handoff = setTimeout(() => {
        handoff = undefined;
        if (player.index === from && !player.video) playTrack(ni);
      }, Math.max(0, (left - 0.03) * 1000));
    }
  }
  // Lecteur natif : pistes demandées (pour le secours) et conversion du serveur en cours.
  let nativeStreams: { audioStream: number | null; subtitleStream: number | null } = { audioStream: null, subtitleStream: null };
  let fallbackTried = false;
  /** Le secours en cours ne convertit que le son (la vidéo d'origine est copiée). */
  let copyTried = false;
  let transcoding = false;
  /** Dernière reprise après une coupure : si le serveur coupe encore dans la minute, Maku essaie autrement. */
  let reopenedAt = -Infinity;

  const key = () => (player.video ? player.ratingKey : (player.queue[player.index]?.ratingKey ?? ""));

  /** Envoie la progression. Si l'administrateur du serveur a arrêté cette lecture, elle s'arrête ici aussi. */
  function report(state: "playing" | "paused" | "stopped", ratingKey = key()): Promise<unknown> {
    if (!ratingKey) return Promise.resolve();
    // Téléchargement : la progression est gardée sur l'appareil et renvoyée au serveur plus tard (offline.rs).
    // La musique hors ligne ne la note pas.
    if (player.session === OFFLINE_MUSIC) return Promise.resolve();
    if (player.offline) {
      const ms = Math.round(player.position * 1000);
      const watched = isFinished() || (player.duration > 0 && player.position / player.duration > 0.9);
      return invoke("offline_progress", { id: player.offline, positionMs: ms, watched }).catch(() => {});
    }
    const turn = playTurn;
    return invoke<string | null>("report_timeline", {
      ratingKey,
      playback: state,
      timeMs: Math.round(player.position * 1000),
      durationMs: Math.round(player.duration * 1000),
      session: player.session || null,
      watched: state === "stopped" && isFinished(),
    }).then((ended) => {
      if (typeof ended === "string" && state !== "stopped" && turn === playTurn && player.active) terminated(ended);
    }).catch((e) => {
      diag(`Maku : progression non envoyée (${state}) : ${String(e).replace(/https?:\/\/\S+/g, "(adresse)").slice(0, 200)}`);
      // Hors du Wi-Fi sans que Maku l'ait su (page en veille au moment du changement) : l'adresse est revérifiée.
      serverLost("progression non envoyée");
    });
  }

  function bind(el: HTMLMediaElement) {
    unbind?.();
    const on: [string, () => void][] = [
      ["timeupdate", () => (player.scrubbing || (player.position = el.currentTime), (player.buffering = false), prepareNext(el))],
      ["durationchange", () => Number.isFinite(el.duration) && el.duration > 0 && (player.duration = el.duration)],
      ["play", () => (player.paused = false)],
      ["pause", () => ((player.paused = true), report("paused"))],
      ["waiting", () => setBuffering(true)],
      ["playing", () => (player.buffering = false)],
      ["volumechange", () => ((player.volume = Math.round(el.volume * 100)), (player.muted = el.muted))],
      ["progress", () => el.buffered.length && (player.bufferedUntil = el.buffered.end(el.buffered.length - 1))],
      ["seeked", () => player.seeks++],
      ["ended", ended],
    ];
    for (const [ev, fn] of on) el.addEventListener(ev, fn);
    unbind = () => on.forEach(([ev, fn]) => el.removeEventListener(ev, fn));
    media = el;
    clearInterval(reportTimer);
    reportTimer = setInterval(() => report(player.paused ? "paused" : "playing"), 10000);
  }

  function ended() {
    if (player.video) {
      videoEnded();
      return;
    }
    if (player.repeatOne) playTrack(player.index);
    else if (player.index < player.queue.length - 1) playTrack(player.index + 1);
    else if (player.repeat) playTrack(0);
    else stop();
  }

  /** État publié par le lecteur natif (toutes les 500 ms, et à chaque changement). */
  type NativeEvent = {
    position?: number;
    duration?: number;
    buffered?: number;
    paused?: boolean;
    buffering?: boolean;
    volume?: number;
    tracks?: MpvTrack[];
    aid?: number | null;
    sid?: number | null;
    ended?: boolean;
    unsupported?: string;
    error?: string;
    /** Avec `error` : le serveur ne donne plus le fichier (réseau coupé, refus passager) ; l'appareil sait le lire. */
    network?: boolean;
    stalled?: { at: number; passthrough: boolean; bitstream?: boolean } | false;
    /** La mémoire de l'appareil s'effondre, Maku restant stable (MemoryGuard, PlaybackRules.kt). */
    memory?: { free: number; dropped: number };
  };

  /**
   * Mémoire de l'appareil qui s'effondre : un décodeur de l'appareil la consomme, et l'appareil va se figer. La vidéo
   * passe à la conversion complète du serveur (lue par un autre décodeur), sans rien demander ; si elle était déjà
   * convertie en entier, ou si c'est un téléchargement, elle s'arrête.
   */
  function memoryCollapse(m: { free: number; dropped: number }) {
    diag(`Maku : mémoire de l'appareil en chute (${m.free} Mo libres, ${m.dropped} Mo de moins)`);
    if (player.offline || (transcoding && !copyTried)) {
      notify({ kind: "error", title: t("player.memoryTitle"), text: t("player.memoryStopped") });
      stop();
      return;
    }
    notify({ kind: "info", title: t("player.memoryTitle"), text: t("player.memoryConverted") });
    fallback(false);
  }

  (globalThis as { __plexrVideo?: (e: NativeEvent) => void }).__plexrVideo = (e) => {
    if (!player.native) return;
    if (e.memory) return memoryCollapse(e.memory);
    if (e.stalled !== undefined) onStalled(e.stalled);
    if (e.ended) return videoEnded();
    if (e.unsupported !== undefined || e.error !== undefined) {
      // Codec ou format que l'appareil ne lit pas : le serveur convertit. Si seul le son pose problème,
      // d'abord en gardant la vidéo d'origine ; en cas d'échec, la conversion complète, comme avant.
      diag(`Maku : ${e.unsupported !== undefined ? `format non lisible ici (${e.unsupported})` : `erreur de lecture (${e.error})`}`);
      // Fichier téléchargé : pas de serveur à qui demander une conversion.
      if (player.offline) return stop();
      if (e.network) return void connectionLost();
      if (!fallbackTried) fallback(e.unsupported === "audio" && !player.quality);
      else if (copyTried) fallback(false);
      else stop();
      return;
    }
    if (e.position !== undefined && !player.scrubbing) player.position = e.position / 1000;
    if (e.duration) player.duration = e.duration / 1000;
    if (e.buffered !== undefined) player.bufferedUntil = e.buffered / 1000;
    if (e.paused !== undefined && e.paused !== player.paused) {
      player.paused = e.paused;
      if (e.paused) report("paused");
    }
    if (e.buffering !== undefined) setBuffering(e.buffering);
    if (e.volume !== undefined) player.volume = e.volume;
    if (e.tracks) player.tracks = e.tracks;
    if (e.aid !== undefined) player.aid = e.aid;
    if (e.sid !== undefined) player.sid = e.sid;
  };

  transcodeNow = () => void fallback(false);

  /**
   * Le serveur ne donne plus la vidéo : ce n'est pas la faute du fichier. Il est rouvert au même endroit, avec les mêmes
   * pistes (ses sous-titres gardent ainsi leur apparence, qu'une conversion incruste dans l'image). S'il coupe encore
   * dans la minute, la conversion prend le relais, sans être retenue pour les lectures suivantes.
   */
  async function connectionLost() {
    const { aid, sid, paused } = player;
    const turn = playTurn;
    // Arrêtée par l'administrateur : Plex refuse le fichier de la même façon. La réponse à la progression le dit.
    await Promise.race([report(paused ? "paused" : "playing"), new Promise((r) => setTimeout(r, 5000))]);
    if (turn !== playTurn || !player.native) return;
    const again = performance.now() - reopenedAt < 60_000;
    reopenedAt = performance.now();
    if (!again) return void (transcoding ? fallback(copyTried, true) : reopen(aid, sid));
    if (transcoding) stop();
    else fallback(false, true);
  }

  async function reopen(aid: number | null, sid: number | null) {
    const { ratingKey, mediaIndex, paused } = player;
    const known = player.tracks.length > 0;
    const startMs = Math.round(player.position * 1000);
    const turn = playTurn;
    diag(`Maku : le serveur ne donne plus le fichier, rouvert à ${Math.round(startMs / 1000)} s`);
    try {
      const s = await invoke<NativeInfo>("native_video", { ratingKey, ...nativeStreams, fromStart: false, startMs, mediaIndex });
      if (turn !== playTurn || !player.native) return;
      player.session = s.session;
      bridge!.videoOpen!(
        JSON.stringify({ passthrough: passthroughMode(), url: s.url, offsetMs: startMs, aid: known ? aid : s.aid, sid: known ? (sid ?? "no") : s.sid, subFiles: s.subFiles, paused }),
      );
    } catch (e) {
      diag(`Maku : fichier impossible à rouvrir (${String(e).replace(/https?:\/\/\S+/g, "(adresse)").slice(0, 200)})`);
      if (turn === playTurn) fallback(false, true);
    }
  }

  /** `network` : après une coupure du serveur ; le fichier n'est alors pas retenu comme illisible ici. */
  async function fallback(copyVideo: boolean, network = false) {
    // iPad et iPhone : rien n'est converti. La lecture s'arrête, et Maku dit pourquoi.
    if (originalOnly) {
      notify({ kind: "error", title: t("player.unplayableTitle"), text: t(network ? "player.unreachableText" : "player.unplayableText") });
      return stop();
    }
    // La conversion qui a échoué est arrêtée avant la suivante.
    if (transcoding && player.session) invoke("stop_transcode", { session: player.session }).catch(() => {});
    fallbackTried = true;
    copyTried = copyVideo;
    diag(copyVideo ? "Maku : secours, le serveur garde l'image et convertit le son" : "Maku : secours, le serveur convertit l'image et le son");
    const key = player.ratingKey;
    const turn = playTurn;
    try {
      const s = await invoke<{ session: string; url: string }>("video_stream", {
        ratingKey: key,
        ...nativeStreams,
        maxKbps: player.quality || null,
        mediaIndex: player.mediaIndex,
        copyVideo,
      });
      // Arrêtée ou remplacée entre-temps (même par le même titre) : la conversion tout juste lancée est libérée.
      if (turn !== playTurn || player.ratingKey !== key || !player.native) {
        invoke("stop_transcode", { session: s.session }).catch(() => {});
        return;
      }
      player.session = s.session;
      transcoding = true;
      markTranscoded();
      // Fichier que cet appareil ne lit pas tel quel : retenu, la prochaine lecture part directement en conversion. Une
      // qualité réduite choisie, ou un téléchargement, n'en disent rien.
      // Après une coupure non plus : la prochaine lecture reprend le fichier d'origine.
      if (!player.quality && !player.offline) {
        if (!network) rememberConversion(fileKey(nav.serverId, key, player.mediaIndex), copyVideo ? "audio" : "full");
        // Une conversion déjà en place avant la coupure garde sa raison.
        player.networkConverted = network && (!player.autoConverted || player.networkConverted);
        player.autoConverted = true;
      }
      bridge!.videoOpen!(JSON.stringify({ passthrough: passthroughMode(),  url: s.url, offsetMs: Math.round(player.position * 1000), aid: null, sid: "auto", subFiles: [] }));
    } catch (e) {
      diag(`Maku : secours impossible (${String(e).slice(0, 300)})`);
      if (turn === playTurn) stop();
    }
  }

  function nativeCommand(args: unknown[]) {
    const send = (name: string, value: unknown = "") => bridge!.videoCommand!(name, String(value));
    const [cmd, a, b] = args as [string, unknown, unknown];
    switch (cmd) {
      case "cycle":
        if (a === "pause") send("toggle");
        else if (a === "mute") send("mute", (player.muted = !player.muted) ? 1 : 0);
        break;
      case "seek":
        send(b === "absolute" ? "seek" : "seekBy", Math.round(Number(a) * 1000));
        player.seeks++;
        break;
      case "add":
        if (a === "volume") send("volume", Math.min(100, Math.max(0, player.volume + Number(b))));
        break;
      case "set_property":
        if (a === "volume") send("volume", Math.min(100, Number(b)));
        else if (a === "mute") send("mute", (player.muted = !!b) ? 1 : 0);
        else if (a === "aid" || a === "sid") send(a, b);
        break;
    }
  }

  async function load(el: HTMLVideoElement, url: string, offset: number) {
    el.addEventListener("loadedmetadata", () => offset > 0 && (el.currentTime = offset), { once: true });
    // Le lecteur d'Android et d'iOS lit le HLS nativement ; sinon hls.js s'en charge.
    if (el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = url;
    } else {
      const turn = playTurn;
      const { default: Hls } = await import("hls.js");
      // Arrêtée pendant le chargement de hls.js : rien à lire.
      if (turn !== playTurn) return;
      const h = new Hls();
      h.loadSource(url);
      h.attachMedia(el);
      hls = h;
    }
    el.play().catch(() => {});
  }

  return {
    /** L'élément <video> du lecteur plein écran s'enregistre ici à son affichage. */
    attachVideo(el: HTMLVideoElement) {
      videoEl = el;
      bind(el);
      if (pending) {
        load(el, pending.url, pending.offset);
        pending = null;
      }
    },

    startNative(s: NativeInfo, streams: { audioStream: number | null; subtitleStream: number | null }) {
      reportedKey = player.ratingKey;
      nativeStreams = streams;
      fallbackTried = false;
      copyTried = false;
      transcoding = false;
      reopenedAt = -Infinity;
      bridge!.videoOpen!(JSON.stringify({ passthrough: passthroughMode(),  url: s.url, offsetMs: s.offsetMs, aid: s.aid, sid: s.sid, subFiles: s.subFiles }));
      clearInterval(reportTimer);
      reportTimer = setInterval(() => report(player.paused ? "paused" : "playing"), 10000);
    },

    /**
     * Flux converti par le serveur (qualité réduite, ou fichier retenu), lu par le lecteur natif d'Android ;
     * `copyVideo` : seul le son est converti, l'image d'origine est gardée (une erreur passe alors à la conversion
     * complète).
     */
    startNativeStream(url: string, offsetMs: number, streams: { audioStream: number | null; subtitleStream: number | null }, copyVideo = false) {
      reportedKey = player.ratingKey;
      nativeStreams = streams;
      fallbackTried = true;
      copyTried = copyVideo;
      transcoding = true;
      reopenedAt = -Infinity;
      bridge!.videoOpen!(JSON.stringify({ passthrough: passthroughMode(),  url, offsetMs, aid: null, sid: "auto", subFiles: [] }));
      clearInterval(reportTimer);
      reportTimer = setInterval(() => report(player.paused ? "paused" : "playing"), 10000);
    },

    startVideo(url: string, offset: number) {
      reportedKey = player.ratingKey;
      if (videoEl) {
        bind(videoEl);
        load(videoEl, url, offset);
      } else {
        pending = { url, offset };
      }
    },

    playTrack(index: number) {
      if (reportedKey && reportedKey !== player.queue[index]?.ratingKey) report("stopped", reportedKey);
      const t = player.queue[index];
      if (!t) return;
      Object.assign(player, { index, position: 0, duration: t.durationMs / 1000, buffering: true });
      reportedKey = t.ratingKey;
      clearTimeout(handoff);
      handoff = undefined;
      if (nextEl && nextIndex === index && nextEl.src === t.url) {
        // Titre déjà chargé : les deux éléments échangent leur rôle, le son part aussitôt.
        const done = audioEl;
        audioEl = nextEl;
        if (done) {
          audioEl.volume = done.volume;
          audioEl.muted = done.muted;
        }
        bind(audioEl);
        audioEl.play().catch(() => {});
        done?.pause();
        nextEl = done;
        nextIndex = -1;
        return;
      }
      audioEl ??= new Audio();
      if (media !== audioEl) bind(audioEl);
      audioEl.src = t.url;
      audioEl.play().catch(() => {});
    },

    /** Traduit les commandes au format mpv pour l'élément <video> / <audio>. */
    command(args: unknown[]) {
      if (player.native) return nativeCommand(args);
      const el = media;
      const [cmd, a, b] = args as [string, unknown, unknown];
      if (!el) return;
      switch (cmd) {
        case "cycle":
          if (a === "pause") (el.paused ? el.play().catch(() => {}) : el.pause());
          else if (a === "mute") el.muted = !el.muted;
          break;
        case "seek":
          el.currentTime = Math.max(0, b === "absolute" ? Number(a) : el.currentTime + Number(a));
          break;
        case "add":
          if (a === "volume") el.volume = Math.min(1, Math.max(0, el.volume + Number(b) / 100));
          break;
        case "set_property":
          if (a === "volume") el.volume = Math.min(1, Number(b) / 100);
          else if (a === "mute") el.muted = !!b;
          else if (a === "playlist-pos") playTrack(Number(b));
          else if (a === "loop-playlist") player.repeat = b !== "no";
          else if (a === "loop-file") player.repeatOne = b !== "no";
          break;
        case "playlist-next":
          if (player.index < player.queue.length - 1) playTrack(player.index + 1);
          else if (player.repeat) playTrack(0);
          break;
        case "playlist-prev":
          if (player.index > 0) playTrack(player.index - 1);
          break;
      }
    },

    /** Arrête tout : dernière progression envoyée, conversion du serveur libérée. */
    teardown() {
      if (reportedKey) {
        const wasVideo = player.video;
        const sent = report("stopped", reportedKey);
        farewell = sent.catch(() => {});
        // Une vidéo terminée : les pages relisent l'état « vu » et la reprise, une fois le serveur prévenu.
        // Pas pour une simple relance : les pages rechargeaient tout à chaque changement de piste ou de qualité.
        if (wasVideo && !restarting) sent.finally(notifyPlaybackEnded);
      }
      reportedKey = "";
      clearInterval(reportTimer);
      unbind?.();
      unbind = null;
      hls?.destroy();
      hls = null;
      pending = null;
      clearTimeout(handoff);
      handoff = undefined;
      nextIndex = -1;
      nextUrl = "";
      for (const el of [videoEl, audioEl, nextEl]) {
        if (!el) continue;
        el.pause();
        el.removeAttribute("src");
        el.load();
      }
      if (player.native) {
        bridge?.videoClose?.();
        if (transcoding) invoke("stop_transcode", { session: player.session }).catch(() => {});
        transcoding = false;
      } else if (player.web && player.video && player.session) {
        invoke("stop_transcode", { session: player.session }).catch(() => {});
      }
      media = null;
    },

    detachVideo() {
      videoEl = null;
    },

    airPlay() {
      (audioEl as (HTMLAudioElement & { webkitShowPlaybackTargetPicker?: () => void }) | null)?.webkitShowPlaybackTargetPicker?.();
    },
  };

  function playTrack(index: number) {
    web.playTrack(index);
  }
})();

export const attachVideo = (el: HTMLVideoElement) => web.attachVideo(el);
export const detachVideo = () => web.detachVideo();

// ---------- Événements de mpv (ordinateur) ----------

listen<{ name: string; data: unknown }>("player-prop", ({ payload: { name, data } }) => {
  switch (name) {
    case "time-pos":
      if (typeof data === "number") {
        if (!player.scrubbing) player.position = data;
        player.buffering = false;
      }
      break;
    case "duration":
      if (typeof data === "number") player.duration = data;
      break;
    case "pause":
      player.paused = !!data;
      break;
    case "paused-for-cache":
      setBuffering(!!data);
      break;
    case "demuxer-cache-time":
      player.bufferedUntil = (data as number) ?? 0;
      break;
    case "volume":
      player.volume = (data as number) ?? 100;
      break;
    case "mute":
      player.muted = !!data;
      break;
    case "track-list":
      player.tracks = (data as MpvTrack[]) ?? [];
      break;
    case "aid":
      player.aid = typeof data === "number" ? data : null;
      break;
    case "sid":
      player.sid = typeof data === "number" ? data : null;
      break;
    case "playlist-pos":
      if (typeof data === "number" && data >= 0 && data < player.queue.length && data !== player.index) {
        player.index = data;
        player.position = 0;
        player.duration = player.queue[data].durationMs / 1000;
      }
      break;
    case "loop-playlist":
      player.repeat = data !== false && data !== "no";
      break;
    case "loop-file":
      player.repeatOne = data !== false && data !== "no";
      break;
    case "hwdec-current":
      player.hwdec = typeof data === "string" && data ? data : null;
      break;
    case "frame-drop-count":
      player.dropped = typeof data === "number" ? data : 0;
      break;
    case "video-params/aspect":
      if (typeof data === "number" && data > 0) player.aspect = data;
      break;
    case "vo-configured":
      // Un court délai laisse mpv peindre sa première image avant que la page ne s'efface.
      if (data === true) setTimeout(() => player.active && player.video && (player.videoReady = true), 150);
      else player.videoReady = false;
      break;
  }
});

// Une lecture remplacée signale sa fin après le démarrage de la suivante : on l'ignore.
listen<string>("player-stopped", ({ payload }) => {
  if (payload === player.session) {
    // mpv se ferme à la fin du fichier (et pas quand on l'arrête, `active` est alors déjà faux) : l'écran de fin.
    if (player.active && hasEndScreen() && player.position >= player.duration - 10) {
      endTranscode();
      player.endScreen = true;
      return;
    }
    endTranscode();
    player.transcoded = false;
    player.active = false;
    player.expanded = false;
  }
});

// ---------- Commandes venues de l'extérieur ----------

/**
 * Commande reçue d'ailleurs que la page : la notification de musique d'Android (MediaService.kt),
 * ou les touches multimédia du clavier sous Linux, que le bureau transmet par MPRIS (mpris.rs).
 */
export function mediaCommand(action: string) {
  if (!player.active) return;
  if (action === "play_pause") mpv("cycle", "pause");
  else if (action === "play" || action === "pause") {
    if (player.paused === (action === "play")) mpv("cycle", "pause");
  } else if (action === "next") {
    if (player.video) {
      if (player.nextKey) play(player.nextKey).catch((e) => toast(String(e), true));
    } else next();
  } else if (action === "previous") {
    if (player.video) {
      if (player.prevKey) play(player.prevKey).catch((e) => toast(String(e), true));
    } else previous();
  } else if (action === "stop") stop();
  else if (action === "shuffle") {
    if (!player.video) toggleShuffle();
  } else if (action.startsWith("seek:")) mpv("seek", Number(action.slice(5)) / 1000, "absolute");
}

// Ordinateur (mpv) : l'administrateur du serveur a arrêté la lecture.
listen<{ session: string; text: string }>("player-terminated", ({ payload }) => {
  if (player.active && payload.session === player.session) terminated(payload.text);
}).catch(() => {});

type ServerCommand =
  | { kind: "message"; server: string; title: string | null; text: string; ms: number | null }
  | { kind: "media"; action: string; other: boolean };

/** Message de l'administrateur : une carte pendant la durée qu'il a choisie ; sans durée, un panneau qui attend « OK ». */
function serverMessage(m: Extract<ServerCommand, { kind: "message" }>) {
  const { ms } = m;
  if (!ms) {
    nav.serverMessages.push({ server: m.server, title: m.title, text: m.text });
    return;
  }
  const show = () =>
    notify({ kind: "info", icon: "message", title: m.title ?? t("player.serverMessage", { server: m.server }), text: m.text, stay: ms });
  if (document.visibilityState === "visible") return show();
  // Maku n'est pas à l'écran (musique de fond) : le message attend qu'on y revienne.
  const back = () => {
    if (document.visibilityState !== "visible") return;
    document.removeEventListener("visibilitychange", back);
    show();
  };
  document.addEventListener("visibilitychange", back);
}

// Tableau de bord d'un serveur Jellyfin ou Emby (jellyfin_remote.rs).
listen<ServerCommand>("server-command", ({ payload: c }) => {
  if (c.kind === "message") serverMessage(c);
  else if (!player.active) return;
  else if (c.action === "stop" && c.other) terminated("");
  else mediaCommand(c.action);
}).catch(() => {});

listen<string>("media-command", (e) => mediaCommand(e.payload)).catch(() => {});

/**
 * Télécommandes à touches séparées (lecture, pause, arrêt, retour et avance rapides) : elles n'avaient aucun effet,
 * seule la touche lecture / pause étant gérée. Vaut pour la vidéo comme pour la musique. Renvoie vrai si la touche
 * a été prise en compte.
 */
export function mediaKey(key: string): boolean {
  if (!player.active) return false;
  switch (key) {
    case "MediaPlay":
      if (player.paused) mpv("cycle", "pause");
      return true;
    case "MediaPause":
      if (!player.paused) mpv("cycle", "pause");
      return true;
    case "MediaStop":
      stop();
      return true;
    case "MediaRewind":
      mpv("seek", -10, "relative");
      return true;
    case "MediaFastForward":
      mpv("seek", 30, "relative");
      return true;
  }
  return false;
}

if (typeof window !== "undefined") {
  window.addEventListener("keydown", (e) => {
    if (mediaKey(e.key)) e.preventDefault();
  });
}

const android = (globalThis as { PlexrDevice?: { mediaUpdate?(json: string): void; mediaStop?(): void } }).PlexrDevice;
if (android?.mediaUpdate) {
  (globalThis as { __plexrMedia?: (action: string) => void }).__plexrMedia = (action) => {
    mediaCommand(action);
  };
}
