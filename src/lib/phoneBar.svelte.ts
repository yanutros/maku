// Boutons de la barre de navigation du téléphone (Réglages → Interface) : cinq places, dont l'accueil et les
// bibliothèques, toujours là. Les trois autres se choisissent ; ce qui n'est pas dans la barre est dans l'onglet
// Bibliothèques. Le choix est gardé sur l'appareil, pour chaque serveur (ses bibliothèques sont les siennes).
import type { IconName } from "../components/Icon.svelte";
import type { Section } from "./api";
import { t } from "./i18n";
import { nav, type View } from "./nav.svelte";
import { showDownloads } from "./offline.svelte";
import { pendingLabel } from "./seerrAdmin.svelte";
import { ordered, sidebar } from "./sidebar.svelte";

export interface PhoneTab {
  /** « home », « discover », « admin:requests », ou « lib: » et la clé d'une bibliothèque. */
  id: string;
  /** Le nom court, sous l'icône. */
  label: string;
  /** Le nom entier, dans l'onglet Bibliothèques. */
  name: string;
  icon: IconName;
  view: View;
  group: "fixed" | "tool" | "library" | "admin";
  /** Demandes en attente, et leur lecture à voix haute. */
  count?: number;
  countLabel?: string;
}

/** Une place retenue ; le nom et le genre d'une bibliothèque la montrent dès l'ouverture, avant la réponse du serveur. */
interface Saved {
  id: string;
  title?: string;
  kind?: string;
}

const KEY = "maku.phoneBar";
export const FIXED = ["home", "libraries"];
export const DEFAULT_BAR = ["home", "libraries", "discover", "stats", "settings"];

export const libraryIcon = (kind: string): IconName => (kind === "movie" ? "film" : kind === "artist" ? "music" : kind === "book" ? "book" : "tv");

/** Une barre lisible : cinq places différentes, avec l'accueil et les bibliothèques. */
function valid(bar: unknown): bar is Saved[] {
  if (!Array.isArray(bar) || bar.length !== DEFAULT_BAR.length || bar.some((s) => typeof s?.id !== "string")) return false;
  const ids = new Set(bar.map((s) => s.id));
  return ids.size === bar.length && FIXED.every((id) => ids.has(id));
}

function load(): Record<string, Saved[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return Object.fromEntries(Object.entries(raw ?? {}).filter((e): e is [string, Saved[]] => valid(e[1])));
  } catch {
    return {};
  }
}

const saved = $state<{ bars: Record<string, Saved[]> }>({ bars: load() });

