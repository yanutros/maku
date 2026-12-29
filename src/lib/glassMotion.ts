// Mouvement de la bulle de verre (PhoneGlass) : un ressort, qui la fait glisser, dépasser un peu et se poser. Son trajet
// est calculé d'avance, pour être confié à la puce graphique : elle le joue même pendant que la page ouverte se dessine.

export interface Motion {
  x: number;
  vx: number;
  /** Soulèvement, de 0 (posée) à 1. */
  lift: number;
}

/** Temps entre deux points du trajet : une image d'un écran à 120 Hz. */
export const TICK = 1 / 120;

/** Ressort (raideur, frein) : vif sous le doigt, plus doux pour aller d'un onglet à l'autre. */
const HELD = [420, 30];
const FREE = [200, 23];
/** Celui des barres du bas (PhoneDock) : plus sec, leurs boutons doivent servir aussitôt. */
export const BRISK = [420, 38];

/** L'instant d'après, vers `goal` ; `held` : sous le doigt, elle reste soulevée. */
export function advance({ x, vx, lift }: Motion, goal: number, held: boolean, dt: number, spring = held ? HELD : FREE): Motion {
  // Le pas est découpé : après une image en retard, la bulle est où elle aurait été.
  const n = Math.max(1, Math.ceil(dt / 0.0045));
  const d = dt / n;
  const [stiffness, damping] = spring;
  for (let i = 0; i < n; i++) {
    vx += ((goal - x) * stiffness - vx * damping) * d;
    x += vx * d;
    lift += ((held || Math.abs(goal - x) > 8 ? 1 : 0) - lift) * d * 14;
  }
  return { x, vx, lift };
}

/** Le trajet entier jusqu'au repos, un point par TICK ; `lands` : celui où la bulle peut rentrer. */
export function flight(from: Motion, goal: number, spring = FREE): { path: Motion[]; lands: number } {
  const path = [from];
  let lands = 0;
  for (let s = from; path.length < 360 && !(Math.abs(goal - s.x) < 0.3 && Math.abs(s.vx) < 4 && s.lift < 0.03); ) {
    path.push((s = advance(s, goal, false, TICK, spring)));
    if (Math.abs(goal - s.x) > 4 || Math.abs(s.vx) > 100) lands = path.length;
  }
  path.push({ x: goal, vx: 0, lift: 0 });
  return { path, lands: Math.min(lands, path.length - 1) };
}
