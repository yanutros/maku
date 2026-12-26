// Verre qui courbe ce qui passe derrière lui (barres, menu, boutons) : un filtre SVG posé en
// `backdrop-filter`, dont la carte de déplacement dit, pour chaque point, où regarder à travers le verre.

export interface Glass {
  /** Arrondi des coins, en pixels ; sans lui, une pilule. */
  radius?: number;
  /** Largeur du bord bombé, en pixels ; le milieu est plat. */
  rim: number;
  /** Déviation la plus forte, en pixels. */
  bend: number;
  blur: number;
  saturation: number;
  /** Agrandissement du milieu : 0 pour une vitre, plus pour une loupe. */
  zoom?: number;
  /** Clarté gardée, du noir au blanc : les fonds clairs sont assombris pour que le texte blanc se lise. */
  tones?: string;
  /** Largeur du liseré, en pixels : tout au bord, le verre est net et lumineux, quand le milieu reste flou. */
  crisp?: number;
  /** Points de la carte par pixel ; sans lui, selon la largeur (voir fineness). */
  fine?: number;
}

/** Seul Chromium (Android, Windows) sait déformer un arrière-plan ; ailleurs (iPhone), un flou le remplace. */
export const canBend = () => /Chrome\/\d/.test(navigator.userAgent);

/** Épaisseur du verre à `t` du bord (0 : le bord, 1 : le plat). */
const height = (t: number) => (1 - (1 - Math.min(1, t)) ** 4) ** 0.25;

/** Déviation de la lumière du bord (0) au plat (1), entre 0 et 1 : loi de Snell, indice du verre 1,5. */
export function bends(steps = 200): number[] {
  const step = 0.001;
  const raw = Array.from({ length: steps + 1 }, (_, i) => {
    const t = Math.max(0.03, i / steps);
    const slope = Math.atan((height(t + step) - height(t - step)) / (2 * step));
    return Math.tan(slope - Math.asin(Math.sin(slope) / 1.5)) * (height(t) + 0.55);
  });
  const max = Math.max(...raw);
  return raw.map((v) => v / max);
}

/** Carte d'une vitre de `w` × `h` : le rouge déplace à l'horizontale, le vert à la verticale, 128 ne bouge pas. Le bleu
 *  est la force du liseré : pleine au bord, nulle au-delà de `crisp`, plus vive là où le bord fait face à la lumière (en
 *  haut à gauche, d'où elle vient, et en bas à droite, d'où elle ressort). */
export function displacement(w: number, h: number, { rim, zoom = 0, radius, crisp = 0 }: Pick<Glass, "rim" | "zoom" | "radius" | "crisp">) {
  const data = new Uint8ClampedArray(w * h * 4);
  const profile = bends();
  const r = h / 2;
  // Vitre à petits coins : chaque côté se bombe pour lui-même, aussi loin que le veut `rim` ; près d'un coin, le côté
  // suit son arrondi, et les deux bombés s'y fondent. (Mesuré depuis le coin, le bord ne dépasserait pas l'arrondi.)
  const inset = (d: number) => (radius && d < radius ? radius - Math.sqrt(radius ** 2 - (radius - d) ** 2) : 0);
  const side = (p: number, size: number, q: number, across: number) => {
    const near = Math.min(p, size - p);
    const t = Math.max(0, near - inset(Math.min(q, across - q))) / rim;
    return t < 1 ? Math.sign(size / 2 - p) * profile[Math.round(t * (profile.length - 1))] : 0;
  };
  const corner = radius ?? r;
  const shine = (x: number, y: number) => {
    // Vecteur depuis le centre de l'arrondi le plus proche : sa longueur donne la distance au bord, sa direction le bord.
    const [cx, cy] = [Math.max(0, Math.abs(x - w / 2) - w / 2 + corner), Math.max(0, Math.abs(y - h / 2) - h / 2 + corner)];
    const far = Math.hypot(cx, cy);
    const t = (corner - far) / crisp;
    if (!far || t >= 1) return 0;
    const facing = Math.abs(Math.sign(x - w / 2) * cx + Math.sign(y - h / 2) * cy) / far / Math.SQRT2;
    return (1 - Math.max(0, t)) ** 1.5 * (0.45 + 0.55 * facing);
  };
  const byte = (v: number) => 128 + 127 * Math.max(-1, Math.min(1, v));
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const [x, y] = [i + 0.5, j + 0.5];
      // Pilule : le point le plus proche sur son axe ; le bord bombé en suit l'arrondi.
      const vx = x - Math.min(w - r, Math.max(r, x));
      const vy = y - r;
      const length = Math.hypot(vx, vy) || 1;
      const edge = r - length;
      const bend = edge >= 0 && edge < rim ? profile[Math.round((edge / rim) * (profile.length - 1))] : 0;
      let [bx, by] = [(-vx / length) * bend, (-vy / length) * bend];
      if (radius) {
        [bx, by] = [side(x, w, y, h), side(y, h, x, w)];
        const over = Math.max(1, Math.hypot(bx, by));
        [bx, by] = [bx / over, by / over];
      }
      const k = (j * w + i) * 4;
      data[k] = byte(bx - ((x - w / 2) / r) * zoom);
      data[k + 1] = byte(by - (vy / r) * zoom);
      data[k + 2] = crisp ? 255 * shine(x, y) : 0;
      data[k + 3] = 255;
    }
  }
  return data;
}

