<script lang="ts">
  import { openAlbum, openArtist } from "../lib/trackPages";
  import { cast, current, remote, remoteName, mpv, hasNext, next, player, previous, stop, cycleRepeat, toggleShuffle, repeatLabel } from "../lib/player.svelte";
  import { dragPlayer, emptySpot, floatPlayer } from "../lib/floatPlayer.svelte";
  import Icon from "./Icon.svelte";
  import CastButton from "./CastButton.svelte";
  import { errorText } from "../lib/api";
  import { toast } from "../lib/nav.svelte";
  import { listenHere } from "../lib/remoteLink.svelte";
  import { t } from "../lib/i18n";
  import { device } from "../lib/device";
  import { canMini, openMini } from "../lib/miniPlayer.svelte";
  import { look } from "../lib/look.svelte";
  import GlassPane from "./GlassPane.svelte";
  import MusicQueue from "./MusicQueue.svelte";
  import MusicSeek from "./MusicSeek.svelte";

  /** Classique ou en verre (Réglages → Interface) ; au téléphone, la même matière que la barre de navigation. */
  const glass = $derived(look.style !== "classic");

  let showQueue = $state(false);

  const track = $derived(current());
  function setVolume(e: Event) {
    const v = Number((e.target as HTMLInputElement).value);
    mpv("set_property", "volume", v);
    if (player.muted && v > 0) mpv("set_property", "mute", false);
  }

</script>

<!-- Tirée par un endroit vide, la barre se détache : elle devient le lecteur flottant (FloatingPlayer). Elle reste là, sans se
     voir, le temps du geste : c'est elle qui tient le doigt ou la souris. -->
