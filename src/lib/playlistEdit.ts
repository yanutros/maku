// Modifier une playlist. Retirer un titre, depuis sa ligne ou depuis son menu (« ⋮ », appui long sur la télé). La page de la
// playlist, qui l'affiche, enlève la ligne sur place : pas de rechargement, la liste ne bouge pas sous le doigt.
import { api, type Item } from "./api";

type Listener = (playlist: string, entry: string) => void;
const listeners = new Set<Listener>();

/** Appelé après chaque retrait ; rend de quoi ne plus l'être. */
export function onPlaylistRemoval(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const movers = new Set<(item: Item) => void>();

/** Télécommande : « Déplacer » choisi dans le menu d'un titre ; la page de la playlist le fait alors suivre les flèches. */
export function onPlaylistMove(mover: (item: Item) => void): () => void {
  movers.add(mover);
  return () => movers.delete(mover);
}
export const startMove = (item: Item) => movers.forEach((mover) => mover(item));

/** Le titre est montré par la page d'une playlist qu'on peut modifier (ni intelligente, ni « Mix of Three »). */
export const inPlaylist = (item: Item) => !!item.playlistKey && !!item.playlistItemId;

export async function removeFromPlaylist(item: Item) {
  const { playlistKey, playlistItemId } = item;
  if (!playlistKey || !playlistItemId) return;
  await api.removeFromPlaylist(playlistKey, playlistItemId);
  for (const listener of listeners) listener(playlistKey, playlistItemId);
}
