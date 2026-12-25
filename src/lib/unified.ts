// Mode unifié (Réglages › Compte) : tous les serveurs vus comme un seul. Chaque titre dit de quel serveur il vient
// (`Item.origin`) ; sans ce mode, c'est toujours le serveur en cours.
import type { Item } from "./api";
import { nav } from "./nav.svelte";

/** Ce titre est-il sur un serveur Plex ? (Ses étoiles, la liste de visionnage et l'association n'existent que là.) */
export const onPlex = (item: Pick<Item, "origin">) => (item.origin ? item.origin.kind === "plex" : nav.serverKind === "plex");

/** L'utilisateur administre-t-il le serveur Plex de ce titre ? */
export const manages = (item: Pick<Item, "origin">) => (item.origin ? item.origin.manage : nav.admin);

/**
 * « Modifier » : les fiches d'un serveur Plex par son administrateur ; une playlist par le compte qui l'a faite, sur tous
 * les serveurs. Emby ne laisse que son administrateur y toucher. Un « Mix of Three » n'existe que dans Maku.
 */
export const editable = (item: Pick<Item, "origin" | "kind" | "ratingKey">) =>
  item.kind !== "playlist" ? manages(item) : !item.ratingKey.startsWith("mix:") && (!!item.origin || nav.serverBrand !== "Emby" || nav.jellyfinAdmin);

/** « 1080 » → « 1080p », « 4k » → « 4K ». */
export const resolutionName = (r: string) => (/^\d+$/.test(r) ? `${r}p` : r.toUpperCase());
