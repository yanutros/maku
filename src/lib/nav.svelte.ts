import type { Genre, Item, Section, SeerrMedia } from "./api";
import type { PlaybackReport } from "./playbackReport";
import type { Period } from "./periods";
import type { BrowseFilters } from "./browse";
import { glideEnd, putBack, reveal } from "./spatial";
import { endReplay, forgetPages, pageBack, pageLeft } from "./replay";
import { device } from "./device";
import { t } from "./i18n";

/** Notification : un succès, une erreur ou une information, en carte dans le coin de la fenêtre. */
export type Toast = {
  id: number;
  kind: "success" | "error" | "info";
  title: string;
  /** Une phrase d'explication sous le titre. */
  text?: string;
  /** Le message technique, montré sur demande (« Détails »). */
  details?: string;
  /** Un geste proposé (« Réessayer »…), qui ferme la notification. */
  action?: { label: string; run: () => void };
  /** Icône à la place de celle du type (nom d'Icon.svelte). */
  icon?: string;
  /** Temps d'affichage, en millisecondes, à la place de celui du type. */
  stay?: number;
};

/** Où une recherche se limite : une bibliothèque, ou Seerr seul (`kind` « seerr », depuis Découvrir). */
export type SearchSection = { key: string; title: string; kind: string };

export type View =
  | { name: "home" }
  | { name: "libraries" }
  | {
      name: "section";
      key: string;
      title: string;
      kind: string;
      tab?: "recommended" | "library" | "collections" | "categories";
      /** Bibliothèque musicale : l'onglet ouvert, pour le retrouver au retour d'une fiche. */
      musicTab?: "recommended" | "library" | "playlists" | "styles";
      /** Son style de musique ouvert (onglet Styles) : la page montre ses albums. */
      musicGenre?: Genre | null;
      /** Ce que montre son onglet Bibliothèque. */
      musicShelf?: "tracks" | "artists" | "albums";
      /** Musique : la lettre choisie dans le bandeau, dont la liste ne montre que les titres. */
      musicLetter?: string | null;
      /** Titres déjà chargés dans cet onglet. */
      musicLoaded?: number;
      /** Catégorie ouverte (la bibliothèque filtrée sur ce genre). */
      genre?: Genre | null;
      /** Pour revenir au même endroit : jaquette sélectionnée, défilement, nombre de titres chargés. */
      focusKey?: string | null;
      scroll?: number;
      loaded?: number;
      /** Filtres d'une collection intelligente à modifier (onglet Bibliothèque, filtres avancés ouverts). */
      smart?: { ratingKey: string; title: string; content: string } | null;
    }
  /** `playing` : ouverte depuis la musique en cours, qui se lance de n'importe quelle page. */
  | { name: "item"; ratingKey: string; playing?: boolean }
  /** Série Kavita (livres, BD, mangas). */
  | { name: "book"; id: number }
  /** Fiche d'un « Mix of Three » (lib/mixes.svelte.ts). */
  | { name: "mix"; id: string }
  /** `section` : recherche faite depuis une bibliothèque (de livres aussi, au téléphone), qui ne montre que ses titres ;
   *  absente, partout. */
  | { name: "search"; query: string; section?: SearchSection }
  | { name: "discover" }
  /** Grille de Découvrir ; `pages` : pages déjà lues, relues au retour d'une fiche. */
  | { name: "browse"; mediaType: "movie" | "tv"; filters: BrowseFilters; pages?: number }
  | { name: "seerr"; mediaType: "movie" | "tv"; tmdbId: number }
  | { name: "stats" }
  /** Calendrier des sorties (Radarr et Sonarr, par Maku Server). */
  | { name: "calendar" }
  /** Historique des lectures du serveur (tableau de bord Plex) ; `item` : celui d'un titre, et le compteur d'où l'on
   *  vient, avec ses choix. */
  | {
      name: "history";
      period: Period;
      account?: number | null;
      section?: string | null;
      sort?: { by: HistoryColumn; desc: boolean };
      item?: { key: string; title: string; kind: string; plays: number; period: Period; account: number | null };
    }
  /** Téléchargements de l'appareil, lisibles hors ligne (Android). */
  | { name: "downloads" }
  /** `seerr` : acteur connu par Seerr (TMDB) : ses films et séries, à demander, plutôt que ceux du serveur. */
  | { name: "person"; id: string; personName: string; photo: string | null; seerr?: boolean }
  /** `current` : la rubrique ouverte ensuite dans la page, pour la retrouver au retour d'une autre page. */
  | { name: "settings"; page?: string; current?: string }
  /** Catégorie Admin (administrateur, sauf au téléviseur) : Dashboard, Réglages du serveur ou Demandes (Seerr), et
   *  leur section. */
  | { name: "admin"; page: "dashboard" | "settings" | "requests" | "books"; tab?: string };

