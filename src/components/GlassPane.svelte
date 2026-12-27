<!-- Vitre d'une barre (navigation du téléphone, musique), posée dans une barre en position relative : la page se courbe
     derrière elle, et la lumière accroche son bord. -->
<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { canBend, glassFilter, mapUrl, type Glass } from "../lib/liquidGlass";

  /** `name` distingue le filtre de chaque vitre ; `radius` : l'arrondi de ses coins (une pilule sans lui) ; `el` :
   *  l'élément, pour qui se mesure à lui. */
  let { name, radius, el = $bindable() }: { name: string; radius?: number; el?: HTMLDivElement } = $props();

  let size = $state({ w: 0, h: 0 });
  // Une barre plus haute est un verre plus épais : son bord bombé grandit avec elle. À petits
  // coins, il s'étend presque jusqu'au milieu : le verre se voit sur toute la barre, et son liseré
  // reste net. Pas au téléphone (pilules) : sa puce graphique est plus modeste.
  // Le lecteur flottant, plus haut, garde l'épaisseur de la barre.
  const thick = $derived(Math.min(size.h, 86));
  const glass = $derived<Glass>({ radius, rim: Math.round(thick * (radius ? 0.42 : 1 / 3)), bend: Math.round(thick * (radius ? 1.2 : 0.73)), crisp: radius && 14, blur: 2, saturation: 1.5, tones: "0 0.42 0.6" });

  // Le filtre a un nom par taille : la vitre ne le prend qu'une fois prêt, et en change quand il est refait.
  let filter = $state<{ id: string; w: number; h: number; markup: string } | null>(null);
  // Pendant qu'on redimensionne la fenêtre, un flou le remplace.
  const ready = $derived(filter?.w === size.w && filter.h === size.h);
  $effect(() => {
    const [{ w, h }, g] = [size, glass];
    if (!canBend() || !w) return;
    let stale = false;
    const build = () => mapUrl(w, h, g).then((map) => { if (!stale) filter = { id: `${name}-${w}-${h}-${g.blur}`, w, h, markup: glassFilter(map, w, h, g) }; }, () => {});
    const wait = setTimeout(build, untrack(() => filter) ? 150 : 0);
    return () => { stale = true; clearTimeout(wait); };
  });

  onMount(() => {
    const observer = new ResizeObserver(() => (size = { w: el!.offsetWidth, h: el!.offsetHeight }));
    observer.observe(el!);
    return () => observer.disconnect();
  });
</script>

{#if filter}
  <svg width="0" height="0" aria-hidden="true">
    <!-- eslint-disable-next-line svelte/no-at-html-tags -- le contenu est calculé ici, sans rien du serveur -->
    <filter id={filter.id} filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse" color-interpolation-filters="sRGB" x="0" y="0" width={filter.w} height={filter.h}>{@html filter.markup}</filter>
  </svg>
{/if}
<div class="pane" style:backdrop-filter={filter && ready ? `url("#${filter.id}")` : null} style:border-radius={radius && `${radius}px`} bind:this={el}></div>

<style>
  svg {
    position: absolute;
  }

  /* Le bord de la barre est transparent : la vitre le recouvre. */
  .pane {
    position: absolute;
    inset: -1px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-elev) 30%, transparent);
    -webkit-backdrop-filter: blur(7px) saturate(1.5) brightness(0.62);
    backdrop-filter: blur(7px) saturate(1.5) brightness(0.62);
    box-shadow:
      0 8px 26px #0006,
      0 1px 3px #0004;
    pointer-events: none;
  }

  /* Reflet du bord : la lumière vient d'en haut à gauche et ressort en bas à droite. */
  .pane::after {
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
</style>
