<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { onMount } from "svelte";
  import { api, errorText, type Pref } from "../lib/api";
  import { nav } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import type { IconName } from "../components/Icon.svelte";
  import ServerDashboard from "../components/ServerDashboard.svelte";
  import ServerUsers from "../components/ServerUsers.svelte";
  import JellyfinUsers from "../components/JellyfinUsers.svelte";
  import JellyfinTasks from "../components/JellyfinTasks.svelte";
  import ServerPrefs from "../components/ServerPrefs.svelte";
  import SeerrRequests from "../components/SeerrRequests.svelte";
  import SeerrIssues from "../components/SeerrIssues.svelte";
  import BookUsers from "../components/BookUsers.svelte";
  import type { RequestFilter } from "../lib/api";
  import Banner from "../components/Banner.svelte";
  import BannerTabs from "../components/BannerTabs.svelte";
  import { device } from "../lib/device";

  // Catégorie « Admin » du menu (administrateur, sauf au téléviseur) : le Dashboard (tableau de bord du serveur et
  // ses utilisateurs), les Réglages du serveur (une section par rubrique de Plex Web) et les Demandes (Seerr, pour
  // son administrateur), chacun avec ses sections. La page ne répète pas son nom, déjà dans le menu ; à l'ordinateur ses
  // sections sont au pied de son bandeau, sans barre du haut (ni retour ni recherche), et au téléphone, une bande
  // d'onglets au-dessus, sous l'en-tête qui porte son nom.
  // Jellyfin et Emby : le Dashboard seul (tableau de bord, utilisateurs, tâches planifiées), pour l'administrateur du
  // serveur ; leurs réglages restent dans leur propre interface.
  let { page, initialTab = null }: { page: "dashboard" | "settings" | "requests" | "books"; initialTab?: string | null } = $props();

  /** Onglets des Demandes : les filtres de Seerr. */
  const REQUEST_TABS: RequestFilter[] = ["pending", "processing", "available", "all"];

  const GROUPS: Record<string, string> = {
    general: t("settings.groups.general"),
    library: t("settings.groups.library"),
    network: t("settings.groups.network"),
    transcoder: t("settings.groups.transcoder"),
    dlna: t("settings.groups.dlna"),
    extras: t("settings.groups.extras"),
    butler: t("settings.groups.butler"),
  };

  /** Icône de chaque rubrique, pour son bandeau. */
  const ICONS: Record<string, IconName> = {
    general: "settings",
    library: "library",
    network: "compass",
    transcoder: "play",
    dlna: "tv",
    extras: "star",
    butler: "clock",
  };

  let prefs = $state<Pref[] | null>(null);
  let prefsError = $state<string | null>(null);
  let advanced = $state(false);

  async function loadPrefs() {
    try {
      prefs = await api.prefs();
      prefsError = null;
    } catch (e) {
      prefsError = errorText(e);
    }
  }

  onMount(() => {
    if (page === "settings") loadPrefs();
  });

  const tabs = $derived(
    page === "requests"
      ? [
          ...REQUEST_TABS.map((id) => ({
            id: id as string,
            label: id === "pending" && nav.pendingRequests ? `${t("requests.tabs.pending")} (${nav.pendingRequests})` : t(`requests.tabs.${id}`),
          })),
          // Les problèmes signalés par les utilisateurs, pour qui les gère dans Seerr.
          ...(nav.issueManager ? [{ id: "issues", label: nav.openIssues ? `${t("issues.title")} (${nav.openIssues})` : t("issues.title") }] : []),
        ]
      : page === "dashboard"
      ? [
          { id: "dashboard", label: t("settings.menu.dashboard") },
          { id: "users", label: t("settings.users.title") },
          ...(nav.serverKind === "jellyfin" ? [{ id: "tasks", label: t("admin.tasks.title") }] : []),
        ]
      : page === "books"
      ? []
      : Object.keys(GROUPS)
          .filter((g) => !prefs || prefs.some((p) => p.group === g))
          .map((g) => ({ id: g, label: GROUPS[g] })),
  );

  // svelte-ignore state_referenced_locally
  let tab = $state(initialTab ?? (page === "dashboard" ? "dashboard" : page === "requests" ? "pending" : "general"));

  /** Ce compte ne gère pas cette page : ni bandeau ni onglets, seulement pourquoi. */
  const locked = $derived(
    page === "requests"
      ? nav.seerrManager ? null : t("requests.locked")
      : (page === "books" ? nav.kavitaAdmin : nav.admin || (page === "dashboard" && nav.jellyfinAdmin)) ? null : t("settings.menu.locked"),
  );

  /** Bandeau de la section ouverte. */
  const banner = $derived.by((): { icon: IconName; title: string; text: string } | null => {
    if (page === "requests") return { icon: "inbox", title: t(tab === "issues" ? "issues.title" : "admin.requests"), text: t(tab === "issues" ? "issues.banner" : "admin.banner.requests") };
    if (page === "books") return { icon: "book", title: t("admin.books"), text: t("admin.banner.books") };
    if (page === "settings") return { icon: ICONS[tab] ?? "settings", title: GROUPS[tab] ?? "", text: t(`admin.banner.${tab}`) };
    const title = tabs.find((x) => x.id === tab)?.label ?? "";
    // Téléphone : la liste et la fiche tout de suite, sous les onglets.
    if (tab === "users") return device.phone ? null : { icon: "user", title, text: t(nav.jellyfinAdmin ? "admin.banner.jellyfinUsers" : "admin.banner.users") };
    if (tab === "tasks") return { icon: "clock", title, text: t("admin.banner.tasks") };
    return { icon: "stats", title, text: t(nav.jellyfinAdmin ? "admin.banner.jellyfinDashboard" : "admin.banner.dashboard") };
  });

  function select(id: string) {
    tab = id;
    // Téléphone : l'onglet choisi reste visible dans la bande.
    document.querySelector(`.admin-tabs [data-tab="${CSS.escape(id)}"]`)?.scrollIntoView({ inline: "center", block: "nearest" });
    document.querySelector(".content")?.scrollTo({ top: 0 });
    // Retour d'une autre page : on retrouve la même section.
    if (nav.view.name === "admin") nav.view.tab = id;
  }
