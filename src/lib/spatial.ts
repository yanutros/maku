// Navigation à la télécommande (Android TV) : les flèches déplacent le focus vers l'élément
// le plus proche dans la direction choisie, et « OK » l'active comme un clic.
// Chaque zone (`data-nav-zone` : menu, contenu) retient son dernier élément sélectionné, et
// les éléments `data-nav-low` (recherche, onglets) ne sont choisis qu'en dernier recours.
// Une page en rangées (`data-nav-rows`, comme les fiches) se parcourt comme dans Plex et Wholphin :
// haut / bas passent d'une rangée (`data-nav-row`) à l'autre, gauche / droite restent dans la rangée.
// Il y a toujours un élément sélectionné : à l'arrivée, après une lecture, quand il disparaît.

import { tick } from "svelte";

const FOCUSABLE = 'button:not(:disabled), a[href], input:not([type="hidden"]), select, textarea, [tabindex]:not([tabindex="-1"])';

type Dir = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

/** `faded` : un bouton que sa carte ne montre qu'une fois sélectionnée compte aussi (« Demander »). */
function visible(el: HTMLElement, faded = false): boolean {
  const r = el.getBoundingClientRect();
  if (r.width < 4 || r.height < 4) return false;
  const style = getComputedStyle(el);
  return style.visibility !== "hidden" && (faded || style.opacity !== "0") && !el.closest("[inert], [aria-hidden='true']");
}

function onScreen(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
}

const last = new WeakMap<Element, HTMLElement>();

function zone(el: Element | null): Element | null {
  return el?.closest("[data-nav-zone]") ?? null;
}

/** Zone où chercher : la fenêtre modale ouverte s'il y en a une, sinon toute la page. */
function scope(): ParentNode {
  const layers = document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"]');
  return layers.length ? layers[layers.length - 1] : document;
}

/**
 * Zone en lignes : gauche / droite restent sur la ligne. Au plus proche, la flèche sautait à une commande d'une autre
 * ligne, parfois plus haut. Rien sur la ligne : une carte posée à côté, s'il y en a une.
 */
function besideInLines(current: HTMLElement, dir: Dir, candidates: HTMLElement[]): HTMLElement | null {
  const from = current.getBoundingClientRect();
  const beside = (el: Element) => {
    const r = el.getBoundingClientRect();
    return Math.min(r.bottom, from.bottom) - Math.max(r.top, from.top) >= Math.min(r.height, from.height) / 2;
  };
  const card = current.closest(".card");
  const near = (el: Element) => {
    const other = el.closest(".card");
    return !!card && !!other && other !== card && beside(other);
  };
  return best(from, dir, candidates.filter(beside)) ?? best(from, dir, candidates.filter(near));
}

/**
 * Zone en lignes (`data-nav-lines`, Réglages, album, artiste) : haut / bas passent à la ligne suivante, quelle que soit la
 * place de l'élément dans la ligne (sinon, d'une commande à droite, la flèche bas sautait les lignes dont
 * les boutons sont à gauche, et inversement). Dans la ligne, le plus proche horizontalement.
 */
function nextLine(from: DOMRect, dir: Dir, candidates: HTMLElement[]): HTMLElement | null {
  const cx = from.left + from.width / 2;
  let winner: HTMLElement | null = null;
  let score = Infinity;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const gap = dir === "ArrowDown" ? r.top - from.bottom : from.top - r.bottom;
    if (gap < -8) continue;
    // Lignes à 16 px près : la plus proche d'abord, puis l'élément le plus aligné.
    const s = Math.round(Math.max(0, gap) / 16) * 1e5 + Math.abs(r.left + r.width / 2 - cx);
    if (s < score) {
      score = s;
      winner = el;
    }
  }
  return winner;
}

