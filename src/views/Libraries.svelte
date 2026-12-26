<script lang="ts">
  import type { Section } from "../lib/api";
  import { go } from "../lib/nav.svelte";
  import { libraryColumns } from "../lib/libraryColumns.svelte";
  import { phoneBar, phoneTabs, type PhoneTab } from "../lib/phoneBar.svelte";
  import { reorder } from "../lib/reorder";
  import { moveShown } from "../lib/sidebar.svelte";
  import { t } from "../lib/i18n";
  import Icon from "../components/Icon.svelte";

  /**
   * Onglet « Bibliothèques » du téléphone : tout ce qui n'est pas dans la barre de navigation (lib/phoneBar.svelte.ts),
   * en pilules sur deux colonnes ou une seule : les outils, les bibliothèques du serveur dans l'ordre du menu, puis
   * l'administration. Maintenues puis glissées, les bibliothèques changent de place (l'ordre est celui des Réglages).
   */
  let { sections }: { sections: Section[] } = $props();

  const bar = $derived(phoneBar(sections).map((x) => x.id));
  const rest = $derived(phoneTabs(sections).filter((x) => !bar.includes(x.id)));
  const list = $derived(rest.filter((x) => x.group === "library"));
  /** Découvrir, téléchargements, calendrier… : pas des bibliothèques. Des titres les distinguent alors des médias. */
  const tools = $derived(rest.filter((x) => x.group === "tool"));
  const admin = $derived(rest.filter((x) => x.group === "admin"));
  const keyOf = (x: PhoneTab) => x.id.slice("lib:".length);
</script>

{#snippet pill(tab: PhoneTab, index?: number)}
  <button class="library" data-index={index} onclick={() => go(tab.view)}>
    <span class="icon">
      <Icon name={tab.icon} size={19} />
      {#if tab.count}<span class="count" aria-label={tab.countLabel}>{tab.count}</span>{/if}
    </span>
    <span class="name">{tab.name}</span>
  </button>
{/snippet}

<!-- Le nom de la page est dans l'en-tête du téléphone. -->
<div class="page" class:single={libraryColumns.count === 1}>
  {#if !phoneTabs(sections).some((x) => x.group === "library")}
    <p class="muted">{t("phone.noLibraries")}</p>
  {/if}
  {#if tools.length}
    <h2 class="group">{t("phone.tools")}</h2>
    <div class="list">
      {#each tools as tab (tab.id)}{@render pill(tab)}{/each}
    </div>
    {#if list.length}<h2 class="group">{t("phone.media")}</h2>{/if}
  {/if}
  <div class="list movable" use:reorder={{ hold: 400, onmove: (from, to) => moveShown(sections, list.map(keyOf), from, to) }}>
    {#each list as tab, i (tab.id)}{@render pill(tab, i)}{/each}
  </div>
  <!-- Admin : l'administrateur du serveur et celui de Seerr, comme dans le menu de l'ordinateur et de la tablette. -->
  {#if admin.length}
    <h2 class="group">{t("sidebar.admin")}</h2>
    <div class="list">
      {#each admin as tab (tab.id)}{@render pill(tab)}{/each}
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
