<!-- Lecteur de musique flottant : la barre détachée, en petite carte posée où l'on veut (voir floatPlayer.svelte.ts). -->
<script lang="ts">
  import { device } from "../lib/device";
  import { dockPlayer, dragPlayer, emptySpot, floatPlayer } from "../lib/floatPlayer.svelte";
  import { ownGesture } from "../lib/ownGesture";
  import { t } from "../lib/i18n";
  import { canMini, openMini } from "../lib/miniPlayer.svelte";
  import { look } from "../lib/look.svelte";
  import { cast, current, remote, remoteName, cycleRepeat, mpv, hasNext, next, player, previous, repeatLabel, stop, toggleShuffle } from "../lib/player.svelte";
  import { openAlbum, openArtist } from "../lib/trackPages";
  import CastButton from "./CastButton.svelte";
  import GlassPane from "./GlassPane.svelte";
  import Icon from "./Icon.svelte";
  import MusicQueue from "./MusicQueue.svelte";
  import MusicSeek from "./MusicSeek.svelte";

  const track = $derived(current());
  const glass = $derived(look.style !== "classic");
  let showQueue = $state(false);
  /** Le volume prend la place de la progression. */
  let showVolume = $state(false);
  const volume = $derived(player.muted ? 0 : player.volume);

  function setVolume(e: Event) {
    const v = Number((e.target as HTMLInputElement).value);
    mpv("set_property", "volume", v);
    if (player.muted && v > 0) mpv("set_property", "mute", false);
  }
</script>