function best(from: DOMRect, dir: Dir, candidates: HTMLElement[]): HTMLElement | null {
  const cx = from.left + from.width / 2;
  const cy = from.top + from.height / 2;
  let winner: HTMLElement | null = null;
  let score = Infinity;
  for (const el of candidates) {
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    // L'élément doit se trouver franchement dans la direction demandée.
    const ok =
      (dir === "ArrowRight" && r.left >= from.right - 8) ||
      (dir === "ArrowLeft" && r.right <= from.left + 8) ||
      (dir === "ArrowDown" && r.top >= from.bottom - 8) ||
      (dir === "ArrowUp" && r.bottom <= from.top + 8);
    if (!ok) continue;
    const horizontal = dir === "ArrowLeft" || dir === "ArrowRight";
    const main = horizontal ? Math.abs(x - cx) : Math.abs(y - cy);
    const side = horizontal ? Math.abs(y - cy) : Math.abs(x - cx);
    // On privilégie l'alignement : un léger écart latéral coûte cher.
    const s = main + side * 2.5 + (el.closest("[data-nav-low]") ? 1e6 : 0);
    if (s < score) {
      score = s;
      winner = el;
    }
  }
  return winner;
}

const rowLast = new WeakMap<Element, HTMLElement>();

/** Ancêtre qui défile dans ce sens (sinon la page). */
function scroller(el: HTMLElement, axis: "x" | "y"): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const style = getComputedStyle(p);
    const overflow = axis === "y" ? style.overflowY : style.overflowX;
    const room = axis === "y" ? p.scrollHeight - p.clientHeight : p.scrollWidth - p.clientWidth;
    if ((overflow === "auto" || overflow === "scroll") && room > 1) return p;
  }
  return document.scrollingElement as HTMLElement | null;
}

/**
 * Défilement animé qui poursuit sa cible au lieu de repartir de zéro. Le défilement « smooth » du navigateur
 * relance une animation complète (départ lent compris) à chaque appel : flèche maintenue ou appuis rapides,
 * la page s'arrêtait et repartait sans cesse (saccades sur téléviseur). Ici, comme les listes de Leanback
 * (Plex, Moonfin) ou de Compose pour TV (Wholphin), chaque appui ne fait que déplacer la cible ; la page y
 * glisse en continu, d'autant plus vite qu'elle en est loin, sans à-coup.
 */
type Glide = { x: number; y: number; tx: number; ty: number; raf: number; last: number };
const glides = new WeakMap<HTMLElement, Glide>();

/** Fait glisser `el` jusqu'à la position voulue (`left` / `top` absolus ; absent : inchangé). */
export function glideTo(el: HTMLElement, to: { left?: number; top?: number }) {
  let g = glides.get(el);
  if (!g || !g.raf) {
    g = { x: el.scrollLeft, y: el.scrollTop, tx: el.scrollLeft, ty: el.scrollTop, raf: 0, last: 0 };
    if (!glides.has(el)) {
      // La molette ou le doigt reprennent la main : l'animation s'arrête là.
      const stop = () => {
        const cur = glides.get(el);
        if (cur?.raf) cancelAnimationFrame(cur.raf);
        if (cur) cur.raf = 0;
      };
      el.addEventListener("wheel", stop, { passive: true });
      el.addEventListener("touchstart", stop, { passive: true });
    }
    glides.set(el, g);
  }
  const maxX = el.scrollWidth - el.clientWidth;
  const maxY = el.scrollHeight - el.clientHeight;
  if (to.left !== undefined) g.tx = Math.max(0, Math.min(maxX, to.left));
  if (to.top !== undefined) g.ty = Math.max(0, Math.min(maxY, to.top));
  if (g.raf) return;
  const state = g;
  state.last = performance.now();
  const step = (now: number) => {
    // Rapprochement exponentiel (≈ 90 % du chemin en 230 ms), indépendant de la cadence d'affichage.
    const k = 1 - Math.exp(-(now - state.last) / 100);
    state.last = now;
    state.x += (state.tx - state.x) * k;
    state.y += (state.ty - state.y) * k;
    const done = Math.abs(state.tx - state.x) < 0.5 && Math.abs(state.ty - state.y) < 0.5;
    if (done) [state.x, state.y] = [state.tx, state.ty];
    el.scrollLeft = state.x;
    el.scrollTop = state.y;
    state.raf = done ? 0 : requestAnimationFrame(step);
  };
  state.raf = requestAnimationFrame(step);
}

/** Où `el` aura fini de glisser (sa position actuelle s'il est arrêté). */
export function glideEnd(el: HTMLElement): number {
  const g = glides.get(el);
  return g?.raf ? g.ty : el.scrollTop;
}

/** Arrête net un glissement en cours. */
function stopGlide(el: HTMLElement) {
  const g = glides.get(el);
  if (g?.raf) cancelAnimationFrame(g.raf);
  if (g) g.raf = 0;
}

