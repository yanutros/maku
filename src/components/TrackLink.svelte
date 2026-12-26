<script lang="ts">
  // Titre, artiste ou album d'une ligne de musique : sur ordinateur, un clic sur le texte ouvre sa page ; ailleurs sur
  // la ligne, le clic lance le titre. Au téléphone, à la tablette et à la télé, toute la ligne lance le titre : ces
  // pages s'ouvrent depuis la lecture en cours et le menu « ⋮ ».
  import { device } from "../lib/device";
  import { go } from "../lib/nav.svelte";

  let { to, text }: { /** Page à ouvrir ; absente : texte simple. */ to?: string | null; text: string } = $props();

  const link = $derived(!!to && !device.tv && !device.phone && !device.tablet);

  function open(e: MouseEvent) {
    e.stopPropagation();
    go({ name: "item", ratingKey: to! });
  }
</script>

<!-- Dans le bouton de la ligne : hors du parcours au clavier, qui a les mêmes pages dans le menu « ⋮ ». -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
{#if link}<span class="link" onclick={open}>{text}</span>{:else}{text}{/if}

<style>
  .link {
    cursor: pointer;
  }

  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