</script>

<div class="page" class:fill={(page === "dashboard" && tab === "users") || page === "books"}>
  {#if locked}
    <p class="muted">{locked}</p>
  {:else}
    {#if device.phone && tabs.length}
      <div class="tabs admin-tabs" role="tablist">
        {#each tabs as tb (tb.id)}
          <button role="tab" data-tab={tb.id} aria-selected={tab === tb.id} class:active={tab === tb.id} onclick={() => select(tb.id)}>{tb.label}</button>
        {/each}
      </div>
    {/if}
    {#if banner}
      <Banner {...banner} aside={page === "settings" && prefs ? advancedSwitch : undefined} tabs={!device.phone && tabs.length ? sections : undefined} />
    {/if}

    {#if page === "requests"}
      {#if tab === "issues"}<SeerrIssues />{:else}{#key tab}<SeerrRequests filter={tab as RequestFilter} />{/key}{/if}
    {:else if page === "books"}
      <!-- Kavita par Maku Server : qui lit quels livres, BD et mangas, sans l'administration du serveur ouvert. -->
      <BookUsers />
    {:else if page === "dashboard"}
      {#if tab === "tasks"}
        <JellyfinTasks />
      {:else if tab !== "users"}
        <ServerDashboard />
      {:else if nav.jellyfinAdmin}
        <JellyfinUsers />
      {:else}
        <ServerUsers />
      {/if}
    {:else if prefsError}
      <ErrorCard message={prefsError} onretry={loadPrefs} />
    {:else if !prefs}
      <div class="skeleton" style:height="300px"></div>
    {:else}
      <ServerPrefs prefs={prefs.filter((p) => p.group === tab)} {advanced} onSaved={loadPrefs} />
    {/if}
  {/if}
</div>

{#snippet sections()}<BannerTabs {tabs} current={tab} onselect={select} />{/snippet}

{#snippet advancedSwitch()}
  <label class="adv-toggle">
    <span>{t("settings.menu.advanced")}</span>
    <input type="checkbox" class="switch" bind:checked={advanced} />
  </label>
{/snippet}

<style>
  /* Comptes : la page tient dans la fenêtre, la liste et la fiche défilent chacune de leur côté. Une fenêtre trop basse
     défile en entier. */
  .page.fill {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: 100%;
    min-height: 680px;
    padding-bottom: 20px;
  }

  .page.fill :global(.banner) {
    flex: none;
  }

  :global(html.phone) .page.fill {
    display: block;
    height: auto;
    min-height: 0;
    padding-bottom: 28px;
  }

  /* Téléphone : une seule ligne qui défile au doigt, jusqu'aux bords de l'écran, au lieu d'onglets qui passent à la ligne. */
  :global(html.phone) .tabs {
    display: flex;
    gap: 6px;
    /* Jusqu'aux deux bords de l'écran, par-dessus la marge de la page. */
    width: calc(100% + 32px);
    max-width: none;
    margin: 0 -16px 18px;
    padding: 4px 16px;
    overflow-x: auto;
    scrollbar-width: none;
  }

  .tabs::-webkit-scrollbar {
    display: none;
  }

  .tabs button {
    flex: none;
    padding: 8px 14px;
    border: 1px solid var(--border);
    border-radius: 18px;
    background: none;
    color: var(--text-dim);
    font-weight: 600;
    white-space: nowrap;
  }

  .tabs button.active {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-text);
  }

  .adv-toggle {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 10px 14px;
    border-radius: 999px;
    background: #0003;
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
</style>
