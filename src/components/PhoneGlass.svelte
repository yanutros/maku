<!-- Verre de la barre de navigation du téléphone, posé dans sa <nav> : la vitre derrière les onglets, la pastille de
     l'onglet ouvert, et la bulle qui se soulève et grossit ce qu'elle survole quand on change d'onglet ou qu'on y
     glisse le doigt. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { canBend, glassFilter, mapUrl, type Glass } from "../lib/liquidGlass";
  import { reducedMotion } from "../lib/motion";

  /** `current` change avec l'onglet ouvert, pour que la pastille le suive. */
  let { tinted, current }: { tinted: boolean; current: string } = $props();

  const LENS_HEIGHT = 58;
  const bend = canBend();
  let pane: HTMLDivElement;
  let size = $state({ w: 0, h: 0 });
  let lensWidth = $state(110);
  let moving = $state(false);
  let shown = $state(false);

  const pageGlass = $derived<Glass>({ rim: 20, bend: 44, blur: tinted ? 5 : 2, saturation: 1.5, tones: tinted ? "0 0.4 0.6" : "0 0.42 0.6" });
  const lensGlass: Glass = { rim: 14, bend: 16, blur: 0.2, saturation: 1.1, zoom: 0.3 };

  // Chaque filtre a son nom : la vitre ne le prend qu'une fois prêt, et en change quand il est refait.
  interface Filter { id: string; w: number; h: number; markup: string }
  let filters = $state<{ page: Filter; lens: Filter } | null>(null);
  $effect(() => {
    const [w, h, lw, glass] = [size.w, size.h, lensWidth, pageGlass];
    if (!bend || !w) return;
    let stale = false;
    const build = async (id: string, fw: number, fh: number, g: Glass): Promise<Filter> =>
      ({ id, w: fw, h: fh, markup: glassFilter(await mapUrl(fw, fh, g), fw, fh, g) });
    void Promise.all([build(`phone-glass-${w}-${h}-${glass.blur}`, w, h, glass), build(`phone-lens-${lw}`, lw, LENS_HEIGHT, lensGlass)])
      .then(([page, lens]) => { if (!stale) filters = { page, lens }; }, () => {});
    return () => { stale = true; };
  });

  // Position et élan de la pastille : un ressort, qui la fait glisser, dépasser un peu et se poser.
  const spring = { x: 0, vx: 0, w: 0, vw: 0, lift: 0 };
  let target = { x: 0, w: 0 };
  let held = $state(false);
  let frame = 0;
  let last = 0;
  let spot = $state({ x: 0, w: 0, lift: 0, stretch: 0 });

  const buttons = () => [...(pane?.parentElement?.querySelectorAll("button") ?? [])];
  function place(b: HTMLElement) {
    const [box, bar] = [b.getBoundingClientRect(), pane.getBoundingClientRect()];
    return { x: box.left + box.width / 2 - bar.left, w: box.width };
  }

  function draw() {
    spot = { x: spring.x, w: spring.w, lift: spring.lift, stretch: Math.min(0.2, Math.abs(spring.vx) / 5200) };
  }

  function settle() {
    Object.assign(spring, target, { vx: 0, vw: 0, lift: 0 });
    moving = false;
    draw();
  }

  function step(now: number) {
    // Le pas est borné et découpé : le ressort reste stable même quand une image a du retard.
    const dt = Math.min(0.032, Math.max(0.004, (now - last) / 1000)) / 4;
    last = now;
    for (let i = 0; i < 4; i++) {
      spring.vx += ((target.x - spring.x) * 420 - spring.vx * 30) * dt;
      spring.x += spring.vx * dt;
      spring.vw += ((target.w - spring.w) * 420 - spring.vw * 34) * dt;
      spring.w += spring.vw * dt;
      spring.lift += ((held || Math.abs(target.x - spring.x) > 8 ? 1 : 0) - spring.lift) * dt * 14;
    }
    const away = Math.abs(target.x - spring.x);
    if (!held && away < 0.3 && Math.abs(spring.vx) < 4 && spring.lift < 0.03) {
      frame = 0;
      settle();
      return;
    }
    moving = held || away > 3 || Math.abs(spring.vx) > 60;
    draw();
    frame = requestAnimationFrame(step);
  }

  function run() {
    if (reducedMotion()) return settle();
    if (frame) return;
    last = performance.now();
    frame = requestAnimationFrame(step);
  }

  /** La pastille va à l'onglet ouvert ; aucun ne l'est sur une fiche. */
  function rest() {
    const open = buttons().find((b) => b.classList.contains("active"));
    const before = shown;
    shown = !!open;
    if (!open) return;
    target = place(open);
    if (before) run();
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
    let near: HTMLElement | undefined;

    const point = (b?: HTMLElement) => {
      near?.classList.remove("near");
      near = b;
      near?.classList.add("near");
    };
    const aim = (clientX: number) => {
      const x = clientX - pane.getBoundingClientRect().left;
      const all = buttons();
      const b = all.reduce((a, c) => (Math.abs(place(c).x - x) < Math.abs(place(a).x - x) ? c : a));
      point(b);
      target = { x: Math.max(lensWidth / 2, Math.min(size.w - lensWidth / 2, x)), w: place(b).w };
      run();
    };
    const down = (e: PointerEvent) => {
      if (!e.isPrimary || e.button) return;
      start = e.clientX;
      dragged = false;
    };
    const move = (e: PointerEvent) => {
      if (start === null || !e.isPrimary) return;
      if (!dragged && Math.abs(e.clientX - start) < 6) return;
      if (!dragged) {
        dragged = held = true;
        bar.setPointerCapture(e.pointerId);
        if (!shown) Object.assign(spring, place(buttons()[0]), { x: e.clientX - pane.getBoundingClientRect().left });
        shown = true;
      }
      aim(e.clientX);
    };
    const up = (e: PointerEvent) => {
      if (start === null || !e.isPrimary) return;
      start = null;
      if (!dragged) return;
      held = false;
      const chosen = near;
      point();
      // Le doigt levé ouvre l'onglet survolé ; un geste interrompu par le système n'ouvre rien.
      if (e.type === "pointerup") chosen?.click();
      rest();
    };
    bar.addEventListener("pointerdown", down);
    bar.addEventListener("pointermove", move);
    bar.addEventListener("pointerup", up);
    bar.addEventListener("pointercancel", up);

    const measure = () => {
      size = { w: pane.offsetWidth, h: pane.offsetHeight };
      lensWidth = Math.round(Math.min(150, Math.max(...buttons().map((b) => b.offsetWidth)) + 14));
      if (!held) {
        rest();
        settle();
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(pane);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      point();
      bar.removeEventListener("pointerdown", down);
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", up);
      bar.removeEventListener("pointercancel", up);
    };
  });