/**
 * Remet `el` à la place où on l'avait quitté (`at`, mesurée depuis le coin de la page), aussitôt et sans glisser. Vrai
 * s'il y était déjà : les lignes hors de l'écran ont une hauteur estimée, corrigée une fois dessinées.
 */
export function putBack(page: HTMLElement, el: HTMLElement, at: { top: number; left: number }): boolean {
  stopGlide(page);
  const box = page.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const before = page.scrollTop;
  if (Math.abs(r.top - box.top - at.top) > 1) page.scrollTop += r.top - box.top - at.top;
  const row = scroller(el, "x");
  const from = row?.scrollLeft ?? 0;
  if (row && row !== document.scrollingElement && row !== page) {
    stopGlide(row);
    if (Math.abs(r.left - box.left - at.left) > 1) row.scrollLeft += r.left - box.left - at.left;
  }
  return Math.abs(page.scrollTop - before) <= 1 && Math.abs((row?.scrollLeft ?? 0) - from) <= 1;
}

/** Décalage mesuré à la position actuelle (l'élément visé se mesure à l'écran, animation en cours comprise). */
function glideBy(el: HTMLElement, by: { left?: number; top?: number }) {
  glideTo(el, {
    left: by.left === undefined ? undefined : el.scrollLeft + by.left,
    top: by.top === undefined ? undefined : el.scrollTop + by.top,
  });
}

/** Cadre de sélection (contour et son décalage) et marge laissée autour, comme dans Plex et Wholphin. */
const RING = 8;

/**
 * Fait défiler pour que l'élément sélectionné soit vu en entier, cadre compris, avec une marge par rapport
 * aux bords — `scrollIntoView` le collait au bord, et le cadre (voire le bas de l'élément) sortait de
 * l'écran. La zone visible est celle de l'écran réel (`visualViewport`), qui peut être plus petite que la
 * page sur un téléviseur. `center` : l'élément vient au milieu (rangées d'une fiche, grilles).
 */
export function reveal(el: HTMLElement, opts: { center?: boolean; inline?: "center" | "nearest"; y?: boolean } = {}) {
  const vv = window.visualViewport;
  const screen = {
    top: vv?.offsetTop ?? 0,
    bottom: vv ? vv.offsetTop + vv.height : window.innerHeight,
    left: vv?.offsetLeft ?? 0,
    right: vv ? vv.offsetLeft + vv.width : window.innerWidth,
  };
  const r = el.getBoundingClientRect();
  const delta = (start: number, end: number, from: number, to: number, center: boolean, margin: number) => {
    const lo = from + margin;
    const hi = to - margin;
    if (center) return (start + end) / 2 - (from + to) / 2;
    if (end - start > hi - lo) return start - lo;
    if (start < lo) return start - lo;
    if (end > hi) return end - hi;
    return 0;
  };
  const sy = scroller(el, "y");
  if (sy && opts.y !== false) {
    const box = sy === document.scrollingElement ? screen : sy.getBoundingClientRect();
    const top = Math.max(box.top, screen.top);
    // Le petit lecteur de la musique est posé sur le bas de la page : l'élément s'arrête au-dessus de lui.
    const mini = el.closest(".tv-mini") ? undefined : document.querySelector(".tv-mini")?.getBoundingClientRect();
    const bottom = Math.min(box.bottom, screen.bottom, mini && r.right > mini.left && r.left < mini.right ? mini.top : Infinity);
    const dy = delta(r.top - RING, r.bottom + RING, top, bottom, !!opts.center, Math.min(64, (bottom - top) * 0.1));
    if (Math.abs(dy) > 1) glideBy(sy, { top: dy });
  }
  const sx = scroller(el, "x");
  if (sx && sx !== document.scrollingElement) {
    const box = sx.getBoundingClientRect();
    const left = Math.max(box.left, screen.left);
    const right = Math.min(box.right, screen.right);
    const dx = delta(r.left - RING, r.right + RING, left, right, opts.inline === "center", Math.min(48, (right - left) * 0.05));
    if (Math.abs(dx) > 1) glideBy(sx, { left: dx });
  }
}

/** Visible horizontalement (une rangée qui défile peut avoir son début hors de l'écran). */
function onScreenX(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  return r.left >= 0 && r.right <= window.innerWidth;
}

function focusables(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.tabIndex >= 0 && visible(el));
}

