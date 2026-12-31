// Réordonner une liste ou une grille : au doigt, maintenir un élément puis le glisser à la place voulue ; à la souris, le
// tirer suffit (la molette fait défiler). Les autres s'écartent. Les lignes portent `data-index` (leur position dans la file) ; un simple clic reste un clic.
// La liste elle-même défile, et défile toute seule quand on approche de son bord en glissant.

const HOLD_MS = 280;
/** Au-delà de ce déplacement avant la fin de l'appui, c'est un défilement : pas de glisser. */
const SLOP = 8;
/** À la souris : ce qui fait d'un clic un glisser. */
const MOUSE_SLOP = 4;
const EDGE = 48;

export interface ReorderOptions {
  /** Poignée d'une ligne (sélecteur) : saisie là, la ligne part tout de suite, sans maintenir. */
  handle?: string;
  /** Durée de l'appui avant que l'élément se soulève (des boutons qu'on touche sans cesse en demandent une plus longue). */
  hold?: number;
  onmove: (from: number, to: number) => void;
}

export function reorder(list: HTMLElement, options: ReorderOptions) {
  let opts = options;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let start: { x: number; y: number; id: number; row: HTMLElement; mouse: boolean } | null = null;
  let drag: {
    row: HTMLElement;
    rows: HTMLElement[];
    /** Position de la ligne saisie parmi les lignes affichées. */
    from: number;
    to: number;
    /** Place de chaque élément au repos, dans la liste. */
    slots: { x: number; y: number }[];
    /** Écart entre le coin de l'élément et le doigt. */
    grab: { x: number; y: number };
    /** Position du doigt à l'écran. */
    x: number;
    y: number;
  } | null = null;
  let raf = 0;
  /** L'élément vient d'être posé : le toucher qui s'achève n'est pas un appui sur lui. */
  let dropped = false;

  // Les positions des lignes (offsetTop) se mesurent dans la liste.
  if (getComputedStyle(list).position === "static") list.style.position = "relative";
  list.classList.add("reorderable");

  const rowsOf = () => [...list.querySelectorAll<HTMLElement>("[data-index]")];

  function begin(row: HTMLElement) {
    const rows = rowsOf();
    const from = rows.indexOf(row);
    if (from < 0 || !start) return;
    const r = row.getBoundingClientRect();
    const slots = rows.map((el) => ({ x: el.offsetLeft, y: el.offsetTop }));
    drag = { row, rows, from, to: from, slots, grab: { x: start.x - r.left, y: start.y - r.top }, x: start.x, y: start.y };
    row.classList.add("reorder-lifted");
    list.classList.add("reorder-active");
    try {
      list.setPointerCapture(start.id);
    } catch {
      // Pointeur déjà relâché : le glisser s'arrêtera au prochain événement.
    }
    navigator.vibrate?.(12);
    layout();
    raf = requestAnimationFrame(autoScroll);
  }

  /** Place la ligne saisie sous le doigt et écarte les autres pour lui faire de la place. */
  function layout() {
    if (!drag) return;
    const { row, rows, from, slots } = drag;
    const box = list.getBoundingClientRect();
    // Position de l'élément saisi dans le contenu de la liste (défilement compris). Sur une seule colonne, il ne bouge
    // que de haut en bas.
    const columns = slots.some((s) => s.x !== slots[0].x);
    const x = columns ? drag.x - box.left + list.scrollLeft - drag.grab.x : slots[from].x;
    const y = drag.y - box.top + list.scrollTop - drag.grab.y;
    // Il prendra la place la plus proche.
    let to = 0;
    let nearest = Infinity;
    slots.forEach((s, i) => {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < nearest) [nearest, to] = [d, i];
    });
    drag.to = to;
    row.style.transform = `translate(${x - slots[from].x}px, ${y - slots[from].y}px)`;
    // Ceux entre l'ancienne et la nouvelle place avancent ou reculent d'un rang.
    rows.forEach((r, i) => {
      if (r === row) return;
      const s = slots[from < to && i > from && i <= to ? i - 1 : from > to && i >= to && i < from ? i + 1 : i];
      r.style.transform = s === slots[i] ? "" : `translate(${s.x - slots[i].x}px, ${s.y - slots[i].y}px)`;
    });
  }

  /** Ce qui défile : la liste elle-même, ou la page qui la contient (téléphone). */
  function scroller(): HTMLElement {
    for (let el: HTMLElement | null = list; el; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if ((o === "auto" || o === "scroll") && el.scrollHeight > el.clientHeight) return el;
    }
    return document.scrollingElement as HTMLElement;
  }

  function autoScroll() {
    if (!drag) return;
    const box = scroller();
    const r = box === document.scrollingElement ? { top: 0, bottom: innerHeight } : box.getBoundingClientRect();
    const top = Math.max(r.top, 0) + EDGE;
    // Téléphone : la barre d'onglets flotte sur le bas de la page (`scroll-padding-bottom`) ; le bord est au-dessus.
    const bottom = Math.min(r.bottom, innerHeight) - (parseFloat(getComputedStyle(box).scrollPaddingBottom) || 0) - EDGE;
    const speed = drag.y < top ? -(top - drag.y) / 4 : drag.y > bottom ? (drag.y - bottom) / 4 : 0;
    if (speed) {
      box.scrollTop += speed;
      layout();
    }
    raf = requestAnimationFrame(autoScroll);
  }

  function finish(commit: boolean) {
    clearTimeout(timer);
    timer = undefined;
    start = null;
    if (!drag) return;
    cancelAnimationFrame(raf);
    const { row, rows, from, to } = drag;
    drag = null;
    dropped = true;
    for (const r of rows) r.style.transform = "";
    row.classList.remove("reorder-lifted");
    list.classList.remove("reorder-active");
    // Le clic qui suit le relâchement ne doit pas lancer le titre.
    const swallow = (e: Event) => (e.stopPropagation(), e.preventDefault());
    list.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => list.removeEventListener("click", swallow, { capture: true }), 0);
    if (commit && from !== to) {
      const base = Number(rows[0].dataset.index);
      opts.onmove(base + from, base + to);
    }
  }

  function down(e: PointerEvent) {
    dropped = false;
    if (e.button !== 0) return;
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-index]");
    if (!row || !list.contains(row)) return;
    start = { x: e.clientX, y: e.clientY, id: e.pointerId, row, mouse: e.pointerType === "mouse" };
    clearTimeout(timer);
    if (opts.handle && (e.target as HTMLElement).closest(opts.handle)) {
      timer = undefined;
      begin(row);
    } else if (!start.mouse) timer = setTimeout(() => begin(row), opts.hold ?? HOLD_MS);
  }

  function move(e: PointerEvent) {
    const moved = start && Math.hypot(e.clientX - start.x, e.clientY - start.y);
    // Bouton relâché hors de la liste : plus rien à glisser.
    if (start?.mouse && !(e.buttons & 1)) return finish(false);
    if (!drag && start?.mouse && moved! > MOUSE_SLOP) begin(start.row);
    if (drag) {
      drag.x = e.clientX;
      drag.y = e.clientY;
      layout();
      return;
    }
    if (moved! > SLOP) finish(false);
  }

  // Une pochette tirée partirait seule, avec le sens interdit du système, et couperait le geste.
  const still = (e: Event) => e.preventDefault();

  // Pendant le glisser, le doigt ne fait plus défiler la page.
  function touchmove(e: TouchEvent) {
    if (drag) e.preventDefault();
  }

  // Maintenu puis relâché sur place : le navigateur enverrait un clic, parfois bien après le relâchement.
  function touchend(e: TouchEvent) {
    if (dropped && e.cancelable) e.preventDefault();
    dropped = false;
  }

  // Appui long sur Android : pas de menu du système ni de sélection de texte, ni le menu de la ligne elle-même.
  function contextmenu(e: Event) {
    if (!drag && !timer) return;
    e.preventDefault();
    e.stopPropagation();
  }

  const up = () => finish(true);
  const cancel = () => finish(false);
  list.addEventListener("pointerdown", down);
  list.addEventListener("pointermove", move);
  list.addEventListener("pointerup", up);
  list.addEventListener("pointercancel", cancel);
  list.addEventListener("touchmove", touchmove, { passive: false });
  list.addEventListener("touchend", touchend, { passive: false });
  list.addEventListener("dragstart", still);
  list.addEventListener("contextmenu", contextmenu, true);
  return {
    update(o: ReorderOptions) {
      opts = o;
    },
    destroy() {
      finish(false);
      list.removeEventListener("pointerdown", down);
      list.removeEventListener("pointermove", move);
      list.removeEventListener("pointerup", up);
      list.removeEventListener("pointercancel", cancel);
      list.removeEventListener("touchmove", touchmove);
      list.removeEventListener("touchend", touchend);
      list.removeEventListener("dragstart", still);
      list.removeEventListener("contextmenu", contextmenu, true);
    },
  };
}
