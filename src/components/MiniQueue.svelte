<!-- Sous la pochette du mini lecteur : les titres à venir, à réordonner, et les playlists du serveur. -->
<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, errorText, formatClock, type Item } from "../lib/api";
  import { t } from "../lib/i18n";
  import { toast } from "../lib/nav.svelte";
  import { current, moveInQueue, mpv, player, playMusic, shown } from "../lib/player.svelte";
  import { byLastPlay } from "../lib/playlistPlays";
  import { reorder } from "../lib/reorder";
  import Icon from "./Icon.svelte";

  let tab = $state<"queue" | "playlists">("queue");
  let playlists = $state<Item[] | null>(null);
  let list = $state<HTMLElement>();
  /** La playlist ouverte, et ses titres : rien ne se lance avant qu'on en choisisse un. */
  let opened = $state<Item | null>(null);
  let tracks = $state<Item[] | null>(null);

  // Le titre en cours en haut de la liste : on voit d'abord ce qui arrive.
  function showCurrent() {
    const row = list?.querySelector<HTMLElement>(".current");
    if (list && row) list.scrollTop = row.offsetTop;
  }
  onMount(showCurrent);

  async function open(p: Item) {
    opened = p;
    tracks = null;
    try {
      const got = await api.tracks(p.ratingKey);
      if (opened === p) tracks = got;
    } catch (e) {
      if (opened === p) opened = null;
      toast(errorText(e), true);
    }
  }

  async function showPlaylists() {
    tab = "playlists";
    opened = null;
    if (playlists) return;
    try {
      const music = (await api.sections()).filter((s) => s.kind === "artist");
      const all = (await Promise.all(music.map((s) => api.playlists(s.key)))).flat();
      // Plusieurs bibliothèques de musique peuvent rendre les mêmes.
      playlists = byLastPlay([...new Map(all.map((p) => [p.ratingKey, p])).values()]);
    } catch (e) {
      tab = "queue";
      toast(errorText(e), true);
    }
  }

  /** Les titres à venir ne prennent la place de la playlist qu'une fois reçus : la liste ne se vide pas entre-temps. */
  async function start(p: Item, opts: { start?: string; shuffle?: boolean }) {
    try {
      await playMusic(p.ratingKey, opts);
      if (!player.queue.length) return;
      tab = "queue";
      await tick();
      showCurrent();
    } catch (e) {
      toast(errorText(e), true);
    }
  }
</script>

