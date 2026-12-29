<!-- Mini lecteur : la petite fenêtre toujours visible (voir miniPlayer.svelte.ts). La pochette ou la vidéo la remplit ; les
     commandes ne viennent qu'avec la souris : en verre, ou posées sur un simple dégradé, d'après le style de l'interface.
     Le style classique ne demande aucun flou à la puce graphique. -->
<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { getCurrentWindow } from "@tauri-apps/api/window";
  import { errorText } from "../lib/api";
  import { t } from "../lib/i18n";
  import { look } from "../lib/look.svelte";
  import { closeMini, keepPlace, mini, shapeMini, toggleList } from "../lib/miniPlayer.svelte";
  import { toast } from "../lib/nav.svelte";
  import { activeMarker, autoNext, current, hasEndScreen, mpv, hasNext, next, openEndScreen, play, player, previous, stop } from "../lib/player.svelte";
  import GlassPane from "./GlassPane.svelte";
  import Icon from "./Icon.svelte";
  import MiniQueue from "./MiniQueue.svelte";
  import MusicSeek from "./MusicSeek.svelte";

  const appWindow = getCurrentWindow();
  const track = $derived(current());
  const video = player.video;
  const skip = $derived(activeMarker());
  const glass = look.style !== "classic";
  const volume = $derived(player.muted ? 0 : player.volume);
  const muted = $derived(volume === 0);

  // ---------- Commandes : là avec la souris, parties 2,5 s après son dernier mouvement ----------
  const HIDE = 2500;
  let shown = $state(true);
  let hideTimer: ReturnType<typeof setTimeout> | undefined;

  function poke() {
    shown = true;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      if (!player.scrubbing) shown = false;
    }, HIDE);
  }

  function leave() {
    if (player.scrubbing) return;
    clearTimeout(hideTimer);
    shown = false;
  }

  // ---------- Déplacer, mettre en pause, agrandir ----------
  /** Distance qui fait d'un clic un déplacement. */
  const SLOP = 4;
  let from: { x: number; y: number } | null = null;
  let moved = false;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
  const onControl = (e: Event) => !!(e.target as Element).closest("button, .sound, .seek, .rows");

  function down(e: PointerEvent) {
    moved = false;
    from = e.button || onControl(e) ? null : { x: e.clientX, y: e.clientY };
  }

  function move(e: PointerEvent) {
    poke();
    if (!from || !e.buttons || Math.hypot(e.clientX - from.x, e.clientY - from.y) < SLOP) return;
    from = null;
    moved = true;
    // Windows prend la suite du geste, jusque sur un autre écran.
    appWindow.startDragging().catch(() => {});
  }

  function click(e: MouseEvent) {
    if (moved || onControl(e) || !(e.target as Element).closest(".stage")) return;
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => mpv("cycle", "pause"), 220);
  }

  function dblclick(e: MouseEvent) {
    if (onControl(e) || !(e.target as Element).closest(".stage")) return;
    clearTimeout(clickTimer);
    closeMini();
  }

  // ---------- Volume : la glissière sort du bouton, et la molette le règle aussi ----------
  function setVolume(v: number) {
    mpv("set_property", "volume", Math.min(130, Math.max(0, v)));
    if (player.muted && v > 0) mpv("set_property", "mute", false);
  }

  function wheel(e: WheelEvent) {
    e.preventDefault();
    poke();
    setVolume((player.muted ? 0 : player.volume) + (e.deltaY < 0 ? 5 : -5));
  }

  function key(e: KeyboardEvent) {
    if (e.key === " " || e.key === "k") mpv("cycle", "pause");
    else if (e.key === "ArrowLeft") mpv("seek", -10, "relative");
    else if (e.key === "ArrowRight") mpv("seek", 10, "relative");
    else if (e.key === "ArrowUp") mpv("add", "volume", 5);
    else if (e.key === "ArrowDown") mpv("add", "volume", -5);
    else if (e.key === "m") mpv("cycle", "mute");
    else if (e.key === "Escape") (mini.list ? toggleList : closeMini)();
    else return;
    poke();
    e.preventDefault();
  }

  // ---------- La fenêtre suit la lecture ----------
  // Fin de la lecture : la grande fenêtre revient.
  $effect(() => {
    if (!player.active) closeMini();
  });
  // Les proportions de l'image arrivent avec elle, et l'épisode suivant peut en avoir d'autres.
  let shape = player.aspect;
  $effect(() => {
    if (!player.aspect || player.aspect === shape) return;
    shape = player.aspect;
    shapeMini().catch(() => {});
  });

  let placeTimer: ReturnType<typeof setTimeout> | undefined;
  const placed = () => {
    clearTimeout(placeTimer);
    placeTimer = setTimeout(keepPlace, 500);
  };
  let unlisten: (() => void)[] = [];
  onMount(() => {
    poke();
    Promise.all([appWindow.onMoved(placed), appWindow.onResized(placed)]).then((l) => (unlisten = l), () => {});
  });

  // ---------- Fin d'un épisode : le suivant, avec le compte à rebours des Réglages ----------
  const ending = $derived(player.endScreen && !!player.upNext);
  let left = $state(0);
  $effect(() => {
    if (!ending || !autoNext.delay) return;
    const end = Date.now() + autoNext.delay * 1000;
    left = autoNext.delay;
    const timer = setInterval(() => {
      left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      if (!left) playNext();
    }, 200);
    return () => clearInterval(timer);
  });

  function playNext() {
    if (player.nextKey) play(player.nextKey).catch((e) => toast(errorText(e), true));
  }

  onDestroy(() => {
    clearTimeout(hideTimer);
    clearTimeout(clickTimer);
    clearTimeout(placeTimer);
    for (const off of unlisten) off();
  });
