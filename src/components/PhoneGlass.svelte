<!-- Verre de la barre de navigation du téléphone, posé dans sa <nav> : la vitre derrière les onglets, la pastille de
     l'onglet ouvert, et la bulle qui se soulève et grossit ce qu'elle survole quand on change d'onglet ou qu'on y
     glisse le doigt. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { advance, flight, TICK, type Motion } from "../lib/glassMotion";
  import { canBend, glassFilter, mapUrl, type Glass } from "../lib/liquidGlass";
  import { reducedMotion } from "../lib/motion";

  /** `current` change avec l'onglet ouvert, pour que la pastille le suive. */
  let { tinted, current }: { tinted: boolean; current: string } = $props();

  const LENS_HEIGHT = 58;
  const bend = canBend();
  let pane: HTMLDivElement;
  let spot: HTMLDivElement;
  let lens: HTMLDivElement;
  let size = $state({ w: 0, h: 0 });
  let lensWidth = $state(110);
  let spotWidth = $state(0);
  let moving = $state(false);
  let shown = $state(false);

  const pageGlass = $derived<Glass>({ rim: 20, bend: 44, blur: tinted ? 5 : 2, saturation: 1.5, tones: tinted ? "0 0.4 0.6" : "0 0.42 0.6" });
  const lensGlass: Glass = { rim: 14, bend: 16, blur: 0.2, saturation: 1.1, zoom: 0.3 };
  /** La pastille posée : un verre plus fin, sur la vitre. */
  const SPOT_HEIGHT = 48;
  const spotGlass: Glass = { rim: 14, bend: 18, blur: 0.2, saturation: 1.35 };

  // Chaque filtre a son nom : la vitre ne le prend qu'une fois prêt, et en change quand il est refait.
  interface Filter { id: string; w: number; h: number; markup: string }
  let filters = $state<{ page: Filter; lens: Filter; spot: Filter } | null>(null);
  $effect(() => {
    const [w, h, lw, sw, glass] = [size.w, size.h, lensWidth, Math.round(spotWidth), pageGlass];
    if (!bend || !w || !sw) return;
    let stale = false;
    const build = async (id: string, fw: number, fh: number, g: Glass): Promise<Filter> =>
      ({ id, w: fw, h: fh, markup: glassFilter(await mapUrl(fw, fh, g), fw, fh, g) });
    void Promise.all([build(`phone-glass-${w}-${h}-${glass.blur}`, w, h, glass), build(`phone-lens-${lw}`, lw, LENS_HEIGHT, lensGlass), build(`phone-spot-${sw}`, sw, SPOT_HEIGHT, spotGlass)])
      .then(([page, lens, spot]) => { if (!stale) filters = { page, lens, spot }; }, () => {});
    return () => { stale = true; };
  });

  // Position et élan de la bulle. Écrits droit dans les éléments : rien d'autre à refaire dans la page.
  let bubble: Motion = { x: 0, vx: 0, lift: 0 };
  let goal = 0;
  let held = false;
  let frame = 0;
  let last = 0;
  /** Trajet en cours, joué par la puce graphique. */
  let trip: { path: Motion[]; plays: Animation[]; landing: ReturnType<typeof setTimeout> } | null = null;

  /** Ce qui attend que la bulle soit posée : ouvrir la page de l'onglet touché. */
  let waiting: (() => void) | null = null;

  /** Fait `act` une fois la bulle posée. Dessiner une page occupe tout le téléphone, puce graphique comprise : pendant le
   *  trajet, elle le ferait saccader. Un autre onglet touché entre-temps prend la place du premier. */
  export function whenLanded(act: () => void) {
    if (trip && moving) waiting = act;
    else {
      waiting = null;
      act();
    }
  }

  /** Durée de l'échange entre la bulle et la pastille (voir la feuille de style). */
  const SWAP = 100;
  let opening: ReturnType<typeof setTimeout> | undefined;

  function landed() {
    moving = false;
    clearTimeout(opening);
    if (waiting) opening = setTimeout(() => {
      // La pastille a repris sa place à l'écran avant que la page ne se dessine.
      const act = waiting;
      waiting = null;
      act?.();
    }, SWAP + 20);
  }

  // L'écran garde sa cadence la plus haute le temps du mouvement, et la bulle, encore invisible, est déjà dessinée :
  // elle part sans à-coup. Les deux dès le doigt posé, avant l'appui.
  let ready = $state(false);
  let resting: ReturnType<typeof setTimeout> | undefined;
  const screen = (on: boolean) => (window as { PlexrDevice?: { smoothScreen?(on: boolean): void } }).PlexrDevice?.smoothScreen?.(on);
  function prepare() {
    clearTimeout(resting);
    if (!ready) screen(true);
    ready = true;
    resting = setTimeout(function rest() {
      if (held || trip) resting = setTimeout(rest, 500);
      else relax();
    }, 1000);
  }
  function relax() {
    clearTimeout(resting);
    if (ready) screen(false);
    ready = false;
  }

  const buttons = () => [...(pane?.parentElement?.querySelectorAll("button") ?? [])];
  const center = (b: HTMLElement) => {
    const box = b.getBoundingClientRect();
    return box.left + box.width / 2 - pane.getBoundingClientRect().left;
  };

  const spotAt = (m: Motion) => `translateX(${m.x - spotWidth / 2}px)`;
  function lensAt(m: Motion) {
    const stretch = Math.min(0.2, Math.abs(m.vx) / 5200);
    const grown = 1 + 0.14 * m.lift;
    return `translateX(${m.x - lensWidth / 2}px) scale(${grown * (1 + stretch)}, ${grown * (1 - stretch * 0.7)})`;
  }

  function draw() {
    spot.style.transform = spotAt(bubble);
    lens.style.transform = lensAt(bubble);
  }

  /** Arrête tout mouvement, la bulle restant où elle est à cet instant. */
  function halt() {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!trip) return;
    const { path, plays, landing } = trip;
    trip = null;
    clearTimeout(landing);
    bubble = path[Math.min(path.length - 1, Math.round(Number(plays[0].currentTime ?? 0) / 1000 / TICK))];
    draw();
    for (const p of plays) p.cancel();
  }

  function settle() {
    halt();
    bubble = { x: goal, vx: 0, lift: 0 };
    draw();
    landed();
  }

  /** Va se poser sur `goal`. */
  function fly() {
    if (reducedMotion()) return settle();
    halt();
    const { path, lands } = flight(bubble, goal);
    const duration = (path.length - 1) * TICK * 1000;
    if (lands) moving = true;
    const plays = [lens.animate(path.map((m) => ({ transform: lensAt(m) })), duration), spot.animate(path.map((m) => ({ transform: spotAt(m) })), duration)];
    plays[0].onfinish = settle;
    trip = { path, plays, landing: setTimeout(landed, lands * TICK * 1000) };
  }

  /** Sous le doigt, la destination change sans cesse : la bulle la suit image par image. */
  function follow(now: number) {
    bubble = advance(bubble, goal, true, Math.min(0.032, Math.max(0.004, (now - last) / 1000)));
    last = now;
    draw();
    frame = requestAnimationFrame(follow);
  }

  let near: HTMLElement | undefined;
  /** Colore l'onglet visé, avant que sa page ne s'ouvre. */
  function point(b?: HTMLElement) {
    near?.classList.remove("near");
    near = b;
    near?.classList.add("near");
  }

  /** La pastille va à l'onglet ouvert ; aucun ne l'est sur une fiche. */
  function rest() {
    const open = buttons().find((b) => b.classList.contains("active"));
    const before = shown;
    shown = !!open;
    point();
    if (!open) return;
    const to = center(open);
    // Déjà en route : elle est partie au toucher.
    if (trip && Math.abs(to - goal) < 0.5) return;
    goal = to;
    if (before) fly();
    else settle();
  }

  $effect(() => {
    void current;
    // La pastille sous le doigt ne lui échappe pas.
    untrack(() => { if (!held) rest(); });
  });

  onMount(() => {
    const bar = pane.parentElement!;
    let start: number | null = null;
    let dragged = false;

    const aim = (clientX: number) => {
      const x = clientX - pane.getBoundingClientRect().left;
      point(buttons().reduce((a, c) => (Math.abs(center(c) - x) < Math.abs(center(a) - x) ? c : a)));
      goal = Math.max(lensWidth / 2, Math.min(size.w - lensWidth / 2, x));
    };
    /** Un onglet touché : la bulle part aussitôt ; PhoneTabs ouvre la page quand elle se pose. */
    const click = (e: Event) => {
      const b = (e.target as HTMLElement).closest("button");
      if (!b || !shown || b.classList.contains("active")) return;
      prepare();
      point(b);
      goal = center(b);
      fly();
    };
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button) return;
      start = e.clientX;
      dragged = false;
      if (!reducedMotion()) prepare();
    };
    const move = (e: PointerEvent) => {
      if (start === null || !e.isPrimary) return;
      if (!dragged && Math.abs(e.clientX - start) < 6) return;
      if (!dragged) {
        dragged = held = true;
        bar.setPointerCapture(e.pointerId);
        halt();
        waiting = null;
        if (!shown) bubble = { x: e.clientX - pane.getBoundingClientRect().left, vx: 0, lift: 0 };
        shown = moving = true;
        if (!reducedMotion()) {
          last = performance.now();
          frame = requestAnimationFrame(follow);
        }
      }
      aim(e.clientX);
      if (reducedMotion()) {
        bubble = { x: goal, vx: 0, lift: 0 };
        draw();
      }
    };
    const up = (e: PointerEvent) => {
      if (start === null || !e.isPrimary) return;
      start = null;
      if (!dragged) return;
      held = false;
      const chosen = near;
      point();
      // Le doigt levé ouvre l'onglet survolé ; un geste interrompu par le système n'ouvre rien.
      if (e.type === "pointerup" && chosen && !chosen.classList.contains("active")) chosen.click();
      else {
        goal = NaN;
        rest();
      }
    };
    bar.addEventListener("pointerdown", down);
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);
    bar.addEventListener("click", click, true);

    const measure = () => {
      size = { w: pane.offsetWidth, h: pane.offsetHeight };
      spotWidth = buttons()[0].getBoundingClientRect().width;
      lensWidth = Math.round(Math.min(150, spotWidth + 14));
      if (held) return;
      rest();
      if (shown) settle();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => {
      observer.disconnect();
      halt();
      relax();
      clearTimeout(opening);
      point();
      bar.removeEventListener("pointerdown", down);
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
      bar.removeEventListener("click", click, true);
    };
  });
