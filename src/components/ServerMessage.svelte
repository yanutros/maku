<script lang="ts">
  // Message de l'administrateur d'un serveur Jellyfin ou Emby envoyé sans durée : il attend « OK », au milieu de
  // l'écran, par-dessus tout le reste (film compris). Avec une durée, c'est une carte (voir `notify`).
  import { nav, onBack } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import Icon from "./Icon.svelte";

  /** `film` : l'image d'un film ne se floute pas (elle est dessinée sous la page) ; le fond est plus sombre. */
  let { film = false }: { film?: boolean } = $props();

  const message = $derived(nav.serverMessages[0]);
  let ok = $state<HTMLButtonElement>();
  let text = $state<HTMLElement>();
  let shownAt = 0;

  /** Une touche ou un clic parti juste avant que le panneau n'arrive ne le ferme pas sans qu'on l'ait lu. */
  function close() {
    if (performance.now() - shownAt < 600) return;
    nav.serverMessages.shift();
  }

  // Toutes les touches sont pour lui : la télécommande ne pilote ni le film ni la page derrière. Celles du son et de la
  // lecture passent.
  function onKey(e: KeyboardEvent) {
    if (e.key.startsWith("Media") || e.key.startsWith("Audio")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    ok?.focus({ preventScroll: true });
    if (e.repeat) {
      if (!e.key.startsWith("Arrow")) return;
    } else if (["Enter", " ", "Escape"].includes(e.key)) return close();
    // Long message : les flèches le font défiler.
    if (e.key === "ArrowDown" || e.key === "ArrowUp") text?.scrollBy({ top: e.key === "ArrowDown" ? 80 : -80 });
  }

  $effect(() => {
    if (!message) return;
    shownAt = performance.now();
    const before = document.activeElement;
    ok?.focus({ preventScroll: true });
    const off = onBack(() => {
      close();
      return true;
    }, true);
    addEventListener("keydown", onKey, true);
    return () => {
      off();
      removeEventListener("keydown", onKey, true);
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  });
</script>

{#if message}
  <div class="server-backdrop" class:film>
    {#key message}
      <div class="panel" role="alertdialog" aria-modal="true" aria-labelledby="server-message-title" aria-describedby="server-message-text">
        <span class="icon"><Icon name="message" size={26} /></span>
        <h2 id="server-message-title">{message.title ?? t("player.serverMessage", { server: message.server })}</h2>
        {#if message.title}<p class="server">{message.server}</p>{/if}
        <p class="text" id="server-message-text" bind:this={text}>{message.text}</p>
        <button class="btn primary" bind:this={ok} onclick={close}>{t("player.ok")}</button>
      </div>
    {/key}
  </div>
{/if}

<style>
  /* Le reste de Maku, flouté derrière (y compris sur téléviseur : voir app.css). */
  .server-backdrop {
    position: fixed;
    inset: 0;
    z-index: 1100;
    display: grid;
    place-items: center;
    padding: max(20px, var(--safe-top)) 20px max(20px, var(--safe-bottom));
    background: #0a0b0d8c;
    backdrop-filter: blur(18px) saturate(1.2);
    cursor: default;
    animation: fade 0.25s ease-out;
  }

  .server-backdrop.film {
    background: #0a0b0dc7;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  .panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: min(480px, 100%);
    max-height: 100%;
    padding: 28px;
    border: 1px solid #ffffff1f;
    border-radius: 28px;
    background: color-mix(in srgb, var(--bg-mid) 95%, transparent);
    box-shadow: 0 30px 80px #000c;
    text-align: center;
  }

  .icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  h2 {
    margin: 16px 0 0;
    font-size: 21px;
    overflow-wrap: anywhere;
  }

  .server {
    margin: 4px 0 0;
    color: var(--text-dim);
    font-size: 13px;
  }

  .text {
    min-height: 0;
    margin: 12px 0 24px;
    overflow-y: auto;
    font-size: 16px;
    line-height: 1.5;
    white-space: pre-line;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }

  .btn {
    flex: none;
    justify-content: center;
    min-width: 140px;
    border-radius: 999px;
  }

  /* Lu du canapé. */
  :global(html.tv) .panel {
    width: 760px;
    padding: 44px;
  }

  :global(html.tv) h2 {
    font-size: 34px;
  }

  :global(html.tv) .server {
    font-size: 20px;
  }

  :global(html.tv) .text {
    margin: 18px 0 32px;
    font-size: 26px;
  }

  :global(html.tv) .btn {
    min-width: 200px;
    font-size: 22px;
  }
</style>
