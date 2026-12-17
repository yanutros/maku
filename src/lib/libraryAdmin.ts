// Entretien des bibliothèques du serveur : qui en a le droit, et ce que chaque serveur sait faire.
import type { Section } from "./api";
import { nav } from "./nav.svelte";

/** L'utilisateur administre le serveur de cette bibliothèque. En mode unifié, elle en réunit plusieurs : le tableau de
 *  bord garde alors celles du serveur principal. Les livres viennent de Kavita. */
export const administers = (s: Section) => s.kind !== "book" && !nav.unified && (nav.admin || nav.jellyfinAdmin);

/**
 * `plex` : corbeille et analyse des fichiers, que Jellyfin et Emby font d'eux-mêmes. `edit` : modifier ou supprimer une
 * bibliothèque ; Emby ne documente pas ces commandes, elles restent dans son interface.
 */
export const libraryActions = () => ({ plex: nav.serverKind === "plex", edit: nav.serverBrand !== "Emby" });

/** Une bibliothèque a changé ou disparu : le menu est relu, et sa page suit (nouveau nom) ou se ferme. */
export async function libraryChanged(key: string) {
  const sections = await nav.refreshSections?.();
  const { view } = nav;
  if (!sections || view.name !== "section" || view.key !== key) return;
  const now = sections.find((s) => s.key === key);
  nav.view = now ? { ...view, title: now.title } : { name: "home" };
}
