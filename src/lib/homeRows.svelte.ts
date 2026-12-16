// Rangées de l'accueil, gardées sur cet appareil : leur ordre, et celles qui s'affichent.
// « continue », « recent » et « trending » sont celles de Maku ; « lib:<clé> » épingle
// les derniers ajouts d'une bibliothèque.
// Le mode unifié a son propre accueil : ses bibliothèques ne sont pas celles d'un serveur, et passer d'un mode à l'autre
// ne dérange le rangement d'aucun des deux.
import { nav } from "./nav.svelte";
import { ordered } from "./sidebar.svelte";
const KEYS = { server: "maku.home", unified: "maku.home.unified" };
const mode = () => (nav.unified ? "unified" : "server");

export interface HomeRow {
  id: string;
  on: boolean;
}

/**
 * Au départ (et après « Rétablir l'accueil ») : Continuer à regarder, les derniers ajouts de la première
 * bibliothèque de films et de la première de séries (dans l'ordre du menu), et les tendances à demander.
 * Les ajouts récents de tout le serveur, les autres bibliothèques et la musique restent à cocher.
 */
export function shownByDefault(sections: { key: string; kind: string }[]): string[] {
  const list = ordered(sections);
  const first = (kind: string) => list.find((s) => s.kind === kind);
  return ["continue", ...[first("movie"), first("show")].filter((s) => !!s).map((s) => `lib:${s!.key}`), "trending"];
}

function load(key: string): HomeRow[] {
  try {
    const raw = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(raw) ? raw.filter((r) => typeof r?.id === "string" && typeof r?.on === "boolean") : [];
  } catch {
    return [];
  }
}

const saved = $state({ server: load(KEYS.server), unified: load(KEYS.unified) });

/**
 * Les rangées disponibles, dans l'ordre choisi : celles déjà rangées d'abord, les nouvelles (une
 * bibliothèque ajoutée sur le serveur) ensuite, affichées ou non selon leur type.
 */
export function arrange(available: string[], shown: string[]): HomeRow[] {
  const known = saved[mode()].filter((r) => available.includes(r.id));
  const fresh = available.filter((id) => !known.some((r) => r.id === id)).map((id) => ({ id, on: shown.includes(id) }));
  return [...known, ...fresh];
}

export function saveHome(rows: HomeRow[]) {
  saved[mode()] = rows.map(({ id, on }) => ({ id, on }));
  try {
    localStorage.setItem(KEYS[mode()], JSON.stringify(saved[mode()]));
  } catch {
    // Stockage indisponible : le choix ne vaut que pour cette session.
  }
}

export function resetHome() {
  saved[mode()] = [];
  try {
    localStorage.removeItem(KEYS[mode()]);
  } catch {
    // Rien à effacer.
  }
}

/** Identifiants des rangées, d'après les bibliothèques du serveur. */
export function availableRows(sections: { key: string; kind: string }[]): string[] {
  // Bibliothèques Kavita (« book ») : pas de rangée sur l'accueil, elles ont leur propre page.
  const rows = (list: typeof sections) => list.map((s) => `lib:${s.key}`);
  const own = sections.filter((s) => s.kind !== "book");
  if (!nav.unified) return ["continue", "recent", ...rows(own), "trending"];
  // Mode unifié : films, séries, tendances à demander, puis la musique.
  return ["continue", "recent", ...rows(own.filter((s) => s.kind !== "artist")), "trending", ...rows(own.filter((s) => s.kind === "artist"))];
}
