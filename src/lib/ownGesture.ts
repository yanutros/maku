/**
 * Un glissé que Maku suit lui-même (barres du bas, progression, lecteur flottant, pages d'un livre). Sans le dire au navigateur, un geste vif
 * est pour lui un défilement lancé, et il avale l'appui suivant, où qu'il soit et même longtemps après : il croit qu'on
 * arrête ce défilement. `mine` : le geste en cours est bien à nous ; sinon, un simple appui ou ce qui défile à
 * l'intérieur ne changent pas.
 */
export function ownGesture(node: HTMLElement, mine: (e: TouchEvent) => boolean = () => true) {
  const move = (e: TouchEvent) => {
    if (e.cancelable && mine(e)) e.preventDefault();
  };
  node.addEventListener("touchmove", move, { passive: false });
  return { destroy: () => node.removeEventListener("touchmove", move) };
}
