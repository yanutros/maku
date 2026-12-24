<script lang="ts">
  import ErrorCard from "../components/ErrorCard.svelte";
  import { onMount } from "svelte";
  import { api, errorText, type Pref } from "../lib/api";
  import { nav } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import Icon, { type IconName } from "../components/Icon.svelte";
  import ServerDashboard from "../components/ServerDashboard.svelte";
  import ServerUsers from "../components/ServerUsers.svelte";
  import JellyfinUsers from "../components/JellyfinUsers.svelte";
  import JellyfinTasks from "../components/JellyfinTasks.svelte";
  import ServerPrefs from "../components/ServerPrefs.svelte";
  import SeerrRequests from "../components/SeerrRequests.svelte";
  import SeerrIssues from "../components/SeerrIssues.svelte";
  import BookUsers from "../components/BookUsers.svelte";
  import type { RequestFilter } from "../lib/api";
  import { inTopbar } from "../lib/topbar.svelte";

  // Catégorie « Admin » du menu (administrateur, sauf au téléviseur) : le Dashboard (tableau de bord du serveur et
  // ses utilisateurs), les Réglages du serveur (une section par rubrique de Plex Web) et les Demandes (Seerr, pour
  // son administrateur), chacun avec la barre de sections des bibliothèques (Recommandé, Bibliothèque…). La page ne
  // répète pas son nom, déjà dans le menu ; à l'ordinateur ses sections montent dans la barre du haut
  // (`inTopbar`), sans retour ni recherche, et au téléphone son nom est dans l'en-tête.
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
  <!-- Pas de barre vide pour une page sans sections (Livres). -->
  {#if tabs.length}
    <div class="tabs admin-tabs" role="tablist" use:inTopbar>
      {#each tabs as tb (tb.id)}
        <button role="tab" data-tab={tb.id} aria-selected={tab === tb.id} class:active={tab === tb.id} onclick={() => select(tb.id)}>{tb.label}</button>
      {/each}
    </div>
  {/if}

  {#if page === "requests"}
    {#if !nav.seerrManager}
      <p class="muted">{t("requests.locked")}</p>
    {:else}
      <header class="banner">
        <span class="banner-icon"><Icon name="inbox" size={30} /></span>
        <div class="banner-text">
          <h2>{t(tab === "issues" ? "issues.title" : "admin.requests")}</h2>
          <p>{t(tab === "issues" ? "issues.banner" : "admin.banner.requests")}</p>
        </div>
      </header>
      {#if tab === "issues"}<SeerrIssues />{:else}{#key tab}<SeerrRequests filter={tab as RequestFilter} />{/key}{/if}
    {/if}
  {:else if page === "books"}
    <!-- Kavita par Maku Server : qui lit quels livres, BD et mangas (propriétaire du serveur, Plex, Jellyfin ou Emby). -->
    {#if !nav.kavitaAdmin}
      <p class="muted">{t("settings.menu.locked")}</p>
    {:else}
      <header class="banner">
        <span class="banner-icon"><Icon name="book" size={30} /></span>
        <div class="banner-text">
          <h2>{t("admin.books")}</h2>
          <p>{t("admin.banner.books")}</p>
        </div>
      </header>
      <BookUsers />
    {/if}
  {:else if page === "dashboard" && nav.jellyfinAdmin}
    <!-- Jellyfin et Emby : tableau de bord du serveur, ses comptes et ses tâches planifiées. -->
    {#if tab === "users"}
      <!-- Sans bandeau : toute la hauteur est pour la liste et la fiche. -->
      <JellyfinUsers />
    {:else}
      <header class="banner">
        <span class="banner-icon"><Icon name={tab === "tasks" ? "clock" : "stats"} size={30} /></span>
        <div class="banner-text">
          <h2>{tabs.find((x) => x.id === tab)?.label ?? ""}</h2>
          <p>{t(tab === "tasks" ? "admin.banner.tasks" : "admin.banner.jellyfinDashboard")}</p>
        </div>
      </header>
      {#if tab === "tasks"}<JellyfinTasks />{:else}<ServerDashboard />{/if}
    {/if}
  {:else if !nav.admin}
    <p class="muted">{t("settings.menu.locked")}</p>
  {:else if page === "dashboard"}
    {#if tab === "users"}
      <ServerUsers />
    {:else}
      <header class="banner">
        <span class="banner-icon"><Icon name="stats" size={30} /></span>
        <div class="banner-text">
          <h2>{tabs.find((x) => x.id === tab)?.label ?? ""}</h2>
          <p>{t("admin.banner.dashboard")}</p>
        </div>
      </header>
      <ServerDashboard />
    {/if}
  {:else if prefsError}
    <ErrorCard message={prefsError} onretry={loadPrefs} />
  {:else if !prefs}
    <div class="skeleton" style:height="300px"></div>
  {:else}
    <!-- Bandeau de la rubrique, façon Netflix : grande icône, titre, une phrase ; les réglages avancés à droite. -->
    <header class="banner">
      <span class="banner-icon"><Icon name={ICONS[tab] ?? "settings"} size={30} /></span>
      <div class="banner-text">
        <h2>{GROUPS[tab] ?? ""}</h2>
        <p>{t(`admin.banner.${tab}`)}</p>
      </div>
      <label class="adv-toggle">
        <span>{t("settings.menu.advanced")}</span>
        <input type="checkbox" class="switch" bind:checked={advanced} />
      </label>
    </header>
    <ServerPrefs prefs={prefs.filter((p) => p.group === tab)} {advanced} onSaved={loadPrefs} />
  {/if}
</div>

<style>
  /* Comptes : la page tient dans la fenêtre, la liste et la fiche défilent chacune de leur côté. Une fenêtre trop basse
     défile en entier. */
  .page.fill {
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    height: 100%;
    min-height: 600px;
    padding-bottom: 20px;
  }

  .page.fill .banner {
    flex: none;
    margin-bottom: 18px;
    padding: 18px 24px;
  }

  :global(html.phone) .page.fill {
    display: block;
    height: auto;
    min-height: 0;
    padding-bottom: 28px;
  }

  /* La barre de sections des bibliothèques (Recommandé, Bibliothèque, Collections…). */
  .tabs {
    display: flex;
    flex-wrap: wrap;
    width: fit-content;
    max-width: 100%;
    margin-bottom: 18px;
    gap: 4px;
    padding: 4px;
    border-radius: 22px;
    background: #ffffff0d;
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

  /* Téléphone : une seule ligne qui défile au doigt, jusqu'aux bords de l'écran, au lieu d'onglets qui passent à la ligne. */
  :global(html.phone) .tabs {
    flex-wrap: nowrap;
    gap: 6px;
    /* Jusqu'aux deux bords de l'écran, par-dessus la marge de la page. */
    width: calc(100% + 32px);
    max-width: none;
    margin: 0 -16px 18px;
    padding: 4px 16px;
    overflow-x: auto;
    border-radius: 0;
    background: none;
    scrollbar-width: none;
  }

  :global(html.phone) .tabs::-webkit-scrollbar {
    display: none;
  }

  :global(html.phone) .tabs button {
    flex: none;
    padding: 8px 14px;
    border: 1px solid var(--border);
    white-space: nowrap;
  }

  :global(html.phone) .tabs button.active {
    border-color: var(--accent);
  }

  .banner {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 20px;
    margin-bottom: 24px;
    padding: 28px 30px;
    border: 1px solid var(--border);
    border-radius: 18px;
    background:
      radial-gradient(60% 160% at 0% 0%, color-mix(in srgb, var(--accent) 32%, transparent), transparent 70%),
      linear-gradient(120deg, color-mix(in srgb, var(--accent) 14%, transparent), transparent 60%),
      #ffffff05;
    /* Les dégradés couvrent aussi la bordure : sans cela, ils se répètent dedans et le bord opposé y laisse un liseré. */
    background-origin: border-box;
  }

  .banner-icon {
    display: grid;
    flex: none;
    place-items: center;
    width: 64px;
    height: 64px;
    border-radius: 50%;
    background: var(--accent);
    color: var(--accent-text);
    box-shadow: 0 10px 30px color-mix(in srgb, var(--accent) 35%, transparent);
  }

  .banner-text {
    flex: 1;
    min-width: 260px;
  }

  .banner h2 {
    margin: 0 0 4px;
    font-size: 26px;
    font-weight: 800;
  }

  .banner p {
    margin: 0;
    color: var(--text-dim);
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