</script>

<svelte:window onkeydown={key} />

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<div
  class="mini-player"
  class:video
  class:glass
  class:listed={mini.list}
  class:clear={video && player.videoReady && !ending}
  class:idle={!shown && !ending}
  role="region"
  aria-label={t("mini.label")}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={() => (from = null)}
  onpointerleave={leave}
  onclick={click}
  ondblclick={dblclick}
>
  {#if mini.list}
    <!-- La pochette, floue, sous toute la fenêtre : la liste baigne dans ses couleurs. -->
    {#if glass && track?.cover}<img class="art dim" src={track.cover} alt="" draggable="false" />{/if}
    <MiniQueue />
  {/if}
  <div class="stage">
  {#if !video}
    {#if track?.cover}<img class="art" src={track.cover} alt="" draggable="false" />{:else}<div class="art none"><Icon name="music" size={72} /></div>{/if}
  {:else if ending && player.upNext?.backdrop}
    <img class="art dim" src={player.upNext.backdrop} alt="" draggable="false" />
  {/if}

  <div class="corner start">
    <div class="sound" onwheel={wheel}>
      <button onclick={() => mpv("cycle", "mute")} aria-label={t("player.mute")} title={t("player.mute")}><Icon name={muted ? "mute" : "volume"} size={16} /></button>
      <div class="volume">
        <input type="range" min="0" max="130" value={volume} style:--v="{(volume / 130) * 100}%" oninput={(e) => setVolume(Number(e.currentTarget.value))} aria-label={t("common.c1.volume")} />
      </div>
    </div>
    {#if !video}
      <button class="round" class:on={mini.list} onclick={toggleList} aria-expanded={mini.list} aria-label={t("common.c1.queue")} title={t("common.c1.queue")}><Icon name="queue" size={16} /></button>
    {/if}
  </div>
  <div class="corner end">
    <button class="round" onclick={closeMini} aria-label={t("mini.close")} title={t("mini.close")}><Icon name="expand" size={15} /></button>
    <button class="round" onclick={stop} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}><Icon name="x" size={17} /></button>
  </div>

  {#if ending}
    <div class="next-up">
      <span>{t("player.nextEpisode")}</span>
      <strong>{player.upNext!.number ? `${player.upNext!.number} · ` : ""}{player.upNext!.title}</strong>
      <button class="skip" onclick={playNext}><Icon name="play" size={14} filled /> {t("player.playNext")}{autoNext.delay ? ` · ${left}` : ""}</button>
    </div>
  {:else if video}
    {#if player.buffering}<div class="spinner" aria-hidden="true"></div>{/if}
    <div class="middle">
      <button class="round" onclick={() => mpv("seek", -10, "relative")} aria-label={t("player.back10")} title={t("player.back10")}><Icon name="replay10" size={18} /></button>
      <button class="round play" onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("player.play") : t("player.pause")}><Icon name={player.paused ? "play" : "pause"} size={24} filled /></button>
      <button class="round" onclick={() => mpv("seek", 10, "relative")} aria-label={t("player.forward10")} title={t("player.forward10")}><Icon name="forward10" size={18} /></button>
    </div>
    {#if skip}
      <button class="skip" onclick={() => (skip.kind === "credits" && hasEndScreen() ? openEndScreen() : mpv("seek", skip.endMs / 1000, "absolute"))}>
        {skip.kind === "credits" ? t("player.skipCredits") : t("player.skipIntro")} <Icon name="skipNext" size={14} filled />
      </button>
    {/if}
    <div class="panel pill"><MusicSeek /></div>
  {:else}
    <div class="panel">
      {#if glass}<GlassPane name="mini-glass" radius={18} />{/if}
      <div class="names">
        <strong>{track?.title ?? t("common.c1.loading")}</strong>
        <span>{track?.artist ?? ""}</span>
      </div>
      <div class="transport">
        <button class="bare" onclick={previous} aria-label={t("common.c1.previous")} title={t("common.c1.previous")}><Icon name="backward" size={20} filled /></button>
        <button class="bare play" onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("common.c1.playback") : t("common.c1.pause")}><Icon name={player.paused ? "play" : "pause"} size={21} filled /></button>
        <button class="bare" onclick={next} disabled={!hasNext()} aria-label={t("common.c1.next")} title={t("common.c1.next")}><Icon name="forward" size={20} filled /></button>
      </div>
      <MusicSeek />
    </div>
  {/if}
  </div>
</div>

<style>
  .mini-player {
    position: fixed;
    inset: 0;
    z-index: 90;
    overflow: hidden;
    background: var(--bg-mid);
    color: #fff;
    cursor: grab;
    user-select: none;
    -webkit-user-select: none;
  }

  .mini-player:active {
    cursor: grabbing;
  }

  .mini-player.idle {
    cursor: none;
  }

  /* mpv dessine l'image sous la page. */
  .mini-player.clear {
    background: none;
  }

  .stage {
    position: absolute;
    inset: 0;
  }

  .listed .stage {
    bottom: auto;
    height: 100vw;
  }

  /* La pochette se fond dans la liste. */
  .glass.listed .stage .art {
    -webkit-mask-image: linear-gradient(#000 86%, #0000);
    mask-image: linear-gradient(#000 86%, #0000);
  }

  .art {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    pointer-events: none;
  }

  .art.none {
    display: grid;
    place-items: center;
    padding-bottom: 30%;
    box-sizing: border-box;
    background: radial-gradient(circle at 30% 20%, color-mix(in srgb, var(--accent) 45%, #14151b), #14151b 75%);
    color: #ffffff59;
  }

  .art.dim {
    opacity: 0.3;
  }

  .glass .art.dim {
    filter: blur(14px) brightness(0.45);
    scale: 1.15;
    opacity: 1;
  }

  /* Un voile sur le film, pour que les commandes se lisent sur une image claire. */
  .video .stage::before {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(#0006, #0000 34%, #0000 58%, #0008);
    transition: opacity 0.2s;
  }

  .corner,
  .middle,
  .panel,
  .next-up {
    position: absolute;
  }

  .corner {
    top: 10px;
    display: flex;
    gap: 6px;
  }

  .corner.start {
    left: 10px;
  }

  .corner.end {
    right: 10px;
  }

  .middle {
    top: 50%;
    left: 50%;
    display: flex;
    align-items: center;
    gap: 14px;
    transform: translate(-50%, -50%);
  }

  button {
    display: grid;
    place-items: center;
    flex: none;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: #fff;
  }

  .glass button :global(svg) {
    filter: drop-shadow(0 0 2px #0009);
  }

  .round,
  .sound,
  .skip {
    background: #14151bd9;
    box-shadow: inset 0 0 0 1px #ffffff24;
  }

  .round.play,
  .bare.play {
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: none;
  }

  /* Un bouton de verre : sa lumière en haut, son bord, et ce qu'il recouvre flouté (sur la pochette ; la vidéo, que Windows
     dessine sous la page, se voit au travers). */
  .glass :is(.round, .sound, .skip, .pill, .bare.play) {
    color: #fff;
    background:
      linear-gradient(165deg, #ffffff4d, #ffffff12 48%, #ffffff29),
      #0b0c1057;
    -webkit-backdrop-filter: blur(9px) saturate(1.6);
    backdrop-filter: blur(9px) saturate(1.6);
    box-shadow:
      0 4px 14px #0005,
      inset 0 0 0 1px #ffffff38,
      inset 0 1px 5px #ffffff4d,
      inset 0 -3px 7px #ffffff1a;
  }

  .round.on,
  .glass .round.on {
    color: var(--accent);
  }

  .round {
    width: 30px;
    height: 30px;
  }

  /* Une pilule qui s'allonge sous la souris : le bouton coupe le son, la glissière le règle. */
  .sound {
    display: flex;
    align-items: center;
    border-radius: 999px;
    transition: opacity 0.2s;
  }

  .sound button {
    width: 30px;
    height: 30px;
  }

  .volume {
    width: 0;
    overflow: hidden;
    transition: width 0.2s var(--ease);
  }

  .sound:is(:hover, :focus-within, :active) .volume {
    width: 82px;
  }

  .volume input {
    appearance: none;
    display: block;
    box-sizing: border-box;
    width: 68px;
    height: 4px;
    margin: 13px 0 13px 2px;
    padding: 0;
    border: none;
    border-radius: 2px;
    background: linear-gradient(90deg, #fff var(--v), #ffffff40 var(--v));
    cursor: pointer;
  }

  .volume input::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 6px #0009;
  }

  .round.play {
    width: 48px;
    height: 48px;
  }

  button {
    transition:
      opacity 0.2s,
      scale 0.15s var(--ease);
  }

  button:hover:not(:disabled) {
    scale: 1.08;
  }

  button:active:not(:disabled) {
    scale: 0.94;
  }

  button:disabled {
    opacity: 0.35;
    cursor: default;
  }

  .panel {
    right: 0;
    bottom: 0;
    left: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: 44px 14px 8px;
    background: linear-gradient(#0000, #000000b8 42%, #000000e0);
    transition: opacity 0.2s;
  }

  .glass .panel {
    right: 10px;
    bottom: 10px;
    left: 10px;
    padding: 9px 12px 5px;
    border-radius: 18px;
    background: none;
  }

  .panel > :global(*) {
    transition: opacity 0.2s;
  }

  .panel.pill {
    padding: 20px 14px 10px;
    background: none;
  }

  .glass .panel.pill {
    padding: 7px 14px;
    border-radius: 999px;
  }

  .panel :global(.scrub) {
    position: relative;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 9px;
  }

  .panel :global(.t) {
    color: #ffffffe6;
    text-shadow: 0 0 4px #000a;
  }

  .names {
    position: relative;
    display: grid;
    line-height: 1.35;
    text-shadow: 0 0 5px #000b;
  }

  .names > *,
  .next-up strong {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .names strong {
    font-size: 13.5px;
  }

  .names span {
    min-height: 1.35em;
    color: #ffffffd9;
    font-size: 12px;
  }

  .transport {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
  }

  .bare {
    width: 34px;
    height: 34px;
  }

  .bare.play {
    width: 38px;
    height: 38px;
  }

  .skip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 13px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 600;
  }

  .video .stage > .skip {
    position: absolute;
    right: 10px;
    bottom: 50px;
  }

  .next-up {
    inset: auto 16px;
    top: 50%;
    display: grid;
    justify-items: center;
    gap: 6px;
    text-align: center;
    transform: translateY(-50%);
  }

  .next-up span {
    color: #ffffffb8;
    font-size: 12px;
  }

  .next-up strong {
    max-width: 100%;
    font-size: 14px;
  }

  .spinner {
    position: absolute;
    inset: 0;
    margin: auto;
    width: 62px;
    height: 62px;
    border: 3px solid #ffffff2e;
    border-top-color: #fff;
    border-radius: 50%;
    animation: turn 0.9s linear infinite;
    pointer-events: none;
  }

  @keyframes turn {
    to {
      rotate: 360deg;
    }
  }

  /* Au repos : l'image seule. L'opacité est sur chaque vitre, pas sur leur cadre : elles perdraient sinon ce qu'elles
     recouvrent pendant le fondu. « Passer » reste, le temps de l'intro. Au clavier, le bouton choisi se voit. */
  .idle.video .stage::before,
  .idle .round:not(:focus-visible),
  .idle .sound:not(:has(:focus-visible)),
  .idle:not(.glass) .panel,
  .idle .panel:not(.pill) > :global(*),
  .idle .pill {
    opacity: 0;
  }
</style>
