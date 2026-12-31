// Musique entre appareils : ce que jouent les autres appareils du même compte (Maku Server, voir remote.rs), et l'état du
// lecteur quand il montre la musique de l'un d'eux. La barre et le lecteur ne changent pas : `player` reflète l'autre
// appareil, et les commandes partent vers lui au lieu du lecteur d'ici. Les échanges sont dans lib/remoteLink.svelte.ts.

import { invoke } from "@tauri-apps/api/core";
import type { QueueTrack } from "../api";
import { t } from "../i18n";
import { toast } from "../nav.svelte";
import { player } from "./state.svelte";

export type Kind = "pc" | "mac" | "phone" | "tablet" | "tv" | "other";

/** Ce que joue un appareil (voir `Playing`, server/src/remote.rs). `keys` : la file à partir du titre `offset`. */
export interface Playing {
  keys: string[];
  offset: number;
  index: number;
  total: number;
  title: string;
  artist: string | null;
  position: number;
  duration: number;
  paused: boolean;
  volume: number;
  muted: boolean;
  repeat: number;
  shuffled: boolean;
}

export interface RemoteDevice {
  id: string;
  name: string;
  kind: Kind;
  playing: Playing | null;
  /** Instant (horloge de cette page) où `playing.position` était juste. */
  at: number;
}

/** Une musique à jouer sur un autre appareil. */
export interface Music {
  ratingKey?: string;
  keys?: string[];
  start?: string | null;
  index?: number;
  position?: number;
  shuffle?: boolean;
  radio?: boolean;
  next?: boolean;
}

/** Session du lecteur quand il montre la musique d'un autre appareil : les événements du lecteur d'ici l'ignorent. */
const SESSION = "remote";

export const remote = $state({
  /** Les autres appareils où Maku est ouvert. */
  devices: [] as RemoteDevice[],
  /** Celui dont le lecteur montre la musique ; `null` : le lecteur d'ici. */
  target: null as string | null,
});

export const remoteId = (() => {
  const make = () => crypto.randomUUID();
  try {
    const kept = localStorage.getItem("maku.remoteId");
    if (kept) return kept;
    const id = make();
    localStorage.setItem("maku.remoteId", id);
    return id;
  } catch {
    return make();
  }
})();

const target = () => remote.devices.find((d) => d.id === remote.target) ?? null;

/** Le nom d'un appareil : sa sorte, et son modèle s'il y en a deux de la même. */
export function remoteName(id: string | null): string {
  const d = remote.devices.find((x) => x.id === id);
  if (!d) return "";
  const kind = t(`remote.kind.${d.kind}`);
  return d.name && remote.devices.some((x) => x.id !== id && x.kind === d.kind) ? `${kind} (${d.name})` : kind;
}

/** Appareil dont la musique vient d'être arrêtée d'ici : une nouvelle déjà en route ne la ramène pas. */
let quiet: { id: string; until: number } | null = null;

export function hush(id: string) {
  quiet = { id, until: performance.now() + 3000 };
  const d = remote.devices.find((x) => x.id === id);
  if (d) d.playing = null;
}

export const hushed = (id: string) => quiet?.id === id && quiet.until > performance.now();

// ---------- Montrer la musique de l'autre appareil ----------

/** Volume d'ici, rendu au lecteur quand il ne montre plus l'autre appareil. */
let own: { volume: number; muted: boolean } | null = null;
/** Titres déjà connus ; `null` : le serveur ne les a pas. */
const known = new Map<string, QueueTrack | null>();
let shownQueue = "";
/** Ce qui vient d'être changé ici : l'état reçu avant que l'autre appareil n'obéisse ne l'annule pas. */
const held: Partial<Record<"paused" | "position" | "volume" | "index" | "queue" | "repeat" | "shuffled", number>> = {};
const HOLD = 1500;
const hold = (what: keyof typeof held) => (held[what] = performance.now() + HOLD);
const free = (what: keyof typeof held) => (held[what] ?? 0) < performance.now();

/** Où en est le morceau de cet appareil, à cet instant. */
export function livePosition(d: RemoteDevice): number {
  const p = d.playing;
  if (!p) return 0;
  const at = p.position + (p.paused ? 0 : (performance.now() - d.at) / 1000);
  return p.duration > 0 ? Math.min(p.duration, at) : at;
}

const blank = (key: string): QueueTrack =>
  ({ ratingKey: key, title: "—", artist: null, artistKey: null, album: null, albumKey: null, cover: null, durationMs: 0, url: "" });

function tracksOf(p: Playing): QueueTrack[] {
  return p.keys.map((key, i) => {
    const track = known.get(key);
    if (track) return { ...track };
    const current = p.offset + i === p.index;
    return current ? { ...blank(key), title: p.title, artist: p.artist, durationMs: p.duration * 1000 } : blank(key);
  });
}

/** Les titres de la file, demandés au serveur avec l'accès de cet appareil. */
async function learn(p: Playing) {
  const missing = [...new Set(p.keys)].filter((k) => k && !known.has(k));
  if (!missing.length) return;
  if (known.size > 3000) known.clear();
  try {
    const found = await invoke<QueueTrack[]>("music_tracks_of", { keys: missing });
    for (const k of missing) known.set(k, null);
    for (const track of found) known.set(track.ratingKey, track);
  } catch {
    // Serveur injoignable : les titres seront redemandés au prochain changement.
    return;
  }
  shownQueue = "";
  refresh();
}

