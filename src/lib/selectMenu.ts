// Listes déroulantes de Linux : le moteur de la page (WebKitGTK) ne sait pas styler la liste ouverte d'un `<select>`,
// et montrait celle du système, un rectangle bleu et gris. Maku l'intercepte et dessine la sienne, la même que
// l'`appearance: base-select` de Windows (voir `app.css`). Le `<select>` reste en place : il garde le focus, sa valeur
// et ses événements, et les composants n'ont rien à savoir.
import { onBack } from "./nav.svelte";

/** Écart entre le champ et sa liste, et avec les bords de la fenêtre. */
const GAP = 6;
const EDGE = 8;

type Open = { select: HTMLSelectElement; menu: HTMLElement; index: number; observer: MutationObserver };
let current: Open | null = null;
let typed = "";
let typedAt = 0;

/** Ce moteur a-t-il besoin de cette liste ? */
export function needsSelectMenu(os: string): boolean {
  return os === "linux" && !CSS.supports("appearance: base-select") && "showPopover" in HTMLElement.prototype;
}

function close() {
  if (!current) return;
  const { menu, observer } = current;
  current = null;
  observer.disconnect();
  menu.remove();
}

/** Ligne sous la souris ou choisie au clavier. */
function activate(index: number, scroll = false) {
  if (!current) return;
  const rows = [...current.menu.children] as HTMLElement[];
  current.index = Math.max(0, Math.min(rows.length - 1, index));
  rows.forEach((row, i) => row.classList.toggle("active", i === current!.index));
  if (!scroll) return;
  // Défilement de la liste seule : `scrollIntoView` ferait aussi bouger la page.
  const { menu } = current;
  const row = rows[current.index];
  if (!row) return;
  if (row.offsetTop < menu.scrollTop + GAP) menu.scrollTop = row.offsetTop - GAP;
  else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight - GAP) menu.scrollTop = row.offsetTop + row.offsetHeight + GAP - menu.clientHeight;
}

function choose(index: number) {
  if (!current) return;
  const { select } = current;
  close();
  if (index < 0 || index === select.selectedIndex || select.options[index]?.disabled) return;
  select.selectedIndex = index;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Sous le champ quand il y a la place, au-dessus sinon ; à sa largeur, ou de quoi lire ses choix. */
function place(select: HTMLSelectElement, menu: HTMLElement) {
  const field = select.getBoundingClientRect();
  menu.style.minWidth = `${field.width}px`;
  menu.style.fontSize = getComputedStyle(select).fontSize;
  const below = innerHeight - field.bottom - GAP - EDGE;
  const above = field.top - GAP - EDGE;
  const wanted = menu.offsetHeight;
  const under = wanted <= below || below >= above;
  menu.style.maxHeight = `${Math.max(80, under ? below : above)}px`;
  const { offsetWidth: width, offsetHeight: height } = menu;
  menu.style.left = `${Math.max(EDGE, Math.min(field.left, innerWidth - EDGE - width))}px`;
  menu.style.top = `${under ? field.bottom + GAP : field.top - GAP - height}px`;
}

function open(select: HTMLSelectElement) {
  close();
  const menu = document.createElement("div");
  menu.className = "select-menu";
  menu.popover = "manual";
  menu.role = "listbox";
  menu.append(
    ...[...select.options].map((option, i) => {
      const row = document.createElement("div");
      row.role = "option";
      row.textContent = option.label;
      row.ariaSelected = String(i === select.selectedIndex);
      if (option.disabled) row.ariaDisabled = "true";
      return row;
    }),
  );
  const rowOf = (e: Event) => [...menu.children].indexOf((e.target as HTMLElement).closest("[role=option]")!);
  // Le champ garde le focus : c'est lui qui reçoit le clavier.
  menu.addEventListener("mousedown", (e) => e.preventDefault());
  menu.addEventListener("mousemove", (e) => rowOf(e) >= 0 && activate(rowOf(e)));
  menu.addEventListener("click", (e) => {
    // Dans un `<label>` ou une ligne cliquable, le clic ne doit rien déclencher d'autre.
    e.preventDefault();
    e.stopPropagation();
    if (rowOf(e) >= 0) choose(rowOf(e));
  });
  // À côté du champ, et non au bout de la page : une fenêtre qui se ferme au clic « en dehors » reste ouverte. En
  // calque, la liste passe tout de même par-dessus tout, sans être rognée.
  select.after(menu);
  menu.showPopover();
  // Le champ disparaît, ou ses choix changent, pendant qu'il est ouvert.
  const observer = new MutationObserver((records) => {
    if (!select.isConnected || records.some((r) => select.contains(r.target))) close();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  current = { select, menu, index: 0, observer };
  place(select, menu);
  activate(select.selectedIndex, true);
}

/** Lettres tapées : le premier choix qui commence ainsi. */
function typeahead(key: string, select: HTMLSelectElement) {
  const now = Date.now();
  typed = now - typedAt > 800 ? key : typed + key;
  typedAt = now;
  const found = [...select.options].findIndex((o) => o.label.toLowerCase().startsWith(typed.toLowerCase()));
  if (found >= 0) activate(found, true);
}

function onKey(e: KeyboardEvent) {
  const select = e.target as HTMLElement;
  if (!(select instanceof HTMLSelectElement) || e.ctrlKey || e.metaKey) return;
  if (current?.select !== select) {
    if (!["Enter", " ", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    open(select);
  } else {
    const { index } = current;
    const last = select.options.length - 1;
    if (e.key === "Tab") return close();
    if (e.key === "Escape") close();
    else if (e.key === "Enter" || (e.key === " " && Date.now() - typedAt > 800)) choose(index);
    else if (e.key === "ArrowDown") activate(index + 1, true);
    else if (e.key === "ArrowUp") activate(index - 1, true);
    else if (e.key === "Home") activate(0, true);
    else if (e.key === "End") activate(last, true);
    else if (e.key.length === 1) typeahead(e.key, select);
    else return;
  }
  // Ni la liste du système, ni ce que la page fait de la touche (Échap ferme les fenêtres).
  e.preventDefault();
  e.stopImmediatePropagation();
}

export function enableSelectMenu() {
  document.documentElement.classList.add("drawn-select");
  window.addEventListener(
    "mousedown",
    (e) => {
      const target = e.target as HTMLElement;
      if (current?.menu.contains(target)) return;
      const select = target.closest?.("select");
      const again = !!select && current?.select === select;
      close();
      if (!select || e.button !== 0 || select.disabled) return;
      // La liste du système s'ouvre à cet instant : elle ne vient pas.
      e.preventDefault();
      select.focus({ preventScroll: true });
      if (!again) open(select);
    },
    true,
  );
  window.addEventListener("keydown", onKey, true);
  window.addEventListener("blur", close);
  window.addEventListener("resize", close);
  document.addEventListener("focusout", (e) => e.target === current?.select && close());
  // La page défile sous la liste : elle ne serait plus en face de son champ.
  document.addEventListener("scroll", (e) => current && e.target !== current.menu && close(), true);
  onBack(() => {
    const was = !!current;
    close();
    return was;
  });
}
