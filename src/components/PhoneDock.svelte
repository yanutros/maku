<!-- Téléphone, bas de l'écran : une seule place pour la barre de navigation et la barre de musique. Lancer une musique
     amène la sienne ; un glissé, à gauche comme à droite et sans fin, passe de l'une à l'autre ; l'arrêt rend la place à
     la navigation. -->
<script lang="ts">
  import { untrack } from "svelte";
  import type { Section } from "../lib/api";
  import { flight, TICK, type Motion } from "../lib/glassMotion";
  import { t } from "../lib/i18n";
  import { reducedMotion } from "../lib/motion";
  import { floatPlayer } from "../lib/floatPlayer.svelte";
  import { phoneDock, smoothScreen } from "../lib/phoneDock";
  import { player } from "../lib/player.svelte";
  import MusicBar from "./MusicBar.svelte";
  import PhoneTabs from "./PhoneTabs.svelte";

  let { sections, listening }: { sections: Section[]; listening: boolean } = $props();

  let page = $state<"nav" | "music">(untrack(() => (listening ? "music" : "nav")));
  let moving = $state(false);
  let dock: HTMLDivElement;
  let nav: HTMLDivElement;
  let music = $state<HTMLDivElement>();

  // Place de la barre montrée : 0 au repos. L'autre la suit, une largeur d'écran plus loin, du côté qui se découvre.
  let at: Motion = { x: 0, vx: 0, lift: 0 };
  let trip: { path: Motion[]; plays: Animation[] } | null = null;
  const width = () => dock.offsetWidth;
  const shift = (x: number) => `translateX(${x}px)`;

  /** Les deux barres et leur place, `side` étant le côté d'où vient celle qu'on montre. */
  function places(side: number): [HTMLElement, (x: number) => string][] {
    const [shown, other] = page === "music" ? [music, nav] : [nav, listening ? music : undefined];
    const w = width();
    const list: [HTMLElement, (x: number) => string][] = [];
    if (shown) list.push([shown, shift]);
    if (other) list.push([other, (x) => shift(x - side * w)]);
    return list;
  }

  function draw() {
    for (const [el, place] of places(at.x < 0 ? -1 : 1)) el.style.transform = place(at.x);
  }

  /** Arrête le trajet, les barres restant où elles sont à cet instant. */
  function halt() {
    if (!trip) return;
    const { path, plays } = trip;
    trip = null;
    at = path[Math.min(path.length - 1, Math.round(Number(plays[0]?.currentTime ?? 0) / 1000 / TICK))];
    draw();
    for (const p of plays) p.cancel();
  }

  function settle() {
    halt();
    at = { x: 0, vx: 0, lift: 0 };
    for (const el of [nav, music]) if (el) el.style.transform = "";
    moving = false;
    smoothScreen(false);
  }

  /** La barre montrée glisse jusqu'à sa place, l'autre sort. Un trajet calculé d'avance, joué par la puce graphique. */
  function glide() {
    if (reducedMotion()) return settle();
    halt();
    smoothScreen(true);
    moving = true;
    const { path } = flight(at, 0);
    const duration = (path.length - 1) * TICK * 1000;
    const plays = places(at.x < 0 ? -1 : 1).map(([el, place]) => el.animate(path.map((m) => ({ transform: place(m.x) })), duration));
    trip = { path, plays };
    plays[0].onfinish = settle;
  }

  /** Montre l'autre barre, qui entre par la droite. */
  function show(next: "nav" | "music", side = 1) {
    if (page === next) return;
    halt();
    page = next;
    at = { x: side * width(), vx: 0, lift: 0 };
    glide();
  }

  // Une musique lancée (la première, ou une autre pendant l'écoute) montre sa barre ; arrêtée, la navigation revient.
  // Le lecteur flottant remis en barre (voir floatPlayer) la montre aussi.
  let known = untrack(() => player.launches);
  let heard = untrack(() => listening);
  $effect(() => {
    phoneDock.shared = listening;
    const launched = player.launches !== known || (listening && !heard);
    known = player.launches;
    heard = listening;
    void music;
    untrack(() => {
      if (!listening) show("nav", -1);
      else if (launched && music) show("music");
      else if (launched) known = -1;
    });
    return () => { phoneDock.shared = false; };
  });

  /** À l'arrêt, la barre de musique sort du même pas que la navigation entre. */
  function leave(_: Element) {
    if (page !== "music" || reducedMotion()) return { duration: 0 };
    const w = width();
    const { path } = flight({ x: -w, vx: 0, lift: 0 }, 0);
    return { duration: (path.length - 1) * TICK * 1000, css: (_: number, u: number) => `transform: ${shift(path[Math.round(u * (path.length - 1))].x + w)}` };
  }

  // ---------- Le doigt ----------
  let start: { x: number; y: number } | null = null;
  let base = 0;
  let sliding = false;
  /** Un glissé n'est pas un appui sur le bouton d'où il part. */
  let slid = false;
  let last = { x: 0, time: 0 };

  function down(e: PointerEvent) {
    if (!listening || !e.isPrimary || e.button) return;
    start = { x: e.clientX, y: e.clientY };
    slid = false;
    if (!reducedMotion()) smoothScreen(true);
  }

  function move(e: PointerEvent) {
    if (!start || !e.isPrimary || phoneDock.grabbed || floatPlayer.dragging) return;
    const dx = e.clientX - start.x;
    if (!sliding) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(e.clientY - start.y)) return;
      sliding = slid = moving = true;
      dock.setPointerCapture(e.pointerId);
      halt();
      base = at.x - Math.sign(dx) * 8;
      last = { x: e.clientX, time: e.timeStamp };
      at.vx = 0;
    }
    const dt = (e.timeStamp - last.time) / 1000;
    const speed = dt > 0 ? (e.clientX - last.x) / dt : at.vx;
    if (dt > 0) last = { x: e.clientX, time: e.timeStamp };
    at = { x: Math.max(-width(), Math.min(width(), base + dx)), vx: at.vx * 0.4 + speed * 0.6, lift: 0 };
    draw();
  }

  function up(e: PointerEvent) {
    if (!start || !e.isPrimary) return;
    start = null;
    if (!sliding) {
      if (!trip) smoothScreen(false);
      return;
    }
    sliding = false;
    setTimeout(() => (slid = false), 50);
    // Le doigt s'est arrêté avant de se lever : plus d'élan.
    if (e.timeStamp - last.time > 80) at.vx = 0;
    at.vx = Math.max(-1800, Math.min(1800, at.vx));
    const { x, vx } = at;
    const passes = e.type === "pointerup" && listening && x !== 0 && (Math.abs(vx) > 300 ? vx > 0 === x > 0 : Math.abs(x) > width() * 0.3);
    if (passes) {
      page = page === "nav" ? "music" : "nav";
      at.x = x - Math.sign(x) * width();
    }
    glide();
  }

  function click(e: MouseEvent) {
    if (!slid) return;
    e.stopPropagation();
    e.preventDefault();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="phone-dock" class:shared={listening} bind:this={dock} onpointerdown={down} onpointermove={move} onpointerup={up} onpointercancel={up} onclickcapture={click}>
  <div class="slot" class:off={page !== "nav" && !moving} bind:this={nav}><PhoneTabs {sections} /></div>
  {#if listening}
    <div class="slot" class:off={page !== "music" && !moving} bind:this={music} out:leave><MusicBar /></div>
    <!-- Deux points : il y a une autre barre à côté. C'est aussi le bouton des lecteurs d'écran, qui ne glissent pas. -->
    <button class="dots" onclick={() => show(page === "nav" ? "music" : "nav")} aria-label={t(page === "nav" ? "phone.dock.music" : "phone.dock.nav")}>
      <span class:on={page === "nav"}></span><span class:on={page === "music"}></span>
    </button>
  {/if}
</div>

<style>
  /* Une pilule qui flotte sur le bas de la page, laquelle défile derrière elle et garde sa fin au-dessus (--phone-tabs,
     app.css). Au-dessus aussi des fonds fixés des pages (Statistiques, fiches). Autour des barres, c'est la page. */
  .phone-dock {
    position: absolute;
    right: 0;
    bottom: calc(var(--safe-bottom) + 10px);
    left: 0;
    z-index: 30;
    height: 58px;
    /* La barre qui sort et la lueur de la pochette n'élargissent pas la page : elle glisserait de côté. */
    overflow-x: clip;
    pointer-events: none;
  }

  .slot {
    position: absolute;
    inset: 0;
  }

  .slot > :global(*) {
    pointer-events: auto;
  }

  /* Celle qu'on ne voit pas ne se touche pas, ne se lit pas et n'a rien à calculer. */
  .slot.off {
    visibility: hidden;
  }

  .shared .slot {
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }

  .shared .slot > :global(*) {
    touch-action: none;
  }

  .dots {
    position: absolute;
    top: 100%;
    left: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    width: 56px;
    height: 10px;
    padding: 0;
    border: none;
    background: none;
    pointer-events: auto;
    transform: translateX(-50%);
  }

  .dots span {
    width: 4px;
    height: 4px;
    border-radius: 999px;
    background: #fff;
    opacity: 0.35;
    transition:
      width 0.25s var(--ease),
      opacity 0.25s;
  }

  .dots .on {
    width: 12px;
    opacity: 0.9;
  }
</style>
