<script lang="ts">
  import { pendingLabel } from "../lib/seerrAdmin.svelte";
  import { showDownloads } from "../lib/offline.svelte";
  import type { Section } from "../lib/api";
  import { go, nav } from "../lib/nav.svelte";
  import { libraryColumns } from "../lib/libraryColumns.svelte";
  import { reorder } from "../lib/reorder";
  import { moveShown, ordered, sidebar } from "../lib/sidebar.svelte";
  import { t } from "../lib/i18n";
  import Icon, { type IconName } from "../components/Icon.svelte";

  /**
   * Onglet « Bibliothèques » du téléphone : les bibliothèques du serveur, dans l'ordre du menu, en pilules sur deux
   * colonnes ou une seule. Maintenues puis glissées, elles changent de place (l'ordre est celui des Réglages).
   */
  let { sections }: { sections: Section[] } = $props();

  const list = $derived(ordered(sections).filter((s) => !sidebar.hidden.includes(s.key)));

  /** Téléchargements et calendrier : des outils, pas des bibliothèques. Des titres les distinguent alors des médias. */
  const tools = $derived(showDownloads() || nav.calendar);

  function icon(kind: string): IconName {
    return kind === "movie" ? "film" : kind === "artist" ? "music" : kind === "book" ? "book" : "tv";
  }
</script>

<!-- Le nom de la page est dans l'en-tête du téléphone. -->
<div class="page" class:single={libraryColumns.count === 1}>
  {#if !list.length}
    <p class="muted">{t("phone.noLibraries")}</p>
  {/if}
  {#if tools}
  <h2 class="group">{t("phone.tools")}</h2>
  <div class="list">
    <!-- Téléphone Android : les téléchargements, lisibles hors ligne. -->
    {#if showDownloads()}
      <button class="library" onclick={() => go({ name: "downloads" })}>
        <span class="icon"><Icon name="download" size={19} /></span>
        <span class="name">{t("offline.title")}</span>
      </button>
    {/if}
    <!-- Calendrier des sorties, quand le Maku Server du serveur le propose. -->
    {#if nav.calendar}
      <button class="library" onclick={() => go({ name: "calendar" })}>
        <span class="icon"><Icon name="calendar" size={19} /></span>
        <span class="name">{t("sidebar.calendar")}</span>
      </button>
    {/if}
  </div>
  {#if list.length}<h2 class="group">{t("phone.media")}</h2>{/if}
  {/if}
  <div class="list movable" use:reorder={{ hold: 400, onmove: (from, to) => moveShown(sections, list.map((s) => s.key), from, to) }}>
    {#each list as s, i (s.key)}
      <button class="library" data-index={i} onclick={() => go({ name: "section", key: s.key, title: s.title, kind: s.kind })}>
        <span class="icon"><Icon name={icon(s.kind)} size={19} /></span>
        <span class="name">{s.title}</span>
      </button>
    {/each}
  </div>
  <!-- Admin : l'administrateur du serveur et celui de Seerr, comme dans le menu de l'ordinateur et de la tablette. -->
  {#if nav.admin || nav.jellyfinAdmin || nav.seerrManager || nav.kavitaAdmin}
    <h2 class="group">{t("sidebar.admin")}</h2>
    <div class="list">
      {#if nav.admin || nav.jellyfinAdmin}
      <button class="library" onclick={() => go({ name: "admin", page: "dashboard" })}>
        <span class="icon"><Icon name="server" size={19} /></span>
        <span class="name">{t("admin.dashboard")}</span>
      </button>
      {/if}
      {#if nav.admin}
      <button class="library" onclick={() => go({ name: "admin", page: "settings" })}>
        <span class="icon"><Icon name="sliders" size={19} /></span>
        <span class="name">{t("admin.serverSettings")}</span>
      </button>
      {/if}
      {#if nav.seerrManager}
        <button class="library" onclick={() => go({ name: "admin", page: "requests" })}>
          <span class="icon">
            <Icon name="inbox" size={19} />
            {#if nav.pendingRequests + nav.openIssues}<span class="count" aria-label={pendingLabel()}>{nav.pendingRequests + nav.openIssues}</span>{/if}
          </span>
          <span class="name">{t("admin.requests")}</span>
        </button>
      {/if}
      {#if nav.kavitaAdmin && !nav.admin && !nav.jellyfinAdmin}
        <button class="library" onclick={() => go({ name: "admin", page: "books" })}>
          <span class="icon"><Icon name="book" size={19} /></span>
          <span class="name">{t("admin.books")}</span>
        </button>
      {/if}
    </div>
  {/if}
</div>

<style>
  .group {
    margin: 24px 2px 10px;
    color: var(--text-faint);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  /* En tête de page : l'en-tête du téléphone laisse déjà sa marge. */
  .group:first-child {
    margin-top: 0;
  }

  .list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }

  .single .list {
    grid-template-columns: minmax(0, 1fr);
  }

  .library {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 52px;
    padding: 5px 8px 5px 7px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: var(--text-dim);
    text-align: left;
  }

  /* Soulevée par un appui long (lib/reorder.ts) : un peu plus grande, cernée de la couleur du thème. */
  .movable .library {
    transition: scale 0.16s var(--ease);
  }

  .movable .library:global(.reorder-lifted) {
    border-color: var(--accent);
    scale: 1.05;
  }

  .icon {
    position: relative;
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    background: color-mix(in srgb, var(--accent) 16%, transparent);
    color: var(--accent);
  }

  /* Demandes Seerr en attente : sur le coin de l'icône, pour laisser la place au nom. */
  .count {
    position: absolute;
    top: -5px;
    right: -5px;
    box-sizing: border-box;
    min-width: 20px;
    height: 20px;
    padding: 0 5px;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 800;
    line-height: 20px;
    text-align: center;
  }

  /* Un nom long passe sur deux lignes (trois si la police est large), au lieu d'être coupé dans la demi-largeur. */
  .name {
    display: -webkit-box;
    flex: 1;
    min-width: 0;
    /* Place des jambages (« g », « p ») sous la dernière ligne, sans agrandir la pilule. */
    margin-bottom: -3px;
    padding-bottom: 3px;
    overflow: hidden;
    color: var(--text);
    font-size: 13.5px;
    font-weight: 600;
    line-height: 1.15;
    overflow-wrap: break-word;
    hyphens: auto;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 3;
    line-clamp: 3;
  }
</style>
