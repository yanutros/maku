// Grilles de la page Découvrir (Seerr) : tous les films ou toutes les séries, triés et filtrés.
import { api, type DiscoverCompany, type DiscoverGenre, type DiscoverQuery, type DiscoverSort, type SeerrMedia } from "./api";
import { go, onScopeChange } from "./nav.svelte";
import { language, locale, t } from "./i18n";

export type MediaType = "movie" | "tv";

export interface BrowseFilters {
  sort: DiscoverSort;
  genre: number | null;
  /** Studio (films) ou diffuseur (séries). */
  company: { id: number; name: string } | null;
  /** « upcoming », une année (« 2026 »), une décennie (« 2010s ») ou « old » ; vide : toutes. */
  year: string;
  rating: number | null;
  /** « short », « medium » ou « long ». */
  runtime: string;
  /** Langue d'origine. */
  language: string;
  provider: number | null;
}

export const NO_FILTER: BrowseFilters = { sort: "popularity", genre: null, company: null, year: "", rating: null, runtime: "", language: "", provider: null };

/** Ouvre une grille ; `filters` : le genre, le studio… d'où l'on vient. */
export function browse(mediaType: MediaType, filters: Partial<BrowseFilters> = {}) {
  go({ name: "browse", mediaType, filters: { ...NO_FILTER, ...filters } });
}

/** Filtres du panneau en service (ni le tri, ni « Masquer ce que j'ai »). */
export const filterCount = (f: BrowseFilters) =>
  [f.genre, f.company, f.year, f.rating, f.runtime, f.language, f.provider].filter((v) => v !== null && v !== "").length;

/** Titre encore à demander : ni présent sur le serveur (même en partie), ni déjà demandé. */
export const toRequest = (m: SeerrMedia) => m.status === 0 || m.status === 1;

const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Première décennie proposée ; avant elle, « Avant 1970 ». */
const FIRST_DECADE = 1970;

export function yearOptions(now = new Date()): { value: string; label: string }[] {
  const y = now.getFullYear();
  const decades: number[] = [];
  for (let d = Math.floor(y / 10) * 10; d >= FIRST_DECADE; d -= 10) decades.push(d);
  return [
    { value: "", label: t("browse.allYears") },
    { value: "upcoming", label: t("browse.upcoming") },
    { value: String(y), label: String(y) },
    { value: String(y - 1), label: String(y - 1) },
    ...decades.map((d) => ({ value: `${d}s`, label: t("browse.decade", { year: d }) })),
    { value: "old", label: t("browse.before", { year: FIRST_DECADE }) },
  ];
}

function dates(year: string, now: Date): { from: string | null; to: string | null } {
  if (year === "upcoming") return { from: day(now), to: null };
  if (year === "old") return { from: null, to: `${FIRST_DECADE - 1}-12-31` };
  const start = parseInt(year, 10);
  if (!start) return { from: null, to: null };
  return { from: `${start}-01-01`, to: `${year.endsWith("s") ? start + 9 : start}-12-31` };
}

/** Minutes : un film court dure moins d'une heure et demie, un épisode court moins d'une demi-heure. */
const RUNTIMES: Record<MediaType, Record<string, [number | null, number | null]>> = {
  movie: { short: [null, 89], medium: [90, 120], long: [121, null] },
  tv: { short: [null, 29], medium: [30, 50], long: [51, null] },
};

export function toQuery(mediaType: MediaType, f: BrowseFilters, now = new Date()): DiscoverQuery {
  const { from, to } = dates(f.year, now);
  const today = day(now);
  const [runtimeMin, runtimeMax] = RUNTIMES[mediaType][f.runtime] ?? [null, null];
  return {
    sort: f.sort,
    genre: f.genre,
    company: f.company?.id ?? null,
    from,
    // « Plus récents » : ce qui est sorti, et non les titres annoncés pour dans deux ans (sauf à demander « À venir »).
    to: f.sort === "newest" && f.year !== "upcoming" && (!to || to > today) ? today : to,
    rating: f.rating,
    runtimeMin,
    runtimeMax,
    language: f.language || null,
    provider: f.provider,
    region: f.provider === null ? null : region(),
  };
}

/** Pays des plateformes : celui de l'appareil, sinon celui de la langue de Maku. */
export function region(): string {
  const own = /[-_]([A-Z]{2})\b/.exec(navigator.language ?? "")?.[1];
  return own ?? /-([A-Z]{2})\b/.exec(locale)?.[1] ?? { fr: "FR", en: "US", de: "DE", es: "ES", nl: "NL" }[language as string] ?? "US";
}

const LANGUAGES = ["fr", "en", "es", "de", "it", "nl", "pt", "da", "sv", "no", "ja", "ko", "zh", "hi", "ar", "tr"];

export function languageOptions(): { value: string; label: string }[] {
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const label = (code: string) => {
    const name = names.of(code) ?? code;
    return name[0].toLocaleUpperCase(locale) + name.slice(1);
  };
  return LANGUAGES.map((value) => ({ value, label: label(value) })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

// Listes de Seerr gardées d'une page à l'autre (elles ne changent guère) : genres, studios, plateformes.
const kept = new Map<string, Promise<unknown>>();
onScopeChange(() => kept.clear());

function keep<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = kept.get(key) as Promise<T> | undefined;
  if (!p) {
    p = load();
    kept.set(key, p);
    // Un échec n'est pas gardé : la visite suivante redemande.
    p.catch(() => kept.get(key) === p && kept.delete(key));
  }
  return p;
}

export const genresOf = (mediaType: MediaType): Promise<DiscoverGenre[]> => keep(`genres/${mediaType}`, () => api.seerrDiscoverGenres(mediaType));
export const companiesOf = (mediaType: MediaType): Promise<DiscoverCompany[]> => keep(`companies/${mediaType}`, () => api.seerrDiscoverCompanies(mediaType));
export const providersOf = (mediaType: MediaType): Promise<DiscoverCompany[]> =>
  keep(`providers/${mediaType}/${region()}`, () => api.seerrDiscoverProviders(mediaType, region()));

const HIDE = "plexr.browse.hideOwned";
export const hideOwned = () => localStorage.getItem(HIDE) === "1";
export const saveHideOwned = (on: boolean) => localStorage.setItem(HIDE, on ? "1" : "0");
