/** Barre du haut de l'ordinateur : une page peut y poser ses onglets (à droite) et ses outils (après la recherche). */
export const topbar = $state({ filled: false });

const SLOTS = { tabs: "topbar-slot", tools: "topbar-tools" };

/**
 * Déplace l'élément dans la barre du haut, sur la ligne de la recherche : les onglets à droite (par défaut), les
 * outils de la page (filtres, boutons) juste après la recherche. Sans cette barre (téléphone, téléviseur), il reste à
 * sa place dans la page.
 */
export function inTopbar(node: HTMLElement, where: keyof typeof SLOTS = "tabs") {
  const slot = document.getElementById(SLOTS[where]);
  if (!slot) return;
  slot.appendChild(node);
  topbar.filled = true;
  return {
    destroy() {
      node.remove();
      // La page suivante a pu y poser les siens avant que celle-ci ne s'en aille.
      topbar.filled = Object.values(SLOTS).some((id) => (document.getElementById(id)?.childElementCount ?? 0) > 0);
    },
  };
}
