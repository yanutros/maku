// Gestion des demandes Seerr par son administrateur (Admin › Demandes) : qui y a droit, et combien de demandes
// attendent une validation (la pastille du menu).
import { api, type SeerrRequest } from "./api";
import { nav } from "./nav.svelte";
import { device } from "./device";
import { t } from "./i18n";

/** Numéro de la dernière question posée sur les droits : une réponse plus ancienne est oubliée. */
let asking = 0;
/** Seerr n'a pas répondu : la même question, à reposer. */
let again: { ask: () => void; timer: ReturnType<typeof setTimeout> } | null = null;

/**
 * Vérifie les droits du compte Seerr connecté (`hasSeerr` : une adresse de Seerr est enregistrée). Sans réponse
 * (réseau du téléphone pas encore prêt…), on ne sait pas : Maku redemande un peu plus tard, au lieu de cacher la gestion
 * des demandes jusqu'au redémarrage.
 */
export async function checkSeerrManager(hasSeerr: boolean, delay = 10_000) {
  if (again) clearTimeout(again.timer);
  again = null;
  const turn = ++asking;
  const { serverId } = nav;
  // Téléviseur : pas de gestion des demandes, inutile de demander à Seerr.
  const none = { create: false, manage: false };
  const [manager, rights] = await Promise.all([
    hasSeerr && !device.tv ? api.seerrCanManage().catch(() => null) : false,
    hasSeerr ? api.seerrIssueRights().catch(() => null) : none,
  ]);
  if (turn !== asking || nav.serverId !== serverId) return;
  nav.seerrManager = manager ?? false;
  nav.canReport = rights?.create ?? false;
  nav.issueManager = rights?.manage ?? false;
  if (manager === null || rights === null) {
    const ask = () => {
      if (nav.serverId === serverId) void checkSeerrManager(true, Math.min(delay * 2, 300_000));
    };
    again = { ask, timer: setTimeout(ask, delay) };
  }
  await refreshPending();
}

/** Numéro du dernier comptage : une réponse plus ancienne (serveur quitté, deux comptages croisés) est oubliée. */
let counting = 0;

/** Recompte les demandes en attente et les signalements ouverts (après une validation, un refus, une clôture…). */
export async function refreshPending() {
  const turn = ++counting;
  if (!nav.seerrManager) {
    nav.pendingRequests = nav.openIssues = 0;
    return;
  }
  const [counts, issues] = await Promise.all([
    api.seerrRequestCounts().catch(() => null),
    nav.issueManager ? api.seerrOpenIssues().catch(() => null) : 0,
  ]);
  if (turn !== counting) return;
  if (counts) nav.pendingRequests = counts.pending;
  if (issues !== null) nav.openIssues = issues;
}

/** Entre deux comptages, tant que Maku est à l'écran. */
const EVERY = 60_000;

/** Une demande ou un signalement peut arriver à tout moment : recomptés chaque minute, et au retour dans Maku (ou du
 * réseau), où des droits restés sans réponse sont aussi redemandés. Rend de quoi arrêter. */
export function watchPending(): () => void {
  const check = () => {
    if (nav.seerrManager && !document.hidden) void refreshPending();
  };
  const back = () => {
    if (again && !document.hidden) again.ask();
    else check();
  };
  const timer = setInterval(check, EVERY);
  document.addEventListener("visibilitychange", back);
  window.addEventListener("online", back);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", back);
    window.removeEventListener("online", back);
  };
}

/** La pastille dite en toutes lettres : « 2 demandes en attente, 1 signalement ouvert ». */
export function pendingLabel(): string {
  return [
    nav.pendingRequests ? t("requests.pendingCount", { count: nav.pendingRequests }) : null,
    nav.openIssues ? t("issues.openCount", { count: nav.openIssues }) : null,
  ]
    .filter(Boolean)
    .join(", ");
}

export type RequestState = { label: string; tone: "pending" | "processing" | "available" | "partial" | "declined" | "failed" };

/** État affiché d'une demande : celui de la demande, puis celui du titre une fois validée. */
export function requestState(r: SeerrRequest): RequestState {
  if (r.status === 1) return { label: t("requests.state.pending"), tone: "pending" };
  if (r.status === 3) return { label: t("requests.state.declined"), tone: "declined" };
  if (r.status === 4) return { label: t("requests.state.failed"), tone: "failed" };
  if (r.media.status === 5 || r.status === 5) return { label: t("requests.state.available"), tone: "available" };
  if (r.media.status === 4) return { label: t("requests.state.partial"), tone: "partial" };
  return { label: t("requests.state.processing"), tone: "processing" };
}

/** « il y a 14 heures », « avant-hier »… dans la langue de l'interface. */
export function ago(iso: string, locale: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  const s = Math.round((then - Date.now()) / 1000);
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, "second"],
    [60, "minute"],
    [24, "hour"],
    [30, "day"],
    [12, "month"],
  ];
  let value = s;
  for (const [size, unit] of steps) {
    if (Math.abs(value) < size) return rtf.format(value, unit);
    value = Math.round(value / size);
  }
  return rtf.format(value, "year");
}

/** Espace libre d'un dossier : « 22,2 To » (unités traduites par le navigateur). */
export function bytes(n: number, locale: string): string {
  const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte", "petabyte"];
  let i = 0;
  let v = n;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000;
    i++;
  }
  return new Intl.NumberFormat(locale, { style: "unit", unit: units[i], unitDisplay: "short", maximumFractionDigits: v < 10 ? 1 : 0 }).format(v);
}