</script>

{#if filters}
  <svg width="0" height="0" aria-hidden="true">
    <!-- eslint-disable svelte/no-at-html-tags -- le contenu est calculé ici, sans rien du serveur -->
    {#each [filters.page, filters.lens, filters.spot] as f (f.id)}
      <filter id={f.id} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="0" y="0" width={f.w} height={f.h}>{@html f.markup}</filter>
    {/each}
  </svg>
{/if}
<div class="pane" class:tinted style:backdrop-filter={filters && `url("#${filters.page.id}")`} bind:this={pane}></div>
<div class="spot" class:tinted class:gone={!shown || moving} style:backdrop-filter={filters && `url("#${filters.spot.id}")`} style:width="{spotWidth}px" bind:this={spot}></div>
<div
  class="lens"
  class:on={shown && moving}
  class:ready
  style:width="{lensWidth}px"
  style:height="{LENS_HEIGHT}px"
  style:backdrop-filter={filters && `url("#${filters.lens.id}")`}
  bind:this={lens}
></div>

<style>
  svg {
    position: absolute;
  }

  /* Le bord de la <nav> est transparent ici : la vitre le recouvre. */
  .pane,
  .spot,
  .lens {
    position: absolute;
    border-radius: 999px;
    pointer-events: none;
  }

  .pane {
    inset: -1px;
    background: color-mix(in srgb, var(--bg-elev) 30%, transparent);
    -webkit-backdrop-filter: blur(7px) saturate(1.5) brightness(0.62);
    backdrop-filter: blur(7px) saturate(1.5) brightness(0.62);
    box-shadow:
      0 8px 26px #0006,
      0 1px 3px #0004;
  }

  .pane.tinted {
    background: color-mix(in srgb, var(--bg-elev) 64%, transparent);
  }

  /* Reflet du bord : la lumière vient d'en haut à gauche et ressort en bas à droite. */
  .pane::after,
  .spot::after,
  .lens::after {
    content: "";
    position: absolute;
    inset: 0;
    padding: 1.2px;
    border-radius: inherit;
    background: linear-gradient(135deg, #fffc 0%, #fff5 16%, #fff1 38%, #fff1 62%, #fff4 84%, #fffa 100%);
    -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    -webkit-mask-composite: xor;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
    mask-composite: exclude;
  }

  .pane::before {
    content: "";
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow:
      inset 0 1px 6px #ffffff29,
      inset 0 -3px 8px #ffffff12;
  }

  .spot {
    top: 4px;
    bottom: 4px;
    left: -1px;
    /* Une goutte de verre posée sur la vitre : plus claire en haut, où la lumière entre, et bordée du même reflet. */
    background: linear-gradient(170deg, #ffffff38, #ffffff14 55%, #ffffff24);
    box-shadow:
      0 2px 8px #0005,
      inset 0 1px 5px #ffffff3d,
      inset 0 -3px 7px #ffffff1a;
    transition:
      opacity 0.1s,
      visibility 0.1s;
  }

  .spot.tinted {
    background: linear-gradient(170deg, color-mix(in srgb, var(--accent) 34%, transparent), color-mix(in srgb, var(--accent) 12%, transparent) 55%, color-mix(in srgb, var(--accent) 22%, transparent));
  }

  /* Cachée, elle n'a rien à calculer. */
  .spot.gone {
    visibility: hidden;
    opacity: 0;
  }

  /* Au-dessus des onglets, pour les grossir. Cachée au repos : le téléphone n'a rien à calculer. */
  .lens {
    top: -1px;
    left: -1px;
    z-index: 2;
    visibility: hidden;
    opacity: 0;
    box-shadow:
      0 4px 16px #0005,
      inset 0 0 8px #fff3;
    transition:
      opacity 0.1s,
      visibility 0.1s;
  }

  /* Dessinée, mais imperceptible : la puce graphique a déjà son verre quand elle part. */
  .lens.ready {
    visibility: visible;
    opacity: 0.004;
  }

  .lens.on {
    visibility: visible;
    opacity: 1;
    /* Entière dès le départ : son trajet est court. */
    transition-duration: 0.04s;
  }
</style>
