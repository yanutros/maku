<script lang="ts">
  // « Chercher partout » : juste après le champ de la barre du haut, quand la recherche se limite à une page.
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";
  import { go } from "../lib/nav.svelte";
  import { inTopbar } from "../lib/topbar.svelte";

  let { query }: { query: string } = $props();
</script>

<button class="btn everywhere" use:inTopbar={"tools"} onclick={() => go({ name: "search", query })}><Icon name="search" size={16} /> {t("search.everywhere")}</button>

<style>
  /* La même pilule que le champ de recherche, son voisin. */
  .everywhere {
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    font-size: 14px;
  }
</style>
