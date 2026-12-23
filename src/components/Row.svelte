<script lang="ts">
  import { smooth } from "../lib/motion";
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";

  // `large` : grandes jaquettes qui grandissent avec la fenêtre (rangées de musique). `tiles` : tuiles (genres, studios).
  // `onmore` : bouton « Tout voir ».
  let {
    title,
    wide = false,
    large = false,
    tiles = false,
    onmore,
    children,
  }: { title: string; wide?: boolean; large?: boolean; tiles?: boolean; onmore?: () => void; children: Snippet } = $props();

  let scroller = $state<HTMLElement>();
  let atStart = $state(true);
  let atEnd = $state(false);

  function update() {
    if (!scroller) return;
    atStart = scroller.scrollLeft <= 4;
    atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 4;
  }

  function scrollBy(dir: number) {
    scroller?.scrollBy({ left: dir * scroller.clientWidth * 0.85, behavior: smooth() });
  }

  $effect(() => {
    update();
  });
</script>

<section>
  <div class="head over-rows">
    <h2>{title}</h2>
    {#if onmore}
      <button class="see-all" onclick={onmore} aria-label={t("discover.seeAllOf", { title })}>{t("discover.seeAll")} <Icon name="chevronRight" size={15} /></button>
    {/if}
    <div class="arrows">
      <button class="btn round" disabled={atStart} onclick={() => scrollBy(-1)} aria-label={t("common.c1.previous")}>
        <Icon name="chevronLeft" size={18} />
      </button>
      <button class="btn round" disabled={atEnd} onclick={() => scrollBy(1)} aria-label={t("common.c1.next")}>
        <Icon name="chevronRight" size={18} />
      </button>
    </div>
  </div>
  <div class="scroller bleed-fade" class:wide class:large class:tiles bind:this={scroller} onscroll={update} data-nav-row>
    {@render children()}
  </div>
</section>

<style>
  section {
    margin-top: 28px;
  }

  /* Téléviseur : la télécommande fait défiler la rangée, les flèches seraient des étapes inutiles. */
  :global(html.tv) .arrows {
    display: none;
  }

  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 12px;
  }

  h2 {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
  }

  .arrows {
    display: flex;
    gap: 6px;
  }

  /* « Tout voir » : contre les flèches, au bout de la ligne. */
  .see-all {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 32px;
    margin: 0 10px 0 auto;
    padding: 0 8px 0 14px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font-size: 14px;
    font-weight: 600;
    white-space: nowrap;
  }

  .see-all:hover {
    background: #ffffff14;
    color: var(--text);
  }

  :global(html.phone) .see-all {
    margin-right: -8px;
  }

  .arrows .btn {
    width: 32px;
    height: 32px;
  }

  .scroller {
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 160px;
    gap: 18px;
    overflow-x: auto;
    /* Marge pour la carte soulevée au survol (4 px), son liseré (2 px) et son ombre, sinon rognés par le défilement. */
    padding: 16px var(--bleed, 8px) 44px;
    margin: -16px calc(-1 * var(--bleed, 8px)) -38px;
    scrollbar-width: none;
  }

  .scroller::-webkit-scrollbar {
    display: none;
  }

  .scroller.wide {
    grid-auto-columns: 300px;
  }

  /* Genres, studios et diffuseurs. */
  .scroller.tiles {
    grid-auto-columns: 250px;
  }

  .scroller.large {
    grid-auto-columns: clamp(180px, 15vw, 300px);
    gap: 22px;
  }

  /* Téléphone : un peu plus de trois affiches par largeur, défilement au doigt, pas de flèches. */
  :global(html.phone) section {
    margin-top: 22px;
  }

  :global(html.phone) h2 {
    font-size: 17px;
    font-weight: 700;
  }

  :global(html.phone) .arrows {
    display: none;
  }

  :global(html.phone) .scroller {
    grid-auto-columns: calc((100vw - 32px - 20px) / 3.15);
    gap: 10px;
    /* En haut, la place de la carte touchée, soulevée de 4 px avec son liseré de 2 px (sinon rognée). */
    padding: 10px 16px 8px;
    margin: -10px -16px -4px;
    scroll-padding: 0 16px;
    scroll-snap-type: x proximity;
  }

  :global(html.phone) .scroller > :global(*) {
    scroll-snap-align: start;
  }

  :global(html.phone) .scroller.wide {
    grid-auto-columns: calc((100vw - 32px - 10px) / 1.6);
  }

  :global(html.phone) .scroller.tiles {
    grid-auto-columns: calc((100vw - 32px - 10px) / 2.2);
  }

  :global(html.phone) .scroller.large {
    grid-auto-columns: calc((100vw - 32px - 10px) / 2.3);
  }
</style>
