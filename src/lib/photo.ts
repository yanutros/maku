// Cadrage d'une photo de profil : un carré pris dans l'image choisie, réduit avant l'envoi. Les données cachées de la
// photo (lieu, appareil) ne partent pas avec elle.

/** Côté de l'image envoyée, en pixels : net partout, et léger (Plex refuse les grosses images). */
export const PHOTO_SIZE = 640;
export const MAX_ZOOM = 4;

/** Centre du cadre dans l'image (0 à 1 dans chaque sens) et agrandissement (1 : le plus grand carré possible). */
export interface Framing {
  x: number;
  y: number;
  zoom: number;
}

/** Le carré pris dans une image de cette taille : coin et côté, en pixels de l'image. */
export function square(width: number, height: number, { x, y, zoom }: Framing) {
  const side = Math.min(width, height) / zoom;
  return { left: x * width - side / 2, top: y * height - side / 2, side };
}

/** Garde le cadre dans l'image. */
export function keepInside(width: number, height: number, { x, y, zoom }: Framing): Framing {
  const z = Math.min(MAX_ZOOM, Math.max(1, zoom));
  const half = Math.min(width, height) / z / 2;
  const clamp = (v: number, size: number) => Math.min(1 - half / size, Math.max(half / size, v));
  return { x: clamp(x, width), y: clamp(y, height), zoom: z };
}

/** L'image cadrée, en JPEG et en base64. Les parties transparentes prennent la couleur de fond de Maku. */
export function cropped(image: HTMLImageElement, framing: Framing): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PHOTO_SIZE;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#17191c";
  ctx.fillRect(0, 0, PHOTO_SIZE, PHOTO_SIZE);
  ctx.imageSmoothingQuality = "high";
  const s = square(image.naturalWidth, image.naturalHeight, framing);
  ctx.drawImage(image, s.left, s.top, s.side, s.side, 0, 0, PHOTO_SIZE, PHOTO_SIZE);
  return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
}
