<script lang="ts">
  import { onMount } from "svelte";
  import { api, errorText } from "../lib/api";
  import { back, closeOnBack, nav, reload, toast } from "../lib/nav.svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import { t } from "../lib/i18n";

  /**
   * Confirmation avant de supprimer un morceau, un album (leurs fichiers partent du disque du serveur) ou une playlist.
   * « Annuler » est choisi d'office : Entrée ne supprime rien.
   */
  const item = nav.deleting!;
  const texts = {
    track: { title: t("deleteTitle.track"), text: t("deleteTitle.trackText", { title: item.title }) },
    album: { title: t("deleteTitle.album"), text: t("deleteTitle.albumText", { title: item.title }) },
    playlist: { title: t("deleteTitle.playlist"), text: t("deleteTitle.playlistText", { title: item.title }) },
  }[item.kind as "track" | "album" | "playlist"];

  let busy = $state(false);
  let error = $state<string | null>(null);
  let cancel = $state<HTMLButtonElement>();
  onMount(() => cancel?.focus());

  function close() {
    if (!busy) nav.deleting = null;
  }
  $effect(() => closeOnBack(close));

  async function confirm() {
    busy = true;
    error = null;
    try {
      await api.deleteTitle(item.ratingKey);
    } catch (e) {
      error = errorText(e);
      busy = false;
      return;
    }
    nav.deleting = null;
    toast(t("deleteTitle.done", { title: item.title }));
    // Sa propre page n'existe plus ; ailleurs, la liste se relit sans lui.
    if (nav.view.name === "item" && nav.view.ratingKey === item.ratingKey) back();
    else reload();
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}></div>
<div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="delete-title" aria-describedby="delete-text">
  <h2 id="delete-title">{texts.title}</h2>
  <p id="delete-text" class="muted">{texts.text}</p>
  {#if error}<ErrorCard message={error} />{/if}
  <div class="actions">
    <button class="btn" bind:this={cancel} disabled={busy} onclick={close}>{t("common.c1.cancel")}</button>
    <button class="btn danger" disabled={busy} onclick={confirm}>{t("deleteTitle.confirm")}</button>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: #000a;
  }

  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: grid;
    gap: 12px;
    width: min(440px, calc(100vw - 32px));
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  h2 {
    margin: 0;
    font-size: 21px;
  }

  p {
    margin: 0;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 6px;
  }

  .danger {
    color: var(--danger);
  }
</style>
