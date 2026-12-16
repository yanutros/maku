<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, errorText, formatClock, formatDuration, type Item, type ItemDetail } from "../lib/api";
  import { closeOnBack, go, nav, toast } from "../lib/nav.svelte";
  import { manages, onPlex } from "../lib/unified";
  import { current, player, playMusic } from "../lib/player.svelte";
  import PosterCard from "../components/PosterCard.svelte";
  import Icon from "../components/Icon.svelte";
  import { t } from "../lib/i18n";
  import { canDownload } from "../lib/offline.svelte";
  import DownloadButton from "../components/DownloadButton.svelte";
  import { device } from "../lib/device";
  import { useAmbient } from "../lib/ambient.svelte";
  import { menuable } from "../lib/longpress";
  import Stars from "../components/Stars.svelte";
  import { removeMix, touchMix, type Mix } from "../lib/mixes.svelte";
  import { back } from "../lib/nav.svelte";
  import { inPlaylist, onPlaylistMove, onPlaylistRemoval } from "../lib/playlistEdit";
  import { reorder } from "../lib/reorder";
  import { reveal } from "../lib/spatial";

  // `mix` : la fiche d'un « Mix of Three » (MixDetail), dont les titres sont ceux de ses trois playlists.
  let { item, mix = null }: { item: ItemDetail; mix?: Mix | null } = $props();

  let albums = $state<Item[]>([]);
  let tracks = $state<Item[] | null>(null);

  const isArtist = $derived(item.kind === "artist");
  // Téléviseur : le fond flouté de la pochette est posé derrière toute la fenêtre, menu compris (App.svelte) :
  // la page, qui glisse quand le menu se déplie, ne peut pas le dessiner jusqu'au bord elle-même.
  $effect(() => (device.tv ? useAmbient(item.poster ?? null) : undefined));
  const label: Record<string, string> = {
    artist: t("music.detail.kind.artist"),
    album: t("music.detail.kind.album"),
    playlist: t("music.detail.kind.playlist"),
    track: t("music.detail.kind.track"),
  };
  const totalMs = $derived(tracks?.reduce((sum, tr) => sum + (tr.durationMs ?? 0), 0) ?? 0);
  // Une playlist ou une compilation mélange les artistes : on les affiche sur chaque ligne.
  const showArtists = $derived(
    item.kind === "playlist" || (tracks ?? []).some((tr) => tr.subtitle && tr.subtitle !== item.showTitle),
  );
  const playingKey = $derived(current()?.ratingKey);

  // Plex note de 1 à 5 étoiles ; Jellyfin et Emby n'ont que « J'aime » (menu du téléviseur).
  const stars = $derived(onPlex(item));

  /** Menu « ⋮ » d'un titre ou de la fiche : sous le bouton, ou à l'endroit du clic droit. */
  function openMenu(e: MouseEvent, it: Item) {
    e.preventDefault();
    e.stopPropagation();
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const fromButton = e.type === "click";
    nav.menu = { item: it, x: fromButton ? r.left : e.clientX, y: fromButton ? r.bottom + 4 : e.clientY, here: it === item };
  }

  function start(opts: { start?: string; shuffle?: boolean; radio?: boolean } = {}) {
    if (mix) touchMix(mix.id);
    const keys = mix ? mix.playlists.map((p) => p.key) : undefined;
    playMusic(item.ratingKey, { ...opts, keys }).catch((e) => toast(errorText(e), true));
  }

  // Playlist du compte : chaque ligne a sa croix, comme dans Plex (son menu a la même action, au téléphone et à la télé).
  const removable = $derived(!!tracks?.some(inPlaylist));
  let list = $state<HTMLElement>();

  // Ordre de la playlist : la poignée d'une ligne (ou un titre maintenu) se glisse ; au clavier et à la télécommande,
  // le titre saisi suit les flèches. La page change tout de suite, le serveur suit.
  let moving = $state<{ entry: string; before: Item[] } | null>(null);
  let sending = Promise.resolve();

  function arrange(from: number, to: number) {
    const next = [...tracks!];
    next.splice(to, 0, ...next.splice(from, 1));
    tracks = next;
  }

  /** Envoie la place du titre au serveur. Un déplacement après l'autre : chacun part de l'ordre laissé par le précédent. */
  function saveMove(entry: string) {
    const index = tracks!.findIndex((tr) => tr.playlistItemId === entry);
    const after = index > 0 ? tracks![index - 1].playlistItemId! : null;
    sending = sending
      .then(() => api.moveInPlaylist(item.ratingKey, entry, after, index))
      .catch(async (e) => {
        toast(errorText(e), true);
        // Refusé : la page reprend l'ordre du serveur.
        await load().catch(() => {});
      });
  }

  function dragged(from: number, to: number) {
    const entry = tracks![from].playlistItemId!;
    arrange(from, to);
    saveMove(entry);
  }

  function pick(tr: Item) {
    if (tracks?.some((x) => x.playlistItemId === tr.playlistItemId)) moving = { entry: tr.playlistItemId!, before: tracks };
  }

  function drop() {
    const { entry, before } = moving!;
    moving = null;
    if (before.findIndex((tr) => tr.playlistItemId === entry) !== tracks!.findIndex((tr) => tr.playlistItemId === entry)) saveMove(entry);
  }

  /** Garde la sélection sur le titre saisi : la ligne déplacée la perd. */
  async function follow(entry: string) {
    const on = device.tv ? "button.track" : "button.grip";
    await tick();
    const el = list?.querySelectorAll("[data-index]")[tracks!.findIndex((tr) => tr.playlistItemId === entry)]?.querySelector<HTMLElement>(on);
    el?.focus({ preventScroll: true });
    if (el) reveal(el, { center: device.tv });
  }

  function cancelMove() {
    if (!moving) return;
    const { entry, before } = moving;
    moving = null;
    tracks = before;
    void follow(entry);
  }

  function moveKey(e: KeyboardEvent) {
    if (!moving || !e.key.startsWith("Arrow")) {
      if (moving && e.key === "Tab") cancelMove();
      return;
    }
    e.preventDefault();
    const { entry } = moving;
    const from = tracks!.findIndex((tr) => tr.playlistItemId === entry);
    const to = from + (e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0);
    if (to === from || to < 0 || to >= tracks!.length) return;
    arrange(from, to);
    void follow(entry);
  }

  $effect(() => (moving ? closeOnBack(cancelMove) : undefined));
  onMount(() => onPlaylistMove(pick));

  onMount(() =>
    onPlaylistRemoval(async (playlist, entry) => {
      if (playlist !== item.ratingKey || mix || !tracks) return;
      const at = tracks.findIndex((tr) => tr.playlistItemId === entry);
      if (at < 0) return;
      const row = list?.querySelectorAll(".row:not(.header)")[at];
      const focused = row?.contains(document.activeElement) ? (document.activeElement as HTMLElement).classList : null;
      tracks = tracks.filter((tr) => tr.playlistItemId !== entry);
      if (!focused) return;
      // La sélection était sur la ligne partie (télécommande, clavier) : elle passe à celle qui prend sa place.
      const on = focused.contains("remove") ? ".remove" : focused.contains("dots") ? ".dots" : "button.track";
      await tick();
      const rows = list?.querySelectorAll(".row:not(.header)");
      const next = rows?.[Math.min(at, rows.length - 1)]?.querySelector<HTMLElement>(on);
      (next ?? document.querySelector<HTMLElement>(".detail .actions .btn"))?.focus();
    }),
  );

  async function load() {
    const playlistKey = item.kind === "playlist" ? item.ratingKey : undefined;
    const list = await api.tracks(item.ratingKey);
    moving = null;
    tracks = playlistKey ? list.map((tr) => ({ ...tr, playlistKey })) : list;
  }

  onMount(() => {
    if (item.kind === "artist") {
      api.children(item.ratingKey).then((a) => (albums = a), (e) => toast(errorText(e), true));
    } else if (mix) {
      // Les titres des trois playlists à la suite ; un titre présent dans deux d'entre elles n'y est qu'une fois.
      Promise.all(mix.playlists.map((p) => api.tracks(p.key).catch(() => [] as Item[]))).then((lists) => {
        const seen = new Set<string>();
        tracks = lists.flat().filter((tr) => !seen.has(tr.ratingKey) && !!seen.add(tr.ratingKey));
      });
    } else {
      load().catch((e) => toast(errorText(e), true));
    }
  });