/** Finesse de la carte : trois points par pixel, pour que le bord ne crénelle pas sur un écran de téléphone. Pour une
 *  grande vitre d'ordinateur, un point pour deux pixels : la carte entière repart à la puce graphique à chaque image, et
 *  à deux points par pixel le défilement tombait sous dix images par seconde. */
const fineness = (w: number) => (w > 600 ? 0.5 : 3);

/** Image de la carte, prête à servir : un filtre posé avant que la sienne soit lue resterait sans effet. */
export async function mapUrl(w: number, h: number, glass: Glass): Promise<string> {
  const fine = glass.fine ?? fineness(w);
  [w, h] = [Math.round(w * fine), Math.round(h * fine)];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const pixels = ctx.createImageData(w, h);
  pixels.data.set(displacement(w, h, { ...glass, rim: glass.rim * fine, radius: glass.radius && glass.radius * fine, crisp: glass.crisp && glass.crisp * fine }));
  ctx.putImageData(pixels, 0, 0);
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  return image.src;
}

/** Matrice qui ravive les couleurs de moitié, les éclaircit, et garde l'opacité. */
const VIVID = "1.35 -0.32 -0.03 0 0.05 -0.1 1.13 -0.03 0 0.05 -0.1 -0.32 1.42 0 0.05 0 0 0 1 0";

/** Contenu du filtre SVG. Le rouge est dévié un peu plus que les autres couleurs : le bord s'irise comme un vrai verre.
 *  Deux passes, pas trois : chacune se paie à chaque image, sur toute la vitre. */
export function glassFilter(map: string, w: number, h: number, glass: Glass): string {
  const pass = (from: string, name: string, scale: number, keep: string) =>
    `<feDisplacementMap in="${from}" in2="map" scale="${scale}" xChannelSelector="R" yChannelSelector="G"/><feColorMatrix type="matrix" values="${keep} 0 0 0 1 0" result="${name}"/>`;
  const bent = (from: string) => pass(from, "red", glass.bend * 1.06, "1 0 0 0 0 0 0 0 0 0 0 0 0 0 0") +
    pass(from, "rest", glass.bend, "0 0 0 0 0 0 1 0 0 0 0 0 1 0 0") + '<feBlend in="red" in2="rest" mode="screen" result="bent"/>';
  const image = `<feImage href="${map}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>`;
  const blur = (from: string) => `<feGaussianBlur in="${from}" stdDeviation="${glass.blur}" result="soft"/>`;
  const saturate = `<feColorMatrix type="saturate" values="${glass.saturation}" result="middle"/>`;
  const tones = glass.tones ? `<feComponentTransfer result="middle">${["R", "G", "B"].map((c) => `<feFunc${c} type="table" tableValues="${glass.tones}"/>`).join("")}</feComponentTransfer>` : "";
  if (!glass.crisp) return blur("SourceGraphic") + image + bent("soft") + saturate + tones;
  // La page est courbée nette, puis floutée pour le milieu ; le liseré la reprend d'avant le flou, plus claire et plus
  // vive, là où le bleu de la carte le dit.
  return image + bent("SourceGraphic") + blur("bent") + saturate + tones +
    '<feColorMatrix in="map" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 0 0" result="where"/>' +
    `<feColorMatrix in="bent" type="matrix" values="${VIVID}"/><feComposite in2="where" operator="in"/><feComposite in2="middle" operator="over"/>`;
}
