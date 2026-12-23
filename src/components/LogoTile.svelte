<script lang="ts">
  import type { DiscoverCompany } from "../lib/api";

  // Studio ou diffuseur de la page Découvrir : son logo, blanc sur un panneau sombre ; son nom, sans logo.
  let { company, onclick }: { company: DiscoverCompany; onclick: () => void } = $props();

  let failed = $state(false);
</script>

<button class="tile" {onclick} aria-label={company.name}>
  {#if company.logo && !failed}
    <img src={company.logo} alt="" loading="lazy" onerror={() => (failed = true)} />
  {:else}
    <span>{company.name}</span>
  {/if}
</button>

<style>
  .tile {
    position: relative;
    display: grid;
    place-items: center;
    aspect-ratio: 2 / 1;
    min-width: 0;
    padding: 0 16%;
    overflow: hidden;
    border: none;
    border-radius: 18px;
    background: linear-gradient(160deg, var(--bg-hover), var(--bg-elev) 70%);
    box-shadow:
      0 6px 18px #0006,
      inset 0 0 0 1px #ffffff14;
    transition:
      transform 0.25s var(--ease),
      box-shadow 0.25s var(--ease);
  }

  .tile:hover,
  .tile:focus-visible {
    transform: translateY(-4px);
    box-shadow:
      0 0 0 2px var(--accent),
      0 14px 28px #000a;
    outline: none;
  }

  /* Placée en absolu : dans la grille, un logo carré ou haut gardait sa hauteur d'origine et sortait de la carte. */
  img {
    position: absolute;
    top: 25%;
    left: 16%;
    width: 68%;
    height: 50%;
    object-fit: contain;
  }

  span {
    overflow: hidden;
    max-width: 100%;
    color: var(--text);
    font-size: 17px;
    font-weight: 700;
    text-overflow: ellipsis;
  }

  :global(html.phone) .tile {
    border-radius: 14px;
  }
</style>
