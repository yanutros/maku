// Apparence, décalage et synchronisation des sous-titres pendant la lecture : ce que l'utilisateur a choisi, et ce que
// la piste en cours permet. L'envoi au lecteur (mpv, Android) est dans player.svelte.ts, celui au serveur dans le Rust.
//
// L'apparence et le décalage ne touchent que cet appareil. Plex sait enregistrer un décalage sur la piste elle-même,
// mais il vaudrait pour tous les comptes : Maku garde le sien ici, et n'a besoin d'aucun droit.

import { player, type MpvTrack } from "./state.svelte";

export const SUBTITLE_COLORS = ["#ffffff", "#d3d3d3", "#ffff00", "#ffa500", "#00ff00", "#00ffff", "#ff8ad8"] as const;
export const SUBTITLE_POSITIONS = ["bottom", "center", "top"] as const;
/** Tailles, en pour cent (les mêmes que dans src-tauri/src/tracks.rs). */
export const SUBTITLE_SIZES = [50, 75, 100, 150, 200] as const;
/** Pas et limite du décalage, en ms. */
export const OFFSET_STEP = 100;
export const OFFSET_MAX = 60_000;

export type SubtitlePosition = (typeof SUBTITLE_POSITIONS)[number];

const COLOR = "maku.subColor";
const POSITION = "maku.subPosition";
export const SIZE_KEY = "maku.subSize";
export const SYNC_KEY = "maku.subSync";
const OFFSETS = "maku.subOffsets";
/** Sous-titres dont le décalage est gardé : au-delà, les plus anciens sont oubliés. */
const KEPT = 200;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}

const known = <T>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback);

/** L'apparence choisie, et la synchronisation automatique (Plex). Vaut pour toutes les vidéos. */
export const subStyle = $state({
  color: known<string>(SUBTITLE_COLORS, read(COLOR), "#ffffff"),
  position: known<SubtitlePosition>(SUBTITLE_POSITIONS, read(POSITION), "bottom"),
  size: known<number>(SUBTITLE_SIZES, Number(read(SIZE_KEY)), 100),
  sync: read(SYNC_KEY) === "1",
});

export function setSubtitleColor(color: string) {
  subStyle.color = color;
  write(COLOR, color);
}

export function setSubtitlePosition(position: SubtitlePosition) {
  subStyle.position = position;
  write(POSITION, position);
}

export function saveSubtitleSize(size: number) {
  subStyle.size = size;
  write(SIZE_KEY, String(size));
}

export function saveSubtitleSync(on: boolean) {
  subStyle.sync = on;
  write(SYNC_KEY, on ? "1" : "0");
}

/**
 * Nature d'une piste, d'après son format : `image` (Blu-ray, DVD : des images, rien à recolorer), `styled` (ASS : sa
 * mise en forme fait partie du sous-titre, seule sa taille se règle) ou `plain` (du texte).
 */
export function subtitleKind(codec: string | undefined): "image" | "styled" | "plain" {
  const c = (codec ?? "").toLowerCase();
  if (/pgs|vobsub|dvd|dvb|xsub/.test(c)) return "image";
  return /^ass$|ssa/.test(c) ? "styled" : "plain";
}

export const currentSubtitle = (): MpvTrack | null => player.tracks.find((t) => t.type === "sub" && t.id === player.sid) ?? null;

/** Le sous-titre affiché, par son identifiant sur le serveur ; `null` : aucun, ou pas su. */
export function subtitleStream(): number | null {
  if (player.transcoded) return (player.streams.subtitleStream ?? player.serverSubs.find((t) => t.selected)?.id) || null;
  return player.sid === null ? null : (player.subSearch?.tracks?.[player.sid - 1]?.id ?? null);
}

/** Le serveur sait caler cette piste sur les voix (Plex seulement). */
export const canSync = (id: number | null) => id !== null && !!player.subSearch?.tracks?.some((t) => t.id === id && t.autoSync);

/** Ce que le sous-titre en cours laisse régler, et pourquoi le reste ne l'est pas. */
export function subtitleAbility() {
  // Converti par le serveur, le sous-titre fait partie de l'image ; Plex sait en changer la taille.
  if (player.transcoded) {
    const size = !!player.subSearch?.tracks;
    return { color: false, position: false, size, offset: false, note: size ? ("burnedSize" as const) : ("burned" as const) };
  }
  const track = currentSubtitle();
  const kind = track ? subtitleKind(track.codec) : "plain";
  return {
    color: kind === "plain",
    position: kind === "plain",
    size: kind !== "image",
    offset: !!track,
    note: kind === "plain" ? null : kind,
  };
}

// ---------- Décalage : propre à chaque sous-titre de chaque fichier ----------

function loadOffsets(): Record<string, number> {
  try {
    const saved: unknown = JSON.parse(read(OFFSETS) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(Object.entries(saved).filter(([, v]) => Number.isFinite(v) && Math.abs(v) <= OFFSET_MAX));
  } catch {
    return {};
  }
}

const offsets = $state({ byTrack: loadOffsets() });

/** `file` : le fichier lu (voir `fileKey`) ; la piste, par ce qui la décrit, son numéro pouvant changer. */
function offsetKey(file: string): string | null {
  const t = currentSubtitle();
  return t && [file, t.lang, t.title, t.codec].map((v) => v ?? "").join("|");
}

export function subtitleOffset(file: string): number {
  const key = offsetKey(file);
  return (key && offsets.byTrack[key]) || 0;
}

export function saveSubtitleOffset(file: string, ms: number) {
  const key = offsetKey(file);
  if (!key) return;
  const rest = Object.entries(offsets.byTrack).filter(([k]) => k !== key);
  const value = Math.max(-OFFSET_MAX, Math.min(OFFSET_MAX, Math.round(ms)));
  if (value) rest.push([key, value]);
  offsets.byTrack = Object.fromEntries(rest.slice(-KEPT));
  write(OFFSETS, JSON.stringify(offsets.byTrack));
}
