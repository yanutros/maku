<!-- L'écran autour des choix en rond (AvatarChoice) : le titre, les ronds, et les boutons dessous. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import ErrorCard from "./ErrorCard.svelte";

  let { title, note, error, children, actions }: { title: string; note?: string; error?: string | null; children: Snippet; actions: Snippet } = $props();
</script>

<div class="picker">
  <h1>{title}</h1>
  {#if note}<p class="muted">{note}</p>{/if}
  <div class="profiles">{@render children()}</div>
  {#if error}<ErrorCard message={error} />{/if}
  <div class="actions">{@render actions()}</div>
</div>

<style>
  .picker {
    display: flex;
    flex-direction: column;
    align-items: center;
    /* `safe` : une liste plus haute que l'écran (téléphone) défile au lieu d'être coupée en haut. */
    justify-content: safe center;
    gap: 8px;
    height: 100%;
    overflow-y: auto;
    padding: 48px 24px;
    text-align: center;
  }

  h1 {
    margin: 0 0 36px;
    font-size: 34px;
    font-weight: 700;
  }

  .profiles {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 36px 40px;
    /* Cinq par ligne. */
    max-width: 960px;
  }

  /* Téléphone : deux par ligne. */
  @media (max-width: 520px) {
    .picker {
      padding-inline: 16px;
    }

    .profiles {
      column-gap: 16px;
    }
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    justify-content: center;
    margin-top: 44px;
  }
</style>
