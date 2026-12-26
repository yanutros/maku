<script lang="ts">
  import "./phoneBar.css";
  import type { Section } from "../lib/api";
  import { goTop, nav } from "../lib/nav.svelte";
  import Icon from "./Icon.svelte";
  import PhoneGlass from "./PhoneGlass.svelte";
  import { pageTabs } from "../lib/pageTabs.svelte";
  import { navBar } from "../lib/navBar.svelte";
  import { activeTab, phoneBar, widestName, type PhoneTab } from "../lib/phoneBar.svelte";

  /** Barre d'onglets du téléphone, comme dans l'application Plex : les grandes rubriques en bas, au choix (Réglages →
   *  Interface). */
  let { sections }: { sections: Section[] } = $props();

  const widest = widestName();
  const tabs = $derived(phoneBar(sections));
  const home = $derived(tabs.find((x) => x.id === "home")!);
  const active = $derived(activeTab(nav.view, tabs));
  const glass = $derived(navBar.style !== "classic");

  function open(tab: PhoneTab) {
    // Un onglet est une page de premier niveau : il n'empile pas les pages visitées avant lui (Retour ramène à
    // l'accueil, puis quitte), et un onglet déjà ouvert n'est pas rouvert.
    if (active !== tab.id || nav.view.name !== tab.view.name) soon(() => goTop(tab.view));
  }

  let pane = $state<PhoneGlass>();
  /** En verre, la bulle fait d'abord son trajet ; la page s'ouvre quand elle se pose. */
  const soon = (act: () => void) => (pane ? pane.whenLanded(act) : act());
</script>

<!-- Une page à onglets (la bibliothèque musicale) pose les siens ici : ils remplacent les rubriques, et l'accueil
     reste pour en sortir. -->
{#if pageTabs.tabs.length}
  <nav class="phone-bar tabs page-tabs" class:glass style:--n={pageTabs.tabs.length + 1} style:--widest={widestName([home.label, ...pageTabs.tabs.map((x) => x.label)])}>
    {#if glass}<PhoneGlass bind:this={pane} tinted={navBar.style === "tinted"} current={pageTabs.active} />{/if}
    <button onclick={() => open(home)}>
      <Icon name={home.icon} size={22} />
      <span>{home.label}</span>
    </button>
    <div class="page-set" role="tablist">
    {#each pageTabs.tabs as tab (tab.id)}
      <button
        role="tab"
        aria-selected={pageTabs.active === tab.id}
        class:active={pageTabs.active === tab.id}
        onclick={() => soon(() => pageTabs.select(tab.id))}
      >
        <Icon name={tab.icon} size={22} />
        <span>{tab.label}</span>
      </button>
    {/each}
    </div>
  </nav>
{:else}
  <nav class="phone-bar tabs" class:glass style:--n={tabs.length} style:--widest={widest}>
    {#if glass}<PhoneGlass bind:this={pane} tinted={navBar.style === "tinted"} current={`${active} ${tabs.map((x) => x.id)}`} />{/if}
    {#each tabs as tab (tab.id)}
      <!-- Le nom court d'une rubrique est lu en entier (« Biblio » : « Bibliothèques »). -->
      <button aria-label={tab.name !== tab.label && tab.name.startsWith(tab.label) ? tab.name : undefined} class:active={active === tab.id} aria-current={active === tab.id ? "page" : undefined} onclick={() => open(tab)}>
        <Icon name={tab.icon} size={22} />
        <span>{tab.label}</span>
        {#if tab.count}<span class="count" aria-label={tab.countLabel}>{tab.count}</span>{/if}
      </button>
    {/each}
  </nav>
{/if}

<style>
  /* Une pilule qui flotte sur le bas de la page, laquelle défile derrière elle et garde sa fin au-dessus
     (--phone-tabs, app.css). Au-dessus aussi des fonds fixés des pages (Statistiques, fiches). */
  .tabs {
    position: absolute;
    right: 12px;
    bottom: calc(var(--safe-bottom) + 10px);
    left: 12px;
    z-index: 30;
    max-width: 480px;
    margin: 0 auto;
    backdrop-filter: blur(24px) saturate(1.5);
    box-shadow: 0 10px 28px #0009;
  }

  /* Les onglets de la page sont des cases de la barre, comme l'accueil. */
  .page-set {
    display: contents;
  }

  /* app.css empêche les onglets des autres barres de s'étirer. */
  .tabs .page-set button {
    flex: 1 1 0;
  }

  /* Verre (Réglages → Interface) : PhoneGlass dessine la vitre et la pastille de l'onglet ouvert. La barre elle-même
     n'a pas de filtre, sans quoi la bulle ne verrait plus la page à travers elle. */
  .tabs.glass {
    border-color: transparent;
    background: none;
    backdrop-filter: none;
    box-shadow: none;
    touch-action: none;
    user-select: none;
  }

  .tabs.glass button {
    position: relative;
    z-index: 1;
    color: #fff;
    text-shadow: 0 0 4px #000a;
  }

  .tabs.glass button :global(svg) {
    filter: drop-shadow(0 0 2px #0009);
  }

  .tabs.glass button.active,
  .tabs.glass button:global(.near) {
    background: none;
    color: var(--accent-light);
  }

  /* Sous le doigt, seul l'onglet survolé est coloré. */
  .tabs.glass:has(:global(.near)) button.active:not(:global(.near)) {
    color: #fff;
  }
</style>
