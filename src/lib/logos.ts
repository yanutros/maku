// Logos du service en ligne de Plex (voir plex_remote_logo), demandés une seule fois par titre : celui
// dans la langue de l'interface passe avant celui du serveur, qui passe avant le logo anglais en ligne. Quand la
// bibliothèque est déjà dans cette langue, ou le logo verrouillé par l'administrateur, celui du serveur est gardé.
import { api } from "./api";

const cache = new Map<string, Promise<string | null>>();

/** Après un changement de clé TMDB ou le choix d'un logo : les logos sont cherchés à nouveau. */
export function forgetRemoteLogos() {
  cache.clear();
}

/** `server` : celui du serveur ; sans lui, le logo anglais est accepté à défaut de logo dans la langue de l'interface. */
export function remoteLogo(guid: string, server: string | null): Promise<string | null> {
  const key = `${guid}|${server ?? ""}`;
  let logo = cache.get(key);
  if (!logo) {
    logo = api.remoteLogo(guid, !server, server).catch(() => null);
    cache.set(key, logo);
    // Sans réponse, on redemandera : Maku ne garde (côté Rust) que les absences de logo certaines.
    logo.then((url) => url === null && cache.delete(key));
  }
  return logo;
}
