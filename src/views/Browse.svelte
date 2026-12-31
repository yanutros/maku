<script lang="ts">
  import { onMount, tick, untrack } from "svelte";
  import { api, errorText, type DiscoverCompany, type DiscoverGenre, type DiscoverSort, type SeerrMedia } from "../lib/api";
  import { closeOnBack, onRefresh, reloadView, type View } from "../lib/nav.svelte";
  import { freshen } from "../lib/replay";
  import {
    companiesOf,
    filterCount,
    genresOf,
    hideOwned,
    languageOptions,
    NO_FILTER,
    providersOf,
    saveHideOwned,
    toQuery,
    toRequest,
    yearOptions,
    type BrowseFilters,
  } from "../lib/browse";
  import { device } from "../lib/device";
  import { genreLabel } from "../lib/genres";
  import { t } from "../lib/i18n";
  import { watchProgress } from "../lib/progress.svelte";
  import { fromSeerr } from "../lib/tvcards";
  import ErrorCard from "../components/ErrorCard.svelte";
  import Icon from "../components/Icon.svelte";
  import SeerrCard from "../components/SeerrCard.svelte";
  import TrackSelect from "../components/TrackSelect.svelte";
  import TvGrid from "../components/TvGrid.svelte";

  // Tous les films ou toutes les séries de Seerr, dans une grille sans fin. Les filtres et le nombre de pages lues sont
  // notés dans l'historique (`view`), pour retrouver la même grille au retour d'une fiche.
  let { view }: { view: Extract<View, { name: "browse" }> } = $props();

  const mediaType = $derived(view.mediaType);
  const f = $derived(view.filters);
  const tv = $derived(mediaType === "tv");

  let raw = $state<SeerrMedia[]>([]);
  let page = $state(0);
  let pages = $state(1);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let hide = $state(hideOwned());
  let sentinel = $state<HTMLElement>();
  const items = $derived(hide ? raw.filter(toRequest) : raw);
  const more = $derived(page < pages);
  watchProgress(() => raw);

  /** Pages lues d'affilée sans que la grille se remplisse (« Masquer ce que j'ai » et une grande bibliothèque). */
  const MAX_PAGES = device.tv ? 40 : 15;
  /** Chaque nouveau choix repart de zéro : une page arrivée pour l'ancien est écartée. */
  let generation = 0;
  let observer: IntersectionObserver | undefined;
  /** Arrêté à la limite sans avoir rempli l'écran : seul « Afficher plus » relance, pas un signal arrivé en retard. */
  let stopped = false;

  /** La suite est-elle à lire ? Au téléviseur, quelques lignes d'avance ; ailleurs, jusqu'au bas de l'écran. */
  function short(wanted: number): boolean {
    if (device.tv) return items.length < wanted;
    return !!sentinel && sentinel.getBoundingClientRect().top < innerHeight + 600;
  }

  async function loadMore() {
    if (loading || !more || error) return;
    loading = true;
    stopped = false;
    const mine = generation;
    const wanted = items.length + 24;
    let left = Math.max(MAX_PAGES, (view.pages ?? 0) - page);
    try {
      do {
        const got = await api.seerrDiscover(mediaType, toQuery(mediaType, f), page + 1);
        if (mine !== generation) return;
        page++;
        pages = got.pages;
        // Le classement de TMDB bouge d'une page à l'autre : un titre peut revenir.
        const known = new Set(raw.map((m) => m.tmdbId));
        raw.push(...got.results.filter((m) => !known.has(m.tmdbId) && known.add(m.tmdbId)));
        await tick();
        if (mine !== generation) return;
      } while (page < pages && --left > 0 && (page < (view.pages ?? 0) || short(wanted)));
      view.pages = page;
    } catch (e) {
      if (mine === generation) error = errorText(e);
    } finally {
      if (mine === generation) {
        loading = false;
        stopped = left <= 0 && short(wanted);
        // Réobservé, sauf arrêt : déjà au bas de l'écran pendant la lecture (défilement rapide), il ne se signalait plus.
        if (!stopped && sentinel && observer) {
          observer.unobserve(sentinel);
          observer.observe(sentinel);
        }
      }
    }
  }

  function restart() {
    generation++;
    raw = [];
    page = 0;
    pages = 1;
    loading = false;
    error = null;
    view.pages = 0;
    document.querySelector(".content")?.scrollTo({ top: 0 });
    loadMore();
  }

  function set(change: Partial<BrowseFilters>) {
    view.filters = { ...f, ...change };
    restart();
  }

  function toggleHide() {
    hide = !hide;
    saveHideOwned(hide);
    // Moins de titres à l'écran : la suite vient combler la place.
    tick().then(loadMore);
  }

  /** Retour sur la grille : l'état des titres affichés est relu (une demande vient peut-être d'être faite). */
  async function reread() {
    const mine = generation;
    for (let n = 1, last = page; n <= last; n++) {
      const got = await api.seerrDiscover(mediaType, toQuery(mediaType, f), n).catch(() => null);
      if (!got || mine !== generation) return;
      raw = freshen(raw, got.results, (m) => m.tmdbId);
    }
  }

  onMount(() => {
    loadMore();
    const offRefresh = onRefresh(reread);
    observer = new IntersectionObserver((entries) => !stopped && entries.some((e) => e.isIntersecting) && loadMore(), { rootMargin: "600px" });
    if (sentinel) observer.observe(sentinel);
    return () => {
      generation++;
      offRefresh();
      observer?.disconnect();
    };
  });

  // --- Choix ---
  let genres = $state<DiscoverGenre[]>([]);
  let companies = $state<DiscoverCompany[]>([]);
  let providers = $state<DiscoverCompany[]>([]);
  untrack(() => genresOf(mediaType)).then((g) => (genres = g), () => {});

  let open = $state(false);
  $effect(() => {
    if (!open) return;
    companiesOf(mediaType).then((c) => (companies = c), () => {});
    providersOf(mediaType).then((p) => (providers = p), () => {});
    return closeOnBack(() => (open = false));
  });

  const SORTS: DiscoverSort[] = ["popularity", "newest", "oldest", "rating", "title"];
  const sortOptions = SORTS.map((value) => ({ value, label: t(`browse.sorts.${value}`) }));
  const genreOptions = $derived([{ value: "", label: t("browse.allGenres") }, ...genres.map((g) => ({ value: String(g.id), label: genreLabel(g.name) }))]);
  const years = yearOptions();
  const ratingOptions = [{ value: "", label: t("browse.allRatings") }, ...[5, 6, 7, 8].map((n) => ({ value: String(n), label: t("browse.ratingFrom", { n }) }))];
  const runtimeOptions = $derived([
    { value: "", label: t("browse.allRuntimes") },
    ...["short", "medium", "long"].map((value) => ({ value, label: t(`browse.runtimes.${tv ? "tv" : "movie"}.${value}`) })),
  ]);
  const languages = [{ value: "", label: t("browse.allLanguages") }, ...languageOptions()];
  // Le studio ouvert depuis une fiche n'est pas toujours dans la liste de Seerr.
  const companyOptions = $derived([
    { value: "", label: tv ? t("browse.allNetworks") : t("browse.allStudios") },
    ...(f.company && !companies.some((c) => c.id === f.company!.id) ? [{ value: String(f.company.id), label: f.company.name }] : []),
    ...companies.map((c) => ({ value: String(c.id), label: c.name })),
  ]);
  const providerOptions = $derived([{ value: "", label: t("browse.allProviders") }, ...providers.map((p) => ({ value: String(p.id), label: p.name }))]);

  type Value = string | number;
  const number = (v: Value) => (v === "" ? null : Number(v));
  const pickCompany = (v: Value) => {
    const c = companyOptions.find((o) => o.value === v);
    set({ company: v === "" || !c ? null : { id: Number(v), name: c.label } });
  };

  const title = $derived(f.company?.name ?? (tv ? t("browse.shows") : t("browse.movies")));
  const genreName = $derived(genreOptions.find((o) => o.value !== "" && o.value === String(f.genre))?.label ?? null);
  const count = $derived(filterCount(f));
  const cards = $derived(device.tv ? items.map(fromSeerr) : []);
