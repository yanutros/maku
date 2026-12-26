// Verre qui courbe ce qui passe derrière lui (barre de navigation du téléphone) : un filtre SVG posé en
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

/** Carte d'une vitre de `w` × `h` : le rouge déplace à l'horizontale, le vert à la verticale, 128 ne bouge pas. */
export function displacement(w: number, h: number, { rim, zoom = 0, radius }: Pick<Glass, "rim" | "zoom" | "radius">) {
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
      data[k + 2] = 128;
      data[k + 3] = 255;
    }
  }
  return data;
}

/** Finesse de la carte : trois points par pixel, pour que le bord ne crénelle pas sur un écran de téléphone ; deux pour
 *  une barre d'ordinateur, vingt fois plus grande à calculer. */
const fineness = (w: number) => (w > 600 ? 2 : 3);

/** Image de la carte, prête à servir : un filtre posé avant que la sienne soit lue resterait sans effet. */
export async function mapUrl(w: number, h: number, glass: Glass): Promise<string> {
  const fine = fineness(w);
  [w, h] = [w * fine, h * fine];
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const pixels = ctx.createImageData(w, h);
  pixels.data.set(displacement(w, h, { ...glass, rim: glass.rim * fine, radius: glass.radius && glass.radius * fine }));
  ctx.putImageData(pixels, 0, 0);
  const image = new Image();
  image.src = canvas.toDataURL();
  await image.decode();
  return image.src;
}

/** Contenu du filtre SVG. Le rouge est dévié un peu plus que le bleu : le bord s'irise comme un vrai verre. */
export function glassFilter(map: string, w: number, h: number, glass: Glass): string {
  const only = (channel: number) => [0, 1, 2].map((row) => [0, 1, 2, 3, 4].map((c) => +(row === channel && c === channel)).join(" ")).join(" ") + " 0 0 0 1 0";
  const shifted = (["r", "g", "b"] as const).map((name, i) =>
    `<feDisplacementMap in="soft" in2="map" scale="${glass.bend * (1.06 - i * 0.06)}" xChannelSelector="R" yChannelSelector="G" result="d${name}"/>` +
    `<feColorMatrix in="d${name}" type="matrix" values="${only(i)}" result="${name}"/>`).join("");
  const tones = glass.tones ? `<feComponentTransfer>${["R", "G", "B"].map((c) => `<feFunc${c} type="table" tableValues="${glass.tones}"/>`).join("")}</feComponentTransfer>` : "";
  return `<feGaussianBlur in="SourceGraphic" stdDeviation="${glass.blur}" result="soft"/>` +
    `<feImage href="${map}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="map"/>` +
    `${shifted}<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/>` +
    `<feColorMatrix type="saturate" values="${glass.saturation}"/>${tones}`;
}