<div class="dock" class:away={floatPlayer.dragging}>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="bar" use:dragPlayer ondblclick={(e) => emptySpot(e) && openMini()} class:glass class:playing={!player.paused}>
    <!-- Halo coloré : la pochette en cours, très floutée, sous le verre dépoli ou derrière la vitre. -->
    {#if track?.cover}<div class="halo"><div class="ambient" style:background-image={`url("${track.cover}")`}></div></div>{/if}
    {#if glass}<GlassPane name="music-glass" radius={device.phone ? undefined : 22} />{/if}

    <div class="now">
      <button class="cover" onclick={() => (player.expanded = !player.expanded)} aria-label={t("common.c1.nowPlaying")} title={t("common.c1.nowPlaying")}>
        {#if track?.cover}<img src={track.cover} alt="" draggable="false" />{:else}<Icon name="music" size={24} />{/if}
        <span class="expand"><Icon name={player.expanded ? "chevronDown" : "expand"} size={18} /></span>
      </button>
      <!-- Téléphone : comme Spotify, toucher le titre ouvre le lecteur plein écran. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="meta" onclick={() => device.phone && (player.expanded = true)}>
        <div class="title">{#if track?.albumKey}<button class="link" onclick={() => openAlbum(track)}>{track.title}</button>{:else}{track?.title ?? t("common.c1.loading")}{/if}</div>
        <div class="sub">
          <!-- Diffusion en cours : l'appareil qui joue, à la place de l'artiste et de l'album. -->
          {#if cast.device}<span class="on-cast"><Icon name="cast" size={13} /> {t("cast.on", { name: cast.device.name })}</span>
          {:else if remote.target}<span class="on-cast">{#if device.phone}<Icon name="devices" size={14} />{/if}{t("cast.on", { name: remoteName(remote.target) })}</span>{:else}
          {#if track?.artist}<button class="link" onclick={() => openArtist(track)}>{track.artist}</button>{/if}
          {#if track?.album}<span class="dot">·</span><button class="link" onclick={() => openAlbum(track)}>{track.album}</button>{/if}
          {/if}
        </div>
      </div>
      {#if remote.target && !device.phone}
        <button class="here" onclick={() => listenHere().catch((e) => toast(errorText(e), true))}>{t("remote.listenHere")}</button>
      {/if}
    </div>

    <div class="mid">
      <div class="transport">
        <!-- Aléatoire sur la file en cours, et Répéter : la file, puis le titre, puis plus rien (comme Plex). -->
        <button class="ctl small" class:on={player.shuffled} onclick={toggleShuffle} aria-pressed={player.shuffled} aria-label={t("musicBar.shuffle")} title={t("musicBar.shuffle")}>
          <Icon name="shuffle" size={19} />
        </button>
        <button class="ctl small" class:on={player.repeat || player.repeatOne} onclick={cycleRepeat} aria-label={repeatLabel()} title={repeatLabel()}>
          <Icon name={player.repeatOne ? "repeatOne" : "repeat"} size={20} />
        </button>
        <button class="ctl" onclick={previous} aria-label={t("common.c1.previous")} title={t("common.c1.previous")}>
          <Icon name="backward" size={24} filled />
        </button>
        <button class="ctl play" class:paused={player.paused} onclick={() => mpv("cycle", "pause")} aria-label={player.paused ? t("common.c1.playback") : t("common.c1.pause")}>
          <Icon name={player.paused ? "play" : "pause"} size={24} filled />
        </button>
        <button
          class="ctl"
          onclick={next}
          disabled={!hasNext()}
          aria-label={t("common.c1.next")}
          title={t("common.c1.next")}
        >
          <Icon name="forward" size={24} filled />
        </button>
        <!-- Téléphone : les appareils, dès que Maku est ouvert sur un autre. -->
        {#if device.phone && remote.devices.length}<div class="devices"><CastButton size={21} /></div>{/if}
        <button class="ctl small stop" onclick={stop} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}><Icon name="stop" size={18} filled /></button>
      </div>

      <MusicSeek />
    </div>

    <div class="extras">
      <CastButton />
      <button class="ctl small" class:on={showQueue} onclick={() => (showQueue = !showQueue)} aria-label={t("common.c1.queue")} title={t("common.c1.queue")}>
        <Icon name="queue" size={19} />
      </button>
      <div class="volume">
        <button class="ctl small" onclick={() => mpv("cycle", "mute")} aria-label={t("common.c1.mute")} title={t("common.c1.mute")}>
          <Icon name={player.muted || player.volume === 0 ? "mute" : "volume"} size={19} />
        </button>
        <input
          type="range"
          min="0"
          max="130"
          value={player.muted ? 0 : player.volume}
          style:--v="{((player.muted ? 0 : player.volume) / 130) * 100}%"
          oninput={setVolume}
          aria-label={t("common.c1.volume")}
        />
      </div>
      {#if canMini()}
        <button class="ctl small" onclick={openMini} aria-label={t("mini.open")} title={t("mini.open")}><Icon name="mini" size={19} /></button>
      {/if}
      <button class="ctl small" onclick={() => (player.expanded = !player.expanded)} aria-label={t("common.c1.nowPlaying")} title={t("common.c1.nowPlaying")}>
        <Icon name={player.expanded ? "chevronDown" : "expand"} size={17} />
      </button>
    </div>
  </div>

  <MusicQueue bind:open={showQueue} />
</div>

<style>
  /* La barre, une capsule posée sur la page, qui défile derrière elle et tout autour. La marge négative la remonte de
     toute sa hauteur ; la fin de la page s'arrête au-dessus. */
  .dock {
    position: relative;
    z-index: 30;
    margin-top: -104px;
    padding: 8px 14px 12px;
    pointer-events: none;
  }

  /* Seule la barre se touche : autour d'elle, c'est la page. */
  .dock > * {
    pointer-events: auto;
  }

  :global(main:has(> .dock) > .content) {
    padding-bottom: 104px;
    scroll-padding-bottom: 104px;
  }

  .dock.away {
    opacity: 0;
  }

  .bar {
    position: relative;
    cursor: grab;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(320px, 1.35fr) minmax(0, 1fr);
    align-items: center;
    gap: 20px;
    height: 84px;
    padding: 0 18px 0 12px;
    overflow: hidden;
    border: 1px solid #ffffff1c;
    border-radius: 22px;
    background: color-mix(in srgb, var(--bg-elev) 82%, transparent);
    backdrop-filter: blur(30px) saturate(1.6);
    box-shadow:
      0 18px 40px #0009,
      inset 0 1px 0 #ffffff14;
  }

  /* Coupe la lueur au cadre : elle n'agrandit pas la page, même quand la barre ne coupe plus rien (verre). */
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
    /* Safari (iPad, Mac) ne coupe pas un calque flouté selon les coins arrondis de son cadre : il le découpe
       lui-même, au contour exact du cadre (son débord, plus le bord de 1 px s'il y en a un). */
    clip-path: inset(60px round 21px);
    background-size: cover;
    background-position: center;
    filter: blur(50px) saturate(1.8);
    opacity: 0.32;
    pointer-events: none;
    transition: opacity 0.6s;
    /* Son propre calque : sans cela, le WebKit de macOS repeint le halo à part sous les commandes (le bloc du
       milieu, un bouton survolé), qui se détachent alors en rectangles plus clairs. */
    transform: translateZ(0);
  }

  .bar:not(.playing) .ambient {
    opacity: 0.18;
  }

  .now,
  .mid,
  .extras {
    position: relative;
  }

  /* ---------- Titre en cours ---------- */

  .now {
    display: flex;
    align-items: center;
    gap: 14px;
    min-width: 0;
  }

  .cover {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: 62px;
    height: 62px;
    padding: 0;
    overflow: hidden;
    border: none;
    border-radius: 12px;
    background: var(--bg-elev);
    color: var(--text-faint);
    box-shadow: 0 8px 20px #0009;
    transition: transform 0.25s var(--ease);
  }

  .bar.playing .cover {
    transform: scale(1.04);
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .expand {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #0009;
    color: #fff;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .cover:hover .expand {
    opacity: 1;
  }

  .meta {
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
    font-size: 15px;
    font-weight: 700;
    letter-spacing: -0.01em;
  }

  .sub {
    color: #ffffffa8;
    font-size: 13px;
  }

  .dot {
    margin: 0 6px;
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
    letter-spacing: inherit;
    text-overflow: ellipsis;
    vertical-align: top;
    white-space: nowrap;
  }

  .link:hover {
    color: #fff;
    text-decoration: underline;
  }

  /* ---------- Commandes et progression ---------- */

  .mid {
    display: grid;
    gap: 2px;
  }

  .transport {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 14px;
  }

  /* « Écouter ici » : la musique d'un autre appareil passe sur celui-ci. */
  .here {
    height: 34px;
    padding: 0 16px;
    flex: none;
    margin-left: auto;
    border: none;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
    font: inherit;
    font-size: 13px;
    font-weight: 700;
    white-space: nowrap;
  }

  .on-cast {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    color: var(--accent);
  }

  .ctl {
    display: grid;
    place-items: center;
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
      color 0.15s,
      opacity 0.15s;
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

  .ctl.small {
    width: 34px;
    height: 34px;
    color: #ffffffb0;
  }

  .ctl.small:hover {
    color: #fff;
  }

  /* Les cinq boutons de lecture (répétition, précédent, lecture, suivant, arrêt) : même cercle, même
     couleur, icônes de même taille. */
  .transport .ctl.small {
    width: 40px;
    height: 40px;
    color: #fff;
  }

  .transport .ctl.on {
    color: var(--accent);
  }

  /* Bouton actif (répétition, file d'attente) : couleur d'accent et petit point dessous. */
  .ctl.on {
    position: relative;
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

  /* ---------- File d'attente, volume ---------- */

  .extras {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
  }

  .volume {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .volume input {
    appearance: none;
    width: 92px;
    height: 4px;
    padding: 0;
    border: none;
    border-radius: 2px;
    background: linear-gradient(90deg, #fff var(--v), #ffffff2e var(--v));
    cursor: pointer;
  }

  .volume input::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: #fff;
    box-shadow: 0 2px 6px #0009;
    transform: scale(0.8);
    transition: transform 0.15s;
  }

  .volume:hover input::-webkit-slider-thumb {
    transform: scale(1.1);
  }

  .volume:hover input {
    background: linear-gradient(90deg, var(--accent) var(--v), #ffffff2e var(--v));
  }

  @media (max-width: 1100px) {
    .volume input {
      display: none;
    }

    .bar {
      grid-template-columns: minmax(0, 1fr) minmax(280px, 1.4fr) auto;
    }
  }

  /* ---------- Téléphone : mini-lecteur (pochette, titre, précédent / lecture / suivant) ---------- */

  /* La carte tient la place de la barre de navigation, à la même taille (voir PhoneDock). */
  :global(html.phone) .dock {
    position: absolute;
    inset: 0 12px;
    max-width: 480px;
    margin: 0 auto;
    padding: 0;
  }

  /* La lueur de la pochette suit les coins de la carte du téléphone (une pilule, pas les 22 px de l'ordinateur) :
     sinon ses coins restaient sans couleur et le bord de la carte paraissait incomplet. */
  :global(html.phone) .ambient {
    clip-path: inset(60px round 28px);
  }

  :global(html.phone) .bar {
    grid-template-columns: minmax(0, 1fr) auto;
    gap: 6px;
    box-sizing: border-box;
    height: 100%;
    padding: 0 8px 0 6px;
    border-radius: 999px;
  }

  :global(html.phone) .extras,
  :global(html.phone) .ctl.small,
  :global(html.phone) .expand {
    display: none;
  }

  :global(html.phone) .cover {
    width: 46px;
    height: 46px;
    border-radius: 50%;
  }

  /* Lecture, suivant et arrêt : même cercle, même couleur, comme sur ordinateur. */
  :global(html.phone) .transport .ctl,
  :global(html.phone) .transport .ctl.stop {
    display: grid;
    width: 40px;
    height: 40px;
    color: #fff;
  }

  :global(html.phone) .transport {
    gap: 2px;
  }

  /* Le filet s'aligne sur toute la carte, pas sur le bloc des boutons. */
  :global(html.phone) .mid {
    position: static;
  }

  /* Mini-lecteur : lecture, suivant et arrêt (répétition et précédent sont dans le lecteur plein écran). */
  :global(html.phone) .transport > .ctl:nth-child(1),
  :global(html.phone) .transport > .ctl:nth-child(2) {
    display: none;
  }

  /* Remontés, pour laisser sa place au filet, et au-dessus de la vitre. */
  :global(html.phone) :is(.meta, .transport) {
    position: relative;
    top: -4px;
  }

  :global(html.phone) .meta {
    min-width: 0;
    line-height: 1.25;
  }

  :global(html.phone) .meta .link {
    pointer-events: none;
  }

  /* Verre : la même forme qu'en classique. GlassPane dessine la vitre, et la courbe avec la page derrière elle : la lueur de la pochette. */
  .bar.glass {
    overflow: visible;
    border-color: transparent;
    background: none;
    backdrop-filter: none;
    box-shadow: none;
  }

  .bar.glass .ambient {
    opacity: 0.6;
  }

  .bar.glass:not(.playing) .ambient {
    opacity: 0.35;
  }

  /* Ordinateur et tablette : sur toute cette largeur, c'est la page qu'on veut voir passer. */
  :global(html:not(.phone)) .bar.glass.playing .ambient {
    opacity: 0.35;
  }

  .bar.glass .sub {
    color: #ffffffd9;
  }

  .bar.glass .extras .ctl:not(.on) {
    color: #ffffffe6;
  }

  .bar.glass :is(.title, .sub) {
    text-shadow: 0 0 4px #000a;
  }

  .bar.glass .ctl :global(svg) {
    filter: drop-shadow(0 0 2px #0009);
  }

  /* Le bouton de lecture est la goutte de verre de la barre, comme l'onglet ouvert dans la navigation. */
  .bar.glass .ctl.play {
    background: linear-gradient(170deg, #ffffff38, #ffffff14 55%, #ffffff24);
    box-shadow:
      0 2px 8px #0005,
      inset 0 0 0 1px #ffffff30,
      inset 0 1px 5px #ffffff3d,
      inset 0 -3px 7px #ffffff1a;
  }

  .bar.glass .ctl.play:hover:not(:disabled) {
    background-color: #ffffff2e;
  }
</style>
