/**
 * Réglage du système « réduire les animations ». La feuille de style écourte les animations et les transitions
 * CSS (`app.css`) ; ce que le code anime lui-même (défilements, transitions de Svelte, rotation du bandeau) passe
 * par ici.
 */
export function reducedMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Défilement animé, ou direct si les animations sont réduites. */
export function smooth(): ScrollBehavior {
  return reducedMotion() ? "auto" : "smooth";
}

/** Durée d'une transition, nulle si les animations sont réduites. */
export function span(ms: number): number {
  return reducedMotion() ? 0 : ms;
}
