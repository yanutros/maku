// Relevé technique joint à un signalement fait pendant une vidéo : ce qu'un administrateur demanderait pour comprendre,
// et qu'un utilisateur ne pense pas à dire. Ni adresse, ni chemin de fichier, ni nom d'appareil.
import { getVersion } from "@tauri-apps/api/app";
import { api, type MediaInfo } from "./api";
import { t } from "./i18n";
import { nav } from "./nav.svelte";
import { conversionFor, fileKey } from "./player/converted";
import { player, qualityLabel, trackLabel, type MpvTrack } from "./player.svelte";

export interface ReportLine {
  label: string;
  value: string;
}

export interface PlaybackReport {
  /** Ce que le lecteur sait à l'instant du clic. */
  now: ReportLine[];
  /** Le fichier, la connexion et l'appareil, demandés à ce moment-là ; ne tarde ni n'échoue jamais. */
  rest: Promise<ReportLine[]>;
}

/** Attente maximale d'une réponse : un serveur muet ne retient pas le signalement. */
const PATIENCE = 8000;

const line = (name: string, value: string): ReportLine => ({ label: t(`issues.context.${name}`), value });

export function clockTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n: number) => String(n).padStart(2, "0");
  return `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}`;
}

function delivery(): string {
  if (player.offline) return t("issues.context.offline");
  if (!player.transcoded) return t("issues.context.direct");
  if (player.autoConverted && !player.networkConverted) {
    const audioOnly = conversionFor(fileKey(nav.serverId, player.ratingKey, player.mediaIndex)) === "audio";
    return t(audioOnly ? "issues.context.convertedAudio" : "issues.context.convertedAuto");
  }
  return player.quality ? t("issues.context.convertedTo", { quality: qualityLabel(player.quality) }) : t("issues.context.converted");
}

/** La piste en cours : celle du lecteur, ou celle du serveur quand il convertit. */
function track(type: "audio" | "sub"): string | null {
  if (player.transcoded) {
    const list = type === "audio" ? player.serverAudio : player.serverSubs;
    const asked = type === "audio" ? player.streams.audioStream : player.streams.subtitleStream;
    return list.find((x) => (asked === null ? x.selected : x.id === asked))?.label ?? null;
  }
  const id = type === "audio" ? player.aid : player.sid;
  const found = player.tracks.find((x) => x.type === type && x.id === id);
  return found ? withCodec(found) : null;
}

function withCodec(x: MpvTrack): string {
  const origin = x.type === "sub" ? t(x.external ? "issues.context.external" : "issues.context.embedded") : null;
  return [trackLabel(x), x.codec?.toUpperCase(), origin].filter(Boolean).join(" · ");
}

function snapshot(): ReportLine[] {
  const lines = [
    line("at", t("issues.context.atValue", { time: clockTime(player.position), total: clockTime(player.duration) })),
    line("delivery", delivery()),
    line("subtitles", track("sub") ?? t("issues.context.noSubtitles")),
  ];
  const audio = track("audio");
  if (audio) lines.push(line("audio", audio));
  if (!player.offline) {
    const left = Math.max(0, Math.round(player.bufferedUntil - player.position));
    const ahead = t("issues.context.ahead", { time: left < 120 ? `${left} s` : `${Math.round(left / 60)} min` });
    lines.push(line("loading", `${player.rebuffers ? t("issues.context.rebuffers", { count: player.rebuffers }) : t("issues.context.noRebuffer")} · ${ahead}`));
  }
  if (player.hwdec !== null) {
    const decoder = player.hwdec === "no" ? t("issues.context.software") : t("issues.context.hardware", { name: player.hwdec });
    lines.push(line("image", `${decoder} · ${t("issues.context.dropped", { count: player.dropped })}`));
  }
  return lines;
}

function describeFile(i: MediaInfo): string {
  const rate = i.bitrateKbps ? `${(i.bitrateKbps / 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} Mb/s` : null;
  return [i.video, i.container?.toUpperCase(), rate, i.frameRate].filter(Boolean).join(" · ");
}

async function details(): Promise<ReportLine[]> {
  const { ratingKey, mediaIndex, offline } = player;
  const patient = <T>(ask: Promise<T>) => Promise.race([ask, new Promise<null>((done) => setTimeout(() => done(null), PATIENCE))]).catch(() => null);
  // « Voir les informations » ne décrit que la première version du titre ; les autres ont leur nom.
  const file = mediaIndex
    ? api.metadata(ratingKey).then((d) => d.versions[mediaIndex]?.label ?? null)
    : api.mediaInfo(ratingKey).then(describeFile);
  const [about, link, version] = await Promise.all([patient(file), patient(api.playbackLink(ratingKey)), patient(getVersion())]);
  const lines: ReportLine[] = [];
  if (about) lines.push(line("file", about));
  // Le moteur répond toujours ; sans mesure, c'est le serveur qui n'a pas répondu.
  const answer = link?.latencyMs != null ? t("issues.context.latency", { ms: link.latencyMs }) : t("issues.context.noAnswer");
  if (!offline) lines.push(line("link", link ? `${answer} · ${t(link.local ? "issues.context.local" : "issues.context.remote")}` : answer));
  lines.push(line("device", [link?.device, version && `Maku ${version}`].filter(Boolean).join(" · ") || "Maku"));
  return lines;
}

/** À appeler à l'instant du clic : la position et l'état sont lus tout de suite. */
export const playbackReport = (): PlaybackReport => ({ now: snapshot(), rest: details() });

/** Le message envoyé : le mot de l'utilisateur, puis le relevé en liste (Seerr l'affiche en Markdown). */
export function withReport(message: string, lines: ReportLine[]): string {
  if (!lines.length) return message;
  return `${message}\n\n${t("issues.context.heading")}\n\n${lines.map((l) => `- ${l.label} : ${l.value}`).join("\n")}`;
}