export type HistoryColumn = "kind" | "what" | "user" | "device" | "platform" | "when";

export const nav = $state({
  view: { name: "home" } as View,
  history: [] as View[],
  /** Média Seerr dont la fenêtre de demande est ouverte. */
  requesting: null as SeerrMedia | null,
  /** Titre dont la fenêtre « Signaler un problème » est ouverte, pris dans la bibliothèque. */
  reporting: null as { title: string; ratingKey: string; season: number | null; episode: number | null; playback?: PlaybackReport } | null,
  /** Lecteur vidéo : ferme le menu ouvert (qualité, sous-titres, audio) ; Retour le ferme avant de quitter le film. */
  closePlayerMenu: null as (() => void) | null,
  /** Menu « ⋮ » ouvert sur une jaquette, à la position du clic. */
  /** `playing` : celui du titre en cours, ouvert depuis l'écran de lecture. */
  menu: null as { item: Item; x: number; y: number; here?: boolean; playing?: boolean } | null,
  /** Ordinateur : menu « ⋮ » d'une bibliothèque du menu latéral, et ses fenêtres (confirmation, « Modifier… »). */
  libraryMenu: null as { section: Section; x: number; y: number } | null,
  libraryConfirm: null as { section: Section; action: "metadata" | "emptyTrash" | "delete" } | null,
  libraryEditing: null as Section | null,
  /** Relit les bibliothèques du menu (donné par App.svelte) ; celles du serveur, ou null s'il ne répond pas. */
  refreshSections: null as (() => Promise<Section[] | null>) | null,
  /** Téléviseur : menu d'un titre (appui long sur OK ou touche Menu), en panneau à droite. */
  /** `here` : ouvert depuis sa propre fiche, dont les boutons lisent déjà ; `rate` : droit au choix des étoiles. */
  tvMenu: null as { item: Item; here?: boolean; rate?: boolean } | null,
  /** Élément Plex dont la fenêtre de modification est ouverte. */
  editing: null as Item | null,
  /** Film ou série dont la fenêtre « Corriger l'association » est ouverte (administrateur du serveur Plex). */
  matching: null as Item | null,
  /** Le compte connecté administre le serveur Plex (édition, réglages). */
  admin: false,
  /** Le compte connecté administre le serveur Jellyfin ou Emby : catégorie Admin (tableau de bord, utilisateurs,
   *  tâches planifiées). Les outils propres à Plex (fiches, réglages du serveur) restent liés à `admin`. */
  jellyfinAdmin: false,
  /** Le compte Seerr connecté gère les demandes de tout le monde (Admin › Demandes). */
  seerrManager: false,
  /** Kavita par Maku Server, et l'on est le propriétaire du serveur (Plex, Jellyfin ou Emby) : Admin › Livres. */
  kavitaAdmin: false,
  /** Le Maku Server du serveur propose le calendrier des sorties (Radarr, Sonarr) : son entrée apparaît dans le menu. */
  calendar: false,
  /** Le serveur a tout dit de ce qu'il propose (administration, demandes, calendrier, livres) : ce qui manque alors manque. */
  menuSettled: false,
  /** Demandes Seerr en attente de validation, en pastille sur l'entrée Demandes. */
  pendingRequests: 0,
  /** Le compte Seerr connecté peut signaler un problème ; `issueManager` : il gère ceux de tout le monde. */
  canReport: false,
  issueManager: false,
  /** Signalements ouverts, comptés avec les demandes en attente sur l'entrée Demandes. */
  openIssues: 0,
  /** Bande-annonce YouTube ouverte par-dessus la page (identifiant de la vidéo). */
  trailer: null as string | null,
  /** Téléviseur : lien d'autorisation Tracearr, montré en QR code à scanner avec un téléphone. */
  authUrl: null as string | null,
  /** Notifications affichées, la plus récente en dernier (voir `notify`). */
  toasts: [] as Toast[],
  /** Messages d'un serveur qui attendent « OK », le plus ancien d'abord (ServerMessage.svelte). */
  serverMessages: [] as { server: string; title: string | null; text: string }[],
  /** Film ou série à ranger dans une collection (fenêtre « Ajouter à la collection » ouverte). */
  collectionFor: null as Item | null,
  /** « Ajouter à une collection » pour tous les titres de la bibliothèque filtrée (`keys` les rassemble). */
  collectionBatch: null as { sectionKey: string; kind: string; count: number; keys: () => Promise<string[]> } | null,
  /** Musique à ranger dans une playlist (fenêtre « Ajouter à une playlist » ouverte). */
  playlistFor: null as Item | null,
  /** Titre à retirer de la playlist affichée (fenêtre de confirmation ouverte). */
  removingFor: null as Item | null,
  /** Morceau, album ou playlist à supprimer du serveur (fenêtre de confirmation ouverte). */
  deleting: null as Item | null,
  /** Playlist Plex dont la fenêtre « Accorder l'accès » est ouverte. */
  sharing: null as Item | null,
  /** Titre dont la fenêtre « Informations » est ouverte. */
  infoFor: null as Item | null,
  /** Serveur connecté : Plex note de 1 à 5 étoiles, Jellyfin et Emby seulement « J'aime ». */
  serverKind: "plex" as "plex" | "jellyfin",
  /** « Plex », « Jellyfin » ou « Emby ». */
  serverBrand: "Plex",
  /** Mode unifié : les titres viennent de tous les serveurs de l'utilisateur (lib/unified.ts). */
  unified: false,
  /** Identité du serveur en cours (vide tant qu'elle n'est pas connue). */
  serverId: "",
  /** Écran « Qui regarde ? » ouvert depuis la carte du profil (Plex Home). */
  profiles: false,
  /** Le Plex Home du compte a plusieurs profils : la carte du profil ouvre leur choix. */
  homeProfiles: 0,
  /** Augmente quand le compte a changé de photo : le menu la redemande. */
  accountChanges: 0,
});

