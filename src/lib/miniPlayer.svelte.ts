// Mini lecteur (ordinateur, sous Windows) : la fenêtre de Maku devient une petite fenêtre sans cadre, toujours devant les
// autres applications, avec la pochette ou la vidéo en grand (MiniPlayer.svelte). La même fenêtre : la vidéo, que mpv y
// dessine, ne s'arrête pas. Sa taille, sa place et ses proportions sont tenues par src-tauri/src/commands/mini.rs.
import { invoke } from "@tauri-apps/api/core";
import { errorText } from "./api";
import { device } from "./device";
import { toast } from "./nav.svelte";
import { player } from "./player/state.svelte";
import { settled as redrawn, unseen } from "./veil";

const KEY = "maku.mini";
/** Largeur la première fois, en points. */
const WIDTH = { music: 280, video: 420 };

/** `pageW`, `pageH` : la taille de la page, gardée cachée derrière le mini lecteur, pour la retrouver où on l'a laissée. */
export const mini = $state({ on: false, list: false, pageW: 0, pageH: 0 });

/** Windows, avec une vidéo dessinée dans la fenêtre de Maku (ou une musique). */
export const canMini = () => device.os === "windows" && !player.web && (!player.video || (player.embedded && !player.under));

const kind = () => (player.video ? "video" : "music");
/** Largeur sur hauteur : celle de l'image ; un carré pour la musique, et un second dessous quand sa liste est ouverte. */
const ratio = (list: boolean) => (player.video ? player.aspect || 16 / 9 : list ? 0.5 : 1);

type Place = { x: number; y: number; width: number };
/** Où il était avant d'ouvrir la liste, et où elle l'a mis : au bord de l'écran, il a pu remonter ou rétrécir. */
let grown: { from: Place; to: Place } | null = null;
/** La place à retenir : celle d'avant la liste, si on n'a pas bougé le mini lecteur depuis. */
const settled = (p: Place): Place => (grown && p.x === grown.to.x && p.y === grown.to.y && p.width === grown.to.width ? grown.from : p);
const placeNow = () => invoke<Place | null>("mini_place");

function places(): Record<string, unknown> {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, unknown>) ?? {};
  } catch {
    return {};
  }
}

/** Retient où le mini lecteur est posé, et sa largeur : une place pour la musique, une pour la vidéo. */
export async function keepPlace() {
  const which = kind();
  try {
    const place = await placeNow();
    if (place) localStorage.setItem(KEY, JSON.stringify({ ...places(), [which]: settled(place) }));
  } catch {
    // La place vaut jusqu'à la fermeture.
  }
}

/** Donne à la fenêtre la forme de ce qui joue ; `place` : où la poser (sans elle, là où elle est). */
export const shapeMini = (place: unknown = null, list = mini.list) => invoke("mini_open", { ratio: ratio(list), width: WIDTH[kind()], place });

/** Le changement de la fenêtre en cours. */
let busy: Promise<void> | null = null;

/** Un seul changement à la fois ; un ordre donné pendant ce temps (arrêter, ouvrir la liste) attend son tour. */
async function inTurn(change: () => Promise<void>) {
  while (busy) await busy;
  busy = change().finally(() => (busy = null));
  await busy;
}

/** La liste des titres, sous la pochette : la fenêtre s'allonge, puis reprend sa taille et sa place. */
export const toggleList = () => inTurn(async () => {
  if (!mini.on) return;
  const list = !mini.list;
  try {
    const from = await placeNow();
    // La fenêtre d'abord quand la liste se ferme : la pochette s'étirerait sinon sur la place de la liste.
    if (list) mini.list = true;
    await shapeMini(!list && from ? settled(from) : null, list);
    if (!list) await redrawn();
    mini.list = list;
    const to = list ? await placeNow() : null;
    grown = from && to ? { from, to } : null;
  } catch (e) {
    mini.list = !list;
    toast(errorText(e), true);
  }
});

export async function openMini() {
  if (busy) return;
  await inTurn(async () => {
    if (mini.on || !canMini()) return;
    grown = null;
    try {
      await unseen(async () => {
        Object.assign(mini, { on: true, list: false, pageW: innerWidth, pageH: innerHeight });
        player.expanded = false;
        await shapeMini(places()[kind()]);
        await redrawn();
      });
    } catch (e) {
      mini.on = false;
      toast(errorText(e), true);
    }
  });
}

/** Rend la grande fenêtre, comme elle était. */
export const closeMini = () => inTurn(async () => {
  if (!mini.on) return;
  await keepPlace();
  try {
    await unseen(async () => {
      try {
        await invoke("mini_close");
        await redrawn();
      } finally {
        mini.on = false;
      }
    });
  } catch (e) {
    toast(errorText(e), true);
  }
});
