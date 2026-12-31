// Musique entre appareils : cet appareil se présente à Maku Server et dit ce qu'il joue, reçoit ce que jouent les autres,
// et exécute leurs commandes. Rien n'est échangé si le serveur n'a pas de Maku Server qui le propose, ni quand Maku est
// en arrière-plan sur un téléphone où rien ne joue.

import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import { errorText } from "./api";
import { device } from "./device";
import { nav, toast } from "./nav.svelte";
import {
  addToQueue, cycleRepeat, livePosition, moveInQueue, mpv, musicPlaying, OFFLINE_MUSIC, order, player, playMusic, refresh, release,
  follow, hush, hushed, remote, remoteId, resumeMusic, stop, toggleShuffle, type Kind, type Music, type Playing, type RemoteDevice,
} from "./player.svelte";

/** Titres envoyés : une fenêtre autour du titre en cours (Maku Server en accepte 300). */
const WINDOW = 300;
const BEFORE = 50;
/** Sans Maku Server qui le propose, la question est reposée à ce rythme. */
const RETRY = 5 * 60_000;

interface Command {
  from: string;
  action: string;
  value: number | null;
  target: number | null;
  music: Music | null;
}
interface News {
  unknown?: boolean;
  version: number;
  devices: (Omit<RemoteDevice, "at"> & { age: number })[];
  commands: Command[];
}

/** La sorte de cet appareil. */
export function kind(): Kind {
  if (device.phone) return "phone";
  if (device.tablet) return "tablet";
  return device.os === "macos" ? "mac" : "pc";
}

/** Une musique joue ici (et non sur l'appareil montré). */
const here = () => musicPlaying() && !remote.target;

/** Ce que joue cet appareil ; `undefined` : une musique se prépare, l'état d'avant reste valable. */
function snapshot(): Playing | null | undefined {
  if (!player.active || player.video || remote.target || player.session === OFFLINE_MUSIC) return null;
  if (!player.queue.length) return undefined;
  const offset = Math.max(0, Math.min(player.index - BEFORE, player.queue.length - WINDOW));
  const track = player.queue[player.index];
  return {
    keys: player.queue.slice(offset, offset + WINDOW).map((q) => q.ratingKey),
    offset,
    index: player.index,
    total: player.queue.length,
    title: track?.title ?? "",
    artist: track?.artist ?? null,
    position: Math.max(0, untrack(() => player.position)),
    duration: Math.max(0, player.duration || 0),
    paused: player.paused,
    volume: player.volume,
    muted: player.muted,
    repeat: player.repeatOne ? 2 : player.repeat ? 1 : 0,
    shuffled: player.shuffled,
  };
}

// ---------- Ce que cet appareil dit ----------

/** Maku Server a répondu, et le propose. */
let linked = false;
let sending: Promise<void> | null = null;
let again = false;
/** Dernière position dite, pour voir un saut dans le morceau. */
let told: { position: number; at: number; paused: boolean } | null = null;

async function announce(): Promise<boolean> {
  const playing = snapshot();
  if (playing === undefined) return true;
  told = playing && { position: playing.position, at: performance.now(), paused: playing.paused };
  return invoke<boolean>("remote_state", { device: remoteId, kind: kind(), playing });
}

/** Un envoi à la fois ; ce qui change pendant l'envoi part juste après. */
function tell() {
  if (!linked) return;
  if (sending) {
    again = true;
    return;
  }
  sending = announce()
    .then(() => {}, () => {})
    .finally(() => {
      sending = null;
      if (again) {
        again = false;
        tell();
      }
    });
}

// ---------- Ce que disent les autres ----------

/** Rien ne joue ici : le lecteur montre la musique d'un autre appareil, celle qui joue avant celle en pause. */
function settle() {
  if (remote.target) {
    if (remote.devices.some((d) => d.id === remote.target && d.playing)) return refresh();
    release();
  }
  if (player.active) return;
  const playing = remote.devices.filter((d) => d.playing);
  const next = playing.find((d) => !d.playing!.paused) ?? playing[0];
  if (next) follow(next.id);
}

