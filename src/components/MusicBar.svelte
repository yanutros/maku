<script lang="ts">
  import { formatClock } from "../lib/api";
  import { openAlbum, openArtist } from "../lib/trackPages";
  import { cast, current, moveInQueue, mpv, next, player, previous, stop, cycleRepeat, toggleShuffle, repeatLabel } from "../lib/player.svelte";
  import { reorder } from "../lib/reorder";
  import Icon from "./Icon.svelte";
  import CastButton from "./CastButton.svelte";
  import { t } from "../lib/i18n";
  import { device } from "../lib/device";
  import { navBar } from "../lib/navBar.svelte";
  import GlassPane from "./GlassPane.svelte";

  /** Téléphone : la même matière que la barre de navigation (Réglages → Interface). */
  const glass = $derived(device.phone && navBar.style !== "classic");

  let showQueue = $state(false);
  let bar = $state<HTMLElement>();
  let dragging = $state(false);
  let hoverTime = $state<number | null>(null);
  let hoverX = $state(0);

  const track = $derived(current());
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

  function setVolume(e: Event) {
    const v = Number((e.target as HTMLInputElement).value);
    mpv("set_property", "volume", v);
    if (player.muted && v > 0) mpv("set_property", "mute", false);
  }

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
        if (showQueue) showQueue = false;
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

