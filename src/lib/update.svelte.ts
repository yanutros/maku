// Nouvelle version de Maku : cherchée au lancement, ou à la demande depuis les Réglages. Quand
// `update.info` est renseigné, la fenêtre « Nouvelle version disponible » s'affiche (UpdateDialog).
import { api, type PastRelease, type UpdateInfo } from "./api";

// `notesOnly` : la même fenêtre sert de rappel des nouveautés de la version installée.
export const update = $state({ info: null as UpdateInfo | null, checking: false, notesOnly: false });

/** Ouvre les notes de la version installée. */
export async function showReleaseNotes() {
  update.checking = true;
  try {
    const info = await api.releaseNotes();
    update.notesOnly = true;
    update.info = info;
  } finally {
    update.checking = false;
  }
}

/** Cherche une nouvelle version ; renvoie `true` si une fenêtre de mise à jour s'ouvre. */
export async function checkForUpdate(): Promise<boolean> {
  update.checking = true;
  try {
    update.notesOnly = false;
    update.info = await api.updateCheck();
    return update.info !== null;
  } finally {
    update.checking = false;
  }
}

/**
 * Notes de version telles qu'affichées dans Maku : les nouveautés et les corrections seulement, sans
 * la liste des paquets à télécharger (Maku installe lui-même le bon). La release les donne en
 * français puis en anglais (« ## 🌍 What's new (English) ») : on garde la langue de l'interface.
 */
export function releaseHighlights(notes: string, locale: string): string {
  const sections = notes.split(/^(?=## )/m).filter((s) => s.trim());
  const install = (s: string) => /^## .*(paquets|packages|downloads?|installation)/i.test(s);
  const english = (s: string) => /^## .*english/i.test(s);
  const kept = sections.filter((s) => !install(s));
  // En anglais, les rubriques sont de simples lignes (« Fixes: ») : des titres, comme en français.
  const en = kept.filter(english).map((s) => s.replace(/^## [^\n]*\n/, "").replace(/^([A-Z][^\n:]{0,40}):[ \t]*$/gm, "### $1"));
  const fr = kept.filter((s) => !english(s));
  const chosen = locale.startsWith("fr") || !en.length ? fr : en;
  return chosen.join("\n").trim();
}

/** Sorte d'une rubrique des notes, d'après son titre : sa couleur (vert, orange, rouge). */
export function noteKind(heading: string): "new" | "fix" | "security" | null {
  const h = heading.toLowerCase();
  if (/correct|fix|oplossing|behoben|correcci/.test(h)) return "fix";
  if (/sécurité|security|veiligheid|sicherheit|seguridad/.test(h)) return "security";
  if (/nouveaut|amélior|new|improve|nieuw|verbeter|neu|verbesser|novedad|mejora/.test(h)) return "new";
  return null;
}

/** Nombre de changements annoncés : les éléments de liste des notes affichées. */
export const changeCount = (notes: string) => (notes.match(/^\s*[-*]\s+/gm) ?? []).length;

/** -1, 0 ou 1 selon que la version `a` est plus ancienne, la même ou plus récente que `b`. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n) || 0);
  const pb = b.replace(/^v/, "").split(/[.-]/).map((n) => parseInt(n) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  return 0;
}

/**
 * Toutes les versions publiées, chargées une fois par session à l'ouverture de la fenêtre des notes :
 * leur historique se lit dans Maku (un téléviseur n'a pas toujours de navigateur pour aller sur GitHub).
 */
export const history = $state({ list: null as PastRelease[] | null, failed: false });

export async function loadHistory() {
  if (history.list) return;
  history.failed = false;
  try {
    history.list = await api.releaseHistory();
  } catch {
    history.failed = true;
  }
}
