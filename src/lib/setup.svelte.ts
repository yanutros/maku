import { invoke } from "@tauri-apps/api/core";
import type { RelayFound, Session } from "./api";
import { nav } from "./nav.svelte";

/**
 * Premiers pas : ce que Maku a trouvé sur le serveur (Maku Server, ou le plugin Maku de Jellyfin), pour expliquer
 * Seerr et Tracearr à qui ne les a pas encore, au lieu d'une erreur.
 */
export const setup = $state({
  /** Relais du serveur en cours : `undefined` tant que Maku le cherche, `null` s'il n'y en a pas. */
  relay: undefined as RelayFound | null | undefined,
  /** Une connexion à un serveur vient d'être faite, dans cette session. */
  fresh: false,
  /** Accueil de l'administrateur : « ready » (relais trouvé, en tête de Réglages › Interface), « guide » (rien trouvé). */
  welcome: null as "ready" | "guide" | null,
});

const KEY = "maku.welcomed";

function welcomed(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/** L'administrateur a-t-il déjà été accueilli sur ce serveur, avec cet appareil ? */
export const wasWelcomed = (serverId: string) => welcomed().includes(serverId);

export function markWelcomed(serverId: string) {
  if (!wasWelcomed(serverId)) localStorage.setItem(KEY, JSON.stringify([...welcomed(), serverId].slice(-20)));
}

export const isAdmin = () => nav.admin || nav.jellyfinAdmin;

/** Jellyfin a son plugin ; Plex et Emby passent par Maku Server. */
export const usesPlugin = () => nav.serverBrand === "Jellyfin";

const GUIDE = "https://yanutros.github.io/maku/configurer.html";
export const guideUrl = () => `${GUIDE}#${usesPlugin() ? "plugin-jellyfin" : "maku-server"}`;
export const openGuide = () => void invoke("open_url", { url: guideUrl() }).catch(() => {});

export type Service = "seerr" | "tracearr";

/**
 * Où en est un service qui n'est pas connecté : « signin » (proposé par le serveur, il reste à se connecter), « add »
 * (le relais est là, sans ce service), « install » (rien trouvé), ou « user » : seul l'administrateur peut agir.
 */
export function serviceState(service: Service, session: Session): "search" | "signin" | "add" | "install" | "user" {
  if (service === "seerr" && session.seerrPending) return "signin";
  if (setup.relay === undefined) return "search";
  if (setup.relay?.[service]) return "signin";
  if (!isAdmin()) return "user";
  return setup.relay ? "add" : "install";
}
