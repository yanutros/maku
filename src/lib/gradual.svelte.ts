/**
 * Longue rangée dont seul le début est construit : les éléments visibles tout de suite, la suite quand on y entre
 * (sélection, souris, défilement), par morceaux d'une image à l'autre. Une jaquette coûte 5 à 7 ms à un
 * téléviseur : trente d'un coup figeaient la fiche un quart de seconde à l'arrivée de ses titres similaires.
 *
 * `whole` : tout d'un coup (retour sur une page déjà vue, où la sélection doit retrouver sa place).
 */
export function gradual<T>(list: () => T[], first: number, whole = false) {
  let shown = $state(whole ? Infinity : first);
  let awake = $state(whole);
  $effect(() => {
    if (!awake || shown >= list().length) return;
    const id = requestAnimationFrame(() => (shown += first));
    return () => cancelAnimationFrame(id);
  });
  const wake = () => (awake = true);
  return {
    get items() {
      const all = list();
      return shown >= all.length ? all : all.slice(0, shown);
    },
    /** À poser sur la rangée, ou sur ce qui l'entoure : la suite se construit dès qu'on y entre. */
    entered(node: HTMLElement) {
      node.addEventListener("focusin", wake);
      node.addEventListener("pointerover", wake);
      node.addEventListener("scroll", wake, { capture: true, passive: true });
      return {
        destroy() {
          node.removeEventListener("focusin", wake);
          node.removeEventListener("pointerover", wake);
          node.removeEventListener("scroll", wake, { capture: true });
        },
      };
    },
  };
}