// Chaque page ouverte ajoute une entrée à l'historique du navigateur : le bouton Retour d'Android
// (et les boutons précédent de la souris) reviennent ainsi à la page d'avant.
/**
 * Où l'on était sur une page : défilement et élément sélectionné (`data-key` du titre, `data-cell` de sa
 * place dans les rangées TV). On y revient après une action qui recharge la page, et au retour d'une autre.
 */
/** `index` : à défaut de `data-key`, la place de l'élément parmi ceux qu'on peut sélectionner dans la page. */
export type Spot = {
  scroll: number;
  key?: string;
  cell?: string;
  index?: number;
  /** Place de l'élément à l'écran, depuis le coin de la page. */
  at?: { top: number; left: number };
  /** Hors du téléviseur, le titre qui sert de repère, sa place à l'écran, et combien de fois il est dans la page. */
  mark?: { key: string; count: number; top: number; left: number };
};

const SELECTABLE = "button:not(:disabled), a[href], [tabindex]:not([tabindex=\"-1\"])";

// En parallèle de `nav.history` : l'endroit quitté sur chaque page de l'historique.
const spots: Spot[] = [];
let pendingSpot: Spot | null = null;
/**
 * Arrête la remise en place en cours (restoreSpot). Une touche du clavier le fait déjà ; la touche Retour
 * d'Android n'en est pas une pour la page : sans cela, une page qui finit de charger pourrait rendre la
 * sélection à la jaquette quittée juste après qu'un second Retour l'a passée au menu.
 */
let cancelRestore: (() => void) | null = null;
/** L'endroit où la page est en train d'être remise. */
let placing: Spot | null = null;

const keyed = (content: HTMLElement, key: string) => [...content.querySelectorAll<HTMLElement>("[data-key]")].filter((el) => el.dataset.key === key);

