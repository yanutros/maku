// Style « Liquid Glass » à l'ordinateur et sur tablette : le menu, la recherche, les onglets et les boutons courbent la
// page derrière eux comme la barre de musique (GlassPane), avec les mêmes réglages. Chaque vitre reçoit son filtre dans
// `--glass-bend`, que glass.css pose en arrière-plan ; tant qu'il manque (chargement, redimensionnement, autre moteur que
// Chromium), un flou le remplace. Deux vitres de même taille partagent le même filtre.
import { device } from "./device";
import { canBend, glassFilter, mapUrl, type Glass } from "./liquidGlass";
import { look } from "./look.svelte";

/** Vitres de la barre du haut et menu ; sur tablette, seulement elles : son processeur graphique est plus modeste. */
const BARS = "aside.desk, main > header .btn, header .search, header .slot > .tabs, #topbar-tools :is(.pick, .stepper, .find), #topbar-slot :is(.seg, .modes), .books :is(.back, .search, .modes)";
const REST = ".btn, .actions > :is(.ghost, .resume), .now-playing .close, button.nav, .find, .toolbar .modes, .panels > .panel, .menu[role=menu]";

/** Au-delà de la hauteur de la barre de musique, le bord bombé ne grandit plus. */
const THICKEST = 98;

/** Réglages du verre d'une vitre, tirés de ceux de la barre de musique. */
export function glassOf(w: number, h: number, corner: number, kind: "plain" | "color" | "sheet"): Glass {
  const pill = w >= h && corner >= h / 2 - 1;
  const thick = Math.min(w, h, THICKEST);
  const radius = pill ? undefined : Math.max(1, Math.min(corner, w / 2, h / 2));
  return {
    radius,
    rim: Math.max(4, Math.round(thick * (pill ? 1 / 3 : 0.42))),
    bend: Math.round(thick * 1.2),
    crisp: Math.min(14, Math.round(thick * 0.2)),
    // Un menu ou un panneau porte beaucoup de texte : la page y est plus floue.
    blur: kind === "sheet" ? 9 : 2,
    saturation: 1.5,
    // Plus la vitre est grande, plus sa carte est légère (voir fineness).
    fine: Math.min(1.5, Math.max(0.25, Math.sqrt(48000 / (w * h)))),
    // Un rien plus sombre que la barre de musique, pour les textes fins ; plus encore sous un bouton coloré, dont le
    // texte blanc doit se lire sur toutes les couleurs.
    tones: kind === "color" ? "0 0.26 0.36" : "0 0.4 0.53",
  };
}

const kindOf = (el: Element) => (el.matches(".primary, .danger, .resume") ? "color" : el.matches(".panel, .menu") ? "sheet" : "plain");

let defs: SVGSVGElement | null = null;
const filters = new Map<string, Promise<string>>();

/** Le filtre d'une taille et d'une matière, fabriqué une fois. */
function filterFor(w: number, h: number, glass: Glass): Promise<string> {
  const id = `glass-${[w, h, Math.round(glass.radius ?? 0), glass.blur, glass.tones?.replace(/\W+/g, "")].join("-")}`;
  let ready = filters.get(id);
  if (!ready) {
    ready = mapUrl(w, h, glass).then((map) => {
      const filter = document.createElementNS("http://www.w3.org/2000/svg", "filter");
      for (const [k, v] of Object.entries({ id, filterUnits: "userSpaceOnUse", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB", x: 0, y: 0, width: w, height: h })) filter.setAttribute(k, String(v));
      // Contenu calculé par glassFilter, sans rien du serveur.
      filter.innerHTML = glassFilter(map, w, h, glass);
      defs!.append(filter);
      return `url("#${id}")`;
    });
    filters.set(id, ready);
  }
  return ready;
}

/** Donne leur verre aux vitres de la page, maintenant et à mesure qu'elles apparaissent. À appeler dans un effet : rend
 *  de quoi tout arrêter. */
export function bendGlass(): (() => void) | undefined {
  if (look.style === "classic" || device.phone || device.tv || !canBend()) return;
  const selector = device.tablet ? BARS : `${BARS}, ${REST}`;
  defs = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  defs.dataset.glass = "";
  defs.setAttribute("width", "0");
  defs.setAttribute("height", "0");
  defs.setAttribute("aria-hidden", "true");
  defs.style.position = "absolute";
  document.body.append(defs);

  const panes = new Set<HTMLElement>();
  const waits = new Map<Element, ReturnType<typeof setTimeout>>();
  let stopped = false;

  const dress = (el: HTMLElement) => {
    waits.delete(el);
    const [w, h] = [el.offsetWidth, el.offsetHeight];
    if (!w || !h) return;
    const corner = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    void filterFor(w, h, glassOf(w, h, corner, kindOf(el))).then((url) => {
      // Redimensionnée entre-temps : la mesure suivante s'en charge.
      if (!stopped && el.offsetWidth === w && el.offsetHeight === h) el.style.setProperty("--glass-bend", url);
    }, () => {});
  };

  const sizes = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      const el = target as HTMLElement;
      const known = el.style.getPropertyValue("--glass-bend");
      if (known.includes(`glass-${el.offsetWidth}-${el.offsetHeight}-`)) continue;
      el.style.removeProperty("--glass-bend");
      clearTimeout(waits.get(el));
      waits.set(el, setTimeout(() => dress(el), known ? 150 : 0));
    }
  });

  const find = () => {
    frame = 0;
    for (const el of panes) if (!el.isConnected) { panes.delete(el); sizes.unobserve(el); }
    for (const el of document.querySelectorAll<HTMLElement>(selector)) if (!panes.has(el)) { panes.add(el); sizes.observe(el, { box: "border-box" }); }
  };
  let frame = 0;
  const changes = new MutationObserver(() => (frame ||= requestAnimationFrame(find)));
  changes.observe(document.body, { childList: true, subtree: true });
  find();

  return () => {
    stopped = true;
    changes.disconnect();
    sizes.disconnect();
    cancelAnimationFrame(frame);
    for (const wait of waits.values()) clearTimeout(wait);
    for (const el of panes) el.style.removeProperty("--glass-bend");
    defs?.remove();
    filters.clear();
  };
}