/** Le lecteur prend l'état de l'appareil montré. Rappelé deux fois par seconde : la position avance entre deux nouvelles. */
export function refresh() {
  const d = target();
  const p = d?.playing;
  if (!d || !p) return;
  const queue = `${p.offset}:${p.keys.join()}`;
  if (free("queue") && queue !== shownQueue) {
    shownQueue = queue;
    player.queue = tracksOf(p);
    void learn(p);
  }
  if (free("index") && free("queue")) {
    const index = Math.min(Math.max(0, p.index - p.offset), Math.max(0, p.keys.length - 1));
    if (player.index !== index) player.index = index;
  }
  if (free("position") && free("index") && !player.scrubbing) player.position = livePosition(d);
  if (free("index")) player.duration = p.duration;
  if (free("paused")) player.paused = p.paused;
  if (free("volume")) Object.assign(player, { volume: p.volume, muted: p.muted });
  if (free("repeat")) Object.assign(player, { repeat: p.repeat === 1, repeatOne: p.repeat === 2 });
  if (free("shuffled")) player.shuffled = p.shuffled;
}

/** Le lecteur montre la musique de cet appareil. Rien ne doit jouer ici. */
export function follow(id: string) {
  if (remote.target === id) return refresh();
  if (!remote.target) own = { volume: player.volume, muted: player.muted };
  for (const what of Object.keys(held)) delete held[what as keyof typeof held];
  shownQueue = "";
  remote.target = id;
  Object.assign(player, { active: true, video: false, session: SESSION, offline: "", leaving: null, buffering: false, endScreen: false, title: "", ratingKey: "" });
  refresh();
}

/** Le lecteur redevient celui d'ici, sans rien arrêter sur l'autre appareil. `keep` : une autre musique va suivre. */
export function release(keep = false) {
  if (!remote.target) return;
  remote.target = null;
  if (own) Object.assign(player, own);
  own = null;
  Object.assign(player, { session: "", active: keep && player.active, expanded: keep && player.expanded, repeat: false, repeatOne: false, shuffled: false });
}

// ---------- Commander l'autre appareil ----------

export async function order(to: string, action: string, more: { value?: number; target?: number; music?: Music; from?: string } = {}) {
  const { from = remoteId, value = null, target = null, music = null } = more;
  const sent = await invoke<boolean>("remote_command", { order: { from, to, action, value, target, music } });
  if (!sent) throw new Error(t("remote.lost"));
}

function send(action: string, more: Parameters<typeof order>[2] = {}) {
  const to = remote.target;
  if (!to) return;
  order(to, action, more).catch(() => toast(t("remote.lost"), true));
}

// Le volume glissé donne des dizaines de valeurs : une au plus toutes les 120 ms, la dernière toujours envoyée.
let volumeTimer: ReturnType<typeof setTimeout> | undefined;
let volumeWanted: number | null = null;
function sendVolume(v: number) {
  volumeWanted = v;
  if (volumeTimer) return;
  const flush = () => {
    volumeTimer = undefined;
    if (volumeWanted === null) return;
    send("volume", { value: volumeWanted });
    volumeWanted = null;
    volumeTimer = setTimeout(flush, 120);
  };
  flush();
}

const base = () => target()?.playing?.offset ?? 0;

/** Les commandes au format mpv, traduites pour l'autre appareil. L'affichage change tout de suite. */
export function remoteCommand(args: unknown[]) {
  const [cmd, a, b] = args as [string, unknown, unknown];
  const volume = (v: number) => {
    hold("volume");
    sendVolume((player.volume = Math.min(130, Math.max(0, v))));
  };
  const jump = (to: number) => {
    hold("index");
    Object.assign(player, { index: to, position: 0, duration: (player.queue[to]?.durationMs ?? 0) / 1000 });
  };
  switch (cmd) {
    case "cycle":
      if (a === "pause") {
        hold("paused");
        hold("position");
        player.paused = !player.paused;
        send("toggle", { value: player.paused ? 1 : 0 });
      } else if (a === "mute") {
        hold("volume");
        player.muted = !player.muted;
        send("mute", { value: player.muted ? 1 : 0 });
      }
      break;
    case "seek": {
      hold("position");
      const to = Math.max(0, b === "absolute" ? Number(a) : player.position + Number(a));
      player.position = player.duration > 0 ? Math.min(player.duration, to) : to;
      send("seek", { value: player.position });
      break;
    }
    case "add":
      if (a === "volume") volume(player.volume + Number(b));
      break;
    case "set_property":
      if (a === "volume") volume(Number(b));
      else if (a === "mute") {
        hold("volume");
        send("mute", { value: (player.muted = !!b) ? 1 : 0 });
      } else if (a === "playlist-pos") {
        jump(Number(b));
        send("jump", { value: Number(b) + base() });
      } else if (a === "loop-playlist") {
        hold("repeat");
        player.repeat = b !== "no";
      } else if (a === "loop-file") {
        // Le bouton Répéter règle les deux, celle-ci en dernier : une seule commande part.
        hold("repeat");
        player.repeatOne = b !== "no";
        send("repeat", { value: player.repeatOne ? 2 : player.repeat ? 1 : 0 });
      }
      break;
    case "playlist-next":
      if (player.index < player.queue.length - 1) jump(player.index + 1);
      send("next");
      break;
    case "playlist-prev":
      if (player.index > 0) jump(player.index - 1);
      send("previous");
      break;
  }
}

export function remoteShuffle() {
  hold("shuffled");
  player.shuffled = !player.shuffled;
  send("shuffle", { value: player.shuffled ? 1 : 0 });
}

/** Déplace un titre de la file de l'autre appareil (déjà déplacé dans celle affichée). */
export function remoteMove(from: number, to: number) {
  hold("queue");
  shownQueue = "";
  send("move", { value: from + base(), target: to + base() });
}

export const remotePlay = (music: Music) => send("play", { music });
export const remoteAdd = (music: Music) => send("add", { music });
export const remoteStop = () => send("stop");
