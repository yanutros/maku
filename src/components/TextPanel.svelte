<script lang="ts">
  // Texte entier d'une présentation (artiste, album, playlist) : une fenêtre par-dessus Maku flouté, comme les
  // notes de version.
  import { onMount } from "svelte";
  import { closeOnBack } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import Icon from "./Icon.svelte";

  let {
    eyebrow = "",
    title,
    image = null,
    round = false,
    text,
    onclose,
  }: { eyebrow?: string; title: string; image?: string | null; round?: boolean; text: string; onclose: () => void } = $props();

  let close = $state<HTMLButtonElement>();

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    close?.focus();
    const forget = closeOnBack(onclose);
    return () => {
      forget();
      before?.focus({ preventScroll: true });
    };
  });

  // Un seul bouton : la sélection ne part pas dans la page, derrière.
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Tab") return;
    e.preventDefault();
    close?.focus();
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="text-panel-title">
    <header>
      {#if image}<img src={image} alt="" class:round />{/if}
      <div class="titles">
        {#if eyebrow}<div class="eyebrow">{eyebrow}</div>{/if}
        <h2 id="text-panel-title">{title}</h2>
      </div>
      <button class="close" bind:this={close} onclick={onclose} aria-label={t("update.close")}><Icon name="x" size={18} /></button>
    </header>
    <div class="text">{text}</div>
  </div>
</div>

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom));
    background: #0a0b0d8c;
    backdrop-filter: blur(18px) saturate(1.2);
    animation: fade 0.25s ease-out;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(620px, 100%);
    max-height: min(680px, 100%);
    overflow: hidden;
    border: 1px solid #ffffff1f;
    border-radius: 28px;
    background: color-mix(in srgb, var(--bg-mid) 95%, transparent);
    box-shadow: 0 30px 80px #000c;
  }

  header {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 20px 22px 18px;
    border-bottom: 1px solid var(--border);
  }

  header img {
    flex: none;
    width: 52px;
    height: 52px;
    border-radius: 14px;
    object-fit: cover;
  }

  header img.round {
    border-radius: 50%;
  }

  .titles {
    flex: 1;
    min-width: 0;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  h2 {
    margin: 0;
    font-size: 20px;
    overflow-wrap: anywhere;
  }

  .close {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
  }

  .close:hover,
  .close:focus-visible {
    background: #ffffff14;
    color: var(--text);
  }

  .text {
    min-height: 0;
    padding: 18px 24px 24px;
    overflow-y: auto;
    overscroll-behavior: contain;
    color: #ffffffd8;
    font-size: 15px;
    line-height: 1.65;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }
</style>
