<!-- Progression du morceau, à saisir pour avancer : dans la barre de musique et dans le lecteur flottant. -->
<script lang="ts">
  import { formatClock } from "../lib/api";
  import { t } from "../lib/i18n";
  import { ownGesture } from "../lib/ownGesture";
  import { mpv, player } from "../lib/player.svelte";

  let bar = $state<HTMLElement>();
  let dragging = $state(false);
  let hoverTime = $state<number | null>(null);
  let hoverX = $state(0);
  const progress = $derived(player.duration ? Math.min(100, (player.position / player.duration) * 100) : 0);

  function timeAt(clientX: number) {
    const rect = bar!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    hoverX = ratio * rect.width;
    return ratio * player.duration;
  }

  function onBarDown(e: PointerEvent) {
    dragging = true;
    player.scrubbing = true;
    bar!.setPointerCapture(e.pointerId);
    player.position = timeAt(e.clientX);
  }

  function onBarMove(e: PointerEvent) {
    hoverTime = timeAt(e.clientX);
    if (dragging) player.position = hoverTime;
  }

  function onBarUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    player.scrubbing = false;
    mpv("seek", timeAt(e.clientX), "absolute");
  }
</script>

<div class="scrub">
  <span class="t">{formatClock(player.position)}</span>
  <div
    class="seek"
    class:dragging
    bind:this={bar}
    use:ownGesture
    onpointerdown={onBarDown}
    onpointermove={onBarMove}
    onpointerup={onBarUp}
    onpointerleave={() => (hoverTime = null)}
    role="slider"
    tabindex="-1"
    aria-label={t("common.c1.position")}
    aria-valuemin={0}
    aria-valuemax={player.duration}
    aria-valuenow={player.position}
  >
    <div class="line"><div class="played" style:width="{progress}%"></div></div>
    <div class="knob" style:left="{progress}%"></div>
    {#if hoverTime !== null}<div class="hover-time" style:left="{hoverX}px">{formatClock(hoverTime)}</div>{/if}
  </div>
  <span class="t">-{formatClock(Math.max(0, player.duration - player.position))}</span>
</div>

<style>
  .scrub {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 48px;
    align-items: center;
    gap: 10px;
  }

  .t {
    color: #ffffff99;
    font-size: 11px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .t:first-child {
    text-align: right;
  }

  .seek {
    position: relative;
    height: 16px;
    display: flex;
    align-items: center;
    cursor: pointer;
    touch-action: none;
  }

  .line {
    width: 100%;
    height: 4px;
    overflow: hidden;
    border-radius: 2px;
    background: #ffffff2e;
    transition: height 0.15s;
  }

  .seek:hover .line,
  .seek.dragging .line {
    height: 6px;
  }

  .played {
    height: 100%;
    border-radius: 2px;
    background: linear-gradient(90deg, #ffffffcc, #fff);
  }

  .seek:hover .played,
  .seek.dragging .played {
    background: linear-gradient(90deg, var(--accent), var(--accent-hover));
  }

  .knob {
    position: absolute;
    width: 14px;
    height: 14px;
    margin-left: -7px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 8px #0009;
    transform: scale(0);
    transition: transform 0.15s var(--ease);
  }

  .seek:hover .knob,
  .seek.dragging .knob {
    transform: scale(1);
  }

  .hover-time {
    position: absolute;
    bottom: 20px;
    transform: translateX(-50%);
    padding: 3px 8px;
    border-radius: 999px;
    background: #000d;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  :global(.glass) .t {
    color: #ffffffe6;
    text-shadow: 0 0 4px #000a;
  }

  /* ---------- Barre du téléphone ---------- */

  /* La progression est un filet sous le titre et les boutons, détaché du bord de la carte, qui ne se touche pas
     (on avance dans le morceau depuis le lecteur plein écran, en touchant la pochette). */
  :global(html.phone .dock) .scrub {
    position: absolute;
    right: 24px;
    bottom: 7px;
    /* À l'aplomb du titre, à côté de la pochette. */
    left: 66px;
    display: block;
    pointer-events: none;
  }

  :global(html.phone .dock) .seek {
    height: 2px;
  }

  :global(html.phone .dock) .line {
    height: 2px;
    border-radius: 1px;
  }

  :global(html.phone .dock) :is(.t, .knob) {
    display: none;
  }
</style>