/** Le titre ouvert ; à défaut (Safari ne sélectionne pas ce qu'on clique), le premier entièrement à l'écran. */
function mark(content: HTMLElement): Spot["mark"] {
  const box = content.getBoundingClientRect();
  const seen = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    return r.height > 0 && r.top >= box.top && r.bottom <= box.bottom && r.left >= box.left && r.right <= box.right;
  };
  const active = document.activeElement?.closest<HTMLElement>("[data-key]");
  const el = active && content.contains(active) && seen(active) ? active : [...content.querySelectorAll<HTMLElement>("[data-key]")].find(seen);
  if (!el) return undefined;
  const r = el.getBoundingClientRect();
  const key = el.dataset.key!;
  return { key, count: keyed(content, key).length, top: r.top - box.top, left: r.left - box.left };
}

function spot(): Spot {
  const el = document.activeElement as HTMLElement | null;
  const content = document.querySelector<HTMLElement>(".content");
  // La page glisse peut-être encore vers l'élément : c'est l'arrivée qui compte.
  const scroll = content ? glideEnd(content) : 0;
  const box = content?.getBoundingClientRect();
  const r = el && content?.contains(el) ? el.getBoundingClientRect() : null;
  const index = el && content?.contains(el) ? [...content.querySelectorAll(SELECTABLE)].indexOf(el) : -1;
  return {
    index: index >= 0 ? index : undefined,
    at: r && box ? { top: r.top - box.top - (scroll - content!.scrollTop), left: r.left - box.left } : undefined,
    scroll,
    mark: content && !device.tv ? mark(content) : undefined,
    key: el?.closest<HTMLElement>("[data-key]")?.dataset.key,
    cell: el?.closest<HTMLElement>("[data-cell]")?.dataset.cell,
  };
}

/** L'endroit où la vue qui se dessine sera remise, tant qu'elle ne l'est pas : ses grilles et ses rangées s'ouvrent dessus. */
export const returnSpot = (): Spot | null => pendingSpot ?? placing;

/** L'endroit où reprendre la vue qui s'affiche (une seule fois), ou null pour repartir du haut. */
export function takeSpot(): Spot | null {
  const s = pendingSpot;
  pendingSpot = null;
  return s;
}

/** Page en place. Dessinée d'après ce qu'elle avait lu : ses données sont relues, sans qu'elle bouge. */
function reread() {
  placing = null;
  if (endReplay()) for (const read of [...refreshers]) read({ back: true });
}

/** Remise en place commune : `attempt` à chaque image, jusqu'à ce qu'elle appelle `stop` ou que l'utilisateur agisse. */
function restoring(content: HTMLElement, s: Spot, attempt: (stop: () => void) => void) {
  cancelRestore?.();
  let frame = 0;
  let done = false;
  const events = ["keydown", "pointerdown", "wheel"];
  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    for (const e of events) removeEventListener(e, stop, true);
    content.classList.remove("placing");
    if (cancelRestore === stop) cancelRestore = null;
    reread();
  };
  cancelRestore = stop;
  placing = s;
  for (const e of events) addEventListener(e, stop, { capture: true, passive: true });
  const step = () => {
    attempt(stop);
    if (!done) frame = requestAnimationFrame(step);
  };
  step();
}

/**
 * Ramène la page à l'endroit quitté. Elle n'est montrée qu'une fois en place (`.placing`, App.svelte) : dessinée au fur
 * et à mesure, elle s'ouvrait en haut puis sautait plus bas. Une touche, un clic ou la molette arrête tout.
 */
export function restoreSpot(content: HTMLElement, s: Spot) {
  if (device.tv) return placeSpot(content, s);
  const started = performance.now();
  let placed = 0;
  let height = -1;
  let changed = started;
  restoring(content, s, (stop) => {
    const now = performance.now();
    const moved = content.scrollHeight !== height;
    if (moved) [height, changed] = [content.scrollHeight, now];
    const settled = now - changed > GONE_MS;
    // En place : ce qui arrive encore au-dessus ne la décale pas (Safari ne s'en charge pas).
    if (placed > 2) {
      if ((settled && now - started > REREAD_MS) || now - started > 5000) return stop();
      if (!moved) return;
    }
    if (content.querySelector(".error-card")) return stop();
    const tall = height - content.clientHeight >= s.scroll - 1;
    const found = s.mark ? keyed(content, s.mark.key) : [];
    const whole = (!s.mark || found.length >= s.mark.count) && !waiting(content);
    const late = now - started > 5000;
    if ((tall && whole) || settled || late) {
      if (!placed) content.scrollTop = s.scroll;
      const el = nearest(content, s, found);
      // Sans repère, la hauteur quittée fait foi, même si la page s'allonge encore.
      if (el) putBack(content, el, s.mark!);
      else content.scrollTop = s.scroll;
      content.classList.remove("placing");
      // Quelques images encore : les hauteurs estimées se corrigent en se dessinant.
      if ((tall || late) && ++placed === 3) reread();
    } else if (!placed) content.classList.toggle("placing", s.scroll > 0 && now - started < HIDDEN_MS);
  });
}