<div class="drawer">
  <div class="tabs" role="tablist">
    <button role="tab" aria-selected={tab === "queue"} class:on={tab === "queue"} onclick={() => (tab = "queue")}>{t("nowPlaying.upNext")}</button>
    <button role="tab" aria-selected={tab === "playlists"} class:on={tab === "playlists"} onclick={showPlaylists}>{t("music.library.tabs.playlists")}</button>
  </div>
  {#if tab === "queue"}
    <!-- Par sa poignée, un titre se prend tout de suite ; ailleurs, en le maintenant. -->
    <div class="rows" bind:this={list} use:reorder={{ onmove: moveInQueue, handle: ".grip" }}>
      {#each shown().queue as track, i (track.ratingKey + i)}
        <button class="row" data-index={i} class:current={i === shown().index} class:past={i < shown().index} onclick={() => mpv("set_property", "playlist-pos", i)}>
          {#if track.cover}<img src={track.cover} alt="" loading="lazy" draggable="false" />{:else}<span class="ph"></span>{/if}
          <span class="text"><strong>{track.title}</strong><span>{track.artist ?? ""}</span></span>
          <span class="end"><span class="time">{formatClock(track.durationMs / 1000)}</span><span class="grip"><Icon name="grip" size={18} /></span></span>
        </button>
      {/each}
    </div>
  {:else if opened}
    {@const p = opened}
    <div class="inside">
      <div class="row two head">
        <button class="open back" onclick={() => (opened = null)} aria-label={`${t("common.c1.back")} : ${p.title}`} title={t("common.c1.back")}>
          <span class="chevron"><Icon name="chevronLeft" size={18} /></span>
          <span class="text"><strong>{p.title}</strong><span>{p.subtitle ?? ""}</span></span>
        </button>
        <button class="mix" onclick={() => start(p, { shuffle: true })} aria-label={`${t("musicBar.shuffle")} : ${p.title}`} title={t("musicBar.shuffle")}><Icon name="shuffle" size={15} /></button>
      </div>
      {#if tracks}
        <div class="rows">
          {#each tracks as track, i (track.playlistItemId ?? track.ratingKey + i)}
            <button class="row" class:current={track.ratingKey === current()?.ratingKey} onclick={() => start(p, { start: track.ratingKey })}>
              {#if track.poster}<img src={track.poster} alt="" loading="lazy" draggable="false" />{:else}<span class="ph"></span>{/if}
              <span class="text"><strong>{track.title}</strong><span>{track.subtitle ?? ""}</span></span>
              <span class="time">{track.durationMs ? formatClock(track.durationMs / 1000) : ""}</span>
            </button>
          {/each}
        </div>
      {:else}<p>{t("common.c1.loading")}</p>{/if}
    </div>
  {:else if !playlists}
    <p>{t("common.c1.loading")}</p>
  {:else if !playlists.length}
    <p>{t("mini.noPlaylist")}</p>
  {:else}
    <div class="rows">
      {#each playlists as p (p.ratingKey)}
        <div class="row two">
          <button class="open" onclick={() => open(p)}>
            {#if p.poster}<img src={p.poster} alt="" loading="lazy" draggable="false" />{:else}<span class="ph"></span>{/if}
            <span class="text"><strong>{p.title}</strong><span>{p.subtitle ?? ""}</span></span>
          </button>
          <button class="mix" onclick={() => start(p, { shuffle: true })} aria-label={`${t("musicBar.shuffle")} : ${p.title}`} title={t("musicBar.shuffle")}><Icon name="shuffle" size={15} /></button>
        </div>
      {/each}
    </div>
  {/if}
</div>

<style>
  .drawer {
    position: absolute;
    top: 100vw;
    right: 0;
    bottom: 0;
    left: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: 6px;
    padding-top: 8px;
    color: #fff;
  }

  .tabs {
    display: flex;
    gap: 4px;
    margin: 0 10px;
    padding: 3px;
    border-radius: 999px;
    background: #ffffff1a;
    box-shadow: inset 0 0 0 1px #ffffff1f;
  }

  button {
    border: none;
    background: none;
    color: inherit;
  }

  .tabs button {
    flex: 1;
    padding: 4px 8px;
    border-radius: 999px;
    color: #ffffffbf;
    font-size: 12px;
    font-weight: 600;
    transition: background 0.15s;
  }

  .tabs button.on {
    background: #ffffff33;
    color: #fff;
    box-shadow:
      inset 0 0 0 1px #ffffff2e,
      inset 0 1px 4px #ffffff40;
  }

  .rows {
    overflow-y: auto;
    padding: 0 6px 8px;
    scrollbar-width: thin;
    scrollbar-color: #ffffff40 transparent;
  }

  .row,
  .open {
    display: grid;
    grid-template-columns: 34px minmax(0, 1fr) auto;
    align-items: center;
    gap: 9px;
    width: 100%;
    text-align: left;
  }

  .row {
    padding: 4px 6px;
    border-radius: 999px;
  }

  .row:hover {
    background: #ffffff1f;
  }

  .row.two {
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 0 4px 0 0;
  }

  .open {
    grid-template-columns: 34px minmax(0, 1fr);
    padding: 4px 0 4px 6px;
  }

  .inside {
    display: grid;
    /* Sans ce 0, un long titre élargirait la liste au-delà de la fenêtre. */
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    min-height: 0;
  }

  .head {
    width: auto;
    margin: 0 6px;
  }

  .chevron {
    display: grid;
    place-items: center;
    height: 34px;
  }

  .past {
    opacity: 0.5;
  }

  .current strong {
    color: var(--accent);
  }

  img,
  .ph {
    width: 34px;
    height: 34px;
    border-radius: 50%;
    object-fit: cover;
    background: #ffffff1f;
  }

  .text {
    display: grid;
    line-height: 1.3;
  }

  .text > * {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .text strong {
    font-size: 12.5px;
    font-weight: 600;
  }

  .text span,
  .time {
    color: #ffffffa6;
    font-size: 11px;
  }

  /* La poignée prend la place de la durée, sous la souris. */
  .end {
    display: grid;
    place-items: center end;
    min-width: 32px;
    height: 34px;
  }

  .end > * {
    grid-area: 1 / 1;
  }

  .time {
    /* Effacée, elle resterait par-dessus la poignée. */
    pointer-events: none;
    padding-right: 4px;
    font-variant-numeric: tabular-nums;
  }

  .grip {
    display: grid;
    place-items: center;
    width: 32px;
    height: 34px;
    opacity: 0;
    cursor: grab;
  }

  .row:hover .grip,
  .row:global(.reorder-lifted) .grip {
    opacity: 1;
  }

  .row:hover .time,
  .row:global(.reorder-lifted) .time {
    opacity: 0;
  }

  .mix {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    padding: 0;
    border-radius: 50%;
  }

  .mix:hover {
    background: #ffffff2e;
  }

  p {
    margin: 0;
    padding: 24px 12px;
    color: #ffffffa6;
    font-size: 12px;
    text-align: center;
  }
</style>
