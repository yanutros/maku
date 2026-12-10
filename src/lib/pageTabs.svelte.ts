import type { IconName } from "../components/Icon.svelte";

export interface PageTab {
  id: string;
  label: string;
  icon: IconName;
}

/**
 * Téléphone : les onglets que la page ouverte pose dans la barre du bas, à la place des grandes rubriques (seul
 * l'accueil y reste). Vide : la barre du bas montre les rubriques.
 */
export const pageTabs = $state<{ tabs: PageTab[]; active: string; select: (id: string) => void }>({
  tabs: [],
  active: "",
  select: () => {},
});

/** Retire les onglets d'une page qui se ferme, sauf si la page suivante a déjà posé les siens. */
export function clearPageTabs(select: (id: string) => void) {
  if (pageTabs.select !== select) return;
  pageTabs.tabs = [];
  pageTabs.active = "";
  pageTabs.select = () => {};
}