/** Une partie de la page, à l'écran ou au-dessus, attend encore ses données. */
function waiting(content: HTMLElement) {
  const { bottom } = content.getBoundingClientRect();
  return [...content.querySelectorAll(".skeleton")].some((el) => el.getBoundingClientRect().top < bottom);
}

/** Le repère, dans la page redessinée : le plus proche de sa place, s'il n'en est pas à plus d'un écran. */
function nearest(content: HTMLElement, s: Spot, found: HTMLElement[]): HTMLElement | null {
  const top = content.getBoundingClientRect().top;
  const away = (el: HTMLElement) => Math.abs(el.getBoundingClientRect().top - top - s.mark!.top);
  const el = found.sort((a, b) => away(a) - away(b))[0];
  return el && away(el) < content.clientHeight ? el : null;
}

/** L'élément quitté, dans la page redessinée. */
function spotTarget(content: HTMLElement, s: Spot): HTMLElement | null {
  const same = s.key ? [...content.querySelectorAll<HTMLElement>("[data-key]")].filter((el) => el.dataset.key === s.key) : [];
  const atCell = (el: HTMLElement) => el.closest<HTMLElement>("[data-cell]")?.dataset.cell === s.cell;
  // Le même titre à la même place, sinon ailleurs ; sinon (retiré de sa rangée) celui qui l'a remplacé.
  const holder =
    same.find(atCell) ?? same[0] ?? (s.cell ? [...content.querySelectorAll<HTMLElement>("[data-cell]")].find((el) => el.dataset.cell === s.cell) : undefined);
  if (!holder) return !s.key && !s.cell ? spotIndex(content, s) : null;
  return holder.matches("button, a[href], [tabindex]") ? holder : holder.querySelector<HTMLElement>("button, a[href], [tabindex]");
}

const spotIndex = (content: HTMLElement, s: Spot) => (s.index === undefined ? null : (content.querySelectorAll<HTMLElement>(SELECTABLE)[s.index] ?? null));

/** Une page encore vide se montre quand même passé ce délai, avec son message de chargement. */
const HIDDEN_MS = 1500;
/** Le titre quitté n'est pas revenu, et plus rien n'arrive : la sélection va sur celui qui a pris sa place. */
const GONE_MS = 700;
/** Le temps que les données relues arrivent : la page reste calée jusque-là. */
const REREAD_MS = 3000;

/**
 * Téléviseur : de même, et la sélection revient à l'élément quitté, à sa place exacte.
 */
function placeSpot(content: HTMLElement, s: Spot) {
  const started = performance.now();
  let steady = 0;
  let cards = -1;
  let changed = started;
  restoring(content, s, (stop) => {
    const now = performance.now();
    const count = content.querySelectorAll("[data-key], [data-cell]").length;
    if (count !== cards) [cards, changed] = [count, now];
    content.classList.toggle("placing", count > 0 || now - started < HIDDEN_MS);
    if (content.querySelector(".error-card")) return stop();
    const settled = now - changed > GONE_MS;
    const el = spotTarget(content, s) ?? (count > 0 && settled ? spotIndex(content, s) : null);
    const tall = content.scrollHeight - content.clientHeight >= s.scroll;
    if (el && (tall || settled)) {
      if (!steady) content.scrollTop = s.scroll;
      el.focus({ preventScroll: true });
      if (!s.at) reveal(el, { y: false });
      // Deux images de suite sans bouger : elle peut être montrée.
      steady = !s.at || putBack(content, el, s.at) ? steady + 1 : 1;
      if (steady > 2) return stop();
    } else if (tall && !(s.key || s.cell || s.index !== undefined)) {
      content.scrollTop = s.scroll;
      return stop();
    }
    if (now - started > 5000) {
      content.scrollTop = s.scroll;
      return stop();
    }
  });
}

