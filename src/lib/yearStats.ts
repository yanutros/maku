// La rétrospective d'une année : les classements et les habitudes, calculés à partir de ses lectures (Tracearr ne les
// donne que sur 30 jours). À l'heure de l'appareil, comme le reste de l'application.

export interface YearPlay {
  kind: string;
  title: string;
  show: string | null;
  artist: string | null;
  at: string;
  ms: number;
  image: number | null;
}

export interface Ranked {
  kind: "artist" | "track" | "movie" | "show";
  title: string;
  /** L'artiste d'un morceau. */
  sub: string | null;
  plays: number;
  ms: number;
  /** Temps passé chaque mois. */
  months: number[];
  image: number | null;
}

export interface YearSummary {
  plays: number;
  videoMs: number;
  musicMs: number;
  /** Films et séries différents. */
  titles: number;
  artists: Ranked[];
  tracks: Ranked[];
  shows: Ranked[];
  movies: Ranked[];
  /** Films et séries ensemble, par temps passé. */
  videos: Ranked[];
  /** Temps passé chaque mois, et le mois record (0 : janvier). */
  months: number[];
  peak: number;
  /** Jour de la semaine préféré (0 : dimanche) et son heure. */
  weekday: number;
  hour: number;
  marathon: { title: string; episodes: number; day: Date } | null;
}

/** Les compilations ne sont pas un artiste. */
const VARIOUS = new Set(["various artists", "various", "artistes divers", "multi-interprètes", "verschiedene interpreten", "varios artistas", "diverse artiesten"]);

const largest = (values: number[]) => values.indexOf(Math.max(...values));

/** Les débuts des douze mois, puis celui de l'année suivante. */
export function monthStarts(year: number): number[] {
  return Array.from({ length: 13 }, (_, m) => new Date(year, m, 1).getTime());
}

/** Les années proposées, la plus récente d'abord, depuis la première lecture. */
export function yearsSince(first: string | null | undefined, now = new Date()): number[] {
  const last = now.getFullYear();
  const start = first ? new Date(first).getFullYear() : last;
  return Array.from({ length: Math.max(1, last - (start || last) + 1) }, (_, i) => last - i);
}

/** L'année ouverte d'abord : en janvier, celle qui vient de finir (la nouvelle n'a encore rien à raconter). */
export function defaultYear(years: number[], now = new Date()): number {
  return now.getMonth() === 0 && years.length > 1 ? years[1] : years[0];
}

export function summarize(plays: YearPlay[]): YearSummary | null {
  if (!plays.length) return null;
  const groups = { artist: new Map<string, Ranked>(), track: new Map<string, Ranked>(), show: new Map<string, Ranked>(), movie: new Map<string, Ranked>() };
  const add = (kind: Ranked["kind"], key: string, title: string, sub: string | null, p: YearPlay) => {
    const id = key.toLowerCase();
    const r = groups[kind].get(id) ?? { kind, title, sub, plays: 0, ms: 0, months: Array<number>(12).fill(0), image: null };
    r.plays++;
    r.ms += p.ms;
    r.months[new Date(p.at).getMonth()] += p.ms;
    r.image ??= p.image;
    groups[kind].set(id, r);
  };
  const months = Array<number>(12).fill(0);
  const days = Array<number>(7).fill(0);
  const hours = Array.from({ length: 7 }, () => Array<number>(24).fill(0));
  // Épisodes différents d'une série dans une même journée : revoir le même n'est pas un marathon.
  const binges = new Map<string, { title: string; day: Date; episodes: Set<string> }>();
  let videoMs = 0;
  let musicMs = 0;
  for (const p of plays) {
    const at = new Date(p.at);
    months[at.getMonth()] += p.ms;
    days[at.getDay()] += p.ms;
    hours[at.getDay()][at.getHours()] += p.ms;
    if (p.kind === "track") {
      musicMs += p.ms;
      if (p.artist && !VARIOUS.has(p.artist.toLowerCase())) add("artist", p.artist, p.artist, null, p);
      add("track", `${p.artist ?? ""}\n${p.title}`, p.title, p.artist, p);
      continue;
    }
    videoMs += p.ms;
    if (p.kind === "movie") add("movie", p.title, p.title, null, p);
    else if (p.show) {
      add("show", p.show, p.show, null, p);
      const day = new Date(at.getFullYear(), at.getMonth(), at.getDate());
      const key = `${day.getTime()}\n${p.show.toLowerCase()}`;
      const binge = binges.get(key) ?? { title: p.show, day, episodes: new Set<string>() };
      binge.episodes.add(p.title);
      binges.set(key, binge);
    }
  }
  const byPlays = (m: Map<string, Ranked>) => [...m.values()].sort((a, b) => b.plays - a.plays || b.ms - a.ms);
  const byTime = (list: Iterable<Ranked>) => [...list].sort((a, b) => b.ms - a.ms || b.plays - a.plays);
  const [shows, movies] = [byTime(groups.show.values()), byTime(groups.movie.values())];
  const best = [...binges.values()].sort((a, b) => b.episodes.size - a.episodes.size)[0];
  const weekday = largest(days);
  return {
    plays: plays.length,
    videoMs,
    musicMs,
    titles: shows.length + movies.length,
    artists: byPlays(groups.artist),
    tracks: byPlays(groups.track),
    shows,
    movies,
    videos: byTime([...shows, ...movies]),
    months,
    peak: largest(months),
    weekday,
    hour: largest(hours[weekday]),
    marathon: best && best.episodes.size >= 3 ? { title: best.title, episodes: best.episodes.size, day: best.day } : null,
  };
}