function accept(news: News) {
  const now = performance.now();
  remote.devices = news.devices.map(({ age, ...d }) => ({
    ...d,
    playing: hushed(d.id) ? null : d.playing,
    at: now - age,
  }));
  settle();
  for (const c of news.commands) void obey(c).catch((e) => toast(errorText(e), true));
}

async function obey(c: Command) {
  const music = c.music ?? {};
  if (c.action === "play") {
    release(true);
    return playMusic(music.ratingKey ?? "", { keys: music.keys?.length ? music.keys : undefined, start: music.start ?? undefined, shuffle: music.shuffle, radio: music.radio });
  }
  if (c.action === "resume") return takeOver(music, c.from);
  if (!here()) return;
  const v = c.value ?? 0;
  switch (c.action) {
    case "toggle":
      if (c.value === null || player.paused !== !!v) mpv("cycle", "pause");
      break;
    // Un autre appareil prend la suite : il préviendra (« stop ») quand sa musique est prête.
    case "take":
      if (!player.paused) mpv("cycle", "pause");
      break;
    case "stop": {
      const last = snapshot();
      stop();
      // La musique continue là-bas : elle reste affichée, sans attendre sa première nouvelle.
      const d = remote.devices.find((x) => x.id === c.from);
      if (v === 1 && d) {
        d.playing ??= last ? { ...last, paused: false } : null;
        if (d.playing) follow(d.id);
      }
      break;
    }
    case "next":
      mpv("playlist-next");
      break;
    case "previous":
      mpv("playlist-prev");
      break;
    case "seek":
      mpv("seek", v, "absolute");
      break;
    case "volume":
      mpv("set_property", "volume", v);
      if (player.muted && v > 0) mpv("set_property", "mute", false);
      break;
    case "mute":
      if (player.muted !== !!v) mpv("cycle", "mute");
      break;
    case "jump":
      if (v < player.queue.length) mpv("set_property", "playlist-pos", v);
      break;
    case "repeat":
      for (let i = 0; i < 3 && (player.repeatOne ? 2 : player.repeat ? 1 : 0) !== v; i++) cycleRepeat();
      break;
    case "shuffle":
      if (player.shuffled !== !!v) toggleShuffle();
      break;
    case "move":
      moveInQueue(v, c.target ?? v);
      break;
    case "add":
      return addToQueue(music.ratingKey ?? "", !!music.next);
  }
}

// ---------- Changer d'appareil ----------

/** La musique de l'appareil `from` continue ici, au même endroit ; il se tait quand elle est prête. */
async function takeOver(music: Music, from: string) {
  const d = remote.devices.find((x) => x.id === from);
  release(true);
  await order(from, "take").catch(() => {});
  try {
    await resumeMusic(music.keys ?? [], music.index ?? 0, music.position ?? 0);
  } catch (e) {
    // Rien n'a démarré ici : elle reprend là-bas.
    order(from, "toggle", { value: 0 }).catch(() => {});
    settle();
    throw e;
  }
  if (d) hush(d.id);
  await order(from, "stop", { value: 1 }).catch(() => {});
}

const musicOf = (p: Playing, position: number): Music => ({ keys: p.keys, index: p.index - p.offset, position });

/** « Écouter ici » : la musique affichée, qui joue ailleurs, passe sur cet appareil. */
export async function listenHere() {
  const d = remote.devices.find((x) => x.id === remote.target);
  if (!d?.playing) return;
  await takeOver(musicOf(d.playing, livePosition(d)), d.id);
}

