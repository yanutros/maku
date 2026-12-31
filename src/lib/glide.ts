import { reducedMotion } from "./motion";

/**
 * Menu de gauche, sur ordinateur : la pastille de la page ouverte glisse jusqu'à la nouvelle entrée. Une copie de la
 * pastille fait le trajet derrière les noms, et la vraie se montre à son arrivée : au repos, rien ne s'ajoute au menu.
 */
export function glider(nav: HTMLElement) {
  let from: { entry: Element; top: number } | null = null;
  let ghost: HTMLElement | null = null;
  let running: Animation[] = [];

  const active = () => nav.querySelector<HTMLElement>(".item.active");
  const top = (el: Element) => el.getBoundingClientRect().top;

  function stop() {
    for (const a of running) a.cancel();
    running = [];
    ghost?.remove();
    ghost = null;
  }

  return {
    /** Avant que le menu change de page : d'où part la pastille (de sa copie, si elle est encore en route). */
    leave() {
      const entry = active();
      from = entry && { entry, top: top(ghost ?? entry) };
    },
    /** Après : le trajet, s'il y en a un. */
    arrive() {
      const start = from;
      from = null;
      const entry = active();
      if (entry && entry === start?.entry) return;
      stop();
      if (!entry || !start || reducedMotion()) return;
      const look = getComputedStyle(entry);
      const to = top(entry);
      ghost = document.createElement("i");
      ghost.className = "glide";
      Object.assign(ghost.style, {
        position: "absolute",
        zIndex: "-1",
        top: `${to - top(nav)}px`,
        left: "0",
        right: "0",
        height: `${entry.offsetHeight}px`,
        borderRadius: look.borderRadius,
        backgroundImage: look.backgroundImage,
        backgroundColor: look.backgroundColor,
        boxShadow: look.boxShadow,
      });
      nav.prepend(ghost);
      const time = { duration: 320, easing: "cubic-bezier(0.3, 1.2, 0.5, 1)" };
      const hidden = { background: "none", boxShadow: "none" };
      const trip = ghost.animate([{ transform: `translateY(${start.top - to}px)` }, { transform: "none" }], time);
      running = [trip, entry.animate([hidden, hidden], time.duration)];
      trip.onfinish = stop;
    },
    stop,
  };
}
