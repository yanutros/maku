<script lang="ts">
  // Confirmation d'une action longue ou sans retour sur une bibliothèque : métadonnées, corbeille, suppression.
  import { onMount } from "svelte";
  import { api, errorText } from "../lib/api";
  import { closeOnBack, nav, toast } from "../lib/nav.svelte";
  import { libraryActions, libraryChanged } from "../lib/libraryAdmin";
  import ErrorCard from "./ErrorCard.svelte";
  import { t } from "../lib/i18n";

  const { section, action } = nav.libraryConfirm!;
  const { plex } = libraryActions();
  const TEXTS = {
    metadata: {
      title: plex ? t("libraryMenu.metadata") : t("libraryMenu.missingMetadata"),
      text: plex ? t("libraryMenu.metadataText", { title: section.title }) : t("libraryMenu.missingMetadataText", { title: section.title }),
      button: t("libraryMenu.start"),
      done: t("libraryMenu.metadataStarted", { title: section.title }),
    },
    emptyTrash: {
      title: t("dashboard.emptyTrash"),
      text: t("libraryMenu.trashText", { title: section.title }),
      button: t("libraryMenu.empty"),
      done: t("dashboard.trashEmptied", { title: section.title }),
    },
    delete: {
      title: t("libraryMenu.deleteTitle", { title: section.title }),
      text: t("libraryMenu.deleteText"),
      button: t("libraryMenu.delete"),
      done: t("libraryMenu.deleted", { title: section.title }),
    },
  };
  const texts = TEXTS[action];

  let busy = $state(false);
  let error = $state<string | null>(null);
  let cancel = $state<HTMLButtonElement>();
  onMount(() => cancel?.focus());

  function close() {
    if (!busy) nav.libraryConfirm = null;
  }
  $effect(() => closeOnBack(close));

  async function confirm() {
    busy = true;
    error = null;
    try {
      await api.libraryAction(section.key, action);
    } catch (e) {
      error = errorText(e);
      busy = false;
      return;
    }
    toast(texts.done);
    nav.libraryConfirm = null;
    if (action === "delete") libraryChanged(section.key);
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}>
  <div class="dialog" onclick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true" aria-label={texts.title} tabindex="-1">
    <h2>{texts.title}</h2>
    <p>{texts.text}</p>
    {#if error}<ErrorCard message={error} />{/if}
    <div class="actions">
      <button class="btn" bind:this={cancel} disabled={busy} onclick={close}>{t("request.cancel")}</button>
      <button class="btn" class:primary={action !== "delete"} class:danger={action === "delete"} disabled={busy} onclick={confirm}>{texts.button}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 62;
    display: grid;
    place-items: center;
    background: #000a;
  }

  .dialog {
    width: min(460px, 92vw);
    padding: 8px 24px 20px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg-elev);
  }

  h2 {
    margin: 12px 0 8px;
  }

  p {
    margin: 0;
    color: var(--text-dim);
    line-height: 1.5;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }
</style>
