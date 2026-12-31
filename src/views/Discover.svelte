<script lang="ts">
  import { openFold } from "./settings/Fold.svelte";
  import ErrorCard from "../components/ErrorCard.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { onMount } from "svelte";
  import { api, errorText, type DiscoverCompany, type DiscoverGenre, type SeerrMedia, type SeerrSlider } from "../lib/api";
  import { go, onRefresh } from "../lib/nav.svelte";
  import { freshen } from "../lib/replay";
  import SeerrCard from "../components/SeerrCard.svelte";
  import Row from "../components/Row.svelte";
  import TvRows from "../components/TvRows.svelte";
  import { device } from "../lib/device";
  import { fromSeerr, plainCard, type TvCard } from "../lib/tvcards";
  import { browse, companiesOf, genresOf, type MediaType } from "../lib/browse";
  import { genreHue, genreLabel } from "../lib/genres";
  import GenreTile from "../components/GenreTile.svelte";
  import LogoTile from "../components/LogoTile.svelte";
  import { t } from "../lib/i18n";
  import { watchProgress } from "../lib/progress.svelte";

  // Rangées de l'accueil de Seerr. Après celles des films : leurs genres et leurs studios ; après celles des séries :
  // leurs genres et leurs diffuseurs. `more` : ce qu'ouvre « Tout voir ».
  type Tile = DiscoverGenre | DiscoverCompany;
  type Source = { id: string; title: string } & (
    | { kind: "media"; load: () => Promise<SeerrMedia[]>; more?: () => void }
    | { kind: "genres" | "companies"; mediaType: MediaType; load: () => Promise<Tile[]> }
  );
  const slider = (s: SeerrSlider) => () => api.seerrSlider(s);
  const media = (id: string, load: () => Promise<SeerrMedia[]>, more?: () => void): Source => ({ id, title: t(`discover.rows.${id}`), kind: "media", load, more });
  const SOURCES: Source[] = [
    media("requests", api.seerrRecentRequests),
    media("watchlist", api.seerrWatchlist),
    media("trending", slider("trending")),
    media("popularMovies", slider("popularMovies"), () => browse("movie")),
    media("upcomingMovies", slider("upcomingMovies"), () => browse("movie", { year: "upcoming" })),
    { id: "movieGenres", title: t("discover.rows.movieGenres"), kind: "genres", mediaType: "movie", load: () => genresOf("movie") },
    { id: "studios", title: t("discover.rows.studios"), kind: "companies", mediaType: "movie", load: () => companiesOf("movie") },
    media("popularTv", slider("popularTv"), () => browse("tv")),
    media("upcomingTv", slider("upcomingTv"), () => browse("tv", { year: "upcoming" })),
    { id: "tvGenres", title: t("discover.rows.tvGenres"), kind: "genres", mediaType: "tv", load: () => genresOf("tv") },
    { id: "networks", title: t("discover.rows.networks"), kind: "companies", mediaType: "tv", load: () => companiesOf("tv") },
  ];

  let rows = $state<Record<string, SeerrMedia[] | null>>({});
  let tiles = $state<Record<string, Tile[] | null>>({});
  let error = $state<string | null>(null);
  watchProgress(() => Object.values(rows).flatMap((list) => list ?? []));

  const openTile = (s: Source, x: Tile) => {
    if (s.kind === "genres") browse(s.mediaType, { genre: x.id });
    else if (s.kind === "companies") browse(s.mediaType, { company: { id: x.id, name: x.name } });
  };

  // Téléviseur : les mêmes rangées que l'accueil, une fois toutes chargées (une rangée arrivée en retard
  // décalerait la sélection). Les cartes d'ordinateur ne s'y prêtent pas : leurs boutons n'apparaissent
  // qu'au survol de la souris, la télécommande ne pouvait pas les atteindre.
  function tvCards(s: Source): TvCard[] {
    if (s.kind === "media") {
      const cards: TvCard[] = (rows[s.id] ?? []).map((m) => ({ ...fromSeerr(m), eyebrow: s.title }));
      const more = s.more;
      // « Tout voir » : la dernière carte de la rangée.
      if (cards.length && more) cards.push(plainCard({ key: `more-${s.id}`, shape: "poster", title: s.title, eyebrow: t("discover.title"), icon: "chevronRight", caption: t("discover.seeAll"), open: more }));
      return cards;
    }
    return (tiles[s.id] ?? []).map((x) =>
      s.kind === "genres"
        ? plainCard({ key: `${s.id}-${x.id}`, shape: "tile", title: genreLabel(x.name), eyebrow: s.title, image: (x as DiscoverGenre).backdrop, backdrop: (x as DiscoverGenre).backdrop, hue: genreHue(x.name), open: () => openTile(s, x) })
        : plainCard({ key: `${s.id}-${x.id}`, shape: "logo", title: x.name, eyebrow: s.title, image: (x as DiscoverCompany).logo, open: () => openTile(s, x) }),
    );
  }

  /** Genres et studios : Seerr met parfois longtemps à les réunir la première fois. Passé ce délai, le téléviseur
   *  s'affiche sans eux ; gardés en mémoire, ils seront là à la visite suivante. */
  const TILES_WAIT = 5000;
  let tvRows = $state.raw<{ title: string; cards: TvCard[] }[]>([]);
  /** Rangées de tuiles affichées au téléviseur : celles arrivées à temps. */
  let shownTiles: Set<string> | null = null;
  let late = $state(false);
  $effect(() => {
    if (!device.tv || SOURCES.some((s) => s.kind === "media" && !rows[s.id])) return;
    const waiting = SOURCES.some((s) => s.kind !== "media" && !tiles[s.id]);
    if (!shownTiles && waiting && !late) return;
    shownTiles ??= new Set(SOURCES.filter((s) => s.kind !== "media" && tiles[s.id]).map((s) => s.id));
    const shown = shownTiles;
    tvRows = SOURCES.filter((s) => s.kind === "media" || shown.has(s.id)).map((s) => ({ title: s.title, cards: tvCards(s) })).filter((r) => r.cards.length);
  });

  onMount(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let left = false;
    const titles = SOURCES.map((s) => {
      if (s.kind !== "media") {
        tiles[s.id] = null;
        return;
      }
      rows[s.id] = null;
      return s.load().then(
        (list) => (rows[s.id] = list),
        (e) => {
          rows[s.id] = [];
          // Seerr injoignable ou non configuré : un seul message suffit.
          if (s.id === "trending") error = errorText(e);
        },
      );
    });
    // Genres et studios après les titres : Seerr n'est pas assailli à l'ouverture de la page, ni redemandé s'il est
    // injoignable.
    Promise.all(titles).then(() => {
      if (left || error) return;
      timer = setTimeout(() => (late = true), TILES_WAIT);
      for (const s of SOURCES) {
        if (s.kind === "media") continue;
        s.load().then(
          (list) => (tiles[s.id] = list),
          () => (tiles[s.id] = []),
        );
      }
    });
    // Retour sur la page : l'état des titres affichés est relu, sans changer leur place.
    const offRefresh = onRefresh(() => {
      for (const s of SOURCES)
        if (s.kind === "media") s.load().then((list) => !left && (rows[s.id] = freshen(rows[s.id] ?? [], list, (m) => `${m.mediaType}${m.tmdbId}`)), () => {});
    });
    return () => {
      offRefresh();
      left = true;
      clearTimeout(timer);
    };
  });