/** Garde la barre du serveur en cours ; celle d'origine n'a pas besoin de l'être. */
export function savePhoneBar(tabs: PhoneTab[]) {
  const bar = tabs.map(({ id, view }) => (view.name === "section" ? { id, title: view.title, kind: view.kind } : { id }));
  if (!valid(bar)) return;
  const { [nav.serverId]: _old, ...others } = saved.bars;
  saved.bars = bar.every((s, i) => s.id === DEFAULT_BAR[i]) ? others : { ...others, [nav.serverId]: bar };
  try {
    localStorage.setItem(KEY, JSON.stringify(saved.bars));
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}

const tool = (id: string, icon: IconName, label: string, name: string, view: View, group: PhoneTab["group"] = "tool"): PhoneTab => ({ id, icon, label, name, view, group });

/** Tous les boutons possibles, que ce serveur et ce compte les aient ou non. */
function known(): PhoneTab[] {
  const waiting = nav.pendingRequests + nav.openIssues;
  return [
    tool("home", "home", t("phone.tabs.home"), t("phone.tabs.home"), { name: "home" }, "fixed"),
    tool("libraries", "library", t("phone.tabs.libraries"), t("phone.libraries"), { name: "libraries" }, "fixed"),
    tool("discover", "compass", t("phone.tabs.discover"), t("sidebar.discover"), { name: "discover" }),
    tool("downloads", "download", t("phone.tabs.downloads"), t("offline.title"), { name: "downloads" }),
    tool("calendar", "calendar", t("phone.tabs.calendar"), t("sidebar.calendar"), { name: "calendar" }),
    tool("stats", "stats", t("phone.tabs.stats"), t("sidebar.stats"), { name: "stats" }),
    tool("settings", "settings", t("phone.tabs.settings"), t("sidebar.settings"), { name: "settings" }),
    tool("admin:dashboard", "server", t("admin.dashboard"), t("admin.dashboard"), { name: "admin", page: "dashboard" }, "admin"),
    tool("admin:settings", "sliders", t("phone.tabs.server"), t("admin.serverSettings"), { name: "admin", page: "settings" }, "admin"),
    { ...tool("admin:requests", "inbox", t("admin.requests"), t("admin.requests"), { name: "admin", page: "requests" }, "admin"), ...(waiting ? { count: waiting, countLabel: pendingLabel() } : {}) },
    tool("admin:books", "book", t("admin.books"), t("admin.books"), { name: "admin", page: "books" }, "admin"),
  ];
}

/** Largeur du plus long de ces noms (par défaut ceux de Maku), en fois la taille du texte : elle dépend de la langue et
 *  de la police de l'appareil. Tous les boutons prennent la taille où il tient en entier (phoneBar.css). */
export function widestName(names = known().map((x) => x.label)): number {
  const pen = document.createElement("canvas").getContext("2d");
  if (!pen) return 6.5;
  pen.font = `600 100px ${getComputedStyle(document.body).fontFamily}`;
  return Math.max(...names.map((x) => pen.measureText(x).width)) / 100;
}

const library = (key: string, title: string, kind: string): PhoneTab =>
  ({ id: `lib:${key}`, icon: libraryIcon(kind), label: title, name: title, view: { name: "section", key, title, kind }, group: "library" });

/** Ce que ce serveur et ce compte proposent. */
function offered(id: string): boolean {
  if (id === "downloads") return showDownloads();
  if (id === "calendar") return nav.calendar;
  if (id === "admin:dashboard") return nav.admin || nav.jellyfinAdmin;
  if (id === "admin:settings") return nav.admin;
  if (id === "admin:requests") return nav.seerrManager;
  if (id === "admin:books") return nav.kavitaAdmin && !nav.admin && !nav.jellyfinAdmin;
  return true;
}

/** Les boutons au choix, dans l'ordre du menu ; une bibliothèque masquée n'est pas proposée. */
export function phoneTabs(sections: Section[]): PhoneTab[] {
  const all = known().filter((x) => offered(x.id));
  const libraries = ordered(sections).filter((s) => !sidebar.hidden.includes(s.key)).map((s) => library(s.key, s.title, s.kind));
  return [...all.filter((x) => x.group !== "admin"), ...libraries, ...all.filter((x) => x.group === "admin")];
}

/**
 * Les cinq boutons de la barre. Un bouton que le serveur n'a plus (bibliothèque supprimée, plus de calendrier…) laisse
 * sa place à un de ceux d'origine ; tant que le serveur n'a pas tout dit (`nav.menuSettled`), il reste montré.
 */
export function phoneBar(sections: Section[]): PhoneTab[] {
  const all = known();
  const settled = nav.menuSettled && sections.length > 0;
  const found = (saved.bars[nav.serverId] ?? DEFAULT_BAR.map((id): Saved => ({ id }))).map((s) => {
    const section = sections.find((x) => `lib:${x.key}` === s.id);
    if (section) return library(section.key, section.title, section.kind);
    if (s.id.startsWith("lib:")) return settled ? null : library(s.id.slice(4), s.title ?? "", s.kind ?? "");
    const tab = all.find((x) => x.id === s.id);
    return tab && (!settled || offered(tab.id)) ? tab : null;
  });
  const used = new Set(found.map((x) => x?.id));
  const spare = all.filter((x) => DEFAULT_BAR.includes(x.id) && !used.has(x.id));
  return found.map((x) => x ?? spare.shift()!);
}

/** Le bouton d'une page : le sien s'il est dans la barre, sinon celui des bibliothèques, où il est rangé. Aucun sur une fiche. */
export function activeTab(view: View, bar: PhoneTab[]): string | null {
  const own =
    view.name === "section" ? `lib:${view.key}`
    : view.name === "admin" ? `admin:${view.page}`
    : view.name === "browse" || view.name === "seerr" ? "discover"
    : ["home", "libraries", "discover", "downloads", "calendar", "stats", "settings"].includes(view.name) ? view.name
    : null;
  return own && (bar.some((x) => x.id === own) ? own : "libraries");
}
