<script lang="ts" module>
  import { onScopeChange } from "../lib/nav.svelte";
  import { inTopbar } from "../lib/topbar.svelte";

  /** Bibliothèques dont on sait déjà si elles ont des collections : l'onglet est là dès l'arrivée à la visite suivante. */
  const hasCollectionsKnown = new Map<string, boolean>();
  // Autre serveur : ses bibliothèques portent les mêmes numéros, sans avoir les mêmes onglets.
  onScopeChange(() => hasCollectionsKnown.clear());
</script>

<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { onMount, tick } from "svelte";
  import { api, errorText, type Genre, type Hub, type Item } from "../lib/api";
  import { genreHue, genreLabel } from "../lib/genres";
  import PosterCard from "../components/PosterCard.svelte";
  import Row from "../components/Row.svelte";
  import HeroCarousel from "../components/HeroCarousel.svelte";
  import GenreTile from "../components/GenreTile.svelte";
  import ContinueRow from "../components/ContinueRow.svelte";
  import FeaturePanels, { type Panel } from "../components/FeaturePanels.svelte";
  import LetterBar, { letterOf } from "../components/LetterBar.svelte";
  import { go, nav, onRefresh, returnSpot, toast } from "../lib/nav.svelte";
  import { play } from "../lib/player.svelte";
  import TvRows from "../components/TvRows.svelte";
  import TvGrid from "../components/TvGrid.svelte";
  import { glideTo, keepTabFocus } from "../lib/spatial";
  import { device } from "../lib/device";
  import { fromItem, type TvCard } from "../lib/tvcards";
  import { t } from "../lib/i18n";
  import LibraryFilters from "../components/LibraryFilters.svelte";
  import { loadView, parseSmart, saveView, viewFilters, viewSort, type LibraryView } from "../lib/libraryView.svelte";

  let {
    sectionKey,
    title,
    kind = "",
    initialTab = "recommended",
    initialGenre = null,
    initialFocus = null,
    initialScroll = 0,
    initialLoaded = 0,
    smart = null,
  }: {
    sectionKey: string;
    title: string;
    kind?: string;
    initialTab?: "recommended" | "library" | "collections" | "categories";
    initialGenre?: Genre | null;
    initialFocus?: string | null;
    initialScroll?: number;
    initialLoaded?: number;
    /** Collection intelligente dont on modifie les filtres (depuis sa fiche). */
    smart?: { ratingKey: string; title: string; content: string } | null;
  } = $props();

  /** Jaquette à retrouver au retour d'une fiche : pour l'onglet qu'on avait quitté seulement. Un autre onglet s'ouvre sur
   *  sa première jaquette, pas sur la dernière sélectionnée dans le précédent (`initialFocus` la suit, voir memo). */
  // svelte-ignore state_referenced_locally
  let returnKey = $state(initialFocus);
  /** Page installée : un changement d'onglet vient désormais de l'utilisateur, pas du retour à la page. */
  let settled = false;

  // La page telle qu'elle est dans l'historique : l'onglet, la catégorie, la jaquette sélectionnée,
  // le défilement et le nombre de titres chargés y sont notés au fil de la navigation, pour revenir
  // exactement au même endroit depuis une fiche (voir `restore`).
  // svelte-ignore state_referenced_locally
  const memo = nav.view.name === "section" && nav.view.key === sectionKey ? nav.view : null;

  type Tab = "recommended" | "library" | "collections" | "categories";
  const PAGE_SIZE = 120;

  let tab = $state<Tab>("recommended");
  let error = $state<string | null>(null);

  // --- Recommandé ---
  let hubs = $state<Hub[] | null>(null);
  // Bandeau : ce qu'on est en train de regarder d'abord, puis le reste des rangées, avec une image de fond.
  const slides = $derived.by(() => {
    const all = (hubs ?? []).flatMap((h) => h.items).filter((i) => i.backdrop);
    const seen = new Set<string>();
    const unique = [...all.filter((i) => i.viewOffsetMs), ...all].filter((i) => {
      const key = i.showKey ?? i.ratingKey;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return unique.slice(0, 5);
  });

  // « Continuer à regarder » en grand, puis des panneaux « À la une » tirés des autres rangées.
  const isContinue = (h: Hub) => /\.inprogress\b/.test(h.identifier) && h.items.every((it) => it.playable);
  const continueHubs = $derived(hubs?.filter(isContinue) ?? []);
  const restHubs = $derived(hubs?.filter((h) => !isContinue(h)) ?? []);
  const panels = $derived.by<Panel[]>(() => {
    const taken = new Set(slides.map((s) => s.showKey ?? s.ratingKey));
    const out: Panel[] = [];
    // Un titre par rangée, pour varier, puis on complète avec les suivants.
    for (let round = 0; round < 3 && out.length < 6; round++) {
      for (const hub of restHubs) {
        const it = hub.items.filter((i) => i.backdrop && !taken.has(i.showKey ?? i.ratingKey))[0];
        if (!it || out.length >= 6) continue;
        taken.add(it.showKey ?? it.ratingKey);
        out.push({
          key: it.ratingKey,
          eyebrow: hub.title,
          title: it.showTitle ?? it.title,
          subtitle: [it.year, it.genres.slice(0, 2).join(" · ")].filter(Boolean).join(" · ") || null,
          image: it.backdrop,
          cover: it.poster,
          caption: it.summary,
          onclick: () => go({ name: "item", ratingKey: it.ratingKey }),
          onplay: it.playable ? () => play(it.ratingKey).catch((e) => toast(errorText(e), true)) : undefined,
        });
      }
    }
    return out;
  });

  // --- Bibliothèque ---
  let items = $state<Item[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let sentinel = $state<HTMLElement>();
  // Filtre et tri (films et séries), gardés pour la prochaine visite. Chaque changement repart de zéro :
  // `generation` écarte une page arrivée pour l'ancien choix.
  const filterable = $derived(kind === "movie" || kind === "show");
  // Collection intelligente à modifier : ses filtres et son ordre, sans toucher au choix gardé pour la bibliothèque.
  // svelte-ignore state_referenced_locally
  const editing = smart ? { ratingKey: smart.ratingKey, title: smart.title } : null;
  function startView(): LibraryView {
    // Une catégorie est le filtre de genre de la barre, à la place de la valeur gardée. Le choix gardé, lui, ne change
    // que si l'on touche ensuite au filtre ou au tri.
    if (initialGenre) return { ...loadView(sectionKey), value: { field: "genre", id: initialGenre.id, title: genreLabel(initialGenre.title) } };
    if (!smart) return loadView(sectionKey);
    const { filter, sort, desc } = parseSmart(smart.content);
    return { flag: null, value: null, sort, desc, advanced: filter };
  }
  let view = $state(startView());
  let generation = 0;

  // --- Collections ---
  let collections = $state<Item[] | null>(null);

  /** Chargées dès l'arrivée (films) : il faut les connaître pour afficher l'onglet ou non. */
  function loadCollections() {
    api.collections(sectionKey).then(
      (c) => {
        collections = c;
        hasCollectionsKnown.set(sectionKey, c.length > 0);
      },
      // Une erreur ne s'affiche que dans l'onglet Collections (pas sur « Recommandé », où elle n'a rien à faire).
      (e) => {
        if (tab === "collections") error = errorText(e);
      },
    );
  }

  // Collections : seulement dans les bibliothèques de films, comme dans Plex, et seulement s'il y en a. L'onglet
  // apparaît une fois la liste reçue (ou tout de suite si on le sait d'une visite précédente, ou si on y revient).
  const showCollections = $derived(
    kind === "movie" && (tab === "collections" || (collections ? collections.length > 0 : hasCollectionsKnown.get(sectionKey) === true)),
  );
  const TABS = $derived<{ id: Tab; label: string }[]>([
    { id: "recommended", label: t("library.tabs.recommended") },
    { id: "library", label: t("library.tabs.library") },
    ...(showCollections ? [{ id: "collections" as Tab, label: t("library.tabs.collections") }] : []),
    { id: "categories", label: t("library.tabs.categories") },
  ]);

  // Bandeau des lettres (ordinateur), comme dans Plex : une lettre sans collection est éteinte, les autres mènent à
  // la première collection qui commence par elle (accents et chiffres compris).
  const firstByLetter = $derived.by(() => {
    const map = new Map<string, string>();
    for (const c of collections ?? []) {
      const l = letterOf(c.title);
      if (!map.has(l)) map.set(l, c.ratingKey);
    }
    return map;
  });
  // Le bandeau des lettres des collections est réservé à l'ordinateur : ni au téléviseur, ni au téléphone ou à la
  // tablette. Celui de l'onglet Bibliothèque vient aussi au téléviseur, à la télécommande.
  const lettersHere = !device.tv && !device.mobile && !device.phone;
  const titleLettersHere = lettersHere || device.tv;
  const showLetters = $derived(lettersHere && (collections?.length ?? 0) > 0);

  /** Amène la jaquette `key` en haut de la page. */
  function scrollToCard(key: string | undefined) {
    const card = key ? [...document.querySelectorAll<HTMLElement>("[data-key]")].find((el) => el.dataset.key === key) : null;
    const page = document.querySelector<HTMLElement>(".content");
    if (!card || !page) return;
    // La rangée vient en haut, sous l'en-tête qui flotte au-dessus du contenu.
    glideTo(page, { top: page.scrollTop + card.getBoundingClientRect().top - page.getBoundingClientRect().top - 84 });
  }

  function jumpTo(letter: string) {
    scrollToCard(firstByLetter.get(letter));
  }

  // --- Bandeau des lettres de l'onglet Bibliothèque (ordinateur) ---
  // La liste arrive par pages : le serveur dit combien de titres commencent par chaque lettre (avec les
  // filtres choisis), d'où la place de chaque lettre dans la liste. Seulement par ordre de titre, comme dans Plex.
  let titleLetters = $state<{ letter: string; size: number }[] | null>(null);
  const byTitle = $derived(!filterable || !view.sort || view.sort === "titleSort");
  /** Place dans la liste de la première entrée de chaque lettre, dans l'ordre affiché (décroissant compris). */
  const letterOffsets = $derived.by(() => {
    const map = new Map<string, number>();
    const list = [...(titleLetters ?? [])];
    if (filterable && view.sort && view.desc) list.reverse();
    let at = 0;
    for (const { letter, size } of list) {
      const l = letterOf(letter);
      if (!map.has(l)) map.set(l, at);
      at += size;
    }
    return map;
  });
  const showTitleLetters = $derived(titleLettersHere && byTitle && letterOffsets.size > 0);

  function loadLetters(again = false) {
    if (!again) titleLetters = null;
    if (!titleLettersHere) return;
    const forGeneration = generation;
    api.firstCharacters(sectionKey, null, filterable ? viewFilters(view) : []).then(
      (l) => {
        if (forGeneration === generation) titleLetters = l;
      },
      // Sans la liste, pas de bandeau : la page reste utilisable.
      () => {},
    );
  }

  /** Saute à la première entrée d'une lettre, en chargeant d'un coup la liste jusque-là si besoin. */
  async function jumpToTitle(letter: string) {
    const offset = letterOffsets.get(letter);
    if (offset === undefined) return;
    for (let guard = 0; loading && guard < 200; guard++) await new Promise((r) => setTimeout(r, 50));
    if (items.length <= offset) await loadMore(offset - items.length + PAGE_SIZE);
    await tick();
    // Téléviseur : la sélection va sur ce premier titre, d'où l'on parcourt la grille.
    if (device.tv) tvGrid?.select(offset);
    else scrollToCard(items[offset]?.ratingKey);
  }

  // Téléviseur : droite depuis la dernière colonne entre dans le bandeau, sur la lettre de la jaquette quittée ;
  // gauche depuis le bandeau revient à cette jaquette.
  let tvGrid = $state<TvGrid>();
  let tvLetters = $state<LetterBar>();
  function enterLetters(index: number): boolean {
    if (!showTitleLetters || !tvLetters) return false;
    let here: string | null = null;
    let best = -1;
    for (const [letter, at] of letterOffsets) {
      if (at <= index && at > best) [here, best] = [letter, at];
    }
    tvLetters.enter(here);
    return true;
  }

  // --- Catégories ---
  let genres = $state<Genre[] | null>(null);

  // --- Téléviseur : mêmes données, en rangées et grilles TV ---
  const tvRows = $derived([
    ...continueHubs.map((h) => ({ title: h.title, cards: h.items.map((i) => fromItem(i, t("library.resume"))) })),
    ...restHubs.map((h) => ({ title: h.title, cards: h.items.map((i) => fromItem(i, h.title)) })),
  ].filter((r) => r.cards.length));
  const tvItems = $derived(items.map((i) => fromItem(i, title)));
  const tvCollections = $derived((collections ?? []).map((i) => fromItem(i, t("library.tabs.collections"))));
  const tvGenres = $derived<TvCard[]>(
    (genres ?? []).map((g) => ({
      key: g.id,
      image: g.backdrop ?? null,
      shape: "tile",
      hue: genreHue(g.title),
      posters: g.posters,
      label: genreLabel(g.title),
      progress: 0,
      eyebrow: t("library.category"),
      title: genreLabel(g.title),
      logo: null,
      logoGuid: null,
      line: g.count ? t("library.titleCount", { count: g.count }) : "",
      summary: null,
      backdrop: g.backdrop,
      open: () => openGenre(g),
    })),
  );

  /** Page suivante de la liste (`size` titres : davantage pour sauter à une lettre). */
  function loadMore(size = PAGE_SIZE): Promise<void> {
    if (loading && pending) return pending;
    return (pending = nextPage(size));
  }
  let pending: Promise<void> | null = null;

  async function nextPage(size: number) {
    if (tab !== "library" || loading || (total && items.length >= total)) return;
    loading = true;
    const forGeneration = generation;
    const filters = filterable ? viewFilters(view) : [];
    try {
      const page = await api.sectionItems(sectionKey, items.length, size, null, null, filterable ? viewSort(view) : null, filters);
      if (forGeneration !== generation) return;
      items.push(...page.items);
      total = page.total;
    } catch (e) {
      if (forGeneration === generation) error = errorText(e);
    } finally {
      if (forGeneration === generation) loading = false;
    }
  }

  /** Les titres déjà affichés, relus sur place. Une lecture ratée laisse la liste telle quelle. */
  async function rereadList() {
    const forGeneration = generation;
    const shown = items.length;
    // Affichée jusqu'au bout : ce qui s'y ajoute se montre aussi.
    const whole = tab === "library" && !loading && shown >= total;
    if (!shown && !whole) return;
    let wanted = shown;
    const filters = filterable ? viewFilters(view) : [];
    const next: Item[] = [];
    try {
      do {
        const page = await api.sectionItems(sectionKey, next.length, Math.min(500, Math.max(wanted - next.length, whole ? PAGE_SIZE : 0)), null, null, filterable ? viewSort(view) : null, filters);
        if (forGeneration !== generation) return;
        total = page.total;
        if (whole) wanted = total;
        if (!page.items.length) break;
        next.push(...page.items);
      } while (next.length < wanted);
      // Même liste : seuls les titres qui ont changé sont redessinés.
      if (next.length === shown && next.every((n, i) => n.ratingKey === items[i].ratingKey)) next.forEach((n, i) => JSON.stringify(n) !== JSON.stringify(items[i]) && (items[i] = n));
      else {
        const known = new Set(next.map((i) => i.ratingKey));
        items = [...next, ...items.slice(shown).filter((i) => !known.has(i.ratingKey))];
      }
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  function loadHubs() {
    api.sectionHubs(sectionKey).then(
      (h) => (hubs = h),
      (e) => (hubs ? toast(errorText(e), true) : (error = errorText(e))),
    );
  }

  function resetLibrary() {
    generation++;
    items = [];
    total = 0;
    loading = false;
    titleLetters = null;
  }

  /** « Ajouter à une collection » : tous les titres affichés (filtre compris), rassemblés au moment d'ajouter. */
  function openBatch() {
    const filters = viewFilters(view);
    const sort = viewSort(view);
    nav.collectionBatch = {
      sectionKey,
      kind,
      count: total,
      keys: async () => {
        const keys: string[] = [];
        for (let start = 0; start < 100_000; start += 500) {
          const page = await api.sectionItems(sectionKey, start, 500, null, null, sort, filters);
          keys.push(...page.items.map((i) => i.ratingKey));
          if (!page.items.length || keys.length >= page.total) break;
        }
        return keys;
      },
    };
  }

  /** Nouveau filtre ou nouvel ordre : la liste repart du début. */
  function changeView() {
    if (!editing) saveView(sectionKey, view);
    resetLibrary();
    error = null;
    if (memo) {
      memo.loaded = 0;
      // Le choix est gardé pour la bibliothèque : au retour, il vaut à la place de la catégorie.
      memo.genre = null;
    }
    document.querySelector(".content")?.scrollTo({ top: 0 });
    loadMore();
    loadLetters();
  }

  // Téléviseur : l'onglet s'ouvre dès qu'on y arrive avec les flèches, sans appuyer sur OK. Un court
  // délai évite de charger chaque onglet traversé.
  let tabTimer: ReturnType<typeof setTimeout> | undefined;
  function focusTab(next: Tab) {
    clearTimeout(tabTimer);
    if (next !== tab) tabTimer = setTimeout(() => select(next), 250);
  }

  function select(next: Tab) {
    clearTimeout(tabTimer);
    if (settled && next !== tab) returnKey = null;
    tab = next;
    keepTabFocus();
    error = null;
    // Un autre onglet repart du haut (sans quoi, sur téléviseur, sa première rangée resterait coupée).
    if (!returnKey) document.querySelector(".content")?.scrollTo({ top: 0 });
    if (memo) memo.tab = next;
    if (next === "library" && !items.length) loadMore();
    if (next === "library" && !titleLetters) loadLetters();
    if (next === "collections" && !collections) loadCollections();
    if (next === "categories" && !genres) {
      api.genres(sectionKey).then(
        (g) => (genres = g),
        (e) => (error = errorText(e)),
      );
    }
  }

  // Une catégorie ouvre la bibliothèque filtrée sur ce genre, comme une nouvelle page : Retour
  // revient à la liste des catégories, sur la catégorie choisie.
  function openGenre(g: Genre) {
    go({ name: "section", key: sectionKey, title, kind, tab: "library", genre: g });
  }

  /** Au retour d'une fiche : recharge autant de titres qu'avant, puis remet le défilement et la sélection. */
  async function restore() {
    // Retour : la page se remet elle-même à l'endroit quitté (restoreSpot), il ne manque que ses titres.
    const placed = !!returnSpot();
    const scroller = document.querySelector<HTMLElement>(".content");
    const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
    if (tab === "library") {
      for (let guard = 0; items.length < initialLoaded && (!total || items.length < total) && guard < 20; guard++) {
        await loadMore();
      }
    } else if (tab === "collections") {
      for (let guard = 0; !collections && guard < 100; guard++) await pause(50);
    } else if (tab === "categories") {
      for (let guard = 0; !genres && guard < 100; guard++) await pause(50);
    }
    if (placed) return;
    await tick();
    if (scroller && initialScroll) scroller.scrollTop = initialScroll;
    // Les rangées de « Recommandé » retrouvent leur jaquette d'elles-mêmes (restoreSpot, place dans la
    // rangée) : les faire défiler ici les décalerait hors de l'écran.
    if (!initialFocus || !device.tv || tab === "recommended") return;
    // La jaquette est cherchée par comparaison directe des clés (un sélecteur CSS échappé sur une clé
    // numérique s'est avéré peu fiable), et le focus est redonné tant que la page qui s'installe le
    // reprend (grille qui se dessine, sélection par défaut).
    for (let attempt = 0; attempt < 15; attempt++) {
      const card = [...document.querySelectorAll<HTMLElement>("[data-key]")].find((el) => el.dataset.key === initialFocus);
      if (card) {
        card.focus({ preventScroll: true });
        if (document.activeElement === card) {
          card.scrollIntoView({ block: "center" });
          return;
        }
      }
      await pause(100);
    }
  }

  onMount(() => {
    if (initialTab !== "recommended") select(initialTab);
    settled = true;
    if (initialLoaded || initialScroll || initialFocus) restore();
    // Ce qu'on fait sur la page est noté dans l'historique au fur et à mesure.
    const scroller = document.querySelector<HTMLElement>(".content");
    const onScroll = () => {
      if (memo && scroller) memo.scroll = scroller.scrollTop;
    };
    const onPick = (e: Event) => {
      const key = (e.target as HTMLElement).closest?.("[data-key]")?.getAttribute("data-key");
      if (key && memo) {
        memo.focusKey = key;
        memo.loaded = items.length;
      }
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("focusin", onPick);
    window.addEventListener("click", onPick, true);
    const forget = () => {
      scroller?.removeEventListener("scroll", onScroll);
      window.removeEventListener("focusin", onPick);
      window.removeEventListener("click", onPick, true);
    };
    loadHubs();
    const offRefresh = onRefresh(({ back }) => {
      loadHubs();
      rereadList();
      if (!back && titleLetters) loadLetters(true);
      if (collections) loadCollections();
    });
    if (kind === "movie" && !collections && tab !== "collections") loadCollections();
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) loadMore();
      },
      { rootMargin: "600px" },
    );
    if (sentinel) observer.observe(sentinel);
    return () => {
      observer.disconnect();
      offRefresh();
      forget();
    };
  });
</script>

{#snippet tvHead()}
  <div class="tv-head">
    <div class="tabs" role="tablist" data-nav-low data-tabs-auto>
      {#each TABS as tb (tb.id)}
        <button role="tab" aria-selected={tab === tb.id} class:active={tab === tb.id} onclick={() => select(tb.id)} onfocus={() => focusTab(tb.id)}>{tb.label}</button>
      {/each}
    </div>
    {#if tab === "library" && total}<span class="muted">{t("library.titleCount", { count: total })}</span>{/if}
  </div>
{/snippet}

{#if device.tv}
  {#if tab === "recommended"}
    {#if hubs}
      <TvRows rows={tvRows} header={tvHead} />
    {:else}
      <div class="page tv-page">{@render tvHead()}</div>
    {/if}
  {:else}
    <div class="page tv-page" class:lettered={tab === "library" && showTitleLetters}>
      {@render tvHead()}
      {#if error}<ErrorCard page message={error} onretry={reloadView} />{/if}
      {#if tab === "library"}
        <!-- Sur sa propre ligne : à droite des onglets, on ne l'atteindrait pas (un onglet s'ouvre dès qu'on y passe). -->
        {#if filterable}
          <div class="tv-bar" data-grid-bar data-grid-skip={items.length || loading ? "" : undefined}><LibraryFilters {sectionKey} {kind} {editing} bind:view onchange={changeView} /></div>
        {/if}
        <TvGrid bind:this={tvGrid} cards={tvItems} onEnd={loadMore} initialKey={returnKey} onRightEdge={enterLetters} />
        {#if showTitleLetters}
          <LetterBar bind:this={tvLetters} has={(l) => letterOffsets.has(l)} jump={jumpToTitle} onleave={() => tvGrid?.select()} />
        {/if}
      {:else if tab === "collections"}
        <TvGrid cards={tvCollections} initialKey={returnKey} />
      {:else}
        <TvGrid cards={tvGenres} initialKey={returnKey} />
      {/if}
    </div>
  {/if}
{:else}
<div class="page">
  <div class="tabs" role="tablist" data-nav-low use:inTopbar>
    {#each TABS as tb (tb.id)}
      <button role="tab" aria-selected={tab === tb.id} class:active={tab === tb.id} onclick={() => select(tb.id)}>
        {tb.label}
      </button>
    {/each}
  </div>

  {#if error}<ErrorCard page message={error} onretry={reloadView} />{/if}

  {#if tab === "recommended"}
    <!-- Chargement en cours (pas après un échec : la carte d'erreur dit déjà ce qui se passe). -->
    {#if !hubs}
      {#if !error}<div class="skeleton" style:height="420px"></div>{/if}
    {:else}
      <HeroCarousel items={slides} eyebrow={(i) => (i.viewOffsetMs ? t("library.upNext") : t("library.discover"))} />
      {#each continueHubs as hub, i (i)}
        <ContinueRow title={hub.title} items={hub.items} />
      {/each}
      <!-- Téléphone : pas de panneaux « À la une », trop grands pour l'écran. -->
      {#if panels.length && !device.phone}
        <h2 class="feature-title">{t("library.featured")}</h2>
        <FeaturePanels {panels} />
      {/if}
      {#each restHubs as hub, i (i)}
        <!-- Vignettes larges seulement pour une rangée d'épisodes ; une rangée mêlant saisons et épisodes reste en affiches. -->
        {@const wide = hub.items.every((it) => it.kind === "episode")}
        <Row title={hub.title} {wide}>
          {#each hub.items as item (item.ratingKey)}<PosterCard {item} {wide} />{/each}
        </Row>
      {/each}
    {/if}
  {:else if tab === "library"}
    {#if filterable}
      <LibraryFilters {sectionKey} {kind} {editing} {total} onbatch={openBatch} bind:view onchange={changeView} />
    {/if}
    <div class="grid" class:lettered={showTitleLetters} data-total={total}>
      {#each items as item (item.ratingKey)}<PosterCard {item} />{/each}
    </div>
    {#if showTitleLetters}<LetterBar has={(l) => letterOffsets.has(l)} jump={jumpToTitle} />{/if}
  {:else if tab === "collections"}
    {#if !collections}
      {#if !error}<div class="grid">{#each Array(12) as _, i (i)}<div class="skeleton poster-skeleton"></div>{/each}</div>{/if}
    {:else if !collections.length}
      <p class="muted">{t("library.noCollections")}</p>
    {:else}
      <div class="grid" class:lettered={showLetters}>
        {#each collections as item (item.ratingKey)}<PosterCard {item} />{/each}
      </div>
      {#if showLetters}<LetterBar has={(l) => firstByLetter.has(l)} jump={jumpTo} />{/if}
    {/if}
  {:else if !genres}
    {#if !error}
      <div class="categories">
        {#each Array(6) as _, i (i)}<div class="skeleton tile-skeleton"></div>{/each}
      </div>
    {/if}
  {:else}
    <div class="categories">
      {#each genres as g (g.id)}<GenreTile genre={g} onclick={() => openGenre(g)} />{/each}
    </div>
  {/if}

  <div bind:this={sentinel} class="sentinel">{#if loading}<span class="muted">{t("library.loading")}</span>{/if}</div>
</div>
{/if}

<style>
  .tv-head {
    display: flex;
    align-items: center;
    gap: 24px;
    margin-bottom: 20px;
  }

  .tv-bar {
    margin: -6px 0 20px;
  }

  /* Place à droite pour le bandeau des lettres, qui ne doit pas couvrir la dernière colonne. */
  :global(html.tv) .tv-page.lettered {
    padding-right: 72px;
  }

  .poster-skeleton {
    aspect-ratio: 2 / 3;
    border-radius: var(--radius);
  }

  /* Ordinateur : les onglets vont dans la barre du haut, à droite de la recherche (voir inTopbar). Ailleurs, ils
     ouvrent la page. Le nom de la bibliothèque n'est pas répété : le menu le montre déjà. */
  .tabs {
    display: flex;
    width: fit-content;
    max-width: 100%;
    margin-bottom: 18px;
    gap: 4px;
    padding: 4px;
    border-radius: 22px;
    background: #ffffff0d;
  }

  .tv-head .tabs {
    margin-bottom: 0;
  }

  /* Téléphone : les onglets se partagent la largeur de l'écran ; s'ils n'y tiennent pas, la bande défile. */
  :global(html.phone) .tabs {
    width: auto;
    gap: 2px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  :global(html.phone) .tabs button {
    flex: 1 0 auto;
    padding: 7px 5px;
    font-size: 12.5px;
    white-space: nowrap;
  }

  /* Petit téléphone : quatre onglets tiennent encore sur 360 px. */
  @media (max-width: 380px) {
    :global(html.phone) .tabs button {
      padding: 7px 3px;
      font-size: 12px;
    }
  }

  .tabs button {
    padding: 7px 16px;
    border: none;
    border-radius: 18px;
    background: none;
    color: var(--text-dim);
    font-weight: 600;
    transition: background 0.15s, color 0.15s;
  }

  .tabs button:hover {
    color: var(--text);
  }

  .tabs button.active {
    background: var(--accent);
    color: var(--accent-text);
  }

  .feature-title {
    margin: 32px 0 14px;
    font-size: 22px;
    font-weight: 700;
  }

  .categories {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    gap: 24px;
  }

  .tile-skeleton {
    aspect-ratio: 16 / 9;
    border-radius: 18px;
  }

  /* La grille laisse la place du bandeau. */
  .grid.lettered {
    margin-right: 28px;
  }

  .sentinel {
    height: 40px;
    margin-top: 16px;
  }
</style>