</script>

{#if device.tv && !error}
  {#if tvRows.length}
    <TvRows rows={tvRows} />
  {:else}
    <div class="page"></div>
  {/if}
{:else}
<!-- La page ne répète pas son nom : il est dans le menu, et dans l'en-tête au téléphone. -->
<div class="page discover" class:rows={!error}>
  {#if error}
    <ErrorCard page message={error} onretry={reloadView} />
    <button class="btn" onclick={() => (openFold("seerr"), go({ name: "settings", page: "services" }))}>{t("discover.configureSeerr")}</button>
  {:else}
    {#each SOURCES as s (s.id)}
      {@const list = s.kind === "media" ? rows[s.id] : tiles[s.id]}
      {#if list === null}
        <div class="loading">
          <div class="row-title">{s.title}</div>
          <div class="skeleton" style:height={s.kind === "media" ? "240px" : "125px"}></div>
        </div>
      {:else if list?.length}
        {#if s.kind === "media"}
          <Row title={s.title} onmore={s.more}>
            {#each list as SeerrMedia[] as media (media.mediaType + media.tmdbId)}<SeerrCard {media} />{/each}
          </Row>
        {:else}
          <Row title={s.title} tiles>
            {#each list as Tile[] as x (x.id)}
              {#if s.kind === "genres"}
                <GenreTile scene genre={{ id: String(x.id), title: x.name, posters: [], backdrop: (x as DiscoverGenre).backdrop, count: 0 }} onclick={() => openTile(s, x)} />
              {:else}
                <LogoTile company={x as DiscoverCompany} onclick={() => openTile(s, x)} />
              {/if}
            {/each}
          </Row>
        {/if}
      {/if}
    {/each}
  {/if}
</div>
{/if}

<style>
  /* Sans titre de page, la première rangée monte sous la barre du haut : son propre titre garde 10 px d'air. */
  .discover.rows {
    margin-top: -22px;
  }

  :global(html.phone) .discover.rows {
    margin-top: -12px;
  }

  .loading .row-title {
    margin: 28px 0 12px;
  }
</style>
