// Lecteur de musique flottant (ordinateur, tablette, téléphone) : la barre de musique, tirée hors de sa place, devient une
// petite carte qu'on pose où l'on veut. Elle y reste de page en page et au prochain lancement ; ramenée en bas, elle
// redevient la barre.
import { flushSync } from "svelte";
import { device } from "./device";
import { smoothScreen } from "./phoneDock";

const KEY = "maku.floatPlayer";

/** Place dans la fenêtre, de 0 (à gauche, en haut) à 1 (à droite, en bas) : un coin reste un coin, quelle que soit la taille. */
interface Place {
  on: boolean;
  x: number;
  y: number;
}

const within = (n: unknown, otherwise: number) => (typeof n === "number" && Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : otherwise);

function load(): Place {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Place>;
    return { on: saved.on === true, x: within(saved.x, 1), y: within(saved.y, 0) };
  } catch {
    return { on: false, x: 1, y: 0 };
  }
}

/** `dragging` : la carte suit le doigt ou la souris ; `over` : la lâcher ici la remet en barre. */
export const floatPlayer = $state({ ...load(), dragging: false, over: false });

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ on: floatPlayer.on, x: floatPlayer.x, y: floatPlayer.y }));
  } catch {
    // Stockage indisponible : la place vaut jusqu'à la fermeture.
  }
}

/** Remet la musique dans sa barre. */
export function dockPlayer() {
  floatPlayer.on = false;
  save();
}

/** Ce qui se règle en glissant (les titres de la file changent de place), ou se touche seulement, ne déplace pas le lecteur. */
const CONTROLS = ".seek, input, .ctl, .cast, .queue-list";
/** Double-clic à côté des boutons, des liens et de la file ouverte : la barre passe en mini lecteur, la carte redevient la barre. */
export const emptySpot = (e: Event) => !(e.target as Element).closest(`button, a, .queue, ${CONTROLS}`);
/** Distance qui fait d'un appui un déplacement. */
const SLOP = 8;

/** Déplace le lecteur en tenant `node` : la barre, qui se détache, ou la carte. Au téléphone, la barre se tire vers le
 *  haut, de n'importe où : à gauche et à droite, elle laisse la place à la navigation (PhoneDock). */
export function dragPlayer(node: HTMLElement) {
  let start: { x: number; y: number; id: number } | null = null;
  let moving = false;
  // Où la carte est tenue.
  let hold = { x: 0, y: 0 };

  const still = (e: Event) => e.preventDefault();
  const card = () => document.querySelector<HTMLElement>(".float-player")!;

  function place(e: PointerEvent) {
    const area = card().parentElement!.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = card();
    floatPlayer.x = within((e.clientX - hold.x - area.left) / (area.width - w), 1);
    floatPlayer.y = within((e.clientY - hold.y - area.top) / (area.height - h), 0);
    const zone = document.querySelector(".float-zone")!.getBoundingClientRect();
    floatPlayer.over = e.clientX >= zone.left && e.clientX <= zone.right && e.clientY >= zone.top && e.clientY <= zone.bottom;
  }

  function down(e: PointerEvent) {
    if (!e.isPrimary || e.button) return;
    const fromBar = !floatPlayer.on;
    if (!(device.phone && fromBar) && (e.target as Element).closest(CONTROLS)) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    follow(true);
  }

  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.id) return;
    if (!moving) {
      const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
      if (Math.hypot(dx, dy) < SLOP) return;
      if (device.phone && !floatPlayer.on && -dy <= Math.abs(dx)) return end();
      moving = true;
      // Le bouton d'où part le geste n'est pas touché pour autant : le clic revient à `node`.
      node.setPointerCapture(e.pointerId);
      smoothScreen(true);
      const detached = !floatPlayer.on;
      flushSync(() => Object.assign(floatPlayer, { on: true, dragging: true }));
      const box = card().getBoundingClientRect();
      hold = detached ? { x: box.width / 2, y: 30 } : { x: start.x - box.left, y: start.y - box.top };
    }
    place(e);
  }

  function end(e?: PointerEvent) {
    if (e && e.pointerId !== start?.id) return;
    start = null;
    follow(false);
    if (!moving) return;
    moving = false;
    smoothScreen(false);
    const docked = floatPlayer.over && e?.type === "pointerup";
    Object.assign(floatPlayer, { dragging: false, over: false });
    if (docked) dockPlayer();
    else save();
  }

  /** Le geste se suit sur toute la fenêtre : une souris vive sort de la barre dès son premier mouvement. */
  function follow(on: boolean) {
    const listen = on ? window.addEventListener : window.removeEventListener;
    listen("pointermove", move);
    listen("pointerup", end);
    listen("pointercancel", end);
    // Safari choisirait le texte de la page derrière, puis l'emporterait, et couperait le geste.
    listen("selectstart", still);
  }

  node.addEventListener("pointerdown", down);
  return {
    destroy() {
      end();
      node.removeEventListener("pointerdown", down);
    },
  };
}
