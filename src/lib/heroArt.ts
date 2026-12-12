import { device } from "./device";

/**
 * Points de l'écran par point de la page. Sur téléviseur, la page est dessinée sur 1280 points de large puis mise à
 * l'échelle de l'écran (voir device.ts), ce que `devicePixelRatio` ne compte pas : sur un téléviseur 1080p il vaut 2,
 * pour 1,5 point d'écran par point de page.
 */
export function screenDensity(tv = device.tv): number {
  return window.devicePixelRatio * (tv ? window.screen.width / window.innerWidth : 1);
}

/**
 * Fond du bandeau d'une fiche : la version 1920 × 1080 quand l'écran n'en montre pas plus, sinon la plus grande.
 *
 * Mesuré sur un téléviseur : en 1920 × 1080 et demandé en priorité, le fond arrive presque deux fois plus vite après
 * la fiche qu'en 2560 × 1440, pour la même image à l'écran (le téléviseur affiche 1920 points de large).
 */
export function heroBackdrop(
  item: { backdropHd: string | null; backdrop1080: string | null },
  width = window.innerWidth,
  height = window.innerHeight,
  ratio = screenDensity(),
): string | null {
  // L'image occupe toute la largeur ; dans une fenêtre haute, elle est rognée sur les côtés pour couvrir au moins
  // 62 % de la hauteur (voir `.backdrop img` dans ItemDetail), et c'est alors cette hauteur qui fixe sa taille.
  const shown = Math.max(width, ((height * 0.62) * 16) / 9) * ratio;
  return (shown <= 1920 ? item.backdrop1080 : null) ?? item.backdropHd;
}
