<script lang="ts">
  // Des morceaux en lignes : pochette, titre et artiste, album, durée. Ceux d'une bibliothèque, ou les plus écoutés d'un
  // artiste, alors numérotés.
  import { formatClock, type Item } from "../lib/api";
  import { go, nav } from "../lib/nav.svelte";
  import { current } from "../lib/player.svelte";
  import Icon from "./Icon.svelte";
  import QualityBadge from "./QualityBadge.svelte";
  import Stars from "./Stars.svelte";
  import TrackLink from "./TrackLink.svelte";
  import { showsQuality } from "../lib/quality.svelte";
  import { t } from "../lib/i18n";
  import { menuable } from "../lib/longpress";

  /** `rate` : les étoiles de chaque titre, à noter d'un clic. */
  let { tracks, onplay, numbered = false, rate = false }: { tracks: Item[]; onplay: (track: Item) => void; numbered?: boolean; rate?: boolean } = $props();

  const playingKey = $derived(current()?.ratingKey);
  // Administrateur : la qualité audio de chaque titre.
  const quality = $derived(tracks.some(showsQuality));

  function openMenu(e: MouseEvent, item: Item) {
    e.preventDefault();
    e.stopPropagation();
    nav.menu = { item, x: e.clientX, y: e.clientY };
  }
</script>

<div class="list" class:numbered class:quality class:rate>
  {#each tracks as track, i (track.ratingKey)}
    <div class="track" class:playing={playingKey === track.ratingKey} data-key={track.ratingKey} oncontextmenu={(e) => openMenu(e, track)} role="group">
      <button class="main" onclick={() => onplay(track)} aria-label={t("trackGrid.play", { title: track.title })} use:menuable={numbered ? track : undefined}>
        {#if numbered}<span class="num">{i + 1}</span>{/if}
        <span class="cover">
          {#if track.poster}<img src={track.poster} alt="" loading="lazy" />{/if}
          <span class="hover"><Icon name="play" size={16} filled /></span>
        </span>
        <span class="text">
          <span class="t"><TrackLink to={track.albumKey} text={track.title} /></span>
          <!-- Numérotés : sur la page de l'artiste, qui n'a pas à mener à elle-même. -->
          <span class="a"><TrackLink to={numbered ? null : track.showKey} text={track.subtitle ?? ""} /></span>
        </span>
      </button>
      {#if track.albumKey}
        <button class="album" onclick={() => go({ name: "item", ratingKey: track.albumKey! })} title={t("trackGrid.openAlbum")}>{track.albumTitle ?? ""}</button>
      {:else}
        <span class="album">{track.albumTitle ?? ""}</span>
      {/if}
      {#if quality}<span class="note">{#if showsQuality(track)}<QualityBadge keys={track.ratingKey} />{/if}</span>{/if}
      {#if rate}<span class="stars-cell"><Stars item={track} /></span>{/if}
      <span class="dur">{track.durationMs ? formatClock(track.durationMs / 1000) : ""}</span>
      <button class="dots" onclick={(e) => openMenu(e, track)} aria-label={t("trackGrid.moreActions")} title={t("trackGrid.moreActions")}><Icon name="more" size={18} /></button>
    </div>
  {/each}
</div>

<style>
  /* Hors de l'écran, une ligne n'est pas dessinée : la liste peut compter des milliers de morceaux. */
  .track {
    display: grid;
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 52px 36px;
    align-items: center;
    gap: 16px;
    min-height: 64px;
    padding: 0 8px;
    border-bottom: 1px solid var(--border);
    content-visibility: auto;
    contain-intrinsic-height: auto 64px;
  }

  .quality .track {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 52px 52px 36px;
  }

  .rate {
    container-type: inline-size;
  }

  .rate .track {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 96px 52px 36px;
  }

  .rate.quality .track {
    grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 52px 96px 52px 36px;
  }

  /* Pas encore noté : les étoiles n'apparaissent qu'au survol de la ligne, comme dans Plex. */
  .stars-cell :global(.stars:not(.rated)) {
    opacity: 0;
    transition: opacity 0.15s;
  }

  .track:hover .stars-cell :global(.stars),
  .stars-cell :global(.stars:has(:focus-visible)) {
    opacity: 1;
  }

  /* Petite fenêtre : le titre et l'album gardent la place. */
  @container (max-width: 560px) {
    .stars-cell {
      display: none;
    }

    .rate .track {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 52px 36px;
    }

    .rate.quality .track {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr) 52px 52px 36px;
    }
  }

  .note {
    display: grid;
    justify-items: center;
  }

  .track:hover {
    background: #ffffff0a;
  }

  .main {
    display: grid;
    grid-template-columns: 48px minmax(0, 1fr);
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding: 7px 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  /* Titres populaires d'un artiste : le rang d'abord, et des lignes sans trait, arrondies au survol. */
  .numbered .main {
    grid-template-columns: 28px 48px minmax(0, 1fr);
  }

  .numbered .track {
    border-bottom: none;
    border-radius: 999px;
  }

  .num {
    color: var(--text-dim);
    font-variant-numeric: tabular-nums;
    text-align: center;
  }

  .cover {
    position: relative;
    display: block;
    width: 48px;
    height: 48px;
    overflow: hidden;
    border-radius: 6px;
    background: var(--bg-elev);
  }

  .cover img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .hover {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: #0009;
    color: #fff;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .track:hover .hover,
  .track.playing .hover {
    opacity: 1;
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

  .track.playing .t {
    color: var(--accent);
  }

  .a,
  .album,
  .dur {
    color: var(--text-dim);
    font-size: 13px;
  }

  .album {
    min-width: 0;
    justify-self: start;
    max-width: 100%;
    padding: 6px 0;
    border: none;
    background: none;
    text-align: left;
  }

  button.album:hover {
    color: var(--text);
    text-decoration: underline;
  }

  .dur {
    font-variant-numeric: tabular-nums;
    text-align: right;
  }

  .dots {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
  }

  .dots:hover {
    background: #ffffff14;
    color: var(--text);
  }

  /* Téléviseur : une ligne, une étape ; l'appui long sur OK ouvre le menu du titre. */
  :global(html.tv) .numbered .dots,
  :global(html.tv) .numbered .album {
    display: none;
  }

  :global(html.tv) .numbered .track {
    grid-template-columns: minmax(0, 1fr) 64px;
  }

  :global(html.tv) .numbered .main {
    padding-left: 8px;
  }

  /* Le cadre entoure toute la ligne, par l'intérieur : autour du seul bouton, la ligne le coupait en haut et en bas. */
  :global(html.tv) .numbered .main:focus {
    outline: none;
  }

  :global(html.tv) .numbered .track:has(.main:focus) {
    outline: 3px solid var(--accent);
    outline-offset: -3px;
    background: color-mix(in srgb, var(--accent) 12%, transparent);
  }

  /* Téléphone : le titre et l'artiste prennent la place de l'album (on l'ouvre par le menu ⋮). */
  :global(html.phone) .track {
    grid-template-columns: minmax(0, 1fr) auto 40px;
    gap: 8px;
    padding: 0;
  }

  :global(html.phone) .quality .track {
    grid-template-columns: minmax(0, 1fr) auto auto 40px;
  }

  :global(html.phone) .album {
    display: none;
  }

  :global(html.phone) .dots {
    width: 40px;
    height: 44px;
  }
</style>
