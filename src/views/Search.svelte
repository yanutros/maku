<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { onMount } from "svelte";
  import { api, errorText, isMusic, type Item, type SeerrMedia } from "../lib/api";
  import { go, onRefresh, type SearchSection } from "../lib/nav.svelte";
  import EmptyPage from "../components/EmptyPage.svelte";
  import SearchEverywhere from "../components/SearchEverywhere.svelte";
  import PosterCard from "../components/PosterCard.svelte";
  import SeerrCard from "../components/SeerrCard.svelte";
  import Row from "../components/Row.svelte";
  import { t } from "../lib/i18n";

  /** `section` : la bibliothèque où l'on cherche, ou Seerr seul (depuis Découvrir) ; absente, partout. */
  let { query, section, hasSeerr }: { query: string; section?: SearchSection; hasSeerr: boolean } = $props();
  // Seerr ne connaît que les films et les séries. Pas encore relié : rien de lui, ni message d'erreur.
  const askSeerr = $derived(hasSeerr && section?.kind !== "artist");
  const seerrOnly = $derived(section?.kind === "seerr");

  let plex = $state<Item[] | null>(null);
  // Playlists où figure l'artiste ou le morceau cherché. Le serveur met plus de temps à les trouver : la rangée arrive après.
  let holding = $state<Item[] | null>(null);
  let seerr = $state<SeerrMedia[] | null>(null);
  let plexError = $state<string | null>(null);
  let seerrError = $state<string | null>(null);

  onMount(() => {
    // Page ouverte depuis le menu (téléviseur) : rien à chercher tant qu'aucun titre n'est saisi.
    if (!query) return;
    const load = () => {
      if (!seerrOnly) (section ? api.searchSection(section.key, section.kind, query) : api.search(query)).then((r) => (plex = r), (e) => (plex ? undefined : (plexError = errorText(e))));
      if (section?.kind === "artist") api.playlistsWith(section.key, query).then((r) => (holding = r), () => (holding = []));
    };
    load();
    const loadSeerr = () => void (askSeerr && seerrTitles().then((r) => (seerr = r), (e) => (seerr ? undefined : (seerrError = errorText(e)))));
    loadSeerr();
    return onRefresh(() => (load(), loadSeerr()));
  });

  /** Ce que Seerr trouve. Dans une bibliothèque, seulement ses films ou ses séries ; une seconde page compense ceux
   *  qu'on écarte, et complète Découvrir (sans elle, tant pis). */
  async function seerrTitles(): Promise<SeerrMedia[]> {
    if (!section) return api.seerrSearch(query);
    const [first, more] = await Promise.all([api.seerrSearch(query), api.seerrSearch(query, 2).catch(() => [])]);
    const type = { movie: "movie", show: "tv" }[section.kind];
    const seen = new Set<string>();
    const id = (m: SeerrMedia) => `${m.mediaType}${m.tmdbId}`;
    return [...first, ...more].filter((m) => (!type || m.mediaType === type) && !seen.has(id(m)) && seen.add(id(m)));
  }

  /*
   * Résultats rangés par type, une rangée chacun : films, séries (saisons et épisodes compris), musique (artistes,
   * albums, titres, playlists), puis le reste (collections…). Une rangée sans résultat ne s'affiche pas.
   */
  const KINDS: { key: string; title: string; kinds: string[] }[] = [
    { key: "movies", title: t("search.movies"), kinds: ["movie"] },
    { key: "shows", title: t("search.shows"), kinds: ["show", "season", "episode"] },
    { key: "music", title: t("search.music"), kinds: ["artist", "album", "track", "playlist"] },
  ];
  // Dans une bibliothèque musicale : une rangée par type de résultat.
  const MUSIC = [
    { key: "artists", title: t("search.artists"), kinds: ["artist"] },
    { key: "albums", title: t("search.albums"), kinds: ["album"] },
    { key: "tracks", title: t("search.tracks"), kinds: ["track"] },
  ];
  const known = KINDS.flatMap((k) => k.kinds);
  const rows = $derived.by(() => {
    if (!plex) return [];
    const list = plex;
    if (section?.kind === "artist")
      return [
        ...MUSIC.map((k) => ({ key: k.key, title: k.title, items: list.filter((i) => k.kinds.includes(i.kind)) })),
        { key: "holding", title: t("search.appearsIn"), items: holding ?? [] },
      ].filter((r) => r.items.length);
    return [
      ...KINDS.map((k) => ({ key: k.key, title: k.title, items: list.filter((i) => k.kinds.includes(i.kind)) })),
      { key: "other", title: t("search.other"), items: list.filter((i) => !known.includes(i.kind)) },
    ].filter((r) => r.items.length);
  });

  // Les titres déjà disponibles apparaissent dans la bibliothèque : on ne garde que le reste, films puis séries.
  // Depuis Découvrir, il n'y a pas de bibliothèque au-dessus : tout ce que Seerr trouve, disponible compris.
  const requestable = $derived(seerr?.filter((m) => seerrOnly || m.status !== 5) ?? null);
  const seerrRows = $derived(
    requestable
      ? [
          { key: "movies", title: t("search.movies"), items: requestable.filter((m) => m.mediaType === "movie") },
          { key: "shows", title: t("search.shows"), items: requestable.filter((m) => m.mediaType === "tv") },
        ].filter((r) => r.items.length)
      : [],
  );