function show(el: HTMLElement, first: boolean) {
  el.focus({ preventScroll: true });
  // Première rangée : on remonte tout en haut, pour revoir le bandeau du titre.
  if (first) {
    const page = el.closest<HTMLElement>("[data-nav-rows]")?.closest<HTMLElement>(".content");
    if (page) glideTo(page, { top: 0 });
  }
  else reveal(el, { center: true });
}

/**
 * Rangées : gauche / droite restent dans la leur, sur toute page (recherche comprise) ; haut / bas d'une rangée à
 * l'autre, dans une page en rangées. `false` : la flèche n'est pas pour elles.
 */
function moveInRows(current: HTMLElement, dir: Dir): boolean {
  const page = current.closest("[data-nav-rows]");
  const row = current.closest("[data-nav-row]");
  if (!row) return false;
  const inRow = focusables(row);
  if (dir === "ArrowLeft" || dir === "ArrowRight") {
    // Dans la rangée ; au bord gauche, la flèche repart vers le menu (navigation ordinaire).
    const target = best(current.getBoundingClientRect(), dir, inRow.filter((el) => el !== current));
    if (target) {
      target.focus({ preventScroll: true });
      // De côté dans une rangée déjà à l'écran, la page ne bouge pas en hauteur : sinon le premier pas
      // la recadrait d'un coup (rangée des épisodes d'une saison, posée bas sur l'image).
      const r = target.getBoundingClientRect();
      reveal(target, { inline: "center", y: r.top < 0 || r.bottom > window.innerHeight });
      return true;
    }
    return dir === "ArrowRight";
  }
  if (!page) return false;
  // Une grille (`data-nav-row="grid"`, saisons) se parcourt d'abord ligne par ligne.
  if (row.getAttribute("data-nav-row") === "grid") {
    const target = best(current.getBoundingClientRect(), dir, inRow.filter((el) => el !== current));
    if (target) {
      show(target, false);
      return true;
    }
  }
  const rows = [...page.querySelectorAll("[data-nav-row]")].filter((r) => focusables(r).length);
  const i = rows.indexOf(row);
  const next = rows[i + (dir === "ArrowDown" ? 1 : -1)];
  // Tout en haut ou tout en bas : on reste où l'on est (jamais vers le menu ni la recherche), sauf, en bas,
  // vers le petit lecteur de la musique en cours.
  if (!next) {
    if (dir === "ArrowDown") focusMiniPlayer();
    return true;
  }
  rowLast.set(row, current);
  const candidates = focusables(next);
  // L'élément quitté dans cette rangée, sinon celui qu'elle désigne (`data-nav-current` : l'épisode choisi
  // d'une saison), sinon son premier élément visible (comme Plex).
  const remembered = rowLast.get(next);
  const target =
    (remembered && candidates.includes(remembered) && remembered) ||
    candidates.find((el) => el.hasAttribute("data-nav-current")) ||
    candidates.find(onScreenX) ||
    candidates[0];
  show(target, rows.indexOf(next) === 0);
  return true;
}

/** Bas tout en bas d'une page : le petit lecteur de la musique en cours (TvMiniPlayer), sur lecture / pause. */
export function focusMiniPlayer(): boolean {
  const el = document.querySelector<HTMLElement>(".tv-mini [data-mini-default]");
  if (!el || !visible(el)) return false;
  el.focus({ preventScroll: true });
  return true;
}

/** Haut depuis la première rangée : l'onglet actif de la page (Recommandé, Bibliothèque…), s'il y en a. */
export function focusTabs(): boolean {
  const tab =
    document.querySelector<HTMLElement>('main [role="tablist"] [aria-selected="true"]') ??
    document.querySelector<HTMLElement>('main [role="tablist"] [role="tab"]');
  if (!tab || !visible(tab)) return false;
  tab.focus({ preventScroll: true });
  reveal(tab);
  return true;
}

/**
 * Changement d'onglet fait depuis la barre d'onglets : la barre d'onglets peut être redessinée ailleurs (sur
 * « Recommandé », elle fait partie des rangées TV), et le bouton sélectionné disparaît avec l'ancienne. On
 * rend alors la sélection au nouvel onglet actif, au lieu de la laisser partir sur la première jaquette.
 */