<div class="dock" class:expanded={player.expanded}>
  <div class="bar" class:glass class:tinted={navBar.style === "tinted"} class:playing={!player.paused}>
    <!-- Halo coloré : la pochette en cours, très floutée, sous le verre dépoli ou derrière la vitre. -->
    {#if track?.cover}<div class="ambient" style:background-image={`url("${track.cover}")`}></div>{/if}
    {#if glass}<GlassPane name="music-glass" tinted={navBar.style === "tinted"} />{/if}

    <div class="now">
      <button class="cover" onclick={() => (player.expanded = !player.expanded)} aria-label={t("common.c1.nowPlaying")} title={t("common.c1.nowPlaying")}>
        {#if track?.cover}<img src={track.cover} alt="" />{:else}<Icon name="music" size={24} />{/if}
        <span class="expand"><Icon name={player.expanded ? "chevronDown" : "expand"} size={18} /></span>
      </button>
      <!-- Téléphone : comme Spotify, toucher le titre ouvre le lecteur plein écran. -->
      <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
      <div class="meta" onclick={() => device.phone && (player.expanded = true)}>
        <div class="title">{#if track?.albumKey}<button class="link" onclick={() => openAlbum(track)}>{track.title}</button>{:else}{track?.title ?? t("common.c1.loading")}{/if}</div>
        <div class="sub">
          <!-- Diffusion en cours : l'appareil qui joue, à la place de l'artiste et de l'album. -->
          {#if cast.device}<span class="on-cast"><Icon name="cast" size={13} /> {t("cast.on", { name: cast.device.name })}</span>{:else}
          {#if track?.artist}<button class="link" onclick={() => openArtist(track)}>{track.artist}</button>{/if}
          {#if track?.album}<span class="dot">·</span><button class="link" onclick={() => openAlbum(track)}>{track.album}</button>{/if}
          {/if}
        </div>
      </div>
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
          disabled={player.index >= player.queue.length - 1 && !player.repeat}
          aria-label={t("common.c1.next")}
          title={t("common.c1.next")}
        >
          <Icon name="forward" size={24} filled />
        </button>
        <button class="ctl small stop" onclick={stop} aria-label={t("common.c1.stop")} title={t("common.c1.stop")}><Icon name="stop" size={18} filled /></button>
      </div>

      <div class="scrub">
        <span class="t">{formatClock(player.position)}</span>
        <div
          class="seek"
          class:dragging
          bind:this={bar}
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
      <button class="ctl small" onclick={() => (player.expanded = !player.expanded)} aria-label={t("common.c1.nowPlaying")} title={t("common.c1.nowPlaying")}>
        <Icon name={player.expanded ? "chevronDown" : "expand"} size={17} />
      </button>
    </div>
  </div>

  {#if showQueue}
    <div class="queue">
      <div class="queue-head">
        {t("common.c1.queue")} <span class="muted">{player.index + 1} / {player.queue.length}</span>
        {#if player.queue.length > 1}<span class="hint">{t("queue.reorderHint")}</span>{/if}
      </div>
      <!-- Maintenir un titre puis le glisser : il change de place dans la file. -->
      <div class="queue-list" use:reorder={{ onmove: moveInQueue }}>
        {#each player.queue as qt, i (qt.ratingKey + i)}
          <button class="q" data-index={i} class:current={i === player.index} class:past={i < player.index} onclick={() => mpv("set_property", "playlist-pos", i)}>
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
</div>

<style>
  /* La barre, une capsule de verre sous le contenu (sans fond autour : la vue « En cours de lecture »
     passe derrière elle). */
  .dock {
    position: relative;
    z-index: 30;
    padding: 8px 14px 12px;
  }

  /* Fondu de la page au-dessus de la barre : sans lui, la page est coupée net 8 px plus haut. Un dégradé vers la
     couleur du fond, posé sur les derniers pixels de la page : les affiches s'y éteignent peu à peu. Un simple
     dégradé, et non un flou d'arrière-plan : sur une bande aussi fine, le flou ne s'appliquait pas partout et
     laissait la coupure par endroits. Pas de masque sur la page non plus : il couperait aussi ses fonds plein écran
     et ses dialogues. */
  .dock::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    bottom: calc(100% - 8px);
    height: 26px;
    /* Courbe douce jusqu'à la coupe, puis le fond plein sur les 8 px qui séparent la page de la barre. */
    background: linear-gradient(
      to bottom,
      transparent,
      color-mix(in srgb, var(--bg) 18%, transparent) 4px,
      color-mix(in srgb, var(--bg) 50%, transparent) 9px,
      color-mix(in srgb, var(--bg) 84%, transparent) 14px,
      var(--bg) 18px
    );
    pointer-events: none;
  }

  /* « En cours de lecture » passe derrière la barre : pas de dégradé sur elle. */
  .dock.expanded::before {
    display: none;
  }

  /* Mes statistiques ont un fond d'ambiance sur toute la fenêtre : la page s'y fond elle-même (voir Stats), un
     dégradé vers la couleur unie du fond y ferait une bande sombre. */
  :global(main:has(.backdrop-fade)) .dock::before {
    display: none;
  }

  .bar {
    position: relative;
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

  .link {
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    letter-spacing: inherit;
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

  .queue {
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

  /* La page continue derrière la carte : pas de dégradé au-dessus d'elle. */
  :global(html.phone) .dock::before {
    display: none;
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
  :global(html.phone) .expand,
  :global(html.phone) .scrub .t,
  :global(html.phone) .knob {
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

  /* La progression est un filet sous le titre et les boutons, détaché du bord de la carte, qui ne se touche pas
     (on avance dans le morceau depuis le lecteur plein écran, en touchant la pochette). */
  :global(html.phone) .scrub {
    position: absolute;
    right: 24px;
    bottom: 7px;
    /* À l'aplomb du titre, à côté de la pochette. */
    left: 66px;
    display: block;
    pointer-events: none;
  }

  /* Le filet s'aligne sur toute la carte, pas sur le bloc des boutons. */
  :global(html.phone) .mid {
    position: static;
  }

  :global(html.phone) .seek {
    height: 2px;
  }

  :global(html.phone) .line {
    height: 2px;
    border-radius: 1px;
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

  /* Verre : GlassPane dessine la vitre, et la courbe avec la page derrière elle : la lueur de la pochette. */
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

  .bar.glass.tinted.playing .ambient {
    opacity: 1;
  }

  .bar.glass .sub {
    color: #ffffffd9;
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

  .bar.glass.tinted .ctl.play {
    background: linear-gradient(170deg, color-mix(in srgb, var(--accent) 34%, transparent), color-mix(in srgb, var(--accent) 12%, transparent) 55%, color-mix(in srgb, var(--accent) 22%, transparent));
  }
</style>
