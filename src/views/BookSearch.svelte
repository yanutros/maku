<script lang="ts">
  // Recherche dans une bibliothèque Kavita, au téléphone : ouverte par la loupe de l'en-tête, qui porte le champ, comme
  // la recherche des films et des séries. Ailleurs, le champ est dans la page de la bibliothèque.
  import { onMount } from "svelte";
  import { api, errorText, type BookSeries } from "../lib/api";
  import { seriesEntries } from "../lib/bookMenu";
  import { t } from "../lib/i18n";
  import { go, reloadView } from "../lib/nav.svelte";
  import BookCard from "../components/BookCard.svelte";
  import BookMenu from "../components/BookMenu.svelte";
  import EmptyPage from "../components/EmptyPage.svelte";
  import ErrorCard from "../components/ErrorCard.svelte";

  let { libraryId, title, query }: { libraryId: number; title: string; query: string } = $props();

  let results = $state<BookSeries[] | null>(null);
  let error = $state<string | null>(null);
  let menu = $state<{ x: number; y: number; series: BookSeries } | null>(null);

  onMount(() => {
    if (query) api.kavitaSearch(libraryId, query).then((r) => (results = r), (e) => (error = errorText(e)));
  });

  const open = (s: BookSeries) => go({ name: "book", id: s.id });
</script>

<div class="page">
  {#if error}
    <ErrorCard page message={error} onretry={reloadView} />
  {:else if results}
    <h2>{t("books.results")}{" "}<span class="count">{results.length}</span></h2>
    <div class="grid">
      {#each results as s (s.id)}<BookCard series={s} onclick={() => open(s)} onmenu={(e) => (menu = { x: e.clientX, y: e.clientY, series: s })} />{/each}
    </div>
    {#if !results.length}<p class="muted">{t("books.noResults")}</p>{/if}
  {:else if query}
    <p class="muted">{t("search.searching")}</p>
  {:else}
    <EmptyPage figure="loupe" icon="search" title={t("search.start")} text={t("search.hintSection", { title })} />
  {/if}
</div>

{#if menu}
  {@const s = menu.series}
  <BookMenu x={menu.x} y={menu.y} title={s.name} entries={seriesEntries(s, () => open(s), (pagesRead) => (s.pagesRead = pagesRead))} onclose={() => (menu = null)} />
{/if}

<style>
  h2 {
    margin: 12px 0 14px;
    font-size: 20px;
  }

  .count {
    color: var(--text-faint);
    font-size: 15px;
    font-weight: 600;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
    gap: 16px 12px;
  }
</style>