export function keepTabFocus() {
  if (document.activeElement?.getAttribute("role") !== "tab") return;
  tick().then(() => {
    const tab = document.querySelector<HTMLElement>('main [role="tablist"] [aria-selected="true"]');
    if (tab && tab !== document.activeElement) tab.focus({ preventScroll: true });
  });
}

/** Barre (filtre et tri) que bas saute depuis les onglets : on l'atteint en remontant de la grille. */
const SKIPPED = "[data-grid-skip]";

/** Case de la grille à sélectionner : celle qu'on avait quittée, sinon la première (la liste a pu raccourcir). */
function gridCell(): HTMLElement | null {
  const cell = document.querySelector<HTMLElement>("main .tv-grid [data-nav-default]") ?? document.querySelector<HTMLElement>("main .tv-grid [data-index='0']");
  return cell && visible(cell) ? cell : null;
}

/**
 * Bas depuis un onglet qui s'ouvre au passage (`data-tabs-auto`), avant la fin de son court délai : il s'ouvre tout de
 * suite, puis la sélection entre dans sa page dès qu'elle a quelque chose à sélectionner. Sans cela, elle entrait dans
 * la page de l'onglet précédent, remplacée juste après. Une autre touche arrête l'attente.
 */
function openTabThenEnter(tab: HTMLElement, opened = false) {
  const started = Date.now();
  let stopped = false;
  addEventListener("keydown", () => (stopped = true), { capture: true, once: true });
  if (!opened) tab.click();
  const enter = () => {
    const el = document.activeElement;
    if (stopped || (el && el !== document.body && !el.closest('[role="tablist"]'))) return;
    const main = document.querySelector("main .content");
    // Filtres au-dessus d'une grille : la grille arrive après eux.
    const wait = main?.querySelector(SKIPPED) && !gridCell();
    if (main && !wait && focusables(main).some((x) => !x.closest('[role="tablist"], [data-nav-low], .letters'))) moveFocus("ArrowDown");
    else if (Date.now() - started < 5000) setTimeout(enter, 60);
  };
  tick().then(enter);
}

/** Fenêtre, menu ou lecteur posés par-dessus la page, petit lecteur compris (l'écran de lecture ouvert depuis lui rend la
 *  sélection à la page). */
const LAYER = '[role="dialog"], [role="menu"], .overlay, .tv-mini';
/** Dernier élément sélectionné hors d'un calque : il reprend la sélection quand le calque se ferme. */
let outside: HTMLElement | null = null;
/** OK est enfoncé : la sélection n'entre pas encore dans le menu qui s'ouvre, la touche y validerait un choix. */
let pressing = false;
export const okHeld = () => pressing;

/** Premier choix d'un calque : dans un menu, sa première action (pas les étoiles, qu'un second OK remplirait). */
function firstOf(layer: ParentNode): HTMLElement | undefined {
  const list = focusables(layer);
  return list.find((el) => el.getAttribute("role") === "menuitem") ?? list[0];
}

/** Sans élément sélectionné : celui de la page (`data-nav-default`), sinon le premier du contenu. */
export function ensureFocus() {
  const current = document.activeElement as HTMLElement | null;
  const valid = !!current && current !== document.body && current.matches(FOCUSABLE) && visible(current);
  const layer = scope();
  // Menu ouvert alors que la sélection est restée sur son bouton (« Plus d'actions ») : elle y entre.
  if (valid && (layer === document || (layer as Element).getAttribute("role") !== "menu" || (layer as Element).contains(current) || pressing)) return;
  if (layer !== document) return firstOf(layer)?.focus({ preventScroll: true });
  // Lecteur vidéo, sinon l'élément par défaut de la page, sinon le premier du contenu. Tant que la
  // page charge ses données, rien : l'élément viendra avec elles (jamais le menu de gauche).
  const player = document.querySelector<HTMLElement>(".overlay");
  // Un calque vient de se fermer (lecteur de musique, menu, demande…) : la sélection revient d'où elle venait.
  if (!player && outside?.isConnected && outside.matches(FOCUSABLE) && !outside.matches("input[type=text], input[type=search], textarea") && visible(outside, true)) {
    outside.focus({ preventScroll: true });
    if (!onScreen(outside)) reveal(outside);
    return;
  }
  const def = document.querySelector<HTMLElement>("[data-nav-default]");
  const area = document.querySelector("[data-nav-rows]") ?? document.querySelector("main");
  const start =
    (player && focusables(player)[0]) || (def && visible(def) ? def : null) || (area ? focusables(area).find((el) => !el.closest("[data-nav-low], header")) : undefined);
  start?.focus({ preventScroll: true });
}

