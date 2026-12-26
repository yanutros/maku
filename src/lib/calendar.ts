// Calendrier des sorties : ce que Maku Server rend (films de Radarr, épisodes de Sonarr), rangé par jour.
import { api } from "./api";
import { locale, t } from "./i18n";
import { onScopeChange } from "./nav.svelte";

/** Une sortie, telle que Maku Server la rend. Un film porte une date seule (« AAAA-MM-JJ »), celle de sa sortie
 *  numérique ; un épisode, son heure de diffusion en temps universel. */
export interface CalendarItem {
  kind: "movie" | "episode";
  title: string;
  year: number | null;
  date: string;
  poster: string | null;
  tmdbId: number | null;
  tvdbId?: number | null;
  runtime: number | null;
  /** Le fichier est déjà sur le serveur. */
  available: boolean;
  season?: number;
  episode?: number;
  episodeTitle?: string | null;
  finale?: "season" | "series" | "midseason" | null;
}

export interface CalendarData {
  items: CalendarItem[];
  /** Services qui n'ont pas répondu (« radarr », « sonarr ») : la liste est alors incomplète. */
  missing: string[];
}

export type Badge = "movie" | "newSeries" | "newSeason" | "seasonFinale" | "seriesFinale" | "midseason";
export type Filter = "all" | "movies" | "shows";

/** Une carte du calendrier : un film, ou les épisodes d'une même série sortis le même jour. */
export interface CalendarEntry {
  key: string;
  kind: "movie" | "episode";
  title: string;
  poster: string | null;
  tmdbId: number | null;
  /** Tout est déjà sur le serveur. */
  available: boolean;
  /** Déjà sorti, mais pas (ou pas en entier) sur le serveur. */
  late: boolean;
  badge: Badge | null;
  /** « S2 · E5 », « S2 · 10 épisodes », ou la durée d'un film. */
  line: string;
  /** Heure de diffusion (épisodes), dans le fuseau de l'appareil. */
  time: string | null;
  /** Titre de l'épisode, quand il n'y en a qu'un. */
  episodeTitle: string | null;
}

export interface CalendarDay {
  /** « AAAA-MM-JJ », dans le fuseau de l'appareil. */
  date: string;
  /** « Aujourd'hui », « Demain », ou le jour de la semaine. */
  title: string;
  /** Le reste de la date (« lundi 21 décembre » pour aujourd'hui, « 24 décembre » sinon). */
  subtitle: string;
  entries: CalendarEntry[];
}

/** Ce que la page montre : la semaine en colonnes (ordinateur, téléviseur) ou le mois en grille (téléphone, et
 *  téléviseur sur demande). */
export type CalendarMode = "week" | "month";

const pad = (n: number) => String(n).padStart(2, "0");

/** « AAAA-MM-JJ » d'un instant, dans le fuseau de l'appareil. */
export const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Le jour `n` jours après `from` (à midi, pour ne pas buter sur un changement d'heure). */
export function addDays(from: Date, n: number): Date {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate(), 12);
  d.setDate(d.getDate() + n);
  return d;
}

/** Midi du jour « AAAA-MM-JJ ». */
export const fromDay = (day: string) => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), 12);

/** Premier jour de la semaine dans la langue de l'application (0 = dimanche … 6 = samedi) ; lundi à défaut. */
function firstWeekday(): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    return typeof first === "number" ? first % 7 : 1;
  } catch {
    return 1;
  }
}

/** Le premier jour de la semaine de `d`. */
export function weekStart(d: Date): Date {
  return addDays(d, -((d.getDay() - firstWeekday() + 7) % 7));
}

/** Les jours à demander et à montrer : la semaine d'aujourd'hui décalée de `shift` semaines, ou la grille du mois
 *  décalé de `shift` mois (semaines entières, `anchor` étant le premier du mois). */
export function calendarRange(mode: CalendarMode, today: Date, shift = 0): { from: Date; to: Date; anchor: Date } {
  if (mode === "week") {
    const from = addDays(weekStart(today), 7 * shift);
    return { from, to: addDays(from, 6), anchor: from };
  }
  const anchor = new Date(today.getFullYear(), today.getMonth() + shift, 1, 12);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0, 12);
  return { from: weekStart(anchor), to: addDays(weekStart(last), 6), anchor };
}

const NEAR_WEEKS: Record<number, string> = { [-2]: "twoAgo", [-1]: "last", 0: "this", 1: "next", 2: "inTwo" };

/** Le nom d'une semaine proche (« Cette semaine », « Dans deux semaines »), `shift` semaines après celle
 *  d'aujourd'hui ; rien plus loin, où des dates se lisent mieux qu'un nombre de semaines. */
export const weekName = (shift: number): string | null => (NEAR_WEEKS[shift] ? t(`calendar.weeks.${NEAR_WEEKS[shift]}`) : null);

/** Dernières réponses, gardées cinq minutes : la page s'ouvre sans attendre après la vérification du démarrage, et
 *  revenir à une semaine déjà vue ne redemande rien. */
const kept = new Map<string, { at: number; data: Promise<CalendarData | null> }>();
// Autre serveur : il a son propre calendrier, ou n'en a pas.
onScopeChange(() => kept.clear());

