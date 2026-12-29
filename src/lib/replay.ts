// Retour sur une page : ce qu'elle avait lu lui est rendu aussitôt, sans attendre le serveur. Elle se
// dessine ainsi entière dès la première image, à l'endroit quitté, puis relit ses données sur place (`onRefresh`).
/** Lectures gardées : seulement celles de pages qui savent se mettre à jour sur place, et les filtres d'une
 *  bibliothèque, dont la liste ne change pas. */
const READS = new Set([
  "plex_section_items",
  "plex_section_hubs",
  "plex_section_filters",
  "plex_collections",
  "plex_genres",
  "plex_first_characters",
  "plex_playlists",
  "plex_person_items",
  "plex_search",
  "plex_search_section",
  "plex_playlists_with",
  "plex_children",
  "plex_tracks",
  "artist_extras",
  "artist_playlists",
  "seerr_search",
  "seerr_slider",
  "seerr_recent_requests",
  "seerr_watchlist",
  "seerr_discover",
  "seerr_person_credits",
  "seerr_details",
  "seerr_related",
]);

type Answers = Map<string, unknown>;

/** Pages quittées dont les réponses sont gardées ; les plus anciennes sont relues au serveur (mémoire des petites télés). */
const KEPT_PAGES = 3;
const left: Answers[] = [];
let current: Answers = new Map();
let again: Answers | null = null;
let used = false;

/** Une page s'ouvre par-dessus celle-ci. */
export function pageLeft() {
  left.push(current);
  left[left.length - 1 - KEPT_PAGES]?.clear();
  current = new Map();
  again = null;
}

/** Retour à la page d'avant ; `replay` faux : elle garde elle-même ses données (l'accueil). */
export function pageBack(replay: boolean) {
  current = left.pop() ?? new Map();
  again = replay && current.size ? new Map(current) : null;
  used = false;
}

/** Page de premier niveau, autre serveur ou autre profil : plus rien à retrouver. */
export function forgetPages() {
  for (const answers of left) answers.clear();
  left.length = 0;
  current = new Map();
  again = null;
}

/** La page est en place : ses lectures repartent au serveur. Vrai si elle a été redessinée d'après ce qui était gardé. */
export function endReplay(): boolean {
  const replayed = !!again && used;
  again = null;
  return replayed;
}

export function replayed<T>(cmd: string, args: unknown, ask: () => Promise<T>): Promise<T> {
  if (!READS.has(cmd)) return ask();
  const key = cmd + JSON.stringify(args ?? {});
  if (again?.has(key)) {
    used = true;
    return Promise.resolve(again.get(key) as T);
  }
  // Une réponse arrivée après le départ de la page est encore la sienne.
  const page = current;
  const answer = ask();
  answer.then((r) => page.set(key, r), () => {});
  return answer;
}

/** Les titres déjà affichés prennent leur état à jour, sans changer de place. */
export function freshen<T>(shown: T[], next: T[], id: (x: T) => unknown): T[] {
  const byId = new Map(next.map((x) => [id(x), x]));
  return shown.map((x) => byId.get(id(x)) ?? x);
}
