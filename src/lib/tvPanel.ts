// Téléviseur : un menu en panneau, à droite de l'écran, par-dessus le menu de gauche et le petit lecteur. Même allure que
// le menu d'un titre (`.tv-menu`, dans app.css).
import { okHeld } from "./spatial";

/** Sort le panneau de la page, qui glisse et passe sous le reste. */
export function onTop(node: HTMLElement, on = true) {
  if (!on) return;
  document.body.append(node);
  return { destroy: () => node.remove() };
}

/**
 * OK encore enfoncé à l'ouverture du panneau : la touche, que certaines télécommandes répètent, en validerait le premier
 * choix. `true` tant qu'elle n'est pas relâchée.
 */
export function holdOk(): () => boolean {
  let held = okHeld();
  if (held) {
    const release = (e: KeyboardEvent) => {
      if (e.key !== "Enter") return;
      held = false;
      removeEventListener("keyup", release, true);
    };
    addEventListener("keyup", release, true);
  }
  return () => held;
}
