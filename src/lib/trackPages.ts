// Pages de l'album et de l'artiste du titre en cours, ouvertes depuis la barre de musique et l'écran de lecture.
import type { QueueTrack } from "./api";
import { go } from "./nav.svelte";
import { player } from "./player.svelte";

function open(key: string | null | undefined) {
  if (!key) return;
  // L'écran de lecture couvre la page : il se replie, la musique continue.
  player.expanded = false;
  go({ name: "item", ratingKey: key, playing: true });
}

export const openAlbum = (track?: QueueTrack | null) => open(track?.albumKey);
export const openArtist = (track?: QueueTrack | null) => open(track?.artistKey);
