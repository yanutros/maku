// Périodes du tableau de bord et de l'historique des lectures, comme dans Plex.
import { t } from "./i18n";

const DAY = 86400;
/** `timespan` : l'intervalle d'une barre de graphique (3 jour, 2 semaine, 1 mois). `span` nul : depuis le début. */
export const PERIODS = {
  week: { span: 7 * DAY, timespan: 3, label: t("dashboard.last7d") },
  month: { span: 30 * DAY, timespan: 2, label: t("dashboard.last30d") },
  quarter: { span: 90 * DAY, timespan: 2, label: t("dashboard.last90d") },
  year: { span: 365 * DAY, timespan: 1, label: t("dashboard.last12m") },
  all: { span: 0, timespan: 1, label: t("dashboard.allTime") },
} as const;
export type Period = keyof typeof PERIODS;

export const periodOptions = Object.entries(PERIODS).map(([value, p]) => ({ value, label: p.label }));

/** Début d'une période, en secondes ; 0 depuis le début. */
export const since = (p: Period) => (PERIODS[p].span ? Math.floor(Date.now() / 1000) - PERIODS[p].span : 0);
