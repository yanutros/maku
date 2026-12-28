<script lang="ts">
  import { nav, onBack } from "../lib/nav.svelte";
  import { leaveFold } from "./settings/Fold.svelte";
  import "./settings/settings.css";
  import { onMount, tick } from "svelte";
  import Banner from "../components/Banner.svelte";
  import BannerTabs from "../components/BannerTabs.svelte";
  import Icon, { type IconName } from "../components/Icon.svelte";
  import AccountPage from "./settings/AccountPage.svelte";
  import PlayerPage from "./settings/PlayerPage.svelte";
  import InterfacePage from "./settings/InterfacePage.svelte";
  import WelcomeCard from "./settings/WelcomeCard.svelte";
  import { setup } from "../lib/setup.svelte";
  import ServicesPage from "./settings/ServicesPage.svelte";
  import { api, type RelayFound, type Session } from "../lib/api";
  import { device } from "../lib/device";
  import { player, stop } from "../lib/player.svelte";
  import { t } from "../lib/i18n";

  let { session, onChange, initialPage }: { session: Session; onChange: () => unknown; initialPage?: string } = $props();

  // Rubriques de Maku. Les réglages du serveur Plex sont dans la catégorie Admin du menu (ordinateur).
  // Les anciennes adresses de leurs rubriques ouvrent le compte.
  const SERVER_PAGES = ["server", "dashboard", "general", "library", "network", "transcoder", "dlna", "extras", "butler"];
  // svelte-ignore state_referenced_locally
  // La rubrique ouverte est notée dans la vue : au retour d'une autre page (Statistiques, depuis Services), on la
  // retrouve.
  const memo = nav.view.name === "settings" ? nav.view : null;
  // svelte-ignore state_referenced_locally
  const asked = memo?.current ?? initialPage;
  let page = $state(asked && !SERVER_PAGES.includes(asked) ? asked : "account");

  /** Compte et Lecteur : une seule liste, sans les deux colonnes des autres rubriques. */
  const solo = $derived(page === "account" || page === "player");

  // Ordinateur : les rubriques au pied du bandeau de la page (du profil, pour le Compte), sans barre du haut.
  // Téléviseur : en onglets au-dessus de la page, le contenu sur toute la largeur. Téléphone : une
  // bande de rubriques qui défile au doigt.
  const desk = !device.tv && !device.phone;
  const SECTIONS: { id: string; label: string; icon: IconName }[] = [
    { id: "account", label: t("settings.menu.account"), icon: "user" },
    { id: "player", label: t("settings.menu.player"), icon: "play" },
    { id: "interface", label: t("settings.menu.interface"), icon: "menu" },
    { id: "services", label: t("settings.menu.services"), icon: "compass" },
  ];

  function choosePage(id: string) {
    clearTimeout(previewTimer);
    // Téléviseur : la rubrique s'ouvre sur sa liste, pas sur le groupe qu'on y avait ouvert.
    leaveFold(false);
    if (id === page) return;
    page = id;
    if (memo) memo.current = id;
    document.querySelector(".content")?.scrollTo({ top: 0 });
  }

  /** Le bandeau du Compte est un autre que celui des autres rubriques : au clavier, la sélection y suit l'onglet. */
  async function chooseTab(id: string) {
    const keyboard = !!document.activeElement?.closest(".banner-tabs");
    choosePage(id);
    await tick();
    if (keyboard) document.querySelector<HTMLElement>('.banner-tabs [aria-selected="true"]')?.focus({ preventScroll: true });
  }

  // Téléviseur : la rubrique s'ouvre au passage des flèches sur ses onglets (comme ceux des bibliothèques).
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  function previewPage(id: string) {
    clearTimeout(previewTimer);
    if (id !== page) previewTimer = setTimeout(() => choosePage(id), 250);
  }

  /** Téléviseur : arrête Maku pour de bon, et rend sa mémoire (MainActivity.kt, `quit`). */
  function quit() {
    if (player.active) stop();
    // Le temps que le dernier réglage changé soit enregistré (lib/prefs.ts l'écrit 400 ms après).
    setTimeout(() => (window as { PlexrDevice?: { quit?(): void } }).PlexrDevice?.quit?.(), 600);
  }

  // Téléviseur : Retour ferme d'abord le groupe ouvert ; en quittant les Réglages, il ne reste pas ouvert.
  onMount(() => {
    if (!device.tv) return;
    const off = onBack(() => leaveFold());
    return () => {
      off();
      leaveFold(false);
    };
  });

  // Relais Maku Server sur la machine du serveur, cherché dès l'ouverture des réglages (quelle que soit la
  // rubrique) : s'il a pu configurer Seerr ou Tracearr tout seul, la session est rechargée.
  let relay = $state<RelayFound | null>(null);
  onMount(() => {
    api.relayDiscover().then((r) => {
      if (!r) return;
      relay = r;
      if (r.applied) onChange();
    }, () => {});
  });