</script>

{#snippet hideButton()}
  <button class="btn hide" class:on={hide} aria-pressed={hide} aria-label={t("browse.hide")} title={t("browse.hideHint")} onclick={toggleHide}>
    <Icon name="eyeOff" size={16} /> <span>{t("browse.hide")}</span>
  </button>
{/snippet}

{#snippet genre()}<TrackSelect panel value={String(f.genre ?? "")} label={t("browse.genre")} options={genreOptions} onchange={(v) => set({ genre: number(v) })} />{/snippet}
{#snippet year()}<TrackSelect panel value={f.year} label={t("browse.year")} options={years} onchange={(v) => set({ year: String(v) })} />{/snippet}
{#snippet rating()}<TrackSelect panel value={String(f.rating ?? "")} label={t("browse.rating")} options={ratingOptions} onchange={(v) => set({ rating: number(v) })} />{/snippet}
{#snippet sort()}<TrackSelect panel value={f.sort} label={t("browse.sortBy")} options={sortOptions} onchange={(v) => set({ sort: v as DiscoverSort })} />{/snippet}

{#snippet empty()}
  {#if error}
    <ErrorCard page message={error} onretry={reloadView} />
  {:else if !items.length && !loading && (!more || device.tv)}
    <p class="muted none">{t("browse.empty")}</p>
  {/if}
{/snippet}

{#if device.tv}
  <!-- Téléviseur : les choix les plus utiles restent affichés au-dessus de la grille, sans panneau à ouvrir. -->
  <div class="page tv-page browse">
    <h1>{title}{#if genreName}<small>{genreName}</small>{/if}</h1>
    <div class="tv-bar" data-grid-bar data-nav-row>
      <div class="field">{@render sort()}</div>
      <div class="field">{@render genre()}</div>
      <div class="field">{@render year()}</div>
      <div class="field">{@render rating()}</div>
      {@render hideButton()}
    </div>
    {@render empty()}
    <TvGrid {cards} onEnd={loadMore} />
  </div>
{:else}
  <div class="page browse">
    <div class="head">
      <h1>{title}{#if genreName}<small>{genreName}</small>{/if}</h1>
      <div class="tools">
        {@render hideButton()}
        <div class="field">{@render sort()}</div>
        <button class="btn" class:on={count > 0} aria-expanded={open} onclick={() => (open = !open)}>
          <Icon name="sliders" size={16} /> <span>{t("browse.filters")}</span>{#if count}<span class="count">{count}</span>{/if}
        </button>
      </div>
    </div>

    {#if open}
      <!-- Téléphone : un panneau qui monte du bas, au-dessus des onglets. -->
      {#if device.phone}
        <button class="veil" aria-label={t("browse.done")} onclick={() => (open = false)}></button>
      {/if}
      <div class="panel" role="group" aria-label={t("browse.filters")}>
        <div class="choice"><span>{t("browse.genre")}</span>{@render genre()}</div>
        <div class="choice"><span>{t("browse.year")}</span>{@render year()}</div>
        <div class="choice"><span>{t("browse.rating")}</span>{@render rating()}</div>
        <div class="choice">
          <span>{tv ? t("browse.network") : t("browse.studio")}</span>
          <TrackSelect value={String(f.company?.id ?? "")} label={tv ? t("browse.network") : t("browse.studio")} options={companyOptions} onchange={pickCompany} />
        </div>
        <div class="choice">
          <span>{t("browse.runtime")}</span>
          <TrackSelect value={f.runtime} label={t("browse.runtime")} options={runtimeOptions} onchange={(v) => set({ runtime: String(v) })} />
        </div>
        <div class="choice">
          <span>{t("browse.language")}</span>
          <TrackSelect value={f.language} label={t("browse.language")} options={languages} onchange={(v) => set({ language: String(v) })} />
        </div>
        <div class="choice provider">
          <span>{t("browse.provider")}</span>
          <TrackSelect value={String(f.provider ?? "")} label={t("browse.provider")} options={providerOptions} onchange={(v) => set({ provider: number(v) })} />
        </div>
        <div class="end">
          <button class="btn" disabled={!count} onclick={() => set({ ...NO_FILTER, sort: f.sort })}>{t("browse.clear")}</button>
          {#if device.phone}<button class="btn primary" onclick={() => (open = false)}>{t("browse.done")}</button>{/if}
        </div>
      </div>
    {/if}

    {@render empty()}
    <div class="grid">
      {#each items as media (media.tmdbId)}<SeerrCard {media} />{/each}
      {#if loading && !items.length}{#each Array(12) as _, i (i)}<div class="skeleton poster"></div>{/each}{/if}
    </div>
    <div bind:this={sentinel} class="sentinel">
      {#if loading && items.length}
        <span class="muted">{t("library.loading")}</span>
      {:else if more && !error}
        <button class="btn" onclick={loadMore}>{t("browse.more")}</button>
      {/if}
    </div>
  </div>
{/if}

<style>
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px 24px;
    margin-bottom: 20px;
  }

  h1 {
    margin: 0;
    font-size: 30px;
    font-weight: 800;
    letter-spacing: -0.02em;
    line-height: 1.15;
  }

  h1 small {
    margin-left: 12px;
    color: var(--accent);
    font-size: 17px;
    font-weight: 600;
    letter-spacing: 0;
  }

  .tools {
    display: flex;
    align-items: center;
    gap: 10px;
    margin-left: auto;
  }

  .tools .field {
    display: flex;
    width: 190px;
  }

  .field :global(select),
  .choice :global(select) {
    width: 100%;
    min-width: 0;
    height: 40px;
  }

  .btn.on {
    border-color: transparent;
    background: color-mix(in srgb, var(--accent) 22%, transparent);
  }

  .count {
    display: grid;
    place-items: center;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 12px;
    font-weight: 700;
  }

  .panel {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 16px;
    margin-bottom: 24px;
    padding: 18px 20px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: var(--bg-elev);
  }

  .choice {
    display: grid;
    gap: 6px;
    min-width: 0;
  }

  .choice > span {
    padding-left: 14px;
    color: var(--text-dim);
    font-size: 13px;
  }

  .choice :global(select) {
    background-color: var(--bg);
  }

  .end {
    display: flex;
    align-items: flex-end;
    gap: 10px;
  }

  .none {
    padding: 48px 0;
    text-align: center;
  }

  .poster {
    aspect-ratio: 2 / 3;
    border-radius: var(--radius);
  }

  .sentinel {
    display: grid;
    place-items: center;
    min-height: 40px;
    margin-top: 24px;
  }

  .tv-bar {
    display: flex;
    gap: 12px;
    margin: 14px 0 18px;
  }

  .tv-bar .field {
    flex: 0 1 230px;
    min-width: 0;
  }

  .tv-bar .btn {
    flex: none;
  }

  /* ---------- Téléphone ---------- */

  :global(html.phone) .browse h1 {
    font-size: 22px;
  }

  :global(html.phone) .head {
    margin: 6px 0 14px;
  }

  /* « Masquer ce que j'ai » et les filtres en icônes, le tri entre les deux. */
  :global(html.phone) .tools {
    width: 100%;
    margin-left: 0;
  }

  :global(html.phone) .tools .field {
    flex: 1;
    width: auto;
    min-width: 0;
  }

  :global(html.phone) .tools .btn {
    padding: 0 13px;
  }

  :global(html.phone) .hide span {
    display: none;
  }

  .veil {
    position: fixed;
    inset: 0;
    z-index: 50;
    border: none;
    border-radius: 0;
    background: #000000a8;
  }

  :global(html.phone) .panel {
    position: fixed;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 51;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px 12px;
    max-height: 85vh;
    margin: 0;
    padding: 20px 16px calc(20px + var(--safe-bottom));
    overflow-y: auto;
    border-width: 1px 0 0;
    border-radius: 24px 24px 0 0;
    animation: rise 0.22s var(--ease);
  }

  :global(html.phone) .provider,
  :global(html.phone) .end {
    grid-column: 1 / -1;
  }

  :global(html.phone) .end .btn {
    flex: 1;
  }

  @keyframes rise {
    from {
      transform: translateY(100%);
    }
  }
</style>
