// Mode unifié (Réglages › Compte) : tous les serveurs vus comme un seul. Chaque titre dit de quel serveur il vient
// (`Item.origin`) ; sans ce mode, c'est toujours le serveur en cours.
import type { Item } from "./api";
import { nav } from "./nav.svelte";

/** Ce titre est-il sur un serveur Plex ? (Ses étoiles, la liste de visionnage et l'association n'existent que là.) */
export const onPlex = (item: Pick<Item, "origin">) => (item.origin ? item.origin.kind === "plex" : nav.serverKind === "plex");

/** L'utilisateur administre-t-il le serveur Plex de ce titre ? */
export const manages = (item: Pick<Item, "origin">) => (item.origin ? item.origin.manage : nav.admin);

/** « 1080 » → « 1080p », « 4k » → « 4K ». */
export const resolutionName = (r: string) => (/^\d+$/.test(r) ? `${r}p` : r.toUpperCase());
