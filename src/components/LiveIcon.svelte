<!-- Icône du menu de gauche, sur ordinateur : une de ses parties fait un petit geste quand la souris arrive sur son
     entrée (Sidebar.svelte pose alors la classe `go`). Mêmes tracés que Icon.svelte : au repos, rien ne les distingue. -->
<script lang="ts" module>
  import { PATHS, type IconName } from "./Icon.svelte";

  /** Le geste de chaque icône, et les tracés qui le font (rang de leur « M » dans le dessin ; toute l'icône sans rang). */
  const MOVES: Partial<Record<IconName, { move: string; parts?: number[] }>> = {
    search: { move: "look" },
    home: { move: "hop" },
    download: { move: "fall", parts: [0] },
    film: { move: "reel", parts: [3, 4, 5, 6, 7, 8] },
    tv: { move: "lit", parts: [0] },
    music: { move: "sway" },
    book: { move: "page", parts: [1] },
    compass: { move: "spin", parts: [1] },
    calendar: { move: "lift", parts: [2, 3] },
    stats: { move: "grow", parts: [0, 1, 2] },
    server: { move: "blink", parts: [2, 3] },
    sliders: { move: "slide", parts: [6, 7, 8] },
    inbox: { move: "lift", parts: [0] },
    chevronRight: { move: "nudge" },
  };
</script>

<script lang="ts">
  let { name }: { name: IconName } = $props();

  const strokes = $derived(PATHS[name].split(/(?=M)/));
  const gesture = $derived(MOVES[name]);
  const moves = (i: number) => !!gesture && (!gesture.parts || gesture.parts.includes(i));
  // La page du livre se tourne au-dessus de celle qui reste.
  const still = $derived(strokes.filter((_, i) => !moves(i) || name === "book").join(""));
  const moving = $derived(strokes.filter((_, i) => moves(i)).join(""));
</script>

<svg class="live" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  {#if still}<path d={still} />{/if}
  {#if moving}<path class={gesture?.move} d={moving} />{/if}
</svg>

<style>
  path {
    transform-box: view-box;
    transform-origin: 12px 12px;
  }

  .live:global(.go) {
    overflow: visible;
  }

  .live:global(.go) .look { animation: look 0.6s ease-in-out; }
  .live:global(.go) .hop { animation: hop 0.5s ease-in-out; }
  .live:global(.go) .fall { animation: fall 0.6s ease-in-out; }
  .live:global(.go) .reel { animation: reel 0.6s ease-in-out; }
  .live:global(.go) .lit { animation: lit 0.5s ease-out; }
  .live:global(.go) .sway { animation: sway 0.6s ease-in-out; }
  .live:global(.go) .page { animation: page 0.7s ease-in-out; }
  .live:global(.go) .spin { animation: spin 0.8s ease-in-out; }
  .live:global(.go) .lift { animation: lift 0.5s ease-in-out; }
  .live:global(.go) .blink { animation: blink 0.7s ease-in-out; }
  .live:global(.go) .slide { animation: slide 0.6s ease-in-out; }
  .live:global(.go) .nudge { animation: nudge 0.45s ease-in-out; }

  .live:global(.go) .grow {
    transform-origin: 12px 20px;
    animation: grow 0.6s ease-out;
  }

  @keyframes look {
    25% { transform: translate(-3px, -1px); }
    60% { transform: translate(2px, 2px); }
  }

  @keyframes hop {
    40% { transform: translateY(-3px); }
    75% { transform: translateY(1px); }
  }

  @keyframes fall {
    45% { transform: translateY(4px); }
    70% { transform: translateY(-1px); }
  }

  /* Un cran de pellicule : les perforations suivantes prennent la place des précédentes. */
  @keyframes reel {
    to { transform: translateY(4px); }
  }

  @keyframes lit {
    0% { transform: scaleY(0.1); }
    60% { transform: scaleY(1.12); }
  }

  @keyframes sway {
    30% { transform: translateY(-3px) rotate(-7deg); }
    65% { transform: rotate(5deg); }
  }

  @keyframes page {
    50% { transform: scaleX(-1); }
  }

  @keyframes spin {
    40% { transform: rotate(200deg); }
    75% { transform: rotate(340deg); }
    to { transform: rotate(360deg); }
  }

  @keyframes lift {
    50% { transform: translateY(-3px); }
  }

  @keyframes grow {
    0% { transform: scaleY(0.2); }
    70% { transform: scaleY(1.12); }
  }

  @keyframes blink {
    25%, 75% { opacity: 0; }
    50% { opacity: 1; }
  }

  @keyframes slide {
    30% { transform: translateY(-3px); }
    70% { transform: translateY(2px); }
  }

  @keyframes nudge {
    50% { transform: translateX(3px); }
  }
</style>
