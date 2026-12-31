<!-- File d'attente de la musique, ouverte au-dessus de son lecteur (la barre, ou le lecteur flottant), et raccourcis du
     clavier pendant l'écoute : un seul des deux la porte à la fois. -->
<script lang="ts">
  import { formatClock } from "../lib/api";
  import { t } from "../lib/i18n";
  import { moveInQueue, mpv, next, player, previous, shown } from "../lib/player.svelte";
  import { reorder } from "../lib/reorder";

  let { open = $bindable() }: { open: boolean } = $props();

  /** À la souris, tirer un titre suffit ; au doigt, il faut d'abord le maintenir. */
  const mouse = matchMedia("(pointer: fine)").matches;

  // Raccourcis globaux tant qu'on ne tape pas dans un champ.
  function onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement;
    if (target.closest("input, select, textarea")) return;
    switch (e.key) {
      case " ":
        mpv("cycle", "pause");
        break;
      case "MediaPlayPause":
        mpv("cycle", "pause");
        break;
      case "MediaTrackNext":
        next();
        break;
      case "MediaTrackPrevious":
        previous();
        break;
      case "Escape":
        // Un menu ou une fenêtre par-dessus l'écran de lecture se ferme seul.
        if (document.querySelector('[role="menu"], [role="dialog"]')) return;
        if (open) open = false;
        else if (player.expanded) player.expanded = false;
        else return;
        break;
      default:
        return;
    }
    e.preventDefault();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <div class="queue">
    <div class="queue-head">
      {t("common.c1.queue")} <span class="muted">{shown().index + 1} / {shown().queue.length}</span>
      {#if shown().queue.length > 1}<span class="hint">{t(mouse ? "queue.dragHint" : "queue.reorderHint")}</span>{/if}
    </div>
    <!-- Glisser un titre (au doigt, le maintenir d'abord) : il change de place dans la file. -->
    <div class="queue-list" use:reorder={{ onmove: moveInQueue }}>
      {#each shown().queue as qt, i (qt.ratingKey + i)}
        <button class="q" data-index={i} class:current={i === shown().index} class:past={i < shown().index} onclick={() => mpv("set_property", "playlist-pos", i)}>
          {#if qt.cover}<img src={qt.cover} alt="" loading="lazy" />{:else}<span class="ph"></span>{/if}
          <span class="q-text">
            <span class="q-title">{qt.title}</span>
            <span class="q-sub">{qt.artist ?? ""}</span>
          </span>
          <span class="q-dur">{formatClock(qt.durationMs / 1000)}</span>
        </button>
      {/each}
    </div>
  </div>
{/if}

<style>
  .queue {
    /* Le cadre qui la porte laisse passer les clics vers la page : elle, non. */
    pointer-events: auto;
    position: absolute;
    right: 24px;
    bottom: calc(100% - 2px);
    width: 380px;
    max-height: min(60vh, 560px);
    display: flex;
    flex-direction: column;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-mid) 95%, transparent);
    backdrop-filter: blur(24px);
    box-shadow: 0 20px 48px #000b;
    animation: rise 0.18s var(--ease);
  }

  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(8px);
    }
  }

  .queue-head {
    padding: 14px 16px 10px;
    font-weight: 600;
  }

  .queue-head .hint {
    display: block;
    margin-top: 2px;
    color: var(--text-faint);
    font-size: 11px;
    font-weight: 400;
  }

  .queue-list {
    overflow-y: auto;
    padding: 0 8px 8px;
  }

  .q {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 6px 8px;
    border: none;
    border-radius: 10px;
    background: none;
    text-align: left;
  }

  .q:hover {
    background: #ffffff12;
  }

  .q.past {
    opacity: 0.5;
  }

  .q.current .q-title {
    color: var(--accent);
  }

  .q img,
  .ph {
    width: 40px;
    height: 40px;
    border-radius: 6px;
    object-fit: cover;
    background: var(--bg-elev);
  }

  .q-text {
    display: grid;
    min-width: 0;
  }

  .q-title,
  .q-sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .q-sub,
  .q-dur {
    color: var(--text-dim);
    font-size: 12px;
  }

  .q-dur {
    font-variant-numeric: tabular-nums;
  }
</style>
