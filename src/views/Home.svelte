<script lang="ts" module>
  import type { Home as KeptHome, Item as KeptItem, SeerrMedia as KeptMedia } from "../lib/api";
  import { onScopeChange } from "../lib/nav.svelte";

  /**
   * Le dernier accueil affiché : au retour d'une fiche, il s'affiche aussitôt à la place quittée, au lieu d'une
   * page vide le temps que le serveur réponde (un quart de seconde sur un téléphone). Il est ensuite remis à jour.
   */
  let kept: { home: KeptHome | null; trending: KeptMedia[]; libItems: Record<string, KeptItem[]> } | null = null;

  // Autre serveur ou autre profil : cet accueil n'est plus le sien.
  onScopeChange(() => (kept = null));

  const TRENDING_COUNT = 20;
  const TRENDING_PAGES = 4;

  /** Même contenu : l'accueil affiché n'est pas reconstruit pour rien. */
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
</script>

<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { reloadView } from "../lib/nav.svelte";
  import { offline, showDownloads } from "../lib/offline.svelte";
  import { onMount } from "svelte";
  import { listen } from "@tauri-apps/api/event";
  import { api, errorText, type Home, type Item, type SeerrMedia, type Section } from "../lib/api";
  import { go, onRefresh, toast } from "../lib/nav.svelte";
  import { onPlaybackEnded } from "../lib/player.svelte";
  import { toRequest } from "../lib/browse";
  import { arrange, availableRows, shownByDefault } from "../lib/homeRows.svelte";
  import { fromItem, fromSeerr } from "../lib/tvcards";
  import PosterCard from "../components/PosterCard.svelte";
  import SeerrCard from "../components/SeerrCard.svelte";
  import Row from "../components/Row.svelte";
  import HeroCarousel from "../components/HeroCarousel.svelte";
  import ContinueRow from "../components/ContinueRow.svelte";
  import TvHome from "../components/TvHome.svelte";
  import Icon from "../components/Icon.svelte";
  import { device } from "../lib/device";
  import { t } from "../lib/i18n";

  /** Bibliothèques du serveur, déjà demandées par l'application : l'accueil ne les redemande pas. */
  let { sections = [] }: { sections?: Section[] } = $props();

  let home = $state<Home | null>(kept?.home ?? null);
  // Un titre demandé depuis cette page garde sa carte, avec son état ; il n'y est plus au retour.
  let trending = $state<SeerrMedia[]>((kept?.trending ?? []).filter(toRequest));
  // Derniers ajouts des bibliothèques épinglées, chargés à la demande.
  let libItems = $state<Record<string, Item[]>>(kept?.libItems ?? {});

  $effect(() => {
    kept = { home, trending, libItems };
  });
  let error = $state<string | null>(null);

  // Rangées choisies (Réglages → Interface), dans leur ordre.
  const rows = $derived(arrange(availableRows(sections), shownByDefault(sections)).filter((r) => r.on));

  // Bannière : jusqu'à 5 éléments « À suivre », sinon les derniers ajouts.
  const slides = $derived(
    home ? (home.onDeck.length ? home.onDeck : home.recentlyAdded.filter((i) => i.backdrop)) : [],
  );

  async function load() {
    try {
      const next = await api.home();
      if (!same(next, home)) home = next;
      error = null;
    } catch (e) {
      // Un rechargement raté (fin d'une lecture, serveur qui tarde) ne remplace pas l'accueil déjà affiché par une
      // erreur : un message suffit.
      if (home) toast(errorText(e), true);
      else error = errorText(e);
    }
  }

  /**
   * Tendances que personne n'a encore demandées. Seerr en donne vingt par page, dont une bonne part peut l'être déjà :
   * les pages suivantes complètent la rangée, sans insister.
   */
  async function loadTrending() {
    const found = new Map<string, SeerrMedia>();
    for (let page = 1; page <= TRENDING_PAGES && found.size < TRENDING_COUNT; page++) {
      const list = await api.seerrTrending(page).catch(() => null);
      // Première page en échec : la rangée déjà affichée reste. Une suivante : ce qui est trouvé suffit.
      if (!list && page === 1) return;
      if (!list?.length) break;
      for (const m of list) if (toRequest(m)) found.set(m.mediaType + m.tmdbId, m);
      // Première visite : la rangée n'attend pas les pages suivantes.
      if (!trending.length) trending = [...found.values()].slice(0, TRENDING_COUNT);
    }
    const next = [...found.values()].slice(0, TRENDING_COUNT);
    if (!same(next, trending)) trending = next;
  }

  const section = (id: string) => sections.find((s) => `lib:${s.key}` === id);

  function loadRows() {
    for (const r of rows) {
      const s = section(r.id);
      if (!s) continue;
      api.sectionItems(s.key, 0, 24, s.kind === "artist" ? 9 : null, null, "addedAt:desc").then(
        (p) => {
          const items = p?.items ?? [];
          if (!same(items, libItems[s.key])) libItems[s.key] = items;
        },
        () => {},
      );
    }
  }
  $effect(loadRows);

  onMount(() => {
    load();
    // Seerr est facultatif : la rangée n'apparaît que s'il répond.
    loadTrending();
    // Fin d'une lecture : mpv sur ordinateur, lecteur du système sur Android / TV.
    const unlisten = listen("player-stopped", load);
    const off = onPlaybackEnded(load);
    const offRefresh = onRefresh(() => (load(), loadRows()));
    return () => {
      off();
      offRefresh();
      unlisten.then((f) => f());
    };
  });

  // Téléviseur : les mêmes rangées, en cartes TV.
  const tvRows = $derived.by(() => {
    if (!home) return [];
    return rows
      .map((r) => {
        if (r.id === "continue") return { title: t("tv.continueWatching"), cards: home!.onDeck.map((i) => fromItem(i, t("tv.resume"))) };
        if (r.id === "recent") return { title: t("tv.recentlyAdded"), cards: home!.recentlyAdded.map((i) => fromItem(i, t("tv.recentlyAddedOne"))) };
        if (r.id === "trending") return { title: t("tv.trendingToRequest"), cards: trending.map(fromSeerr) };
        const s = section(r.id);
        return { title: t("home.recentIn", { library: s?.title ?? "" }), cards: (s ? (libItems[s.key] ?? []) : []).map((i) => fromItem(i, t("tv.recentlyAddedOne"))) };
      })
      .filter((r) => r.cards.length);
  });