{#if floatPlayer.dragging}
  <div class="float-zone" class:over={floatPlayer.over}>{t("musicBar.dropHere")}</div>
{/if}
<div class="area">
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div
    class="float-player"
    class:glass
    class:playing={!player.paused}
    class:dragging={floatPlayer.dragging}
    class:low={floatPlayer.y > 0.5}
    style:--x={floatPlayer.x}
    style:--y={floatPlayer.y}
    role="region"
    aria-label={t("musicBar.floating")}
    ondblclick={(e) => emptySpot(e) && dockPlayer()}
    use:dragPlayer
    use:ownGesture={() => floatPlayer.dragging}
  >
    {#if track?.cover}<div class="halo"><div class="ambient" style:background-image={`url("${track.cover}")`}></div></div>{/if}
    {#if glass}<GlassPane name="float-glass" radius={22} />{/if}

    <div class="head">
      <button class="cover" onclick={() => (player.expanded = true)} aria-label={t("common.c1.nowPlaying")} title={t("common.c1.nowPlaying")}>
        {#if track?.cover}<img src={track.cover} alt="" draggable="false" />{:else}<Icon name="music" size={22} />{/if}
      </button>
      <div class="meta">
        <div class="title">{#if track?.albumKey}<button class="link" onclick={() => openAlbum(track)}>{track.title}</button>{:else}{track?.title ?? t("common.c1.loading")}{/if}</div>
        <div class="sub">
          {#if cast.device}<span class="on-cast"><Icon name="cast" size={13} /> {t("cast.on", { name: cast.device.name })}</span>
          {:else if remote.target}<span class="on-cast"><Icon name="devices" size={14} /> {t("cast.on", { name: remoteName(remote.target) })}</span>
          {:else if track?.artist}<button class="link" onclick={() => openArtist(track)}>{track.artist}</button>{/if}
        </div>
      </div>
      <div class="corner">
        <div class="cast extra"><CastButton size={17} up={floatPlayer.y > 0.5} /></div>
        <button class="ctl small extra" onclick={stop} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}><Icon name="stop" size={16} filled /></button>
        <button class="ctl small" onclick={dockPlayer} aria-label={t("musicBar.dock")} title={t("musicBar.dock")}><Icon name="dock" size={18} /></button>
      </div>
    </div>

    <div class="line-slot">
      {#if showVolume}
        <div class="volume">
          <button class="ctl small" onclick={() => mpv("cycle", "mute")} aria-label={t("common.c1.mute")} title={t("common.c1.mute")}>
            <Icon name={volume === 0 ? "mute" : "volume"} size={17} />
          </button>
          <input type="range" min="0" max="130" value={volume} style:--v="{(volume / 130) * 100}%" oninput={setVolume} aria-label={t("common.c1.volume")} />
        </div>
      {:else}<MusicSeek />{/if}
    </div>

    <div class="transport">
      <button class="ctl small extra" class:on={player.shuffled} onclick={toggleShuffle} aria-pressed={player.shuffled} aria-label={t("musicBar.shuffle")} title={t("musicBar.shuffle")}>
        <Icon name="shuffle" size={17} />
      </button>
      <button class="ctl small extra repeat" class:on={player.repeat || player.repeatOne} onclick={cycleRepeat} aria-label={repeatLabel()} title={repeatLabel()}>
        <Icon name={player.repeatOne ? "repeatOne" : "repeat"} size={18} />
      </button>
      <button class="ctl" onclick={previous} aria-label={t("common.c1.previous")} title={t("common.c1.previous")}><Icon name="backward" size={22} filled /></button>
      <button class="ctl play" onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("common.c1.playback") : t("common.c1.pause")}>
        <Icon name={player.paused ? "play" : "pause"} size={22} filled />
      </button>
      <button class="ctl" onclick={next} disabled={!hasNext()} aria-label={t("common.c1.next")} title={t("common.c1.next")}>
        <Icon name="forward" size={22} filled />
      </button>
      <!-- Au téléphone, la file est dans le lecteur plein écran, et le volume sur les boutons de l'appareil. -->
      {#if !device.phone}
        <button class="ctl small extra" class:on={showQueue} onclick={() => (showQueue = !showQueue)} aria-label={t("common.c1.queue")} title={t("common.c1.queue")}>
          <Icon name="queue" size={17} />
        </button>
        <button class="ctl small extra" class:on={showVolume} onclick={() => (showVolume = !showVolume)} aria-pressed={showVolume} aria-label={t("common.c1.volume")} title={t("common.c1.volume")}>
          <Icon name={volume === 0 ? "mute" : "volume"} size={17} />
        </button>
        {#if canMini()}
          <button class="ctl small extra" onclick={openMini} aria-label={t("mini.open")} title={t("mini.open")}><Icon name="mini" size={17} /></button>
        {/if}
      {/if}
    </div>
    <MusicQueue bind:open={showQueue} />
  </div>
</div>

<style>
  /* Là où la carte peut se poser : la fenêtre, moins une marge, l'encoche et la barre du téléphone. */
  .area {
    position: fixed;
    inset: calc(var(--safe-top) + 12px) 12px calc(var(--safe-bottom) + 12px);
    z-index: 31;
    pointer-events: none;
  }

  :global(html.phone) .area {
    bottom: calc(var(--phone-tabs) + 4px);
  }

  .float-player {
    position: absolute;
    top: calc(var(--y) * 100%);
    left: calc(var(--x) * 100%);
    display: grid;
    /* Sans ce 0, un long titre élargirait le contenu au-delà de la carte au lieu d'être coupé. */
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    box-sizing: border-box;
    width: min(100%, 344px);
    padding: 12px 12px 8px;
    border: 1px solid #ffffff1c;
    border-radius: 22px;
    background: color-mix(in srgb, var(--bg-elev) 82%, transparent);
    backdrop-filter: blur(30px) saturate(1.6);
    box-shadow:
      0 18px 40px #0009,
      inset 0 1px 0 #ffffff14;
    cursor: grab;
    pointer-events: auto;
    touch-action: none;
    transform: translate(calc(var(--x) * -100%), calc(var(--y) * -100%));
    user-select: none;
    -webkit-user-select: none;
    animation: appear 0.2s var(--ease);
  }

  @keyframes appear {
    from {
      opacity: 0;
      scale: 0.9;
    }
  }

  .float-player.dragging,
  .float-player.dragging * {
    cursor: grabbing;
  }

  /* Coupe la lueur au cadre (voir MusicBar). */
  .halo {
    position: absolute;
    inset: 0;
    overflow: hidden;
    border-radius: inherit;
    pointer-events: none;
  }

  .ambient {
    position: absolute;
    inset: -60px;
    clip-path: inset(60px round 21px);
    background-size: cover;
    background-position: center;
    filter: blur(50px) saturate(1.8);
    opacity: 0.32;
    transform: translateZ(0);
    transition: opacity 0.6s;
  }

  .float-player:not(.playing) .ambient {
    opacity: 0.18;
  }

  .head,
  .line-slot,
  .transport {
    position: relative;
  }

  .head {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  .cover {
    display: grid;
    place-items: center;
    flex: none;
    width: 48px;
    height: 48px;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: 12px;
    background: var(--bg-elev);
    color: var(--text-faint);
    box-shadow: 0 6px 16px #0008;
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .meta {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }

  .title,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title {
    font-size: 14px;
    font-weight: 700;
  }

  .sub {
    color: #ffffffa8;
    font-size: 12.5px;
  }

  /* Coupé par « … » : le cadre, lui, trancherait le bouton net. */
  .link {
    max-width: 100%;
    overflow: hidden;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-overflow: ellipsis;
    vertical-align: top;
    white-space: nowrap;
  }

  .link:hover {
    color: #fff;
    text-decoration: underline;
  }

  .on-cast {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--accent);
  }

  .corner {
    display: flex;
    flex: none;
    align-self: flex-start;
    margin: -4px -4px 0 0;
  }

  .cast {
    display: grid;
    align-content: center;
    height: 30px;
  }

  .line-slot {
    display: grid;
    align-items: center;
    height: 30px;
  }

  /* Les durées au bord de la carte. */
  .line-slot :global(.scrub) {
    grid-template-columns: auto minmax(0, 1fr) auto;
    padding: 0 4px;
  }

  .volume {
    display: flex;
    align-items: center;
    gap: 6px;
    padding-right: 8px;
  }

  .volume input {
    appearance: none;
    flex: 1;
    min-width: 0;
    height: 4px;
    padding: 0;
    border: none;
    border-radius: 2px;
    background: linear-gradient(90deg, var(--accent) var(--v), #ffffff2e var(--v));
    cursor: pointer;
  }

  .volume input::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 6px #0009;
  }

  .transport {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
  }

  .ctl {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: #fff;
    transition:
      transform 0.15s var(--ease),
      background 0.15s,
      opacity 0.15s;
  }

  .ctl.small {
    width: 34px;
    height: 34px;
    color: #ffffffd0;
  }

  .corner .ctl.small {
    width: 30px;
    height: 30px;
  }

  .ctl:hover:not(:disabled) {
    background: #ffffff1a;
    transform: scale(1.08);
  }

  .ctl:active:not(:disabled) {
    transform: scale(0.92);
  }

  .ctl:disabled {
    opacity: 0.3;
    cursor: default;
  }

  .ctl.on {
    color: var(--accent);
  }

  .ctl.on::after {
    content: "";
    position: absolute;
    bottom: 2px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--accent);
  }

  /* Au repos, l'essentiel ; le reste au survol, ou au clavier. Un écran tactile n'a pas de survol : tout y est. */
  .extra {
    opacity: 0;
    transition: opacity 0.15s;
  }

  .float-player:is(:hover, :has(:focus-visible)) .extra,
  :global(html.touch) .extra,
  .extra.on {
    opacity: 1;
  }

  /* Lecture au milieu, sans la file ni le volume. */
  :global(html.phone) .repeat {
    order: 1;
  }

  /* La file s'ouvre sous la carte, ou au-dessus quand la carte est en bas. */
  .float-player :global(.queue) {
    top: calc(100% + 8px);
    right: 0;
    bottom: auto;
    width: 100%;
    max-height: min(46vh, 420px);
    cursor: default;
  }

  .float-player.low :global(.queue) {
    top: auto;
    bottom: calc(100% + 8px);
  }

  /* Verre : la vitre de la barre de musique. */
  .float-player.glass {
    border-color: transparent;
    background: none;
    backdrop-filter: none;
    box-shadow: none;
  }

  .float-player.glass .ambient {
    opacity: 0.35;
  }

  .float-player.glass .sub {
    color: #ffffffd9;
  }

  .float-player.glass :is(.title, .sub) {
    text-shadow: 0 0 4px #000a;
  }

  .float-player.glass .ctl :global(svg) {
    filter: drop-shadow(0 0 2px #0009);
  }

  .float-player.glass .ctl.play {
    background: linear-gradient(170deg, #ffffff38, #ffffff14 55%, #ffffff24);
    box-shadow:
      0 2px 8px #0005,
      inset 0 0 0 1px #ffffff30,
      inset 0 1px 5px #ffffff3d,
      inset 0 -3px 7px #ffffff1a;
  }

  /* La place de la barre, montrée pendant qu'on déplace la carte. */
  .float-zone {
    position: fixed;
    bottom: calc(var(--safe-bottom) + 14px);
    left: 50%;
    z-index: 31;
    display: grid;
    place-items: center;
    box-sizing: border-box;
    width: min(520px, calc(100vw - 24px));
    height: 70px;
    padding: 0 20px;
    border: 2px dashed #ffffff4d;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-mid) 88%, transparent);
    color: var(--text-dim);
    font-size: 14px;
    font-weight: 600;
    text-align: center;
    pointer-events: none;
    transform: translateX(-50%);
    transition:
      border-color 0.15s,
      color 0.15s;
  }

  :global(html.phone) .float-zone {
    bottom: calc(var(--safe-bottom) + 10px);
    height: 58px;
  }

  .float-zone.over {
    border-color: var(--accent);
    color: var(--accent);
  }
</style>
