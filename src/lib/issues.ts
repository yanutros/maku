// Signalements (« Issues » de Seerr) : leurs types, et l'ouverture de la fenêtre depuis un titre.
import type { Item, SeerrMedia } from "./api";
import { nav } from "./nav.svelte";
import type { PlaybackReport } from "./playbackReport";
import { t } from "./i18n";

/** Types de Seerr : 1 image, 2 son, 3 sous-titres, 4 autre. */
export const ISSUE_KINDS = [1, 2, 3, 4] as const;
const NAMES = { 1: "video", 2: "audio", 3: "subtitles", 4: "other" } as const;

export const issueKind = (kind: number) => t(`issues.kind.${NAMES[kind as 1 | 2 | 3 | 4] ?? "other"}`);

/** « Saison 2 » ou « S2 E4 » ; rien pour tout le titre. */
export function issueScope(season: number | null, episode: number | null): string | null {
  if (season === null) return null;
  return episode === null ? t("issues.season", { number: season }) : t("posterCard.episodeCode", { season, episode });
}

/** Un problème se signale sur un film, une série, une saison ou un épisode, si Seerr l'autorise à ce compte. */
export const reportable = (item: Item) => nav.canReport && ["movie", "show", "season", "episode"].includes(item.kind);

/** Signaler un titre de la bibliothèque : Seerr ne connaît que le film ou la série, avec la saison et l'épisode à part.
 * `playback` : le relevé du lecteur, pour un problème signalé pendant la vidéo. */
export function reportItem(item: Item, playback?: PlaybackReport) {
  const part = item.kind === "season" || item.kind === "episode";
  nav.reporting = {
    title: (part ? item.showTitle : null) ?? item.title,
    ratingKey: part ? (item.showKey ?? item.ratingKey) : item.ratingKey,
    season: item.kind === "episode" ? item.parentIndex : item.kind === "season" ? item.index : null,
    episode: item.kind === "episode" ? item.index : null,
    playback,
  };
}

export function reportMedia(m: SeerrMedia) {
  nav.reporting = { title: m.title, media: { mediaType: m.mediaType, tmdbId: m.tmdbId }, season: null, episode: null };
}
