<script lang="ts">
  import { onMount } from "svelte";
  import { errorText } from "../lib/api";
  import { nav, toast } from "../lib/nav.svelte";
  import { removeFromPlaylist } from "../lib/playlistEdit";
  import { t } from "../lib/i18n";

  /**
   * Confirmation avant de retirer un titre d'une playlist : la croix est à côté du menu « ⋮ », un clic à côté
   * suffirait. « Annuler » est choisi d'office : Entrée, ou un second OK sur la télécommande, ne retire rien.
   */
  const item = nav.removingFor!;
  const returnTo = document.activeElement as HTMLElement | null;
  let cancel = $state<HTMLButtonElement>();

  // Fermée par la touche Retour aussi (App.svelte) : la sélection revient dans tous les cas d'où elle venait.
  onMount(() => {
    cancel?.focus();
    return () => returnTo?.focus();
  });

  const close = () => (nav.removingFor = null);

  async function remove() {
    // D'abord la sélection sur la ligne : la page la passe à la suivante quand celle-ci part.
    returnTo?.focus();
    close();
    try {
      await removeFromPlaylist(item);
      toast(t("playlist.removed", { title: item.title }));
    } catch (e) {
      toast(errorText(e), true);
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="remove-title" aria-describedby="remove-text">
  <h2 id="remove-title">{t("playlist.removeTitle")}</h2>
  <p id="remove-text" class="muted">{t("playlist.removeText", { title: item.title })}</p>
  <div class="actions">
    <button class="btn" onclick={close} bind:this={cancel}>{t("common.c1.cancel")}</button>
    <button class="btn danger" onclick={remove}>{t("playlist.removeConfirm")}</button>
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
