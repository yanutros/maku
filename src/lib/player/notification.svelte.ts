// Notification de musique d'Android (MediaService.kt) et lecteur MPRIS de Linux : ce qui joue, tenu à jour.

import { invoke } from "@tauri-apps/api/core";
import { untrack } from "svelte";
import { remote } from "./remote.svelte";
import { current, player } from "./state.svelte";

/**
 * Ce qui joue, pour les commandes extérieures : sur Android, la notification (pochette, titre,
 * précédent / lecture / suivant, aléatoire) qui garde aussi la musique en vie en arrière-plan ; sous Linux, le
 * lecteur MPRIS du bureau. Les commandes reviennent par `mediaCommand`.
 */
const android = (globalThis as { PlexrDevice?: { mediaUpdate?(json: string): void; mediaStop?(): void } }).PlexrDevice;
$effect.root(() => {
  $effect(() => {
    void player.seeks;
    const track = current();
    // Android : la musique jouée dans la page seulement ; ailleurs, aussi la vidéo.
    // La musique d'un autre appareil n'est pas à commander ici.
    const nothing = !player.active || !!remote.target || (android ? !player.web || !track : !track && !player.title);
    if (nothing) {
      if (android) android.mediaStop?.();
      else invoke("media_update", { json: null }).catch(() => {});
      return;
    }
    const json = JSON.stringify({
      title: track?.title ?? player.title,
      artist: track?.artist ?? player.subtitle ?? "",
      album: track?.album ?? "",
      art: track?.cover ?? "",
      playing: !player.paused,
      position: Math.round(untrack(() => player.position) * 1000),
      duration: Math.round(player.duration * 1000),
      shuffled: player.shuffled,
    });
    if (android?.mediaUpdate) android.mediaUpdate(json);
    else invoke("media_update", { json }).catch(() => {});
  });
});