</script>

{#if filters}
  <svg width="0" height="0" aria-hidden="true">
    <!-- eslint-disable svelte/no-at-html-tags -- le contenu est calculé ici, sans rien du serveur -->
    {#each [filters.page, filters.lens] as f (f.id)}
      <filter id={f.id} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="0" y="0" width={f.w} height={f.h}>{@html f.markup}</filter>
    {/each}
  </svg>
{/if}
<div class="pane" class:tinted style:backdrop-filter={filters && `url("#${filters.page.id}")`} bind:this={pane}></div>
<div class="spot" class:gone={!shown || moving} style:width="{spot.w}px" style:transform="translateX({spot.x - spot.w / 2}px)"></div>
<div
  class="lens"
  class:on={shown && moving}
  style:width="{lensWidth}px"
  style:height="{LENS_HEIGHT}px"
  style:backdrop-filter={filters && `url("#${filters.lens.id}")`}
  style:transform="translateX({spot.x - lensWidth / 2}px) scale({(1 + 0.14 * spot.lift) * (1 + spot.stretch)}, {(1 + 0.14 * spot.lift) * (1 - spot.stretch * 0.7)})"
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
    background: #ffffff21;
    transition: opacity 0.2s;
  }

  .spot.gone {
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
      opacity 0.18s,
      visibility 0.18s;
  }

  .lens.on {
    visibility: visible;
    opacity: 1;
  }
</style>