</script>

<svelte:window onkeydowncapture={moveKey} onpointerdown={cancelMove} />

<div class="backdrop" style:background-image={item.poster ? `url("${item.poster}")` : undefined}></div>

<div class="page detail">
  <div class="head">
    <div class="cover" class:round={isArtist} class:mosaic={!!mix}>
      {#if mix}
        <!-- Mix : les pochettes de ses trois playlists, la première en grand. -->
        {#each mix.playlists as p, i (p.key)}<span class="tile" class:lead={i === 0}>{#if p.poster}<img src={p.poster} alt="" />{/if}</span>{/each}
      {:else if item.poster}<img src={item.poster} alt="" />{:else}<Icon name="music" size={64} />{/if}
      <!-- La pochette lance la lecture, comme dans Plex (au téléviseur, le bouton « Lire » reste le premier choix). -->
      {#if !device.tv}
        <!-- Doublon du bouton « Lire » : hors du parcours au clavier et des lecteurs d'écran, qui ont déjà celui-là. -->
        <button class="cover-play" onclick={() => start()} title={t("music.detail.play")} tabindex="-1" aria-hidden="true">
          <span><Icon name="play" size={26} filled /></span>
        </button>
      {/if}
    </div>
    <div class="info">
      <div class="eyebrow">{mix ? t("mix.eyebrow") : (label[item.kind] ?? "")}</div>
      <h1>{item.title}</h1>
      {#if mix}
        <div class="mix-of">
          {#each mix.playlists as p, i (p.key)}{#if i}<span class="sep">·</span>{/if}<button class="artist" onclick={() => go({ name: "item", ratingKey: p.key })}>{p.title}</button>{/each}
        </div>
      {/if}
      {#if item.showKey && item.showTitle}
        <button class="artist" onclick={() => go({ name: "item", ratingKey: item.showKey! })}>{item.showTitle}</button>
      {/if}
      <div class="meta">
        {#if item.year}<span>{item.year}</span>{/if}
        {#if isArtist && albums.length}<span>{t("music.detail.albumCount", { count: albums.length })}</span>{/if}
        {#if tracks?.length}<span>{t("music.detail.trackCount", { count: tracks.length })}</span>{/if}
        {#if totalMs}<span>{formatDuration(totalMs)}</span>{/if}
        {#each item.genres.slice(0, 3) as g}<span class="genre">{g}</span>{/each}
      </div>
      {#if stars && item.kind !== "playlist"}<div class="rating"><Stars {item} size={18} /></div>{/if}
      <!-- Téléphone : tout sur une ligne. « Lire » garde son nom et prend la place libre ; les autres boutons ne
           montrent que leur icône (`.lbl` masqué), à la taille du bouton « ⋮ ». -->
      <div class="actions">
        <button class="btn primary big" onclick={() => start()}>
          <Icon name="play" size={18} filled /> {t("music.detail.play")}
        </button>
        {#if item.kind !== "track"}
          <button class="btn big icon" onclick={() => start({ shuffle: true })} title={t("music.detail.shuffle")} aria-label={t("music.detail.shuffle")}>
            <Icon name="shuffle" size={18} /> <span class="lbl">{t("music.detail.shuffle")}</span>
          </button>
        {/if}
        <!-- Radio : ses titres mêlés à ceux d'artistes proches, choisis par le serveur. -->
        {#if isArtist}
          <button class="btn big icon" onclick={() => start({ radio: true })} title={t("music.detail.radio")} aria-label={t("music.detail.radio")}>
            <Icon name="radio" size={18} /> <span class="lbl">{t("music.detail.radio")}</span>
          </button>
        {/if}
        <!-- Android : l'album ou la playlist, à écouter hors ligne. -->
        {#if canDownload() && !mix && (item.kind === "album" || item.kind === "playlist")}
          <DownloadButton {item} music round={device.phone} />
        {/if}
        {#if manages(item) && item.kind !== "playlist"}
          <button class="btn big icon" onclick={() => (nav.editing = item)} title={t("music.detail.editInfo")} aria-label={t("music.detail.editInfo")}>
            <Icon name="edit" size={18} /> <span class="lbl">{t("music.detail.edit")}</span>
          </button>
        {/if}
        <!-- File d'attente, playlist, et pour l'administrateur : actualiser, analyser. -->
        {#if mix}
          <button class="btn big icon" onclick={() => (removeMix(mix!.id), back())} title={t("mix.forget")} aria-label={t("mix.forget")}>
            <Icon name="x" size={18} /> <span class="lbl">{t("mix.forget")}</span>
          </button>
        {/if}
        {#if !mix}
          <button class="btn big round-more" onclick={(e) => openMenu(e, item)} aria-label={t("trackGrid.moreActions")} title={t("trackGrid.moreActions")}>
            <Icon name="more" size={20} />
          </button>
        {/if}
      </div>
      {#if item.summary}<p class="summary">{item.summary}</p>{/if}
    </div>
  </div>

  {#if isArtist}
    {#if albums.length}
      <h2 class="row-title">{t("music.detail.albums")}</h2>
      <div class="grid">
        {#each albums as album (album.ratingKey)}<PosterCard item={album} />{/each}
      </div>
    {/if}
  {:else if !tracks}
    <div class="skeleton" style:height="240px"></div>
  {:else}
    <!-- `covers` : une playlist, dont chaque titre a sa pochette. Au téléphone, ses lignes s'aèrent : la pochette, le
         titre, et dessous l'artiste et l'album ; plus de numéro, de colonnes ni de durée. -->
    <div class="tracks" class:covers={item.kind === "playlist"} class:removable bind:this={list} use:reorder={{ onmove: dragged, handle: ".grip" }} data-nav-grid={moving ? "" : undefined}>
      <div class="row header">
        <div class="track" class:artists={showArtists}>
          <span class="num">#</span>
          <span>{t("music.detail.columns.title")}</span>
          {#if showArtists}<span class="album">{t("music.detail.columns.album")}</span>{/if}
          <span class="dur"><Icon name="clock" size={16} /></span>
        </div>
        {#if stars}<span class="rate"></span>{/if}
        <span class="dots"></span>
        {#if removable}<span class="remove"></span>{/if}
      </div>
      <!-- La ligne elle-même pour clé : un même titre peut être deux fois dans une playlist. -->
      {#each tracks as tr, i (tr)}
        <div class="row" class:playing={playingKey === tr.ratingKey} class:moving={!!moving && moving.entry === tr.playlistItemId} data-index={removable ? i : undefined} oncontextmenu={(e) => openMenu(e, tr)} role="group">
        {#if removable}
          <!-- À la souris, elle se glisse (lib/reorder.ts) ; au clavier, Entrée saisit le titre puis le pose. -->
          <button class="grip" onclick={(e) => e.detail === 0 && (moving ? drop() : pick(tr))} aria-label={t("playlist.moveTitle", { title: tr.title })} aria-pressed={moving?.entry === tr.playlistItemId} title={t("playlist.move")}>
            <Icon name="grip" size={16} />
          </button>
        {/if}
        <button
          class="track"
          class:artists={showArtists}
          class:playing={playingKey === tr.ratingKey}
          onclick={() => (moving ? drop() : start({ start: tr.ratingKey }))}
          use:menuable={moving ? undefined : tr}
        >
          <span class="num">
            {#if playingKey === tr.ratingKey && !player.paused}
              <span class="eq"><i></i><i></i><i></i></span>
            {:else}
              <span class="n">{item.kind === "album" ? (tr.index ?? i + 1) : i + 1}</span>
              <span class="p"><Icon name="play" size={14} filled /></span>
            {/if}
          </span>
          <span class="name">
            {#if item.kind === "playlist" && tr.poster}<img src={tr.poster} alt="" loading="lazy" draggable="false" />{/if}
            <span class="text">
              <span class="t">{tr.title}</span>
              {#if showArtists && tr.subtitle}
                <!-- L'album à la suite de l'artiste : téléphone seulement (ailleurs il a sa colonne), et pas s'il
                     porte le nom du titre. -->
                <span class="a">{tr.subtitle}{#if item.kind === "playlist" && tr.albumTitle && tr.albumTitle !== tr.title}<span class="alb">{tr.albumTitle}</span>{/if}</span>
              {/if}
            </span>
          </span>
          {#if showArtists}<span class="album">{tr.albumTitle ?? ""}</span>{/if}
          <span class="dur">{tr.durationMs ? formatClock(tr.durationMs / 1000) : ""}</span>
        </button>
        {#if stars}<span class="rate" class:rated={!!tr.userRating}><Stars item={tr} /></span>{/if}
        <button class="dots" onclick={(e) => openMenu(e, tr)} aria-label={t("trackGrid.moreActions")} title={t("trackGrid.moreActions")}>
          <Icon name="more" size={18} />
        </button>
        {#if removable}
          <button class="remove" onclick={() => (nav.removingFor = tr)} aria-label={t("playlist.remove")} title={t("playlist.remove")}>
            <Icon name="x" size={18} />
          </button>
        {/if}
        </div>
      {/each}
    </div>
  {/if}
</div>

{#if moving}<div class="move-hint" role="status">{t("playlist.moveHint")}</div>{/if}

<style>
  /* Jusqu'au bord de la fenêtre, derrière le menu translucide (comme « En cours de lecture »). */
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 0;
    background-size: cover;
    background-position: center;
    filter: blur(60px) saturate(1.4);
    opacity: 0.35;
    mask-image: linear-gradient(#000 0%, transparent 70%);
    pointer-events: none;
  }

  :global(html.tv) .backdrop {
    display: none;
  }

  .detail {
    position: relative;
    z-index: 1;
    padding-top: 24px;
  }

  .head {
    display: flex;
    gap: 36px;
    align-items: flex-end;
    margin-bottom: 32px;
  }

  .cover {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    width: 240px;
    aspect-ratio: 1;
    overflow: hidden;
    border-radius: var(--radius-lg);
    background: var(--bg-elev);
    color: var(--text-faint);
    box-shadow: 0 20px 50px #000c;
  }

  /* Survol de la pochette : un voile et le bouton de lecture, comme dans Plex. */
  .cover-play {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding: 0;
    border: none;
    border-radius: inherit;
    background: transparent;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.15s, background 0.15s;
  }

  .cover-play span {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: 0 8px 24px #0008;
  }

  .cover:hover .cover-play {
    opacity: 1;
    background: #0006;
  }

  /* Écran tactile : pas de survol, le bouton reste visible sans voile. */
  @media (hover: none) {
    .cover-play {
      opacity: 1;
      align-items: end;
      justify-items: end;
      padding: 12px;
    }

    .cover-play span {
      width: 48px;
      height: 48px;
    }

    /* Photo ronde d'un artiste : le coin est hors du rond, qui rognait le bouton. Il se met au centre. */
    .cover.round .cover-play {
      place-items: center;
      padding: 0;
    }
  }

  .cover.round {
    border-radius: 50%;
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .info {
    min-width: 0;
    max-width: 820px;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  h1 {
    margin: 4px 0 2px;
    font-size: 42px;
    line-height: 1.1;
  }

  .artist {
    padding: 0;
    border: none;
    background: none;
    font-size: 18px;
    font-weight: 600;
  }

  .artist:hover {
    color: var(--accent);
  }

  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px 14px;
    margin-top: 10px;
    color: var(--text-dim);
  }

  .genre {
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 12px;
    font-size: 13px;
  }

  .actions {
    display: flex;
    gap: 10px;
    margin-top: 20px;
  }

  .big {
    height: 44px;
    padding: 0 22px;
  }

  .summary {
    display: -webkit-box;
    margin: 18px 0 0;
    overflow: hidden;
    color: var(--text-dim);
    line-height: 1.6;
    -webkit-line-clamp: 4;
    line-clamp: 4;
    -webkit-box-orient: vertical;
  }

  .tracks {
    display: grid;
  }

  .rating {
    margin-top: 10px;
  }

  .round-more {
    padding: 0 12px;
  }

  /* Une ligne : le titre (bouton), sa note et son menu. */
  .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    align-items: center;
    border-radius: var(--radius);
  }

  .row:not(.header):hover {
    background: #ffffff0f;
  }

  .row.header {
    margin-bottom: 4px;
    border-bottom: 1px solid var(--border);
    border-radius: 0;
  }

  .rate {
    width: 104px;
    display: flex;
    justify-content: center;
  }

  /* Pas encore noté : les étoiles n'apparaissent qu'au survol de la ligne, comme dans Plex. */
  .rate:not(.rated) :global(.stars) {
    opacity: 0;
    transition: opacity 0.15s;
  }

  .row:hover .rate :global(.stars),
  .rate :global(.stars:focus-within) {
    opacity: 1;
  }

  .removable .row {
    position: relative;
    grid-template-columns: minmax(0, 1fr) auto auto auto;
  }

  /* Poignée : à gauche du numéro, au survol de la ligne, comme dans Plex. */
  .grip {
    position: absolute;
    left: 4px;
    z-index: 1;
    display: grid;
    place-items: center;
    width: 28px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 8px;
    background: none;
    color: var(--text-dim);
    cursor: grab;
    opacity: 0;
    touch-action: none;
    transition: opacity 0.15s;
  }

  .grip:hover {
    color: var(--text);
  }

  .row:hover .grip,
  .grip:focus-visible,
  .moving .grip,
  .row:global(.reorder-lifted) .grip {
    opacity: 1;
  }

  .removable .track {
    padding-left: 28px;
  }

  /* Le titre saisi au clavier ou à la télécommande. */
  .row.moving {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    box-shadow: inset 0 0 0 2px var(--accent);
  }

  .move-hint {
    position: fixed;
    bottom: 120px;
    left: 50%;
    z-index: 40;
    padding: 10px 18px;
    border: 1px solid #ffffff1a;
    border-radius: 999px;
    background: var(--bg-elev);
    box-shadow: 0 12px 28px #000b;
    font-weight: 600;
    transform: translateX(-50%);
  }

  .dots,
  .remove {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    margin-right: 4px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
    opacity: 0;
    transition: opacity 0.15s;
  }

  button.dots:hover {
    background: #ffffff14;
    color: var(--text);
  }

  button.remove:hover {
    background: color-mix(in srgb, var(--danger) 18%, transparent);
    color: var(--danger);
  }

  .row:hover .dots,
  .row:hover .remove,
  .dots:focus-visible,
  .remove:focus-visible {
    opacity: 1;
  }

  /* Écran tactile : sans survol, la croix serait invisible et pourtant sous le doigt. Le menu du titre la remplace. */
  @media (hover: none) {
    .remove,
    .grip {
      display: none;
    }

    .removable .track {
      padding-left: 12px;
    }
  }

  /* Téléviseur : l'appui long sur OK ouvre le menu du titre ; téléphone : les points restent visibles,
     la note se donne depuis le menu. */
  :global(html.phone) .remove,
  :global(html.phone) .grip,
  :global(html.tv) .grip,
  :global(html.tv) .remove,
  :global(html.tv) .rate,
  :global(html.tv) .dots {
    display: none;
  }

  :global(html.phone) .rate {
    display: none;
  }

  :global(html.phone) .dots {
    opacity: 1;
  }

  .track {
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) 64px;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 4px 12px;
    border: none;
    border-radius: var(--radius);
    background: none;
    text-align: left;
    color: var(--text);
  }

  .track.artists {
    grid-template-columns: 44px minmax(0, 3fr) minmax(0, 2fr) 64px;
  }

  .header .track {
    min-height: 36px;
    color: var(--text-faint);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }

  /* Télécommande : des lignes un peu écartées, et le cadre dessiné à l'intérieur de la ligne sélectionnée,
     pour ne jamais recouvrir la jaquette ou le texte des lignes voisines. */
  :global(html.tv) .tracks {
    gap: 6px;
  }

  :global(html.tv) button.track:focus {
    outline-offset: -3px;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  .track.playing .t {
    color: var(--accent);
  }

  .num {
    display: grid;
    place-items: center;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }

  .num .p {
    display: none;
  }

  .row:hover .num .n {
    display: none;
  }

  .row:hover .num .p {
    display: block;
    color: var(--text);
  }

  .name {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
  }

  .name img {
    width: 40px;
    height: 40px;
    border-radius: 4px;
    object-fit: cover;
  }

  .text {
    display: grid;
    min-width: 0;
  }

  .t,
  .a,
  .album {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .t {
    font-weight: 500;
  }

  .a,
  .album {
    color: var(--text-dim);
    font-size: 13px;
  }

  /* L'en-tête de la colonne Album garde l'écriture des autres en-têtes. */
  .header .album {
    color: inherit;
    font-size: inherit;
  }

  .alb {
    display: none;
  }

  /* ---------- Téléphone : la liste des titres ---------- */

  /* Pas de colonne Album : le titre garde toute la largeur. */
  :global(html.phone) .track.artists {
    grid-template-columns: 44px minmax(0, 1fr) 64px;
  }

  :global(html.phone) .album {
    display: none;
  }

  /* Playlist : des lignes aérées. La pochette, puis le titre et dessous « artiste · album », sur toute la largeur
     jusqu'au menu « ⋮ » ; ni en-tête, ni numéro, ni durée. Le titre en cours se reconnaît à sa couleur. */
  :global(html.phone) .covers .row.header,
  :global(html.phone) .covers .num,
  :global(html.phone) .covers .dur {
    display: none;
  }

  /* Le cadre de la ligne touchée ou en cours déborde de 8 px de chaque côté : la pochette reste au bord de la page,
     sans que le cadre s'arrête pile sur elle. */
  :global(html.phone) .covers .row:not(.header) {
    margin: 0 -8px;
    padding: 0 8px;
  }

  :global(html.phone) .covers .track,
  :global(html.phone) .covers .track.artists {
    grid-template-columns: minmax(0, 1fr);
    min-height: 68px;
    padding: 6px 8px 6px 0;
  }

  :global(html.tv) .removable .track {
    padding-left: 12px;
  }

  :global(html.phone) .covers .name {
    gap: 14px;
  }

  :global(html.phone) .covers .name img {
    width: 52px;
    height: 52px;
  }

  :global(html.phone) .covers .text {
    gap: 3px;
  }

  :global(html.phone) .covers .t {
    font-size: 16px;
  }

  :global(html.phone) .covers .a {
    font-size: 14px;
  }

  :global(html.phone) .covers .alb {
    display: inline;
  }

  :global(html.phone) .covers .alb::before {
    content: "·";
    margin: 0 6px;
  }

  :global(html.phone) .covers .dots {
    margin-right: 0;
  }

  .dur {
    display: flex;
    justify-content: flex-end;
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
  }

  /* Petit égaliseur animé sur le titre en cours. */
  .eq {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    height: 14px;
  }

  .eq i {
    width: 3px;
    background: var(--accent);
    animation: eq 0.9s ease-in-out infinite;
  }

  .eq i:nth-child(2) {
    animation-delay: -0.3s;
  }

  .eq i:nth-child(3) {
    animation-delay: -0.6s;
  }

  @keyframes eq {
    0%,
    100% {
      height: 30%;
    }
    50% {
      height: 100%;
    }
  }

  /* ---------- Téléphone : pochette au-dessus, boutons en pleine largeur ---------- */

  :global(html.phone) .head {
    flex-direction: column;
    align-items: stretch;
    gap: 18px;
    margin-bottom: 20px;
  }

  :global(html.phone) .cover {
    align-self: center;
    width: 62%;
  }

  :global(html.phone) h1 {
    font-size: 26px;
  }

  /* Une seule ligne : « Lire » prend la place libre, les autres boutons sont des carrés de 44 px à icône seule,
     comme « ⋮ ». */
  :global(html.phone) .actions {
    gap: 8px;
  }

  :global(html.phone) .actions > .btn.primary {
    flex: 1 1 0;
    min-width: 0;
    padding: 0 12px;
  }

  :global(html.phone) .lbl {
    display: none;
  }

  :global(html.phone) .actions > .btn.icon,
  :global(html.phone) .actions > .btn.round-more,
  :global(html.phone) .actions > :global(.download .btn) {
    flex: none;
    width: 44px;
    height: 44px;
    padding: 0;
    border-radius: var(--radius);
  }

  :global(html.phone) .actions > :global(.download) {
    flex: none;
  }

  .cover.mosaic {
    display: grid;
    place-items: stretch;
    grid-template-columns: 2fr 1fr;
    grid-template-rows: 1fr 1fr;
    gap: 2px;
  }

  .cover.mosaic .tile {
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: #ffffff12;
  }

  .cover.mosaic .tile.lead {
    grid-row: 1 / 3;
  }

  .cover.mosaic .tile img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .mix-of {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
  }

  .mix-of .sep {
    color: var(--text-faint);
  }
</style>