/** Choix d'un autre appareil : la musique affichée continue là-bas. Rien d'ici, et il joue déjà : le lecteur la montre. */
export async function listenOn(id: string) {
  if (id === remote.target) return;
  const from = remote.devices.find((x) => x.id === remote.target);
  const playing = from ? from.playing : snapshot();
  if (!playing) return;
  const position = from ? livePosition(from) : player.position;
  await order(id, "resume", { from: from?.id ?? remoteId, music: musicOf(playing, position) });
}

// ---------- La boucle ----------

let turn = 0;
let wake: (() => void) | null = null;

/** Un autre serveur ou un autre compte : on oublie les appareils d'avant, et on repart de zéro. */
export function relink() {
  turn++;
  linked = false;
  remote.devices = [];
  release();
  if (nav.serverId) void run();
}

const sleep = (ms: number) =>
  new Promise<void>((done) => {
    const timer = setTimeout(done, ms);
    wake = () => (clearTimeout(timer), done());
  });

/** Téléphone et tablette en arrière-plan, sans musique ici : rien à dire ni à entendre. */
const resting = () => device.mobile && document.visibilityState === "hidden" && !here();

async function run() {
  const mine = ++turn;
  wake?.();
  let since = 0;
  let failures = 0;
  let known = false;
  while (mine === turn) {
    if (resting()) {
      await sleep(RETRY);
      continue;
    }
    try {
      if (!known) {
        linked = await announce();
        if (mine !== turn) return;
        known = true;
      }
      const news = linked ? await invoke<News | null>("remote_wait", { device: remoteId, since }) : null;
      if (mine !== turn) return;
      if (!news) {
        linked = false;
        known = false;
        accept({ version: 0, devices: [], commands: [] });
        await sleep(RETRY);
        continue;
      }
      if (news.unknown) {
        // Maku Server a redémarré : cet appareil se présente de nouveau.
        known = false;
        since = 0;
        await sleep(300);
        continue;
      }
      failures = 0;
      since = news.version;
      accept(news);
    } catch {
      if (mine !== turn) return;
      known = false;
      since = 0;
      // Une coupure passagère ne vide pas la barre ; au-delà, les autres appareils ne répondent plus.
      if (++failures === 3) accept({ version: 0, devices: [], commands: [] });
      await sleep(Math.min(60_000, 1000 * 2 ** failures));
    }
  }
}

/** Relie cet appareil aux autres, tant que la page vit. Pas la télé (plus tard). */
export function linkDevices(): () => void {
  if (device.tv) return () => {};
  const visible = () => {
    if (device.mobile && document.visibilityState === "visible" && nav.serverId) void run();
  };
  document.addEventListener("visibilitychange", visible);
  const leave = () => {
    if (linked) invoke("remote_state", { device: remoteId, kind: kind(), playing: null, gone: true }).catch(() => {});
  };
  window.addEventListener("pagehide", leave);
  const ticking = setInterval(refresh, 500);
  const stopEffects = $effect.root(() => {
    $effect(() => {
      void nav.serverId;
      untrack(relink);
    });
    // Ce qui joue ici change : les autres appareils l'apprennent. Un court délai réunit les changements qui vont ensemble.
    $effect(() => {
      void snapshot();
      const timer = setTimeout(tell, 120);
      return () => clearTimeout(timer);
    });
    // Un saut dans le morceau : la position s'écarte de celle que les autres calculent.
    $effect(() => {
      const position = player.position;
      if (!told || player.scrubbing || !untrack(here)) return;
      const expected = told.position + (told.paused ? 0 : (performance.now() - told.at) / 1000);
      if (Math.abs(position - expected) > 1.5) untrack(tell);
    });
    // La lecture d'ici est finie : place à celle d'un autre appareil, s'il y en a une.
    $effect(() => {
      if (!player.active) untrack(settle);
    });
  });
  return () => {
    turn++;
    wake?.();
    clearInterval(ticking);
    stopEffects();
    document.removeEventListener("visibilitychange", visible);
    window.removeEventListener("pagehide", leave);
  };
}
