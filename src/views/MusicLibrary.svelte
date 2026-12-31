<script lang="ts" module>
  type Range = { start: number; size: number };
  type Letters = Map<string, Range[]>;
  /** Place des lettres déjà lue, par serveur, bibliothèque et liste : au retour d'un album, rien n'est redemandé. */
  const knownLetters = new Map<string, { at: number; map: Letters }>();
  const LETTERS_KEPT_MS = 10 * 60_000;
  /** Styles déjà lus, par serveur et bibliothèque : une demande par style, à ne pas refaire à chaque retour d'album. */
  const knownStyles = new Map<string, { at: number; list: Genre[] }>();
</script>

<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { inTopbar } from "../lib/topbar.svelte";
  import { byLastPlay } from "../lib/playlistPlays";
  import { onMount, tick } from "svelte";
  import { clearPageTabs, pageTabs } from "../lib/pageTabs.svelte";
  import type { IconName } from "../components/Icon.svelte";
  import { api, errorText, type Genre, type Hub, type Item } from "../lib/api";
  import { genreHue, genreLabel } from "../lib/genres";
  import GenreTile from "../components/GenreTile.svelte";
  import PosterCard from "../components/PosterCard.svelte";
  import Row from "../components/Row.svelte";
  import FeaturePanels, { type Panel } from "../components/FeaturePanels.svelte";
  import TrackGrid from "../components/TrackGrid.svelte";
  import TrackList from "../components/TrackList.svelte";
  import LetterBar, { letterOf } from "../components/LetterBar.svelte";
  import { go, nav, onRefresh, returnSpot, toast } from "../lib/nav.svelte";
  import { playMusic } from "../lib/player.svelte";
  import TvRows from "../components/TvRows.svelte";
  import TvGrid from "../components/TvGrid.svelte";
  import { keepTabFocus } from "../lib/spatial";
  import { device } from "../lib/device";
  import { fromItem, type TvCard } from "../lib/tvcards";
  import { createMix, liveMixes, playAllPlaylists, playMix, type Mix } from "../lib/mixes.svelte";
  import MixCard from "../components/MixCard.svelte";
  import Icon from "../components/Icon.svelte";
  import { t } from "../lib/i18n";

  let { sectionKey, title }: { sectionKey: string; title: string } = $props();

  type Tab = "recommended" | "library" | "playlists" | "styles";
  type Shelf = "tracks" | "artists" | "albums";
  const TABS: { id: Tab; label: string; icon: IconName }[] = [
    { id: "recommended", label: t("music.library.tabs.recommended"), icon: "star" },
    { id: "library", label: t("library.tabs.library"), icon: "library" },
    { id: "playlists", label: t("music.library.tabs.playlists"), icon: "playlist" },
    { id: "styles", label: t("music.library.tabs.styles"), icon: "tag" },
  ];
  // L'onglet Bibliothèque se précise : tous les morceaux, les artistes ou les albums.
  const SHELVES: { id: Shelf; label: string }[] = [
    { id: "tracks", label: t("music.library.tabs.tracks") },
    { id: "artists", label: t("music.library.tabs.artists") },
    { id: "albums", label: t("music.library.tabs.albums") },
  ];
  // Types Plex : 8 = artiste, 9 = album, 10 = titre.
  const KIND: Record<Shelf, number> = { tracks: 10, artists: 8, albums: 9 };
  const PAGE_SIZE = 120;

  // L'onglet ouvert est noté dans la vue : au retour d'une fiche (playlist, album, artiste), on le retrouve.
  // svelte-ignore state_referenced_locally
  const memo = nav.view.name === "section" && nav.view.key === sectionKey ? nav.view : null;
  let tab = $state<Tab>(memo?.musicTab ?? "recommended");
  let shelf = $state<Shelf>(memo?.musicShelf ?? "tracks");
  let letter = $state<string | null>(memo?.musicLetter ?? null);
  /** Style ouvert depuis l'onglet Styles, dont la page montre les albums. */
  let style = $state.raw<Genre | null>(memo?.musicGenre ?? null);
  let styles = $state.raw<Genre[] | null>(null);
  let hubs = $state<Hub[] | null>(null);
  let items = $state<Item[]>([]);
  let total = $state(0);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let sentinel = $state<HTMLElement>();

  // Onglet Recommandé, façon Apple Music : grands panneaux des derniers albums, playlists
  // tout de suite après, « Titres du moment », nouveautés en grandes pochettes, puis les rangées Plex.
  let newAlbums = $state<Item[]>([]);
  let hotTracks = $state<Item[]>([]);
  const isPlaylistHub = (h: Hub) => h.items.every((i) => i.kind === "playlist");
  // Playlists : la dernière lue d'abord, comme Plexamp.
  const playlistHub = $derived.by(() => {
    const h = hubs?.find(isPlaylistHub);
    return h ? { ...h, items: byLastPlay(h.items) } : null;
  });
  // « Récemment ajouté » ferait doublon avec les nouveautés.
  const otherHubs = $derived(
    hubs?.filter((h) => !isPlaylistHub(h) && !(newAlbums.length && /recent\.added/.test(h.identifier))) ?? [],
  );
  const panels = $derived<Panel[]>(
    newAlbums.slice(0, 6).map((a, i) => ({
      key: a.ratingKey,
      eyebrow: i === 0 ? t("music.library.latestAddition") : t("music.library.newAlbum"),
      title: a.title,
      subtitle: a.subtitle,
      image: a.backdrop,
      cover: a.poster,
      square: true,
      caption: [a.year, a.genres.slice(0, 2).join(" · ")].filter(Boolean).join(" · ") || null,
      onclick: () => go({ name: "item", ratingKey: a.ratingKey }),
      onplay: () => playMusic(a.ratingKey).catch((e) => toast(errorText(e), true)),
    })),
  );

  /*
   * Onglet Playlists : « Écouter tout » mélange toutes les playlists, comme dans Plex ; « Mix of Three » en
   * fait choisir trois, mélangées le temps d'une écoute (le mix reste ensuite deux jours dans la rangée des
   * playlists de l'onglet Recommandé). La troisième playlist choisie lance le mix.
   */
  let picking = $state(false);
  let picked = $state<Item[]>([]);
  const fail = (e: unknown) => toast(errorText(e), true);

  function playAll() {
    if (items.length) playAllPlaylists(items).catch(fail);
  }

  function startPicking() {
    picked = [];
    picking = true;
  }

  function pick(item: Item) {
    picked = picked.some((p) => p.ratingKey === item.ratingKey) ? picked.filter((p) => p.ratingKey !== item.ratingKey) : [...picked, item];
    if (picked.length < 3) return;
    const mix = createMix(picked);
    picking = false;
    picked = [];
    playMix(mix).catch(fail);
  }

  /*
   * Onglet Styles : une tuile par style, comme les catégories des films. Elle ouvre ses albums, sur une nouvelle page
   * (Retour ramène aux styles) ; « Écouter » lance ses morceaux dans le désordre.
   */
  function loadStyles(again = false) {
    const place = `${nav.serverId}/${sectionKey}`;
    const known = knownStyles.get(place);
    if (known) styles = known.list;
    if (known && !again && Date.now() - known.at < LETTERS_KEPT_MS) return;
    api.genres(sectionKey, KIND.albums).then(
      (list) => {
        knownStyles.set(place, { at: Date.now(), list });
        styles = list;
      },
      (e) => {
        if (styles) fail(e);
        else if (tab === "styles" && !style) error = errorText(e);
      },
    );
  }

  const openStyle = (g: Genre) => go({ name: "section", key: sectionKey, title, kind: "artist", musicTab: "styles", musicGenre: g });

  /** Un style peut compter des centaines d'albums : quarante au hasard, d'autres à chaque écoute. */
  const STYLE_ALBUMS = 40;
  async function playStyle(g: Genre) {
    try {
      const { items: albums } = await api.sectionItems(sectionKey, 0, STYLE_ALBUMS, KIND.albums, g.id, "random");
      if (albums.length) await playMusic(`style:${g.id}`, { keys: albums.map((a) => a.ratingKey), shuffle: true });
    } catch (e) {
      fail(e);
    }
  }

  const mixCard = (mix: Mix): TvCard => ({
    key: `mix-${mix.id}`,
    image: mix.playlists[0]?.poster ?? null,
    mosaic: mix.playlists.map((p) => p.poster),
    badge: t("mix.tag"),
    shape: "square",
    label: t("mix.title"),
    progress: 0,
    eyebrow: t("mix.tag"),
    title: t("mix.title"),
    logo: null,
    logoGuid: null,
    line: mix.playlists.map((p) => p.title).join(" · "),
    summary: null,
    backdrop: null,
    open: () => go({ name: "mix", id: mix.id }),
  });

  // Téléviseur : mêmes données, en rangées et grilles TV.
  const tvPlaylistRow = $derived([...liveMixes().map(mixCard), ...(playlistHub?.items ?? []).map((i) => fromItem(i, t("music.library.playlist")))]);
  const tvRows = $derived(
    [
      { title: playlistHub?.title ?? t("music.library.tabs.playlists"), cards: tvPlaylistRow },
      { title: t("music.library.hotTracks"), cards: hotTracks.map((i) => fromItem(i, t("music.library.hotTrack"))) },
      { title: t("music.library.newReleases"), cards: newAlbums.map((i) => fromItem(i, t("music.library.newAlbum"))) },
      ...otherHubs.map((h) => ({ title: h.title, cards: h.items.map((i) => fromItem(i, h.title)) })),
    ].filter((r) => r.cards.length),
  );
  // Onglet Playlists sur TV : « Écouter tout » et « Mix of Three » en tête ; pendant le choix d'un mix, OK
  // coche une playlist (la coche de « vu ») au lieu de l'ouvrir.
  const action = (key: string, label: string, icon: TvCard["icon"], mosaic: (string | null)[], open: () => void): TvCard => ({
    ...mixCard({ id: key, playlists: [], at: 0 }),
    key,
    label,
    title: label,
    line: "",
    image: null,
    badge: undefined,
    mosaic: mosaic.length ? mosaic : undefined,
    icon,
    open,
  });
  // Pochettes des playlists pour illustrer les deux actions : quatre pour « Écouter tout », trois autres pour le mix.
  const covers = $derived(items.map((i) => i.poster).filter((p): p is string => !!p));
  const tvStyles = $derived<TvCard[]>(
    (styles ?? []).map((g) => ({
      key: g.id,
      image: g.backdrop ?? null,
      shape: "tile",
      hue: genreHue(g.title),
      posters: g.posters,
      squarePosters: true,
      label: genreLabel(g.title),
      progress: 0,
      eyebrow: t("music.library.style"),
      title: genreLabel(g.title),
      logo: null,
      logoGuid: null,
      line: g.count ? t("music.detail.albumCount", { count: g.count }) : "",
      summary: null,
      backdrop: g.backdrop,
      open: () => openStyle(g),
    })),
  );
  const tvItems = $derived(
    tab === "styles"
      ? !style
        ? tvStyles
        : items.length
          ? [action("play-style", t("music.library.listen"), "shuffle", covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1), () => playStyle(style!)), ...items.map((i) => fromItem(i, title))]
          : []
      : tab === "playlists" && items.length
      ? picking
        ? [
            action("cancel-mix", t("mix.cancel"), "x", [], () => (picking = false)),
            ...items.map((i) => ({ ...fromItem(i, title), watched: picked.some((p) => p.ratingKey === i.ratingKey), open: () => pick(i) })),
          ]
        : [
            action("play-all", t("mix.playAll"), "shuffle", covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1), playAll),
            action("new-mix", t("mix.title"), "playlistAdd", covers.length >= 7 ? covers.slice(4, 7) : covers.slice(0, 3).length === 3 ? covers.slice(0, 3) : covers.slice(0, 1), startPicking),
            ...items.map((i) => fromItem(i, title)),
          ]
      : items.map((i) => (i.kind === "track" ? { ...fromItem(i, title), open: () => playFrom(i) } : fromItem(i, title))),
  );

  /**
   * Changement d'onglet en cours : une réponse demandée pour un onglet quitté depuis (même si l'on y est revenu) est
   * ignorée. Sans cela, deux réponses « artistes » s'ajoutaient l'une à l'autre : liste en double.
   */
  let generation = 0;
  /** Titres reçus du serveur : la place de la page suivante. */
  let received = 0;
  let done = false;
  let pending: Promise<void> | null = null;

  /** Page suivante de l'onglet ; la demande déjà en cours, s'il y en a une. */
  function loadMore(): Promise<void> {
    if (tab === "recommended" || done || (tab === "styles" && !style)) return Promise.resolve();
    if (loading && pending) return pending;
    return (pending = nextPage());
  }

  async function nextPage() {
    loading = true;
    const forTab = tab;
    const asked = generation;
    try {
      // Les playlists arrivent d'un bloc ; morceaux, artistes et albums page par page.
      const page =
        forTab === "playlists"
          ? await api.playlists(sectionKey).then((list) => ({ items: list, total: list.length }))
          : forTab === "styles"
            ? await api.sectionItems(sectionKey, received, PAGE_SIZE, KIND.albums, style!.id)
          : letter
            ? await letterPage(shelf, letter, received)
            : await api.sectionItems(sectionKey, received, PAGE_SIZE, KIND[shelf]);
      if (asked !== generation) return;
      // Pas d'artiste en « X », alors que des morceaux si : la liste entière plutôt qu'une page vide.
      if (!page) {
        setLetter(null);
        return await nextPage();
      }
      // Mode unifié : les morceaux de plusieurs serveurs sont mêlés page par page, un titre peut revenir.
      const known = new Set(items.map((i) => i.ratingKey));
      items.push(...page.items.filter((i) => !known.has(i.ratingKey) && !!known.add(i.ratingKey)));
      received += page.items.length;
      if (memo) memo.musicLoaded = received;
      total = page.total;
      done = !page.items.length || received >= total;
    } catch (e) {
      if (asked === generation) error = errorText(e);
    } finally {
      // Une réponse périmée ne dit pas « plus rien en cours » à la place de la demande qui l'a remplacée.
      if (asked === generation) loading = false;
    }
  }

  /*
   * Bandeau des lettres (ordinateur et téléviseur) : une lettre ne montre que ses titres, au lieu d'y faire défiler la
   * liste, qui compte des milliers de morceaux. Le serveur dit combien de titres commencent par chaque lettre, d'où la
   * place de ceux-ci dans la liste : eux seuls sont lus.
   */
  let letters = $state.raw<Partial<Record<Shelf, Letters>>>({});
  const asking: Partial<Record<Shelf, Promise<Letters>>> = {};
  const showLetters = $derived(tab === "library" && !device.phone && (letters[shelf]?.size ?? 0) > 0);
  // La place du bandeau est gardée avant qu'il arrive : la liste ne bouge pas.
  const lettered = $derived(tab === "library" && !device.phone);

  function readLetters(of: Shelf): Promise<Letters> {
    const place = `${nav.serverId}/${sectionKey}/${of}`;
    const known = knownLetters.get(place);
    if (!asking[of] && known && Date.now() - known.at < LETTERS_KEPT_MS) {
      letters = { ...letters, [of]: known.map };
      asking[of] = Promise.resolve(known.map);
    }
    return (asking[of] ??= api.firstCharacters(sectionKey, null, null, KIND[of]).then(
      (list) => {
        const map: Letters = new Map();
        let start = 0;
        for (const { letter: initial, size } of list) {
          const l = letterOf(initial);
          // Une lettre peut revenir plus loin : certains serveurs rangent « É » après « Z ».
          map.set(l, [...(map.get(l) ?? []), { start, size }]);
          start += size;
        }
        letters = { ...letters, [of]: map };
        knownLetters.set(place, { at: Date.now(), map });
        return map;
      },
      (e) => {
        delete asking[of];
        throw e;
      },
    ));
  }

  /** Des morceaux sont arrivés ou partis : la place de chaque lettre a bougé. */
  function rereadLetters() {
    for (const { id } of SHELVES) {
      knownLetters.delete(`${nav.serverId}/${sectionKey}/${id}`);
      delete asking[id];
    }
    if (!device.phone || letter) readLetters(shelf).catch(() => {});
  }

  /** Les titres d'une lettre à partir du `from`-ième ; `null` si elle n'en a pas, ou si le serveur n'en dit rien. */
  async function letterPage(of: Shelf, l: string, from: number): Promise<{ items: Item[]; total: number } | null> {
    const ranges = (await readLetters(of).catch(() => null))?.get(l);
    if (!ranges) return null;
    // Mode unifié : les morceaux de chaque serveur ont leur propre place, c'est lui qui les réunit.
    if (of === "tracks" && sectionKey.startsWith("u:")) return api.sectionItems(sectionKey, from, PAGE_SIZE, KIND[of], null, null, [["letter", l]]);
    const wanted: Range[] = [];
    let before = 0;
    for (const { start, size } of ranges) {
      const a = Math.max(from - before, 0);
      const b = Math.min(from + PAGE_SIZE - before, size);
      if (a < b) wanted.push({ start: start + a, size: b - a });
      before += size;
    }
    const pages = await Promise.all(wanted.map((r) => api.sectionItems(sectionKey, r.start, r.size, KIND[of])));
    return { items: pages.flatMap((p) => p.items), total: before };
  }

  function setLetter(next: string | null) {
    letter = next;
    if (memo) memo.musicLetter = next;
  }

  /** La lettre choisie ; de nouveau elle : la liste entière. */
  async function pickLetter(l: string) {
    setLetter(l === letter ? null : l);
    reload();
    if (!device.tv) return;
    // Téléviseur : la sélection va sur le premier titre, d'où l'on parcourt la liste.
    const asked = generation;
    await pending;
    await tick();
    if (asked === generation && document.activeElement?.closest(".letters")) tvGrid?.select(0);
  }

  // Téléviseur : droite depuis la dernière colonne entre dans le bandeau, sur la lettre choisie ou celle de la case quittée.
  let tvGrid = $state<TvGrid>();
  let tvLetters = $state<LetterBar>();
  function enterLetters(index: number): boolean {
    if (!showLetters || !tvLetters) return false;
    let here = letter;
    let best = -1;
    if (!here) {
      for (const [l, ranges] of letters[shelf] ?? []) {
        for (const { start } of ranges) if (start <= index && start > best) [here, best] = [l, start];
      }
    }
    tvLetters.enter(here);
    return true;
  }

  $effect(() => {
    // Sans le décompte, pas de bandeau : la page reste utilisable.
    if (tab === "library" && !device.phone) readLetters(shelf).catch(() => {});
  });

  /** Un morceau de la liste : il démarre, et les suivants de la liste prennent la suite. */
  const QUEUE = 50;
  async function playFrom(track: Item) {
    const rest = () => items.slice(Math.max(0, items.findIndex((i) => i.ratingKey === track.ratingKey))).slice(0, QUEUE);
    if (rest().length < QUEUE) await loadMore();
    // (L'onglet a pu changer pendant l'attente : le morceau part alors seul.)
    const keys = rest().map((i) => i.ratingKey);
    playMusic(track.ratingKey, keys[0] === track.ratingKey ? { keys, start: track.ratingKey } : {}).catch(fail);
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
    // L'onglet Styles, depuis l'un d'eux : la liste des styles.
    if (next === tab && !style) return;
    keepTabFocus();
    tab = next;
    style = null;
    if (memo) {
      memo.musicTab = next;
      memo.musicGenre = null;
    }
    reload();
  }

  function openShelf(next: Shelf) {
    if (next === shelf) return;
    shelf = next;
    if (memo) memo.musicShelf = next;
    reload();
  }

  /** La liste repart de zéro, pour l'onglet ouvert. */
  function reload() {
    generation++;
    items = [];
    total = received = 0;
    done = false;
    error = null;
    loading = false;
    picking = false;
    if (tab === "styles" && !style) loadStyles();
    loadMore();
  }

  /** Les titres déjà affichés, relus sur place. Une lecture ratée laisse la liste telle quelle. */
  async function rereadList() {
    if (tab === "recommended" || loading || (!received && !done)) return;
    const asked = generation;
    const shown = items.length;
    // Affichée jusqu'au bout : ce qui s'y ajoute se montre aussi.
    const whole = done;
    let wanted = received;
    const next: Item[] = [];
    try {
      if (tab === "playlists") next.push(...(await api.playlists(sectionKey)));
      else
        do {
          const page = style
            ? await api.sectionItems(sectionKey, next.length, Math.min(500, Math.max(wanted - next.length, whole ? PAGE_SIZE : 0)), KIND.albums, style.id)
            : letter ? await letterPage(shelf, letter, next.length) : await api.sectionItems(sectionKey, next.length, Math.min(500, Math.max(wanted - next.length, whole ? PAGE_SIZE : 0)), KIND[shelf]);
          if (asked !== generation || !page) break;
          total = page.total;
          if (whole) wanted = total;
          if (!page.items.length) break;
          next.push(...page.items);
        } while (next.length < wanted);
    } catch (e) {
      return fail(e);
    }
    if (asked !== generation) return;
    if (tab === "playlists") total = next.length;
    if (whole) {
      received = next.length;
      done = received >= total;
    }
    const known = new Set<string>();
    items = [...next, ...items.slice(shown)].filter((i) => !known.has(i.ratingKey) && !!known.add(i.ratingKey));
  }

  // Téléphone : les onglets vont dans la barre du bas, à la place des rubriques (voir pageTabs).
  const selectById = (id: string) => select(id as Tab);
  $effect(() => {
    if (!device.phone) return;
    pageTabs.tabs = TABS;
    pageTabs.active = tab;
    pageTabs.select = selectById;
  });

  function loadRecommended() {
    api.sectionHubs(sectionKey).then(
      (h) => (hubs = h),
      (e) => (hubs ? fail(e) : (error = errorText(e))),
    );
    // Types Plex : 9 = album, 10 = titre.
    api.sectionItems(sectionKey, 0, 24, 9, null, "addedAt:desc").then((p) => (newAlbums = p.items), () => {});
    api.sectionItems(sectionKey, 0, 24, 10, null, "lastViewedAt:desc").then(
      async (p) => {
        // Rien d'écouté récemment : les titres les plus écoutés prennent le relais.
        hotTracks = p.items.length ? p.items : (await api.sectionItems(sectionKey, 0, 24, 10, null, "viewCount:desc")).items;
      },
      () => {},
    );
  }

  /**
   * Au retour d'une fiche, la liste de l'onglet est redemandée, aussi loin qu'elle l'était, pour y retrouver
   * la case quittée (ailleurs, c'est le bas de la liste, à l'écran, qui la demande).
   */
  async function refill() {
    const wanted = memo?.musicLoaded ?? 0;
    const asked = generation;
    do {
      const before = received;
      await loadMore();
      if (received === before) return;
    } while (asked === generation && received < wanted && !done);
  }

  onMount(() => {
    loadRecommended();
    if (tab === "styles" && !style) loadStyles();
    if ((device.tv || returnSpot()) && tab !== "recommended") refill();
    const offRefresh = onRefresh(({ back }) => {
      loadRecommended();
      if (!back && tab === "library") rereadLetters();
      rereadList();
      if (tab === "styles" && !style) loadStyles(!back);
    });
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
      clearPageTabs(selectById);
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
    {#if style}<strong class="style-name">{genreLabel(style.title)}</strong>{/if}
    {#if tab !== "recommended" && total}<span class="muted">{total}</span>{/if}
    {#if picking}<span class="pick-hint">{t("mix.pickHint", { count: picked.length })}</span>{/if}
  </div>
{/snippet}

{#snippet listenButton(g: Genre)}
  <button class="btn primary" onclick={() => playStyle(g)}><Icon name="shuffle" size={16} /> {t("music.library.listen")}</button>
{/snippet}

<!-- Morceaux, Artistes, Albums : une seconde barre, de la même allure que les onglets. -->
{#snippet shelves()}
  {#each SHELVES as s (s.id)}
    <button role="tab" aria-selected={shelf === s.id} class:active={shelf === s.id} onclick={() => openShelf(s.id)}>{s.label}</button>
  {/each}
{/snippet}

{#if device.tv}
  {#if tab === "recommended" && hubs && tvRows.length}
    <TvRows rows={tvRows} header={tvHead} blur />
  {:else}
    <div class="page tv-page" class:lettered>
      {@render tvHead()}
      <!-- Sur sa propre ligne, et ouverte par OK : au passage des flèches, descendre vers la grille la changerait. -->
      {#if tab === "library"}<div class="tabs shelves" role="tablist" aria-label={t("library.tabs.library")} data-grid-bar>{@render shelves()}</div>{/if}
      {#if error}<ErrorCard page message={error} onretry={reloadView} />{/if}
      {#if tab === "styles" && !style && styles && !styles.length}<p class="muted">{t("music.library.noStyles")}</p>{/if}
      {#if tab !== "recommended"}<TvGrid bind:this={tvGrid} cards={tvItems} onEnd={loadMore} onRightEdge={enterLetters} />{/if}
      {#if showLetters}
        <LetterBar bind:this={tvLetters} has={(l) => !!letters[shelf]?.has(l)} jump={pickLetter} active={letter} onleave={() => tvGrid?.select()} />
      {/if}
    </div>
  {/if}
{:else}
<div class="page" class:lettered>
  {#if !device.phone}
  <div class="tabs over-rows" role="tablist" use:inTopbar>
    {#each TABS as tb (tb.id)}
      <button role="tab" aria-selected={tab === tb.id} class:active={tab === tb.id} onclick={() => select(tb.id)}>
        {tb.label}
      </button>
    {/each}
  </div>
  {/if}
  {#if tab === "library"}
    <div class="tabs shelves" role="tablist" aria-label={t("library.tabs.library")} use:inTopbar={"tools"}>{@render shelves()}</div>
  {/if}
  {#if tab === "playlists" && items.length}
    <!-- Toutes les playlists d'un coup, ou trois au choix (Mix of Three). -->
    <div class="mix-bar" use:inTopbar={"tools"}>
      {#if picking}
        <span class="pick-hint">{t("mix.pickHint", { count: picked.length })}</span>
        <button class="btn" onclick={() => (picking = false)}><Icon name="x" size={16} /> {t("mix.cancel")}</button>
      {:else}
        <button class="btn primary" onclick={playAll}><Icon name="shuffle" size={16} /> {t("mix.playAll")}</button>
        <button class="btn" onclick={startPicking}><Icon name="playlistAdd" size={16} /> {t("mix.title")}</button>
      {/if}
    </div>
  {/if}

  {#if style && !device.phone}
    <!-- À la place d'« Écouter tout » des playlists. Au téléphone, sans barre en haut, il est à côté du nom du style. -->
    <div class="mix-bar" use:inTopbar={"tools"}>{@render listenButton(style)}</div>
  {/if}

  {#if error}<ErrorCard page message={error} onretry={reloadView} />{/if}

  {#if tab === "recommended"}
    {#if !hubs}
      {#if !error}<div class="skeleton" style:height="260px"></div>{/if}
    {:else if !hubs.length}
      <p class="muted">{t("music.library.nothingToRecommend")}</p>
    {:else}
      {#if !device.phone}<FeaturePanels {panels} />{/if}
      {#if playlistHub || liveMixes().length}
        <Row title={playlistHub?.title ?? t("music.library.tabs.playlists")} large>
          {#each liveMixes() as mix (mix.id)}<MixCard {mix} />{/each}
          {#each playlistHub?.items ?? [] as item (item.ratingKey)}<PosterCard {item} />{/each}
        </Row>
      {/if}
      <TrackGrid title={t("music.library.hotTracks")} tracks={hotTracks} />
      {#if newAlbums.length}
        <Row title={t("music.library.newReleases")} large>
          {#each newAlbums as item (item.ratingKey)}<PosterCard {item} />{/each}
        </Row>
      {/if}
      {#each otherHubs as hub, i (i)}
        <!-- « Musique lue récemment » : des portraits d'artistes ronds, sans bouton ⋮ par-dessus (le clic droit l'ouvre). -->
        <Row title={hub.title} large>
          {#each hub.items as item (item.ratingKey)}<PosterCard {item} menu={!/recent\.played/.test(hub.identifier)} />{/each}
        </Row>
      {/each}
    {/if}
  {:else if tab === "styles" && !style}
    {#if !styles}
      {#if !error}
        <div class="styles">
          {#each { length: 6 } as _, i (i)}<div class="skeleton tile-skeleton"></div>{/each}
        </div>
      {/if}
    {:else if !styles.length}
      <p class="muted">{t("music.library.noStyles")}</p>
    {:else}
      <div class="styles">
        {#each styles as g (g.id)}
          {@const listen = t("music.library.listenTo", { style: genreLabel(g.title) })}
          <div class="style">
            <GenreTile genre={g} music onclick={() => openStyle(g)} />
            <button class="listen" onclick={() => playStyle(g)} aria-label={listen} title={listen}><Icon name="play" size={18} /></button>
          </div>
        {/each}
      </div>
    {/if}
  {:else}
    {#if style}
      <div class="style-head">
        <h2>{genreLabel(style.title)}</h2>
        {#if total}<span class="muted">{t("music.detail.albumCount", { count: total })}</span>{/if}
        {#if device.phone}{@render listenButton(style)}{/if}
      </div>
    {/if}
    {#if picking}
      <div class="grid">
        {#each items as item (item.ratingKey)}
          {@const on = picked.some((p) => p.ratingKey === item.ratingKey)}
          <button class="pick" class:on onclick={() => pick(item)} aria-pressed={on}>
            <span class="pick-img">
              {#if item.poster}<img src={item.poster} alt="" loading="lazy" />{/if}
              <span class="pick-check">{#if on}<Icon name="check" size={18} />{/if}</span>
            </span>
            <span class="pick-title">{item.title}</span>
            {#if item.subtitle}<span class="pick-sub">{item.subtitle}</span>{/if}
          </button>
        {/each}
      </div>
    {:else if tab === "library" && shelf === "tracks"}
      <TrackList tracks={items} onplay={playFrom} />
    {:else}
      <div class="grid">
        {#each items as item (item.ratingKey)}<PosterCard {item} />{/each}
      </div>
    {/if}
  {/if}
  {#if showLetters}<LetterBar has={(l) => !!letters[shelf]?.has(l)} jump={pickLetter} active={letter} />{/if}
  <div bind:this={sentinel} class="sentinel">{#if loading}<span class="muted">{t("music.library.loading")}</span>{/if}</div>
</div>
{/if}

<style>
  .tv-head {
    display: flex;
    align-items: center;
    gap: 24px;
    margin-bottom: 20px;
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

  /* Téléphone : les onglets sont dans la barre du bas (voir pageTabs) ; la page commence sous l'en-tête. */
  :global(html.phone) .page > :global(:first-child) {
    margin-top: 8px;
  }

  /* Téléphone : la seconde barre reste en haut de la page, sur toute la largeur. */
  :global(html.phone) .shelves {
    width: auto;
    margin-bottom: 14px;
  }

  :global(html.phone) .shelves button {
    flex: 1 1 0;
    min-width: 0;
    padding-inline: 6px;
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

  /* Place à droite pour le bandeau des lettres, qui ne doit pas couvrir la liste. */
  .lettered > :global(.grid),
  .lettered > :global(.list) {
    margin-right: 28px;
  }

  :global(html.tv) .tv-page.lettered {
    padding-right: 72px;
  }

  .mix-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 16px;
  }

  .mix-bar .btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  /* Téléphone : les deux boutons se partagent toute la largeur de l'écran, quelle qu'elle soit. */
  :global(html.phone) .mix-bar .btn {
    flex: 1 1 0;
    justify-content: center;
    min-width: 0;
    white-space: nowrap;
  }

  /* Dans la barre du haut : sur une ligne, en pilules comme la recherche et les onglets. */
  :global(#topbar-tools) .mix-bar {
    flex-wrap: nowrap;
    gap: 8px;
    margin-bottom: 0;
  }

  :global(#topbar-tools) .mix-bar .btn {
    padding: 0 16px;
    border-radius: 20px;
    white-space: nowrap;
  }

  /* Le bouton plein remplissait aussi son bord (transparent) : il paraissait 2 px plus haut que ses voisins, dont
     le bord sombre se fond dans la page. Sa couleur s'arrête maintenant au bord, comme la leur. */
  :global(#topbar-tools) .mix-bar .btn.primary {
    background-clip: padding-box;
  }

  :global(#topbar-tools) .mix-bar .btn:not(.primary) {
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  /* Styles : les tuiles des catégories, chacune avec son bouton de lecture. */
  .styles {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
    gap: 24px;
  }

  .tile-skeleton {
    aspect-ratio: 16 / 9;
    border-radius: 18px;
  }

  .style {
    position: relative;
    display: grid;
  }

  .listen {
    position: absolute;
    right: 16px;
    bottom: 16px;
    z-index: 4;
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: 0 6px 18px #0008;
    transition: transform 0.2s var(--ease);
  }

  .listen:hover {
    transform: scale(1.08);
  }

  :global(html.phone) .styles {
    gap: 14px;
  }

  .style-head {
    display: flex;
    align-items: center;
    gap: 14px;
    margin-bottom: 20px;
  }

  .style-head h2 {
    margin: 0;
    font-size: 26px;
  }

  .style-head .btn {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-left: auto;
  }

  .style-name {
    font-size: 20px;
  }

  .pick-hint {
    color: var(--accent);
    font-weight: 700;
  }

  /* Choix des trois playlists d'un mix : la pochette se coche, rien ne s'ouvre. */
  .pick {
    display: grid;
    gap: 2px;
    min-width: 0;
    padding: 0;
    border: none;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
  }

  .pick-img {
    position: relative;
    display: block;
    aspect-ratio: 1;
    margin-bottom: 8px;
    overflow: hidden;
    border-radius: var(--radius);
    background: var(--bg-elev);
    box-shadow: 0 4px 14px #0006;
    transition: box-shadow 0.15s, transform 0.2s var(--ease);
  }

  .pick-img img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .pick:hover .pick-img {
    transform: translateY(-3px);
  }

  .pick.on .pick-img {
    box-shadow: 0 0 0 3px var(--accent), 0 10px 24px #000a;
  }

  .pick-check {
    position: absolute;
    top: 8px;
    right: 8px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border: 2px solid #fff;
    border-radius: 50%;
    background: #0008;
    color: var(--accent-text);
  }

  .pick.on .pick-check {
    border-color: var(--accent);
    background: var(--accent);
  }

  .pick-title {
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .pick-sub {
    color: var(--text-dim);
    font-size: 12.5px;
  }

  .sentinel {
    height: 40px;
    margin-top: 16px;
  }
</style>