export function go(view: View) {
  spots.push(spot());
  pageLeft();
  nav.history.push(nav.view);
  nav.view = view;
  history.pushState({ plexr: nav.history.length }, "");
}

/**
 * Destination du menu latéral (ou des onglets du téléphone) sur téléviseur et mobile : comme dans Plex, c'est une
 * page de premier niveau, qui n'empile pas la précédente. Retour y ramène au menu, puis à l'accueil.
 */
export function goTop(view: View) {
  if (!device.mobile && !device.tv && !device.phone) return go(view);
  nav.history = [];
  spots.length = 0;
  pendingSpot = null;
  forgetPages();
  nav.view = view;
}

/** Remplace la vue affichée sans l'ajouter à l'historique (la page quittée n'existe plus : collection convertie…). */
export function replace(view: View) {
  nav.view = view;
}

/** `back` : relecture au Retour sur la page, où rien n'a été modifié ; ce qui est gardé en mémoire vaut encore. */
type Read = (why: { back: boolean }) => unknown;
const refreshers: Read[] = [];

/** La page affichée sait relire ses données sur place : voir `refresh`. Renvoie de quoi s'en défaire (`onMount`). */
export function onRefresh(read: Read): () => void {
  refreshers.push(read);
  return () => void refreshers.splice(refreshers.indexOf(read), 1);
}

/**
 * Après « Modifier » : la page relit ses données et les remplace sur place, sans se vider ni bouger. Une page qui ne
 * sait pas le faire se recharge.
 */
export function refresh() {
  if (!refreshers.length) return reload();
  for (const read of [...refreshers]) read({ back: false });
}

/** Le contenu du serveur a changé : la page affichée relit ses données sur place, si elle sait le faire. */
export function refreshShown() {
  for (const read of [...refreshers]) read({ back: false });
}

/** Recharge la vue affichée (après une modification). */
export function reload() {
  pendingSpot = spot();
  nav.view = { ...nav.view };
}

/** Touche Retour d'Android prise en charge par la page (et non par l'historique du WebView). */
let androidBack = false;

export function back() {
  if (androidBack) popView();
  else if (nav.history.length) history.back();
}

const backHandlers: (() => boolean)[] = [];

/**
 * Le gestionnaire renvoie true quand il a fermé quelque chose (lecteur, menu…) : on reste sur la page.
 * `first` : il passe avant tous les autres (ce qui s'affiche par-dessus tout le reste). Renvoie de quoi le retirer.
 */
export function onBack(handler: () => boolean, first = false) {
  if (first) backHandlers.unshift(handler);
  else backHandlers.push(handler);
  return () => {
    const i = backHandlers.indexOf(handler);
    if (i >= 0) backHandlers.splice(i, 1);
  };
}

// Une liste déroulante ouverte (dessinée par la page, voir `app.css`) : Retour la referme sans rien choisir. Le
// navigateur n'a pas de commande pour cela ; ouvrir un autre calque du même genre ferme le précédent.
onBack(() => {
  if (!globalThis.CSS?.supports("selector(select:open)") || !document.querySelector("select:open")) return false;
  const calque = document.createElement("div");
  calque.popover = "auto";
  document.body.append(calque);
  calque.showPopover();
  calque.remove();
  return true;
});

const scopeListeners = new Set<() => void>();

/**
 * `cb` est appelé quand le serveur ou le profil change : ce qui est gardé en mémoire pour aller vite (fiches déjà
 * ouvertes…) appartient à l'ancien, et s'afficherait un instant chez le nouveau, les numéros des titres et des
 * bibliothèques se répétant d'un serveur à l'autre.
 */
export function onScopeChange(cb: () => void): () => void {
  scopeListeners.add(cb);
  return () => void scopeListeners.delete(cb);
}

/** Le serveur ou le profil vient de changer. */
export function scopeChanged() {
  forgetPages();
  for (const cb of scopeListeners) cb();
}

/**
 * Fenêtre ou menu ouvert par un composant : Retour (Android, bouton précédent de la souris) et Échap le ferment,
 * au lieu de quitter la page en le laissant ouvert. À appeler tant qu'il est ouvert, dans un `$effect` :
 * `$effect(() => (ouvert ? closeOnBack(() => (ouvert = false)) : undefined))`. Renvoie de quoi s'en défaire.
 */