</script>

{#if error}
  <div class="page">
    <ErrorCard page message={error} onretry={reloadView} />
    <!-- Sans réseau (train, avion) : les téléchargements restent lisibles. -->
    {#if showDownloads() && offline.items.length}
      <button class="btn primary" onclick={() => go({ name: "downloads" })}><Icon name="download" size={16} /> {t("offline.open")}</button>
    {/if}
  </div>
{:else if !home}
  <div class="hero-skeleton skeleton"></div>
{:else if device.tv}
  <TvHome rows={tvRows} />
{:else}
  <HeroCarousel items={slides} bleed eyebrow={() => (home?.onDeck.length ? t("home.upNext") : t("home.new"))} />

  <div class="page rows">
    {#each rows as r (r.id)}
      {#if r.id === "continue"}
        {#if home.onDeck.length}<ContinueRow title={t("home.continueWatching")} items={home.onDeck} />{/if}
      {:else if r.id === "recent"}
        <Row title={t("home.recentlyAdded")}>
          {#each home.recentlyAdded as item (item.ratingKey)}<PosterCard {item} />{/each}
        </Row>
      {:else if r.id === "trending"}
        {#if trending.length}
          <Row title={t("home.trendingToRequest")}>
            {#each trending as media (media.mediaType + media.tmdbId)}<SeerrCard {media} />{/each}
          </Row>
        {/if}
      {:else}
        {@const s = section(r.id)}
        {#if s && libItems[s.key]?.length}
          <Row title={t("home.recentIn", { library: s.title })}>
            {#each libItems[s.key] as item (item.ratingKey)}<PosterCard {item} />{/each}
          </Row>
        {/if}
      {/if}
    {/each}
    <div class="customize over-rows">
      <button class="btn" onclick={() => go({ name: "settings", page: "interface" })}>
        <Icon name="sliders" size={16} /> {t("home.customize")}
      </button>
    </div>
  </div>
{/if}

<style>
  /* Chargement de l'accueil (une seconde au plus) : une lueur discrète qui se fond dans la page, au lieu d'un
     grand rectangle gris aux bords nets, qui se voyait sur tous les appareils. Sur téléviseur, fixée
     à la fenêtre, elle passe derrière le menu jusqu'au bord gauche de l'écran. */
  /* Ordinateur : à la place exacte du bandeau qui va arriver (sous l'en-tête, à droite du menu), pour que rien
     ne change de teinte quand il s'affiche ; une lueur fixée derrière le menu y faisait une marque en haut. */
  .hero-skeleton {
    height: min(62vh, 560px);
    margin-top: calc(-1 * var(--page-top));
    border-radius: 0;
    opacity: 0.5;
    pointer-events: none;
    -webkit-mask-image: linear-gradient(180deg, #000 0%, transparent 85%);
    mask-image: linear-gradient(180deg, #000 0%, transparent 85%);
  }

  /* Téléviseur : la page est le repère de ce fond fixé (App.svelte) et commence après la colonne de 72 px du menu.
     Le fond est ramené au bord de l'écran, sur toute sa largeur ; menu déplié, la page glisse de 164 px et il
     repart d'autant vers la gauche, au même rythme : il ne bouge pas à l'écran. */
  :global(html.tv) .hero-skeleton {
    position: fixed;
    top: 0;
    z-index: 0;
    margin-top: 0;
    right: auto;
    left: -72px;
    width: 100vw;
    transition: transform 0.25s var(--ease);
  }

  :global(html.tv .shell:not(.collapsed)) .hero-skeleton {
    transform: translateX(-164px);
  }

  .rows {
    padding-top: 0;
  }

  .customize {
    display: flex;
    justify-content: center;
    margin: 8px 0 24px;
  }

  :global(html.phone) .hero-skeleton {
    /* La hauteur du bandeau (HeroCarousel) : les rangées ne bougent pas quand il arrive. */
    height: calc(clamp(250px, 36vh, 320px) + var(--phone-header));
    margin-top: 0;
  }

  :global(html.mobile:not(.phone, .tv)) .hero-skeleton {
    height: clamp(300px, 42vh, 380px);
  }
</style>
