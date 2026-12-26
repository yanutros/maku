// Supprimer un morceau, un album ou une playlist ; partager une playlist : qui en a le droit.
import type { Item } from "./api";
import { nav } from "./nav.svelte";
import { editable, manages, onPlex } from "./unified";

type Title = Pick<Item, "origin" | "kind" | "ratingKey">;

/**
 * Un morceau ou un album : l'administrateur du serveur, car leurs fichiers partent du disque. Une playlist : le compte
 * qui l'a faite, ses titres restent.
 */
export const deletable = (item: Title) =>
  item.kind === "playlist" ? editable(item) : (item.kind === "track" || item.kind === "album") && (manages(item) || (!item.origin && nav.jellyfinAdmin));

/** « Accorder l'accès » : Plex ne le permet qu'au propriétaire du serveur. Un « Mix of Three » n'existe que dans Maku. */
export const shareable = (item: Title) => item.kind === "playlist" && !item.ratingKey.startsWith("mix:") && onPlex(item) && manages(item);