export function closeOnBack(close: () => void): () => void {
  const off = onBack(() => {
    close();
    return true;
  });
  const key = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    close();
  };
  addEventListener("keydown", key);
  return () => {
    off();
    removeEventListener("keydown", key);
  };
}

/** Page précédente, à l'endroit quitté (jaquette sélectionnée, défilement). False : pas de page avant. */
function popView(): boolean {
  const previous = nav.history.pop();
  if (!previous) return false;
  pendingSpot = spots.pop() ?? null;
  pageBack(previous.name !== "home");
  nav.view = previous;
  return true;
}

const sidebarItem = (home = false) =>
  document.querySelector<HTMLElement>(home ? "aside [data-nav-home]" : 'aside [aria-current="page"]') ??
  document.querySelector<HTMLElement>("aside [data-nav-home]");

/**
 * Retour sur une page de premier niveau (accueil, bibliothèque ouverte depuis le menu…), comme dans Plex :
 * sur téléviseur, la sélection passe d'abord au menu de gauche ; depuis le menu (ou sur mobile), on revient à
 * l'accueil ; depuis l'accueil, on quitte. Renvoie ce qui a été fait, ou null : il faut quitter l'application.
 */
function rootBack(): string | null {
  const inMenu = !!document.activeElement?.closest("aside");
  if (device.tv && !inMenu) {
    const item = sidebarItem();
    if (item) {
      item.focus({ preventScroll: true });
      return "menu de gauche";
    }
  }
  if (nav.view.name !== "home") {
    goTop({ name: "home" });
    if (device.tv) setTimeout(() => sidebarItem(true)?.focus({ preventScroll: true }));
    return "accueil";
  }
  return null;
}

/**
 * Ce que fait Retour : fermer ce qui est ouvert, sinon la page précédente, sinon le menu puis l'accueil.
 * Renvoie ce qui a été fait (pour le journal), ou null quand il faut quitter.
 */
function handleBack(): string | null {
  cancelRestore?.();
  if (backHandlers.some((h) => h())) return "fermeture de ce qui était ouvert";
  if (popView()) return "page précédente";
  return rootBack();
}

/**
 * Journal de diagnostic (Android) : l'élément sélectionné, en quelques mots. Sa zone, sa balise et sa classe, jamais
 * son texte : le libellé d'une jaquette ou d'un profil est un titre de la bibliothèque ou un prénom, qui n'ont rien à
 * faire dans un journal que l'on transmet.
 */
const diagLog = (message: string) => (globalThis as { PlexrDevice?: { diagLog?(m: string): void } }).PlexrDevice?.diagLog?.(message);
function describe(el: Element | null): string {
  if (!el || el === document.body) return "rien";
  return describeElement(el);
}

/** Zone (menu, page, autre), balise et classes de mise en page d'un élément, sans rien de son contenu. */
export function describeElement(el: Element): string {
  const zone = el.closest("aside") ? "menu" : el.closest("main") ? "page" : "autre";
  // Les classes de Svelte (« svelte-1abc ») n'apprennent rien ; les autres sont des noms du code, pas des données.
  const classes = [...el.classList].filter((c) => !c.startsWith("svelte-")).slice(0, 3);
  return `${zone} : ${el.tagName.toLowerCase()}${classes.map((c) => "." + c).join("")}`;
}

/** Après un Retour, note dans le journal ce qui reprend la sélection pendant 1,5 s (et d'où, s'il ne s'agit pas de nous). */
let watching: (() => void) | null = null;
function watchFocus() {
  watching?.();
  const onFocus = (e: FocusEvent) => diagLog(`Sélection après Retour : ${describe(e.target as Element)}`);
  addEventListener("focusin", onFocus, true);
  const timer = setTimeout(() => watching?.(), 1500);
  watching = () => {
    removeEventListener("focusin", onFocus, true);
    clearTimeout(timer);
    watching = null;
  };
}

