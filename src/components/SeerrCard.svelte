<script lang="ts">
  import { seerrStatusLabel, type SeerrMedia } from "../lib/api";
  import { go, nav } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import { leftLabel, mediaProgress, progressLabel } from "../lib/progress.svelte";
  import ProgressBar from "./ProgressBar.svelte";

  let { media }: { media: SeerrMedia } = $props();

  const progress = $derived(mediaProgress(media));
  const label = $derived(progress ? progressLabel(progress) : seerrStatusLabel(media.status));
  // « Encore 12 min » ; une série dit aussi combien d'épisodes arrivent.
  const arriving = $derived(
    progress
      ? [progress.episodes.length ? t("requestProgress.episodeCount", { count: progress.episodes.length }) : null, leftLabel(progress.leftMs)].filter(Boolean).join(" · ")
      : "",
  );
  const type = $derived(media.mediaType === "movie" ? t("common.c1.movie") : t("common.c1.show"));
  // À demander seulement si rien n'est encore demandé : en cours, partiellement disponible (série) ou
  // disponible, la demande est déjà faite.
  const requestable = $derived(media.status === 0 || media.status === 1);

  function open() {
    go({ name: "seerr", mediaType: media.mediaType, tmdbId: media.tmdbId });
  }
</script>

<div class="card">
  <div class="img">
    {#if media.poster}<img src={media.poster} alt="" loading="lazy" />{/if}
    <span class="type">{type}</span>
    {#if label}
      <span class="badge status" class:ok={media.status === 5} class:info={media.status !== 5}>{label}</span>
    {/if}
    {#if progress}
      <div class="arriving">
        {#if arriving}<span>{arriving}</span>{/if}
        <ProgressBar {progress} />
      </div>
    {/if}
    <!-- Au survol, comme sur Seerr : année, titre et début du synopsis. -->
    <button class="open" onclick={open} aria-label={t("seerrCard.viewTitle", { title: media.title })}>
      <span class="hover-info" class:pad={requestable}>
        {#if media.year}<span class="year">{media.year}</span>{/if}
        <span class="name">{media.title}</span>
        {#if media.overview}<span class="overview">{media.overview}</span>{/if}
      </span>
    </button>
    {#if requestable}
      <button class="btn primary request" onclick={() => (nav.requesting = media)}>{t("seerrCard.request")}</button>
    {/if}
  </div>
  <button class="meta" onclick={open} tabindex="-1">
    <span class="title">{media.title}</span>
    <!-- Téléphone : l'affiche est trop étroite pour deux pastilles ; le genre de titre passe ici, après l'année. -->
    <span class="sub muted">{media.year ?? ""}<span class="sub-type">{media.year ? " · " : ""}{type}</span></span>
  </button>
</div>

<style>
  .card {
    min-width: 0;
  }

  .img {
    position: relative;
    aspect-ratio: 2 / 3;
    background: var(--bg-elev);
    border-radius: var(--radius);
    overflow: hidden;
    box-shadow: 0 4px 14px #0006;
    transition: transform 0.25s var(--ease), box-shadow 0.25s var(--ease);
  }

  .card:hover .img,
  .card:focus-within .img {
    transform: translateY(-4px);
    box-shadow: 0 0 0 2px var(--accent), 0 14px 28px #000a;
  }

  img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .type {
    position: absolute;
    top: 6px;
    left: 6px;
    font-size: 11px;
    background: #000b;
    border-radius: 999px;
    padding: 2px 8px;
  }

  .status {
    position: absolute;
    top: 6px;
    right: 6px;
    max-width: calc(100% - 60px);
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
    backdrop-filter: blur(6px);
  }

  /* Téléchargement en cours : le temps restant et la barre, en bas de l'affiche. */
  .arriving {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    display: grid;
    gap: 5px;
    padding: 8px 10px 10px;
    background: #000000c7;
    backdrop-filter: blur(10px);
    font-size: 12px;
    font-weight: 600;
  }

  .sub-type {
    display: none;
  }

  /* Téléphone : une seule pastille par affiche. Avec un statut, il prend toute la largeur (il était coupé à côté
     du genre de titre), et le genre s'écrit sous le titre. */
  :global(html.phone) .img:has(.status) .type {
    display: none;
  }

  :global(html.phone) .status {
    max-width: calc(100% - 12px);
  }

  :global(html.phone) .img:has(.status) + .meta .sub-type {
    display: inline;
  }

  /* Toute la jaquette ouvre la fiche ; au survol, le synopsis apparaît en bas. */
  .open {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: flex-end;
    padding: 0;
    border: none;
    background: linear-gradient(transparent 20%, #000000f0 85%);
    text-align: left;
    opacity: 0;
    transition: opacity 0.2s;
  }

  .card:hover .open,
  .open:focus-visible {
    opacity: 1;
  }

  /* Téléviseur : le bouton qui ouvre la fiche reste « visible » (transparent) : à opacité nulle, la télécommande
     l'ignorait et les rangées de jaquettes Seerr ne se sélectionnaient pas. Le synopsis n'apparaît qu'à la sélection. */
  :global(html.tv) .open {
    opacity: 1;
    background: none;
  }

  :global(html.tv) .open .hover-info {
    visibility: hidden;
  }

  :global(html.tv) .open:focus {
    outline: none;
    background: linear-gradient(transparent 20%, #000000f0 85%);
  }

  :global(html.tv) .open:focus .hover-info {
    visibility: visible;
  }

  .hover-info {
    display: grid;
    gap: 2px;
    width: 100%;
    padding: 12px;
  }

  /* Place pour le bouton « Demander ». */
  .hover-info.pad {
    padding-bottom: 56px;
  }

  .year {
    color: #fffc;
    font-size: 12px;
    font-weight: 600;
  }

  .name {
    font-size: 16px;
    font-weight: 700;
    line-height: 1.2;
  }

  .overview {
    display: -webkit-box;
    margin-top: 4px;
    overflow: hidden;
    color: #ffffffd0;
    font-size: 12px;
    line-height: 1.4;
    /* Deux lignes : au-delà, la jaquette disparaît sous le texte. Le résumé entier est sur la fiche. */
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .request {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 8px;
    justify-content: center;
    opacity: 0;
    transition: opacity 0.15s;
  }

  .card:hover .request,
  .request:focus-visible {
    opacity: 1;
  }

  .meta {
    display: grid;
    width: 100%;
    padding: 0;
    border: none;
    background: none;
    text-align: left;
  }

  .title,
  .sub {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .title {
    margin-top: 10px;
    font-weight: 600;
  }

  .sub {
    font-size: 13px;
  }
</style>
