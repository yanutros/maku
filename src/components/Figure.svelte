<!-- Dessin au trait d'une page vide, qui répond à la souris (hairline). Immobile, il ne coûte rien. Au téléviseur, sans
     pointeur, ou si le dessin ne se charge pas : l'icône donnée en contenu. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { device } from "../lib/device";

  let { name, children }: { name: "drawer" | "loupe" | "plot" | "plug"; children: Snippet } = $props();

  let failed = $state(device.tv);

  function draw(node: HTMLElement) {
    let figure: { destroy: () => void } | null = null;
    let gone = false;
    import("../lib/figures")
      .then((all) => {
        if (!gone) figure = all[name](node, { theme: "dark" });
      })
      .catch(() => (failed = true));
    return {
      destroy() {
        gone = true;
        figure?.destroy();
      },
    };
  }
</script>

{#if failed}
  {@render children()}
{:else}
  <div class="figure" aria-hidden="true" data-figure={name} use:draw></div>
{/if}

<style>
  .figure {
    --hairline-plate: var(--bg);
    --hairline-hi: var(--accent);
    --hairline-edge: #ffffffb0;
    --hairline-mid: #ffffff59;
    --hairline-lo: #ffffff2e;
    width: min(280px, 70vw);
    aspect-ratio: 5 / 4;
    /* Le dessin laisse un vide sous lui, dans son cadre. */
    margin-bottom: -16px;
  }
</style>
