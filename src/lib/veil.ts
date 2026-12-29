// Changer la taille de la fenêtre (ordinateur, sous Windows) sans que rien ne se voie entre les deux : la page n'est
// redessinée qu'un instant après la fenêtre, étirée ou rognée jusque-là.
import { tick } from "svelte";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { device } from "./device";

const frame = () => new Promise((r) => requestAnimationFrame(r));
/** Le plus long qu'on attende la page, fenêtre cachée. */
const PATIENCE = 400;

/** Cache la fenêtre, la change, puis la montre une fois la page dessinée à sa nouvelle taille. */
export async function unseen(change: () => Promise<void>) {
  await invoke("mini_veil", { hidden: true }).catch(() => {});
  try {
    await change();
    await tick();
    // Deux images : la première la dessine, la seconde confirme qu'elle est à l'écran.
    await Promise.race([frame().then(frame), new Promise((r) => setTimeout(r, PATIENCE))]);
  } finally {
    await invoke("mini_veil", { hidden: false }).catch(() => {});
  }
}

/** La page a reçu la nouvelle taille de la fenêtre. */
export async function settled() {
  const end = performance.now() + PATIENCE;
  try {
    const { width, height } = await getCurrentWindow().innerSize();
    const off = (page: number, window: number) => Math.abs(page * devicePixelRatio - window) > 2;
    while ((off(innerWidth, width) || off(innerHeight, height)) && performance.now() < end) await new Promise((r) => setTimeout(r, 8));
  } catch {
    // Taille inconnue : la page suivra.
  }
}

/** Rend sa taille à la fenêtre quand se ferme ce qui l'occupait en entier (vidéo, livre). */
export async function leaveFullscreen() {
  const exit = () => getCurrentWindow().setFullscreen(false);
  try {
    if (device.os !== "windows") await exit();
    else await unseen(() => exit().then(settled));
  } catch {
    // Sur mobile, l'application occupe déjà tout l'écran.
  }
}