</script>

{#snippet link(id: string, label: string, icon: IconName)}
  <button class:active={page === id} aria-current={page === id ? "page" : undefined} onclick={() => choosePage(id)}>
    <Icon name={icon} size={17} />
    <span>{label}</span>
  </button>
{/snippet}

{#snippet tabs()}<BannerTabs tabs={SECTIONS} current={page} onselect={chooseTab} />{/snippet}

<div class="page settings" class:desk>
  <!-- Téléviseur : gauche et droite passent d'une rubrique à l'autre, qui s'affiche au passage ; bas entre dans la page,
       haut revient à l'onglet de la rubrique ouverte. Sans le nom de la page, déjà dans le menu. -->
  {#if device.tv}
    <div class="desk-head">
      <div class="tabs settings-tabs" role="tablist" data-nav-zone="settings-rail" data-tabs-auto>
        {#each SECTIONS as sec (sec.id)}
          <button
            role="tab"
            aria-selected={page === sec.id}
            class:active={page === sec.id}
            data-nav-current={page === sec.id ? "" : undefined}
            data-nav-default={page === sec.id ? "" : undefined}
            onclick={() => choosePage(sec.id)}
            onfocus={() => previewPage(sec.id)}
          >
            <Icon name={sec.icon} size={20} />
            {sec.label}
          </button>
        {/each}
      </div>
      <button class="quit" data-after-tabs onclick={quit} aria-label={t("settings.quit")} title={t("settings.quit")}>
        <Icon name="power" size={20} />
      </button>
    </div>
  {:else if device.phone}
    <!-- Téléphone : la bande des rubriques. -->
    <nav class="menu">
      {#each SECTIONS as sec (sec.id)}{@render link(sec.id, sec.label, sec.icon)}{/each}
    </nav>
  {/if}

  <!-- `data-nav-lines` : haut / bas passent par chaque ligne, dans l'ordre (télécommande). -->
  <!-- `#key` : le panneau est refait quand il passe de deux colonnes à une. WebKit (Linux, Mac) gardait sinon le bandeau
       là où les colonnes l'avaient mis, sous les cartes. -->
  {#key solo}
  <div class="panel" class:solo data-nav-zone="settings-panel" data-nav-lines>
    {#if desk && page !== "account"}
      <Banner icon={SECTIONS.find((s) => s.id === page)?.icon ?? "settings"} title={t(`settings.menu.${page}`)} text={t(`settings.banner.${page}`)} {tabs} />
    {/if}
    {#if page === "account"}
      <AccountPage {session} {onChange} tabs={desk ? tabs : undefined} />
    {:else if page === "player"}
      <PlayerPage {session} {onChange} />
    {:else if page === "interface"}
      {#if setup.welcome === "ready"}<WelcomeCard {session} />{/if}
      <InterfacePage {session} />
    {:else if page === "services"}
      <ServicesPage {session} {onChange} {relay} />
    {/if}
  </div>
  {/key}
</div>