/** Les sorties du `from` au `to` (jours de l'appareil), ou rien si le serveur n'a pas de calendrier. */
export function loadCalendar(from: Date, to: Date): Promise<CalendarData | null> {
  const key = `${dayOf(from)}/${dayOf(to)}`;
  const had = kept.get(key);
  if (had && Date.now() - had.at < 300_000) return had.data;
  const data = api.calendar(dayOf(from), dayOf(to));
  kept.set(key, { at: Date.now(), data });
  // Un échec n'est pas gardé : la visite suivante réessaie.
  data.catch(() => kept.get(key)?.data === data && kept.delete(key));
  return data;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Le nom d'un jour : « Aujourd'hui » et « lundi 21 décembre », ou « Jeudi » et « 24 décembre ». */
export function dayLabel(day: string, today = new Date()): { title: string; subtitle: string } {
  const d = fromDay(day);
  const near = day === dayOf(today) ? t("calendar.today") : day === dayOf(addDays(today, 1)) ? t("calendar.tomorrow") : null;
  return {
    title: near ?? capital(new Intl.DateTimeFormat(locale, { weekday: "long" }).format(d)),
    subtitle: new Intl.DateTimeFormat(locale, near ? { weekday: "long", day: "numeric", month: "long" } : { day: "numeric", month: "long" }).format(d),
  };
}

function runtime(minutes: number | null): string {
  if (!minutes) return "";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? t("calendar.hours", { h, m: pad(m) }) : t("calendar.minutes", { m });
}

function badgeOf(list: CalendarItem[]): Badge | null {
  // Le début compte plus que la fin : une saison entière sortie d'un coup reste une nouvelle saison.
  const first = list.some((e) => e.episode === 1);
  if (first) return list[0].season === 1 ? "newSeries" : "newSeason";
  if (list.some((e) => e.finale === "series")) return "seriesFinale";
  if (list.some((e) => e.finale === "season")) return "seasonFinale";
  if (list.some((e) => e.finale === "midseason")) return "midseason";
  return null;
}

/** Les sorties rangées par jour (fuseau de l'appareil), du `from` au `to` compris ; les jours sans sortie n'y sont pas.
 *  Les épisodes d'une même saison sortis le même jour ne font qu'une carte. */
export function groupDays(items: CalendarItem[], from: Date, to: Date, filter: Filter = "all", today = new Date()): CalendarDay[] {
  const [first, last] = [dayOf(from), dayOf(to)];
  const clock = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  // Un film n'a pas d'heure : il est sorti dès le début de son jour.
  const late = (i: CalendarItem) => !i.available && (i.kind === "movie" ? i.date.slice(0, 10) <= dayOf(new Date()) : new Date(i.date).getTime() <= Date.now());
  const days = new Map<string, { movies: CalendarItem[]; shows: Map<string, CalendarItem[]> }>();
  for (const item of items) {
    if ((filter === "movies" && item.kind !== "movie") || (filter === "shows" && item.kind !== "episode")) continue;
    const day = item.kind === "movie" ? item.date.slice(0, 10) : dayOf(new Date(item.date));
    if (day < first || day > last) continue;
    let slot = days.get(day);
    if (!slot) days.set(day, (slot = { movies: [], shows: new Map() }));
    if (item.kind === "movie") slot.movies.push(item);
    else {
      const key = `${item.tvdbId ?? item.title}/${item.season}`;
      const list = slot.shows.get(key);
      if (list) list.push(item);
      else slot.shows.set(key, [item]);
    }
  }
  return [...days.keys()].sort().map((day) => {
    const slot = days.get(day)!;
    const entries: (CalendarEntry & { at: string })[] = [];
    for (const m of slot.movies) {
      entries.push({
        key: `movie/${m.tmdbId ?? m.title}`,
        kind: "movie",
        title: m.title,
        poster: m.poster,
        tmdbId: m.tmdbId,
        available: m.available,
        late: late(m),
        badge: "movie",
        line: runtime(m.runtime),
        time: null,
        episodeTitle: null,
        // Les films d'abord : ils n'ont pas d'heure.
        at: "",
      });
    }
    for (const [key, list] of slot.shows) {
      list.sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
      const e = list[0];
      const one = list.length === 1;
      entries.push({
        key: `show/${key}`,
        kind: "episode",
        title: e.title,
        poster: e.poster,
        tmdbId: e.tmdbId,
        available: list.every((x) => x.available),
        late: list.some(late),
        badge: badgeOf(list),
        line: one ? t("calendar.episodeCode", { season: e.season ?? 0, episode: e.episode ?? 0 }) : t("calendar.seasonCount", { season: e.season ?? 0, count: list.length }),
        time: clock.format(new Date(e.date)),
        episodeTitle: one ? (e.episodeTitle ?? null) : null,
        at: e.date,
      });
    }
    entries.sort((a, b) => a.at.localeCompare(b.at) || a.title.localeCompare(b.title, locale));
    return { date: day, ...dayLabel(day, today), entries: entries.map(({ at: _at, ...entry }) => entry) };
  });
}
