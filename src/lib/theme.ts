// Couleur de l'interface (et de l'icône de l'application), gardée sur cet appareil pour chaque serveur.
import { invoke } from "@tauri-apps/api/core";

/** Dans l'ordre des pastilles : le jaune de Maku, puis l'arc-en-ciel. */
export const THEMES = ["jaune", "rouge", "corail", "violet", "azur", "lagon", "vert"] as const;
export type Theme = (typeof THEMES)[number];

/** Teinte principale de chaque thème, pour les pastilles du choix (le reste est dans app.css). */
export const THEME_COLORS: Record<Theme, string> = {
  jaune: "#e5a00d",
  rouge: "#e50914",
  vert: "#1db954",
  violet: "#aa5cc3",
  azur: "#3b9eff",
  corail: "#ff6b95",
  lagon: "#22c7c3",
};

/** Couleur choisie avant que chaque serveur ait la sienne : celle des serveurs où rien n'a été choisi depuis. */
const KEY = "plexr.theme";
/** Couleur de chaque serveur, par identité (« unified » : le mode unifié). */
const SERVERS_KEY = "maku.serverThemes";
/** Dernière couleur affichée : celle du démarrage, avant de savoir quel serveur est en cours. */
const LAST_KEY = "maku.lastTheme";
/** Dernier serveur Plex utilisé : sa couleur est celle de l'écran « Choisis un serveur ». */
const PLEX_KEY = "maku.lastPlexServer";

const known = (t: unknown): Theme | null => (THEMES.includes(t as Theme) ? (t as Theme) : null);

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Stockage indisponible : le choix ne vaut que pour cette session.
  }
}

function serverThemes(): Record<string, unknown> {
  try {
    const saved: unknown = JSON.parse(read(SERVERS_KEY) ?? "{}");
    return saved && typeof saved === "object" ? (saved as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Couleur d'un serveur. En mode unifié (`main` : le serveur principal), celle du principal tant qu'aucune n'y est choisie. */
export function themeOf(server: string, main: string | null = null): Theme {
  const own = serverThemes();
  return known(own[server]) ?? (main ? known(own[main]) : null) ?? known(read(KEY)) ?? "jaune";
}

/** Affiche la couleur du serveur en cours. */
export function showServerTheme(server: string, main: string | null = null) {
  if (main?.startsWith("plex:")) write(PLEX_KEY, main);
  applyTheme(themeOf(server, main));
}

/** Compte Plex connecté, serveur pas encore choisi : la couleur du dernier serveur Plex, pas celle du serveur quitté. */
export function showPlexTheme() {
  const last = read(PLEX_KEY) ?? Object.keys(serverThemes()).find((id) => id.startsWith("plex:"));
  applyTheme(themeOf(last ?? ""));
}

/** Couleur du démarrage : la dernière affichée. */
export const lastTheme = (): Theme => known(read(LAST_KEY)) ?? known(read(KEY)) ?? "jaune";

/** Choisit la couleur d'un serveur, et l'affiche. */
export function chooseTheme(server: string, theme: Theme) {
  write(SERVERS_KEY, JSON.stringify({ ...serverThemes(), [server]: theme }));
  applyTheme(theme);
}

/**
 * Applique le thème à l'interface et à l'icône : fenêtre et barre des tâches sur ordinateur,
 * icône du lanceur sur Android (voir MainActivity.kt).
 */
export function applyTheme(theme: Theme) {
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  write(LAST_KEY, theme);
  const android = (window as { PlexrDevice?: { setIconTheme(theme: string): void } }).PlexrDevice;
  if (android) android.setIconTheme(theme);
  else invoke("set_app_icon", { theme }).catch(() => {});
}

// Fond de l'interface, gardé sur cet appareil : la nuit de Maku (par défaut), un gris neutre, un gris bleuté,
// deux bleus nuit, un noir pur (les pixels d'un écran OLED s'éteignent) ou un brun chaud.
export const BACKGROUNDS = ["nuit", "graphite", "ardoise", "minuit", "marine", "noir", "moka"] as const;
export type Background = (typeof BACKGROUNDS)[number];

/** Teinte de chaque fond, pour les pastilles du choix (les nuances dérivées sont dans app.css). */
export const BACKGROUND_COLORS: Record<Background, string> = {
  nuit: "#141518",
  graphite: "#1a1a1a",
  ardoise: "#2f383e",
  minuit: "#111827",
  marine: "#161e2d",
  noir: "#000000",
  moka: "#1c1714",
};

const BACKGROUND_KEY = "plexr.background";

export function savedBackground(): Background {
  try {
    const b = localStorage.getItem(BACKGROUND_KEY) as Background | null;
    return b && BACKGROUNDS.includes(b) ? b : "nuit";
  } catch {
    return "nuit";
  }
}

export function applyBackground(background: Background, save = false) {
  if (background === "nuit") delete document.documentElement.dataset.background;
  else document.documentElement.dataset.background = background;
  if (save) {
    try {
      localStorage.setItem(BACKGROUND_KEY, background);
    } catch {
      // Stockage indisponible : le fond ne vaut que pour cette session.
    }
  }
}
