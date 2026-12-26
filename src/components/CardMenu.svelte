<script lang="ts">
  import { api, errorText, isMusic } from "../lib/api";
  import { go, nav, reload, toast } from "../lib/nav.svelte";
  import { editable, manages, onPlex } from "../lib/unified";
  import { addToQueue, play, player, playMusic } from "../lib/player.svelte";
  import { canDownload, downloadItem, downloadMusic, offline, removeDownload, type Quality } from "../lib/offline.svelte";
  import Icon from "./Icon.svelte";
  import Stars from "./Stars.svelte";
  import QualityChoice from "./QualityChoice.svelte";
  import { t } from "../lib/i18n";
  import { inPlaylist } from "../lib/playlistEdit";
  import { deletable, shareable } from "../lib/titleAdmin";
  import { reportable, reportItem } from "../lib/issues";

  // Menu « ⋮ » d'une jaquette ou d'un titre : actions de lecture, file d'attente et playlists (musique),
  // puis gestion (administrateur seulement : modifier, actualiser, analyser, supprimer un morceau ou un album ; une
  // playlist : modifier et supprimer, par chacun).
  // Le menu se ferme avant que l'action ne s'exécute : on garde donc le contenu visé à part.
  const menu = $derived(nav.menu!);
  let item = $state(nav.menu!.item);
  $effect.pre(() => {
    if (nav.menu) item = nav.menu.item;
  });
  const music = $derived(isMusic(item.kind));

  let el = $state<HTMLElement>();
  // Hauteur du menu, relue chaque fois qu'elle change : il s'allonge après son ouverture, quand la liste de
  // visionnage a répondu ou qu'il passe au choix de la qualité.
  let height = $state(300);
  $effect(() => {
    if (!el) return;
    const node = el;
    height = node.offsetHeight;
    const watcher = new ResizeObserver(() => (height = node.offsetHeight));
    watcher.observe(node);
    return () => watcher.disconnect();
  });
  // Le menu reste dans la fenêtre, même ouvert près d'un bord ; plus haut qu'elle, il part du haut et défile.
  const pos = $derived.by(() => {
    const w = 240;
    const h = height;
    return {
      left: Math.min(menu.x, window.innerWidth - w - 12),
      top: Math.max(12, Math.min(menu.y, window.innerHeight - h - 12)),
    };
  });

  function close() {
    nav.menu = null;
  }

  async function run(action: () => Promise<unknown>, done?: string) {
    close();
    try {
      await action();
      if (done) toast(done);
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  function start(shuffle = false, radio = false) {
    run(() => (music ? playMusic(item.ratingKey, { shuffle, radio }) : play(item.ratingKey)));
  }

  // « Non vu » remet aussi à zéro une lecture en cours (le titre quitte « Continuer à regarder »).
  const started = $derived(item.watched || (item.viewOffsetMs ?? 0) > 0);

  function setWatched(watched: boolean) {
    run(async () => {
      await api.setWatched(item.ratingKey, watched);
      reload();
    }, watched ? t("cardMenu.markedWatched") : t("cardMenu.markedUnwatched"));
  }

  function openDetails() {
    close();
    go({ name: "item", ratingKey: item.ratingKey });
  }

  function edit() {
    nav.editing = item;
    close();
  }

  function queue(next: boolean) {
    run(() => addToQueue(item.ratingKey, next));
  }

  function open(ratingKey: string) {
    const { playing } = menu;
    close();
    // L'écran de lecture couvre la page : il se replie.
    if (playing) player.expanded = false;
    go({ name: "item", ratingKey, playing });
  }

  // Plex : la note de l'utilisateur, pour ce qui se note (pas les collections ni les playlists).
  const rateable = $derived(onPlex(item) && ["movie", "show", "season", "episode", "artist", "album", "track"].includes(item.kind));
  // Un fichier à décrire dans « Voir les informations ».
  const hasFile = $derived(item.kind === "track" || item.kind === "movie" || item.kind === "episode");

  // Liste de visionnage du compte Plex : films et séries (identifiant plex:// du titre), comme dans le menu du téléviseur.
  // svelte-ignore state_referenced_locally
  const watchGuid = onPlex(item) && (item.kind === "movie" || item.kind === "show") ? item.logoGuid : null;
  let watchlisted = $state<boolean | null>(null);
  if (watchGuid) api.watchlisted(watchGuid).then((w) => (watchlisted = w), () => {});

  function toggleWatchlist() {
    const on = !watchlisted;
    run(() => api.setWatchlist(watchGuid!, on), on ? t("tvMenu.watchlistAdded") : t("tvMenu.watchlistRemoved"));
  }

  function removeContinue() {
    run(async () => {
      await api.removeFromContinue(item.ratingKey);
      reload();
    }, t("tvMenu.removedContinue"));
  }

  // « Corriger l'association » et « Dissocier » : Plex, film, série, artiste ou album (saisons, épisodes et morceaux
  // suivent leur série ou leur album, comme dans Plex).
  const matchable = $derived((item.origin?.kind ?? nav.serverKind) !== "jellyfin" && ["movie", "show", "artist", "album"].includes(item.kind));

  function unmatch() {
    const title = item.title;
    run(async () => {
      await api.plexUnmatch(item.ratingKey);
      reload();
    }, t("fixMatch.unmatched", { title }));
  }

  // Le compte a le droit de télécharger (Android) : un titre, un album ou une playlist, pour l'hors-ligne.
  const downloadable = $derived(music && item.kind !== "artist" && canDownload());
  // Un film ou un épisode seul : « Télécharger… » mène au choix de la qualité, dans ce même menu.
  const videoDownload = $derived(!music && item.playable && (item.kind === "movie" || item.kind === "episode") && canDownload());
  const saved = $derived(offline.items.find((d) => d.ratingKey === item.ratingKey));
  let choosing = $state(false);

  function download(quality: Quality) {
    const it = item;
    run(() => downloadItem(it, quality), t("offline.started"));
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} onresize={close} />

{#snippet pages()}
  {#if item.albumKey}
    <button role="menuitem" onclick={() => open(item.albumKey!)}><Icon name="music" size={16} /> {t("tvMenu.goToAlbum")}</button>
  {/if}
  {#if item.showKey}
    <button role="menuitem" onclick={() => open(item.showKey!)}><Icon name="user" size={16} /> {t("cardMenu.goToArtist")}</button>
  {/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close} oncontextmenu={(e) => (e.preventDefault(), close())}></div>
<div class="menu" bind:this={el} style:left="{pos.left}px" style:top="{pos.top}px" role="menu">
  <div class="head">{item.showTitle && item.kind === "episode" ? item.showTitle : item.title}</div>
  {#if choosing}
    <QualityChoice onpick={download} />
  {:else}
  <!-- Plex : la note de l'utilisateur (Jellyfin et Emby n'ont que « J'aime »). -->
  {#if rateable}
    <div class="rating"><Stars {item} size={17} /></div>
  {/if}
  <!-- Titre en cours : d'abord ses pages et la radio ; le lancer ou l'ajouter à la file n'aurait pas de sens. -->
  {#if menu?.playing}
    {@render pages()}
    {#if item.showKey}
      <button role="menuitem" onclick={() => run(() => playMusic(item.showKey!, { radio: true }))}><Icon name="radio" size={16} /> {t("music.detail.radio")}</button>
    {/if}
  {:else if item.playable || music}
    <button role="menuitem" onclick={() => start()}><Icon name="play" size={16} filled /> {t("common.c1.play")}</button>
  {/if}
  {#if music && item.kind !== "track"}
    <button role="menuitem" onclick={() => start(true)}><Icon name="shuffle" size={16} /> {t("common.c1.shuffle")}</button>
  {/if}
  {#if music && item.kind === "artist"}
    <button role="menuitem" onclick={() => start(false, true)}><Icon name="radio" size={16} /> {t("music.detail.radio")}</button>
  {/if}
  {#if !music}
    {#if !item.watched}
      <button role="menuitem" onclick={() => setWatched(true)}><Icon name="checkCircle" size={16} /> {t("cardMenu.markWatched")}</button>
    {/if}
    {#if started}
      <button role="menuitem" onclick={() => setWatched(false)}><Icon name="restart" size={16} /> {t("cardMenu.markUnwatched")}</button>
    {/if}
    {#if (item.viewOffsetMs ?? 0) > 0}
      <button role="menuitem" onclick={removeContinue}><Icon name="x" size={16} /> {t("tvMenu.removeContinue")}</button>
    {/if}
    {#if videoDownload && saved}
      <button role="menuitem" onclick={() => run(() => removeDownload(saved.id))}><Icon name="x" size={16} /> {t("offline.remove")}</button>
    {:else if videoDownload}
      <button role="menuitem" onclick={() => (choosing = true)}><Icon name="download" size={16} /> {t("cardMenu.downloadVideo")}</button>
    {/if}
  {/if}
  {#if music}
    {#if !menu?.playing}
      <button role="menuitem" onclick={() => queue(true)}><Icon name="playNext" size={16} /> {t("queue.playNext")}</button>
      <button role="menuitem" onclick={() => queue(false)}><Icon name="queue" size={16} /> {t("queue.add")}</button>
    {/if}
    {#if item.kind !== "playlist"}
      <button role="menuitem" onclick={() => ((nav.playlistFor = item), close())}><Icon name="playlistAdd" size={16} /> {t("playlist.addTo")}</button>
    {/if}
    {#if inPlaylist(item)}
      <button role="menuitem" onclick={() => ((nav.removingFor = item), close())}><Icon name="x" size={16} /> {t("playlist.remove")}</button>
    {/if}
    {#if downloadable}
      <button role="menuitem" onclick={() => run(() => downloadMusic(item), t("cardMenu.downloadStarted"))}><Icon name="download" size={16} /> {t("cardMenu.download")}</button>
    {/if}
  {/if}
  {#if watchGuid && watchlisted !== null}
    <button role="menuitem" class="watchlist" onclick={toggleWatchlist}><Icon name="pin" size={16} /> {watchlisted ? t("tvMenu.removeWatchlist") : t("tvMenu.addWatchlist")}</button>
  {/if}
  {#if hasFile}
    <button role="menuitem" onclick={() => ((nav.infoFor = item), close())}><Icon name="info" size={16} /> {t("trackInfo.open")}</button>
  {/if}
  {#if reportable(item)}
    <button role="menuitem" onclick={() => (reportItem(item), close())}><Icon name="alert" size={16} /> {t("issues.report")}</button>
  {/if}
  {#if item.kind === "track"}
    {#if !menu?.playing}{@render pages()}{/if}
  {:else if !menu.here}
    <button role="menuitem" onclick={openDetails}>
      <Icon name="chevronRight" size={16} /> {t("cardMenu.openDetails")}
    </button>
  {/if}
  {#if editable(item) || deletable(item)}<div class="sep"></div>{/if}
  {#if editable(item)}
    <button role="menuitem" onclick={edit}><Icon name="edit" size={16} /> {t("cardMenu.edit")}</button>
  {/if}
  {#if shareable(item)}
    <button role="menuitem" onclick={() => ((nav.sharing = item), close())}><Icon name="user" size={16} /> {t("libraryMenu.access")}</button>
  {/if}
  {#if manages(item) && item.kind !== "playlist"}
    {#if item.kind === "movie" || item.kind === "show"}
      <button role="menuitem" onclick={() => ((nav.collectionFor = item), close())}>
        <Icon name="library" size={16} /> {t("collection.addTo")}
      </button>
    {/if}
    <button role="menuitem" onclick={() => run(() => api.refreshMetadata(item.ratingKey), t("cardMenu.refreshStarted"))}>
      <Icon name="restart" size={16} /> {t("cardMenu.refreshMetadata")}
    </button>
    <button role="menuitem" onclick={() => run(() => api.analyze(item.ratingKey), t("cardMenu.analyzeStarted"))}>
      <Icon name="search" size={16} /> {t("cardMenu.analyze")}
    </button>
    <!-- Association (Plex) : film, série, artiste ou album ; saisons, épisodes et morceaux suivent leur parent. -->
    {#if matchable}
      <button role="menuitem" onclick={() => ((nav.matching = item), close())}><Icon name="link" size={16} /> {t("fixMatch.open")}</button>
      <button role="menuitem" onclick={unmatch}><Icon name="unlink" size={16} /> {t("fixMatch.unmatch")}</button>
    {/if}
  {/if}
  {#if deletable(item)}
    <button role="menuitem" class="danger" onclick={() => ((nav.deleting = item), close())}><Icon name="trash" size={16} /> {t("deleteTitle.confirm")}</button>
  {/if}
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }

  .menu {
    position: fixed;
    z-index: 61;
    width: 240px;
    /* Une fenêtre plus basse que le menu : il défile, au lieu de perdre ses dernières entrées. */
    max-height: calc(100vh - 24px);
    overflow-y: auto;
    padding: 6px;
    border: 1px solid #ffffff1a;
    border-radius: 20px;
    background: color-mix(in srgb, var(--bg-elev) 95%, transparent);
    backdrop-filter: blur(18px);
    box-shadow: 0 18px 44px #000b;
    animation: pop 0.12s var(--ease);
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }

  .head {
    padding: 8px 10px 6px;
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    text-align: left;
    font-size: 13px;
  }

  button:hover {
    background: #ffffff14;
  }

  button :global(svg) {
    color: var(--text-dim);
  }

  .danger,
  .danger :global(svg) {
    color: var(--danger);
  }

  .rating {
    padding: 0 6px 6px;
  }

  .rating :global(button) {
    width: auto;
    padding: 3px;
  }

  .sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }
</style>