</script>

<div class="page">
  {#if !query}
    <EmptyPage
      figure="loupe"
      icon="search"
      title={t("search.start")}
      text={section && !seerrOnly ? t("search.hintSection", { title: section.title }) : t(seerrOnly ? "search.hintRequest" : askSeerr ? "search.hintSeerr" : "search.hint")}
    />
  {:else}
  <div class="row-title section">
    {section ? t("search.inSection", { title: section.title }) : t("search.inLibrary")}
  </div>
  {#if section}
    <!-- Dans la barre du haut, juste après le champ. -->
    <SearchEverywhere {query} />
  {/if}
  {#if seerrOnly}
    <!-- Que les titres de Seerr, plus bas. -->
  {:else if plexError}
    <ErrorCard page message={plexError} onretry={reloadView} />
  {:else if !plex || (!rows.length && section?.kind === "artist" && !holding)}
    <p class="muted">{t("search.searching")}</p>
  {:else if !rows.length}
    <p class="muted">{t("search.noResults", { query })}</p>
  {:else}
    {#each rows as r (r.key)}
      <Row title={r.title}>
        {#each r.items as item (item.ratingKey)}<PosterCard {item} menu={!isMusic(item.kind)} />{/each}
      </Row>
    {/each}
  {/if}

  {#if askSeerr}
  {#if !seerrOnly}<div class="row-title section">{t("search.notInLibrary")}</div>{/if}
  {#if seerrError}
    <p class="muted">
      {t("search.seerrUnavailable", { error: seerrError })}
      <button class="btn" onclick={() => go({ name: "settings" })}>{t("search.settings")}</button>
    </p>
  {:else if !requestable}
    <p class="muted">{t("search.searchingSeerr")}</p>
  {:else if !requestable.length}
    <p class="muted">{seerrOnly ? t("search.noResults", { query }) : t("search.nothingElse")}</p>
  {:else}
    {#each seerrRows as r (r.key)}
      <Row title={r.title}>
        {#each r.items as media (media.mediaType + media.tmdbId)}<SeerrCard {media} />{/each}
      </Row>
    {/each}
  {/if}
  {/if}
  {/if}
</div>

<style>
  /* « Dans ta bibliothèque », « Pas dans la bibliothèque » : au-dessus de leurs rangées par type. */
  .section {
    margin-top: 36px;
    font-size: 22px;
    font-weight: 700;
  }

  .section:first-child {
    margin-top: 8px;
  }
</style>
