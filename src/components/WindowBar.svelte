<script lang="ts">
  // Barre de la fenêtre (Windows), transparente : on la glisse pour déplacer Maku, ses boutons sont dans le coin. Voir
  // lib/windowFrame.svelte.ts.
  import { onMount } from "svelte";
  import { closeWindow, dragWindow, frame, minimize, toggleMaximize, watchFrame } from "../lib/windowFrame.svelte";
  import { t } from "../lib/i18n";

  /** Page sans barre de recherche, qu'on a fait défiler : ce qui passe derrière s'efface vers le haut. */
  let { veiled = false }: { veiled?: boolean } = $props();

  onMount(watchFrame);
  const size = $derived(frame.maximized ? t("window.restore") : t("window.maximize"));

  /** Distance qui fait d'un clic un déplacement. */
  const SLOP = 4;
  let from: { x: number; y: number } | null = null;
  const onBar = (e: MouseEvent) => e.button === 0 && !(e.target as Element).closest("button");

  function move(e: PointerEvent) {
    if (!from) return;
    if (!(e.buttons & 1)) return void (from = null);
    if (Math.hypot(e.clientX - from.x, e.clientY - from.y) < SLOP) return;
    from = null;
    dragWindow();
  }
</script>

<svelte:window onpointermove={move} />

{#if !frame.fullscreen}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div
    class="win-bar"
    class:quiet={frame.quiet}
    class:veiled
    onpointerdown={(e) => (from = onBar(e) ? { x: e.clientX, y: e.clientY } : null)}
    ondblclick={(e) => onBar(e) && toggleMaximize()}
  >
    <!-- Hors du parcours au clavier, comme les boutons d'une fenêtre Windows : Alt+Espace et Alt+F4 y répondent. -->
    <button tabindex="-1" onclick={minimize} aria-label={t("window.minimize")} title={t("window.minimize")}>
      <span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M2 6h8" /></svg></span>
    </button>
    <button tabindex="-1" onclick={toggleMaximize} aria-label={size} title={size}>
      <span>
        <svg viewBox="0 0 12 12" aria-hidden="true">
          {#if frame.maximized}<rect x="1.5" y="3.5" width="7" height="7" rx="1.8" /><path d="M4 1.5h4.5a2 2 0 0 1 2 2V8" />{:else}<rect x="2" y="2" width="8" height="8" rx="2" />{/if}
        </svg>
      </span>
    </button>
    <button class="shut" tabindex="-1" onclick={closeWindow} aria-label={t("window.close")} title={t("window.close")}>
      <span><svg viewBox="0 0 12 12" aria-hidden="true"><path d="m2.5 2.5 7 7m0-7-7 7" /></svg></span>
    </button>
  </div>
{/if}

<style>
  /* Au-dessus de tout, fenêtres ouvertes comprises : Maku se déplace, se réduit et se ferme toujours. */
  .win-bar {
    position: fixed;
    inset: 0 0 auto;
    z-index: 950;
    display: flex;
    justify-content: flex-end;
    height: var(--win-bar);
    /* Au-dessus du menu de gauche, qui monte jusqu'en haut, elle s'arrête à ses premiers boutons ; ailleurs, le fondu
       dépasse de 14 px. */
    clip-path: polygon(0 0, 100% 0, 100% calc(100% + 14px), var(--sidebar-w, 0px) calc(100% + 14px), var(--sidebar-w, 0px) 23px, 0 23px);
    transition: opacity 0.25s ease;
  }

  .win-bar::before {
    content: "";
    position: absolute;
    inset: 0 0 -14px var(--sidebar-w, 0px);
    background: linear-gradient(var(--bg) 40%, transparent);
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease;
  }

  .veiled::before {
    opacity: 0.92;
  }

  .quiet {
    opacity: 0;
    pointer-events: none;
  }

  /* Le bouton va jusqu'au bord de la fenêtre, pour l'atteindre sans viser ; seule sa pastille se voit. */
  button {
    position: relative;
    height: 100%;
    padding: 3px 2px;
    border: none;
    background: none;
    color: #fffd;
  }

  .shut {
    padding-right: 6px;
  }

  span {
    display: grid;
    place-items: center;
    width: 38px;
    height: 100%;
    border-radius: 999px;
    transition: background-color 0.15s;
  }

  button:hover {
    color: #fff;
  }

  button:hover span {
    background: #ffffff2b;
  }

  .shut:hover span {
    background: #d13438;
  }

  /* Lisibles aussi sur une image claire. */
  svg {
    width: 12px;
    height: 12px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.2;
    stroke-linecap: round;
    stroke-linejoin: round;
    filter: drop-shadow(0 0 2px #000a);
  }
</style>