export function setupBackButton() {
  // Android : la page traite elle-même la touche Retour. Sans cela, Tauri recule dans l'historique du WebView,
  // qui peut sauter les entrées ajoutées sans geste de l'utilisateur et, à court d'entrées, ferme l'application
  // en pleine navigation. Ici, l'application n'est quittée (mise en arrière-plan) que depuis l'accueil.
  if (device.os === "android") {
    androidBack = true;
    import("@tauri-apps/api/app")
      .then(({ onBackButtonPress }) =>
        onBackButtonPress(() => {
          const before = describe(document.activeElement);
          watchFocus();
          const done = handleBack();
          diagLog(`Retour (${nav.view.name}, sélection ${before}) : ${done ?? "Maku passe en arrière-plan"}`);
          if (!done) (globalThis as { PlexrDevice?: { leave?(): void } }).PlexrDevice?.leave?.();
        }),
      )
      .catch(() => (androidBack = false));
  }
  // Ailleurs (bouton précédent de la souris, essais dans un navigateur) : une entrée de garde, pour que le
  // premier Retour ferme ce qui est ouvert au lieu de quitter la page.
  history.replaceState({ plexr: 0 }, "");
  history.pushState({ plexr: 0 }, "");
  window.addEventListener("popstate", () => {
    cancelRestore?.();
    if (backHandlers.some((h) => h())) {
      history.pushState({ plexr: nav.history.length }, "");
      return;
    }
    if (popView()) return;
    if (rootBack()) history.pushState({ plexr: 0 }, "");
  });
}

// ---------- Notifications ----------

/** Pas plus de trois cartes à la fois : la plus ancienne laisse sa place. */
const MAX_TOASTS = 3;
let lastToast = 0;
const toastTimers = new Map<number, ReturnType<typeof setTimeout>>();

/** Une erreur reste plus longtemps qu'un succès, le temps de la lire. */
function toastDelay(kind: Toast["kind"]) {
  return kind === "error" ? 8000 : 4500;
}

function scheduleToast(id: number, ms: number) {
  clearTimeout(toastTimers.get(id));
  toastTimers.set(id, setTimeout(() => dismissToast(id), ms));
}

/** Affiche une notification ; rend son identifiant. */
export function notify(toast: Omit<Toast, "id">): number {
  const id = ++lastToast;
  const list = [...nav.toasts, { ...toast, id }];
  for (const old of list.slice(0, -MAX_TOASTS)) clearTimeout(toastTimers.get(old.id));
  nav.toasts = list.slice(-MAX_TOASTS);
  scheduleToast(id, toast.stay ?? toastDelay(toast.kind));
  return id;
}

export function dismissToast(id: number) {
  clearTimeout(toastTimers.get(id));
  toastTimers.delete(id);
  nav.toasts = nav.toasts.filter((n) => n.id !== id);
}

/** Souris sur la carte, ou détails ouverts : elle reste. */
export function holdToast(id: number) {
  clearTimeout(toastTimers.get(id));
}

/** Elle repart ensuite pour quelques secondes. */
export function releaseToast(id: number) {
  if (nav.toasts.some((n) => n.id === id)) scheduleToast(id, 3000);
}

/** Message d'une erreur réseau (serveur éteint, adresse injoignable, délai dépassé). */
const NETWORK = /error sending request|connection refused|connexion refusée|timed out|timeout|délai|dns error|failed to lookup|network is unreachable|tcp connect|unreachable host|os error 10061|os error 111/i;

/**
 * Titre lisible d'une erreur : « Seerr injoignable : connection refused » devient le titre « Seerr injoignable » et,
 * pour une coupure réseau, une phrase sur quoi faire, le message technique restant en détail. Un message
 * « Titre : suite » est coupé en titre et explication.
 */
export function describeError(message: string): Pick<Toast, "title" | "text" | "details" | "icon"> {
  const at = message.search(/ ?: /);
  const head = at > 0 && at <= 80 ? message.slice(0, at).trim() : null;
  const rest = head ? message.slice(at).replace(/^ ?: /, "").trim() : message;
  if (NETWORK.test(message)) {
    return { title: head ?? t("toast.unreachable"), text: t("toast.unreachableHint"), details: rest, icon: "wifiOff" };
  }
  if (!head) return { title: message };
  return { title: head, text: rest.charAt(0).toUpperCase() + rest.slice(1) };
}

/** Recharge la page en cours : la même vue, montée à neuf (elle redemande ses données). */
export function reloadView() {
  nav.view = { ...nav.view } as View;
}

/** Message court : un succès, ou une erreur (son titre et son explication sont tirés du message). */
export function toast(text: string, error = false) {
  if (error) notify({ kind: "error", ...describeError(text) });
  else notify({ kind: "success", title: text });
}
