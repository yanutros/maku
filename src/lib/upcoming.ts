// Épisodes d'une saison pas encore sortis, montrés à la suite de ceux du serveur (voir commands/upcoming.rs).
import { api } from "./api";
import { addDays, dayOf, fromDay } from "./calendar";
import { locale, t } from "./i18n";
import { onScopeChange } from "./nav.svelte";

export interface Upcoming {
  episode: number;
  title: string | null;
  summary: string | null;
  still: string | null;
  /** Jour de sortie (« AAAA-MM-JJ »). */
  date: string | null;
  /** Heure de diffusion en temps universel, quand elle est connue. */
  at: string | null;
}

const FRESH = 15 * 60_000;
const kept = new Map<string, { at: number; data: Promise<Upcoming[]> }>();
// Autre serveur ou autre compte : d'autres sources.
onScopeChange(() => kept.clear());

/** Les épisodes connus de la saison, sortis ou non ; gardés un quart d'heure. */
export function loadUpcoming(showKey: string, season: number): Promise<Upcoming[]> {
  const key = `${showKey}/${season}`;
  const had = kept.get(key);
  if (had && Date.now() - had.at < FRESH) return had.data;
  const today = new Date();
  const data = api.upcomingEpisodes(showKey, season, dayOf(today), dayOf(addDays(today, 100))).then((l) => l ?? []);
  kept.set(key, { at: Date.now(), data });
  // Une erreur ou rien du tout (source muette) : la visite suivante réessaie.
  const forget = () => kept.get(key)?.data === data && kept.delete(key);
  data.then((l) => l.length || forget(), forget);
  return data;
}

/** Jour de sortie, dans le fuseau de l'appareil quand l'heure est connue. */
const dayFor = (e: Upcoming) => (e.at ? dayOf(new Date(e.at)) : e.date);

/** Ceux qui restent à sortir, aujourd'hui compris, et que le serveur (`owned` : ses numéros) n'a pas. Sans date, un
 *  épisode n'est montré que dans une saison en cours, après ceux du serveur. */
export function toCome(list: Upcoming[], owned: number[], today = new Date()): Upcoming[] {
  const now = dayOf(today);
  const last = Math.max(0, ...owned);
  const left = list.filter((e) => !owned.includes(e.episode));
  if (!left.some((e) => (dayFor(e) ?? "") >= now)) return [];
  return left.filter((e) => (dayFor(e) ? dayFor(e)! >= now : e.episode > last));
}

/** « Aujourd'hui · 21:00 », « Jeudi 7 janvier », « Lundi 3 janvier 2028 », ou « Date inconnue ». */
export function releaseLabel(e: Upcoming, today = new Date()): string {
  const day = dayFor(e);
  if (!day) return t("item.dateUnknown");
  const d = fromDay(day);
  const near = day === dayOf(today) ? t("calendar.today") : day === dayOf(addDays(today, 1)) ? t("calendar.tomorrow") : null;
  const year = d.getFullYear() === today.getFullYear() ? undefined : "numeric";
  const full = near ?? new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year }).format(d);
  const hour = e.at ? new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(e.at)) : null;
  return [full.charAt(0).toUpperCase() + full.slice(1), hour].filter(Boolean).join(" · ");
}
