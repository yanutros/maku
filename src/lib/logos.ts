// Logos du service en ligne de Plex (voir plex_remote_logo), demandés une seule fois par titre : celui
// dans la langue de l'interface passe avant celui du serveur (souvent en anglais), qui passe avant le
// logo anglais en ligne.
import { api } from "./api";

const cache = new Map<string, Promise<string | null>>();

/** Après un changement de clé TMDB : les logos introuvables jusque-là sont cherchés à nouveau. */
export function forgetRemoteLogos() {
  cache.clear();
}

/** `fallback` : accepter le logo anglais à défaut de logo dans la langue de l'interface. */
export function remoteLogo(guid: string, fallback = true): Promise<string | null> {
  const key = `${guid}|${fallback}`;
  let logo = cache.get(key);
  if (!logo) {
    logo = api.remoteLogo(guid, fallback).catch(() => null);
    cache.set(key, logo);
    // Sans réponse, on redemandera : Maku ne garde (côté Rust) que les absences de logo certaines.
    logo.then((url) => url === null && cache.delete(key));
  }
  return logo;
}
