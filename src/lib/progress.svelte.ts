// Avancement d'une demande Seerr : ce que Radarr ou Sonarr télécharge pour un titre (pourcentage, temps restant).
import { api, formatDuration, type SeerrDownload, type SeerrMedia, type SeerrRequest } from "./api";
import { t, locale } from "./i18n";

export type ProgressState = "downloading" | "queued" | "paused" | "blocked" | "importing";
export type Progress = {
  state: ProgressState;
  percent: number;
  /** Temps restant ; nul s'il n'est pas connu pour tout ce qui reste à recevoir. */
  leftMs: number | null;
  done: number;
  total: number;
  /** Séries : chaque épisode, dans l'ordre. */
  episodes: { season: number; episode: number; state: ProgressState; percent: number; leftMs: number | null }[];
};

function stateOf(d: SeerrDownload): ProgressState {
  if (d.status === "completed" || (d.size > 0 && d.sizeLeft === 0)) return "importing";
  if (d.status === "downloading") return "downloading";
  if (d.status === "paused") return "paused";
  if (["warning", "failed", "downloadclientunavailable"].includes(d.status)) return "blocked";
  return "queued";
}

/** Arrondi vers le bas : jamais 100 % avant la fin. */
const percentOf = (total: number, left: number) => (total > 0 ? Math.floor((Math.max(0, total - left) / total) * 100) : 0);

function leftOf(d: SeerrDownload): number | null {
  const left = d.eta ? Date.parse(d.eta) - Date.now() : NaN;
  return stateOf(d) === "downloading" && left > 0 ? left : null;
}

/** Résume les téléchargements d'un titre ; nul s'il n'y en a pas. */
export function progressOf(list: SeerrDownload[]): Progress | null {
  if (!list.length) return null;
  // Une saison complète est un seul téléchargement, répété pour chacun de ses épisodes.
  const unique = [...new Map(list.map((d, i) => [d.id || `#${i}`, d])).values()];
  const total = unique.reduce((n, d) => n + d.size, 0);
  const rest = unique.reduce((n, d) => n + d.sizeLeft, 0);
  const pending = unique.filter((d) => stateOf(d) !== "importing");
  const lefts = pending.map(leftOf);
  const states = unique.map(stateOf);
  return {
    state: (["downloading", "blocked", "paused", "queued"] as const).find((s) => states.includes(s)) ?? "importing",
    percent: percentOf(total, rest),
    leftMs: lefts.length && lefts.every((l) => l !== null) ? Math.max(...(lefts as number[])) : null,
    done: total - rest,
    total,
    episodes: list
      .filter((d) => d.season !== null && d.episode !== null)
      .map((d) => ({ season: d.season!, episode: d.episode!, state: stateOf(d), percent: percentOf(d.size, d.sizeLeft), leftMs: leftOf(d) }))
      .sort((a, b) => a.season - b.season || a.episode - b.episode),
  };
}

/** Avancement d'un titre ; rien une fois qu'il est disponible (une meilleure version qui arrive n'y change rien). */
export const mediaProgress = (m: SeerrMedia) => (m.status === 5 ? null : progressOf(m.downloads));

/** Avancement d'une demande validée : sa version (4K ou non) et ses saisons seulement. */
export function requestProgress(r: SeerrRequest): Progress | null {
  if (r.status !== 2) return null;
  return progressOf(r.media.downloads.filter((d) => d.is4k === r.is4k && (d.season === null || !r.seasons.length || r.seasons.includes(d.season))));
}

export const percent = (value: number) => new Intl.NumberFormat(locale, { style: "percent" }).format(value / 100);

/** « 62 % », ou l'état quand rien n'avance (« En file d'attente »…). */
export const progressLabel = (p: Pick<Progress, "state" | "percent">) => (p.state === "downloading" ? percent(p.percent) : t(`requestProgress.${p.state}`));

/** « Encore 12 min » ; rien si ce n'est pas connu. */
export const leftLabel = (ms: number | null) => (ms === null ? null : t("requestProgress.left", { time: formatDuration(Math.max(ms, 60_000)) }));

/** « Prêt vers 21:40 », tant que c'est dans les douze heures (au-delà, l'heure seule tromperait sur le jour). */
export const readyLabel = (ms: number | null) =>
  ms === null || ms > 12 * 3_600_000
    ? null
    : t("requestProgress.ready", { time: new Date(Date.now() + ms).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }) });

const EVERY = 30_000;

/**
 * Tient à jour l'avancement des titres affichés, toutes les 30 secondes et au retour dans Maku. Seuls ceux qui se
 * téléchargent sont redemandés à Seerr, et rien ne l'est quand Maku n'est pas à l'écran. À appeler à la création d'une page.
 */
export function watchProgress(titles: () => SeerrMedia[]) {
  let busy = false;
  async function refresh() {
    if (busy || document.hidden) return;
    const shown = titles().filter((m) => m.downloads.length);
    const keys = new Map(shown.map((m) => [m.mediaType + m.tmdbId, m]));
    if (!keys.size) return;
    busy = true;
    try {
      await Promise.all(
        [...keys].map(async ([key, m]) => {
          const now = await api.seerrProgress(m.mediaType, m.tmdbId).catch(() => null);
          if (!now) return;
          for (const same of shown.filter((x) => x.mediaType + x.tmdbId === key)) {
            same.status = now.status;
            same.downloads = now.downloads;
          }
        }),
      );
    } finally {
      busy = false;
    }
  }
  $effect(() => {
    const timer = setInterval(refresh, EVERY);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  });
}
