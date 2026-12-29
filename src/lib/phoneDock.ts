// Téléphone : la barre de navigation et la barre de musique partagent la même place (PhoneDock). Un glissé passe de l'une
// à l'autre ; maintenir d'abord le doigt prend la bulle de verre de la navigation (PhoneGlass).
export const phoneDock = {
  /** Une musique est en cours : il y a deux barres. */
  shared: false,
  /** Le doigt tient la bulle : les barres ne bougent pas. */
  grabbed: false,
};

/** Maintien qui prend la bulle, en ms. */
export const HOLD = 200;

const cadence = (on: boolean) => (window as { PlexrDevice?: { smoothScreen?(on: boolean): void } }).PlexrDevice?.smoothScreen?.(on);
let fast = false;
let resting: ReturnType<typeof setTimeout> | undefined;

/** La cadence la plus haute de l'écran, le temps d'un mouvement (Android). Rendue un peu après : changer de cadence fait
 *  sauter des images, et un autre geste suit souvent le premier. */
export function smoothScreen(on: boolean) {
  clearTimeout(resting);
  if (!on) resting = setTimeout(() => cadence((fast = false)), 800);
  else if (!fast) cadence((fast = true));
}