export function moveFocus(dir: Dir): boolean {
  const current = document.activeElement as HTMLElement | null;
  // Fenêtre ou menu ouvert par-dessus la page (demande Seerr…) alors que la sélection est restée derrière :
  // la flèche la fait entrer dans la fenêtre, au lieu de continuer à parcourir la page en dessous.
  const layer = scope();
  if (layer !== document && !(current && layer.contains(current))) {
    const first = firstOf(layer);
    if (first) {
      first.focus({ preventScroll: true });
      reveal(first);
      return true;
    }
  }
  if (current && current !== document.body && moveInRows(current, dir)) return true;
  // Barre sous les onglets (filtre et tri d'une bibliothèque) : haut remonte à l'onglet actif (les onglets, peu
  // prioritaires, perdaient face au menu de gauche, et la barre des onglets devenait inatteignable).
  if (dir === "ArrowUp" && current?.closest("[data-grid-bar]") && !current.closest("[role=menu]") && focusTabs()) return true;
  // Gauche / droite y restent sur la barre : au bout, droite sautait au milieu des jaquettes ; au début, gauche va au menu.
  const bar = current?.closest<HTMLElement>("[data-grid-bar]");
  if (current && bar && !current.closest("[role=menu]") && (dir === "ArrowLeft" || dir === "ArrowRight")) {
    const beside = best(current.getBoundingClientRect(), dir, focusables(bar).filter((el) => el !== current));
    beside?.focus({ preventScroll: true });
    if (beside || dir === "ArrowRight") return true;
  }
  // Onglets (Recommandé, Bibliothèque…) : gauche / droite d'un onglet à l'autre ; au premier, la
  // flèche gauche rejoint le menu, au dernier la droite ne fait rien.
  const tabs = current?.closest('[role="tablist"]');
  if (current && tabs && (dir === "ArrowLeft" || dir === "ArrowRight")) {
    const list = focusables(tabs);
    const next = list[list.indexOf(current) + (dir === "ArrowRight" ? 1 : -1)];
    if (next) {
      next.focus({ preventScroll: true });
      return true;
    }
    // Un bouton peut suivre les onglets (Réglages : éteindre Maku).
    if (dir === "ArrowRight") {
      tabs.parentElement?.querySelector<HTMLElement>("[data-after-tabs]")?.focus({ preventScroll: true });
      return true;
    }
  }
  if (current && dir === "ArrowDown" && tabs?.hasAttribute("data-tabs-auto") && current.getAttribute("aria-selected") === "false") {
    openTabThenEnter(current);
    return true;
  }
  // Bibliothèque : bas va droit aux jaquettes, sans passer par le filtre et le tri ; il les attend si elles chargent.
  if (current && tabs && dir === "ArrowDown" && document.querySelector(`main ${SKIPPED}`)) {
    const cell = gridCell();
    if (cell) {
      cell.focus({ preventScroll: true });
      reveal(cell);
    } else openTabThenEnter(current, true);
    return true;
  }
  // Onglets au-dessus d'une page en lignes (Réglages) : bas entre dans la page, sur la ligne quittée ou la première.
  // Au plus proche, la sélection partait dans le menu de gauche quand la première commande de la page est à droite.
  if (current && tabs && dir === "ArrowDown") {
    const page = document.querySelector<HTMLElement>("main [data-nav-lines]");
    const back = page && last.get(zone(page) ?? page);
    const entry = back && back.isConnected && page!.contains(back) && visible(back) ? back : page && focusables(page)[0];
    if (entry) {
      entry.focus({ preventScroll: true });
      reveal(entry);
      return true;
    }
  }
  // Bouton après les onglets : au bout de sa ligne. Au plus proche, droite descendait au premier bouton de la page.
  if (current?.hasAttribute("data-after-tabs") && (dir === "ArrowRight" || dir === "ArrowUp")) return true;
  // Rien de sélectionné (premier appui, ou focus posé par le WebView sur un bloc de la page) :
  // on part de l'élément par défaut de la page.
  if (!current || current === document.body || !current.matches(FOCUSABLE)) {
    const start = document.querySelector<HTMLElement>("[data-nav-default]");
    if (start && visible(start)) {
      start.focus({ preventScroll: true });
      return true;
    }
  }
  // Sans le petit lecteur de la musique : on y entre par le bas de la page (focusMiniPlayer). De « Réglages », en bas du
  // menu, il est l'élément le plus aligné : droite y menait, haut ramenait au menu, et la page restait hors d'atteinte.
  // Haut / bas dans le menu de gauche y restent : de sa première entrée, haut partait dans la page.
  const menu = dir === "ArrowUp" || dir === "ArrowDown" ? current?.closest("aside[data-nav-zone]") : null;
  const all = [...scope().querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el !== current && el.tabIndex >= 0 && !el.closest(".tv-mini") && (!menu || menu.contains(el)) && visible(el),
  );
  const from =
    current && current !== document.body
      ? current.getBoundingClientRect()
      : new DOMRect(window.innerWidth / 2, 0, 0, 0);
  const lines = current?.closest("[data-nav-lines]");
  const inLines = lines && (dir === "ArrowUp" || dir === "ArrowDown") ? all.filter((el) => lines.contains(el)) : [];
  const sideways = dir === "ArrowLeft" || dir === "ArrowRight";
  let target = lines && sideways ? besideInLines(current!, dir, all.filter((el) => lines.contains(el))) : inLines.length ? nextLine(from, dir, inLines) : all.length ? best(from, dir, all) : null;
  // Rien à gauche sur la ligne : le menu.
  if (!target && lines && dir === "ArrowLeft") target = best(from, dir, all.filter((el) => el.closest("aside")));
  // Haut / bas depuis la page ne mènent jamais au menu de gauche : on y va par la gauche. Tout proche en largeur, il
  // l'emportait sur une tuile décalée, et la première ligne d'une page y renvoyait.
  if (target?.closest("aside") && current && current !== document.body && !current.closest("aside") && !sideways) {
    target = best(from, dir, all.filter((el) => !el.closest("aside")));
  }
  // Haut depuis le premier élément d'une page descendue : on remonte d'abord tout en haut, pour revoir
  // ce qui n'a rien à sélectionner (bandeau des statistiques…), avant de quitter le contenu.
  const content = document.querySelector<HTMLElement>(".content");
  // Page de recherche : haut remonte de résultat en résultat, puis au champ, pour chercher autre chose. Le champ, peu
  // prioritaire (`data-nav-low`), perdait toujours face au menu de gauche.
  const field = dir === "ArrowUp" && current && content?.contains(current) ? document.querySelector<HTMLElement>('main > header input[type="search"]') : null;
  if (field && visible(field)) {
    const above = best(from, dir, all.filter((el) => content!.contains(el)));
    (above ?? field).focus({ preventScroll: true });
    if (above) reveal(above);
    else glideTo(content!, { top: 0 });
    return true;
  }
  if (dir === "ArrowUp" && current && content?.contains(current) && content.scrollTop > 0 && (!target || !content.contains(target))) {
    glideTo(content, { top: 0 });
    return true;
  }
  // Haut depuis la première ligne d'une page en lignes : l'onglet de la rubrique ouverte, s'il y en a au-dessus.
  if (dir === "ArrowUp" && lines && !inLines.some((el) => el === target) && focusTabs()) return true;
  // Rien plus bas dans la page (ou seulement le menu de gauche) : le petit lecteur de la musique en cours.
  if (dir === "ArrowDown" && current && !current.closest("aside") && (!target || zone(target) !== zone(current)) && focusMiniPlayer()) return true;
  // Une page sans rien à sélectionner : du menu, droite va au moins au petit lecteur.
  if (!target && dir === "ArrowRight" && current?.closest("aside")) return focusMiniPlayer();
  if (!target) return false;
  // En changeant de zone, on retrouve l'élément quitté s'il est encore à l'écran.
  const into = zone(target);
  if (into && into !== zone(current)) {
    // En entrant dans une zone : l'élément quitté, sinon celui de la page en cours (menu).
    const back = last.get(into) ?? into.querySelector<HTMLElement>('[aria-current="page"]');
    const usable = (el: HTMLElement | null | undefined): el is HTMLElement => !!el?.isConnected && visible(el) && onScreen(el);
    // Du menu, dans une page où l'on n'est pas encore allé : son élément par défaut (l'onglet ouvert des Réglages…), pas
    // celui qui se trouve en face de l'entrée du menu.
    const start = current?.closest("aside") ? document.querySelector<HTMLElement>("main [data-nav-default]") : null;
    if (usable(back)) target = back;
    else if (usable(start)) target = start;
  }
  target.focus({ preventScroll: true });
  reveal(target);
  return true;
}

