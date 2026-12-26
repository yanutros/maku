<script lang="ts">
  import { goTop, nav, type View } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import Icon, { type IconName } from "./Icon.svelte";
  import PhoneGlass from "./PhoneGlass.svelte";
  import { pageTabs } from "../lib/pageTabs.svelte";
  import { navBar } from "../lib/navBar.svelte";

  /** Barre d'onglets du téléphone, comme dans l'application Plex : les grandes rubriques en bas. */
  const TABS: { view: View; names: string[]; icon: IconName; label: string }[] = [
    { view: { name: "home" }, names: ["home"], icon: "home", label: t("phone.tabs.home") },
    { view: { name: "libraries" }, names: ["libraries", "section"], icon: "library", label: t("phone.tabs.libraries") },
    { view: { name: "discover" }, names: ["discover", "browse", "seerr"], icon: "compass", label: t("phone.tabs.discover") },
    { view: { name: "stats" }, names: ["stats"], icon: "stats", label: t("phone.tabs.stats") },
    { view: { name: "settings" }, names: ["settings"], icon: "settings", label: t("phone.tabs.settings") },
  ];

  const glass = $derived(navBar.style !== "classic");

  const active = (names: string[]) => names.includes(nav.view.name);

  function open(view: View) {
    // Un onglet est une page de premier niveau : il n'empile pas les pages visitées avant lui (Retour ramène à
    // l'accueil, puis quitte), et un onglet déjà ouvert n'est pas rouvert.
    if (nav.view.name !== view.name) goTop(view);
  }
</script>

<!-- Une page à onglets (la bibliothèque musicale) pose les siens ici : ils remplacent les rubriques, et l'accueil
     reste pour en sortir. -->
{#if pageTabs.tabs.length}
  <nav class="tabs page-tabs" class:glass>
    {#if glass}<PhoneGlass tinted={navBar.style === "tinted"} current={pageTabs.active} />{/if}
    <button onclick={() => open(TABS[0].view)}>
      <Icon name={TABS[0].icon} size={22} />
      <span>{TABS[0].label}</span>
    </button>
    <div class="page-set" role="tablist">
    {#each pageTabs.tabs as tab (tab.id)}
      <button
        role="tab"
        aria-selected={pageTabs.active === tab.id}
        class:active={pageTabs.active === tab.id}
        onclick={() => pageTabs.select(tab.id)}
      >
        <Icon name={tab.icon} size={22} />
        <span>{tab.label}</span>
      </button>
    {/each}
    </div>
  </nav>
{:else}
  <nav class="tabs" class:glass>
    {#if glass}<PhoneGlass tinted={navBar.style === "tinted"} current={nav.view.name} />{/if}
    {#each TABS as tab (tab.icon)}
      <button class:active={active(tab.names)} aria-current={active(tab.names) ? "page" : undefined} onclick={() => open(tab.view)}>
        <Icon name={tab.icon} size={22} />
        <span>{tab.label}</span>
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
    display: flex;
    box-sizing: border-box;
    max-width: 480px;
    height: 58px;
    margin: 0 auto;
    padding: 4px;
    border: 1px solid #ffffff1f;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-elev) 94%, transparent);
    backdrop-filter: blur(24px) saturate(1.5);
    box-shadow: 0 10px 28px #0009;
  }

  /* Les onglets de la page sont des cases de la barre, comme l'accueil. */
  .page-set {
    display: contents;
  }

  /* Chaque case à la mesure de son nom : « Bibliothèques » tient en entier sur un petit écran. */
  .tabs button {
    display: grid;
    flex: 1 1 auto;
    align-content: center;
    justify-items: center;
    gap: 2px;
    min-width: 0;
    padding: 0 5px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font-size: 11px;
    font-weight: 600;
  }

  span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* app.css empêche les onglets des autres barres de s'étirer. */
  .tabs .page-set button {
    flex: 1 1 auto;
  }

  .tabs button.active {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
    color: var(--accent);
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
