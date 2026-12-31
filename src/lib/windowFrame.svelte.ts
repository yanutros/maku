// Windows : Maku dessine lui-même la barre de sa fenêtre, transparente (WindowBar.svelte). La page passe derrière et laisse
// sa hauteur libre en haut (`html.framed`, app.css), sauf en plein écran.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { device } from "./device";

/** `quiet` : les commandes du lecteur sont cachées, la barre aussi. */
export const frame = $state({ maximized: false, fullscreen: false, quiet: false });

export const minimize = () => void getCurrentWindow().minimize().catch(() => {});
export const toggleMaximize = () => void getCurrentWindow().toggleMaximize().catch(() => {});
export const closeWindow = () => void getCurrentWindow().close().catch(() => {});
/** Windows prend la suite du geste : bords de l'écran, autre écran, fenêtre agrandie qui se détache. */
export const dragWindow = () => void getCurrentWindow().startDragging().catch(() => {});

/** Suit l'état de la fenêtre ; renvoie de quoi arrêter. */
export function watchFrame(): () => void {
  if (!device.framed) return () => {};
  const win = getCurrentWindow();
  let alive = true;
  let unlisten: (() => void) | undefined;
  const read = async () => {
    try {
      const [maximized, fullscreen] = await Promise.all([win.isMaximized(), win.isFullscreen()]);
      if (!alive) return;
      Object.assign(frame, { maximized: !!maximized, fullscreen: !!fullscreen });
      document.documentElement.classList.toggle("framed", !fullscreen);
    } catch {
      // L'état d'avant vaut encore.
    }
  };
  read();
  win.onResized(read).then((off) => (alive ? (unlisten = off) : off()), () => {});
  return () => {
    alive = false;
    unlisten?.();
  };
}
