// Style de l'interface (Réglages → Interface), gardé sur l'appareil : classique (par défaut), ou des vitres partout
// (« Liquid Glass »). `data-look` sur la page porte la matière commune (glass.css) ; un verre qui courbe la page s'y
// ajoute : barres de musique et du téléphone (GlassPane), autres vitres (glassBend.ts).
export const LOOKS = ["classic", "glass"] as const;
export type Look = (typeof LOOKS)[number];

const KEY = "maku.look";

function load(): Look {
  try {
    return localStorage.getItem(KEY) === "glass" ? "glass" : "classic";
  } catch {
    return "classic";
  }
}

export const look = $state({ style: load() });

/** Pose le style sur la page : au démarrage, puis à chaque choix. */
export function applyLook() {
  if (look.style === "classic") delete document.documentElement.dataset.look;
  else document.documentElement.dataset.look = look.style;
}

export function setLook(style: Look) {
  look.style = style;
  applyLook();
  try {
    localStorage.setItem(KEY, style);
  } catch {
    // Stockage indisponible : le choix vaut jusqu'à la fermeture.
  }
}
