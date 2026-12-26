// Barre de musique, et barre de navigation du téléphone (Réglages → Interface) : pleine (par défaut), ou en verre qui
// courbe ce qui passe derrière elle, claire ou teintée. Le choix est gardé sur l'appareil.
export const NAV_BARS = ["classic", "clear", "tinted"] as const;
export type NavBar = (typeof NAV_BARS)[number];

const KEY = "maku.navBar";

function load(): NavBar {
  try {
    const saved = localStorage.getItem(KEY) as NavBar;
    return NAV_BARS.includes(saved) ? saved : "classic";
  } catch {
    return "classic";
  }
}

export const navBar = $state({ style: load() });

export function setNavBar(style: NavBar) {
  navBar.style = style;
  try {
    localStorage.setItem(KEY, style);
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}