/** Champs ouverts à la saisie avec OK (voir plus bas). */
const typing = new WeakSet<HTMLInputElement>();

/** Ouvre un champ à la saisie, clavier compris. */
export function openField(el: HTMLInputElement) {
  el.readOnly = false;
  typing.add(el);
  // La page peut réagir à l'ouverture du champ par OK (la recherche se vide pour une nouvelle saisie).
  el.dispatchEvent(new Event("tvedit"));
  // Android a déjà retiré la sélection du champ : on la lui rend, puis il ouvre le clavier.
  el.focus({ preventScroll: true });
  setTimeout(() => (window as { PlexrDevice?: { showKeyboard?: () => void } }).PlexrDevice?.showKeyboard?.(), 0);
}

/** Active la navigation à la télécommande. `skip()` : true quand une autre partie gère les flèches. */
export function enableSpatialNavigation(skip: () => boolean) {
  window.addEventListener("focusin", (e) => {
    const el = e.target as HTMLElement;
    const z = zone(el);
    if (z && !el.closest("[data-nav-low]")) last.set(z, el);
    if (!el.closest(LAYER)) outside = el;
  });
  window.addEventListener("keydown", (e) => e.key === "Enter" && (pressing = true), true);
  window.addEventListener(
    "keydown",
    (e) => {
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key) || skip()) return;
      const target = e.target as HTMLElement;
      // Les grilles `data-nav-grid` (accueil TV) gèrent elles-mêmes leurs flèches.
      if (target.closest?.("[data-nav-grid]")) return;
      // Dans un champ ouvert à la saisie, gauche / droite déplacent le curseur tant qu'il a où aller. Sinon elles en
      // sortent, comme les autres : la recherche encore vide n'a rien dessous, et aucune flèche ne la quittait.
      if (target.matches("input[type=text], input[type=search], textarea") && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        const { value, selectionStart, selectionEnd } = target as HTMLInputElement;
        const edge = selectionStart === selectionEnd && selectionStart === (e.key === "ArrowLeft" ? 0 : value.length);
        if (typing.has(target as HTMLInputElement) && !edge) return;
      }
      // Une liste déroulante s'ouvre avec OK ; dans une fiche, les flèches changent de rangée.
      if (target.matches("select") && !target.closest("[data-nav-row]")) return;
      // Même sans rien à atteindre : laissée à Android, la touche partirait au plus proche à l'écran, souvent le menu.
      e.preventDefault();
      moveFocus(e.key as Dir);
    },
    true,
  );
  // Champs de saisie : les traverser aux flèches n'ouvre pas le clavier (ils passent en lecture
  // seule) ; OK les rend modifiables et ouvre le clavier. Avec `inputmode="none"`, Android garderait
  // la touche OK pour lui : la page ne la recevrait jamais.
  const TEXT = 'input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"]), textarea';
  window.addEventListener("focusin", (e) => {
    const el = e.target as HTMLInputElement;
    if (!el.matches?.(TEXT) || typing.has(el) || (el.readOnly && !el.dataset.tvLock)) return;
    el.dataset.tvLock = "1";
    el.readOnly = true;
  });
  window.addEventListener("focusout", (e) => typing.delete(e.target as HTMLInputElement));
  window.addEventListener(
    "keydown",
    (e) => {
      const el = e.target as HTMLInputElement;
      if (e.key !== "Enter" || !el.dataset?.tvLock || typing.has(el)) return;
      e.preventDefault();
      openField(el);
    },
    true,
  );
  // Toujours un élément sélectionné et visible : au chargement des pages (les données arrivent
  // après coup), à la fin d'une lecture, au retour dans Maku.
  let pending = 0;
  const later = () => {
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => setTimeout(ensureFocus, 60));
  };
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("focusout", later);
  window.addEventListener(
    "keyup",
    (e) => {
      if (e.key !== "Enter") return;
      pressing = false;
      later();
    },
    true,
  );
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && later());
}
