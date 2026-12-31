<script lang="ts">
  import { tick } from "svelte";
  import { pendingLabel } from "../lib/seerrAdmin.svelte";
  import { api, type Account, type Section } from "../lib/api";
  import { goTop, nav, type View } from "../lib/nav.svelte";
  import { moveFocus, openField } from "../lib/spatial";
  import { ordered, saveSidebar, sidebar } from "../lib/sidebar.svelte";
  import Icon, { type IconName } from "./Icon.svelte";
  import LiveIcon from "./LiveIcon.svelte";
  import Logo from "./Logo.svelte";
  import Wordmark from "./Wordmark.svelte";
  import { device } from "../lib/device";
  import { current, player } from "../lib/player.svelte";
  import { glider } from "../lib/glide";
  import { t } from "../lib/i18n";
  import { reducedMotion } from "../lib/motion";
  import { showDownloads } from "../lib/offline.svelte";

  let { sections, serverName }: { sections: Section[]; serverName: string | null } = $props();

  const list = $derived(ordered(sections));
  const shown = $derived(list.filter((s) => !sidebar.hidden.includes(s.key)));
  const hidden = $derived(list.filter((s) => sidebar.hidden.includes(s.key)));

  let dragged = $state<string | null>(null);

  // Ordinateur et téléviseur : panneau flottant, carte du profil en bas (photo, nom, serveur) qui ouvre les Réglages.
  const desk = !device.phone;
  /** Téléviseur, barre simplifiée (Réglages → Interface) : une pilule d'icônes qui ne se déplie jamais. */
  const pill = $derived(device.tv && sidebar.simple);
  let account = $state<Account | null>(null);
  let serverKind = $state<"plex" | "jellyfin">("plex");
  let serverBrand = $state("Plex");
  $effect(() => {
    if (!desk || !serverName) return;
    api.account().then((a) => (account = a), () => (account = null));
    api.session().then((s) => ((serverKind = s.serverKind), (serverBrand = s.serverBrand)), () => {});
  });

  function icon(kind: string): IconName {
    return kind === "movie" ? "film" : kind === "artist" ? "music" : kind === "book" ? "book" : "tv";
  }

  // L'historique des lectures s'ouvre depuis le tableau de bord : il en fait partie.
  const onDashboard = $derived(nav.view.name === "history" || (nav.view.name === "admin" && nav.view.page === "dashboard"));

  function isActive(name: string, key?: string) {
    const v = nav.view;
    // Une recherche faite depuis une bibliothèque ou Découvrir : c'est cette page qui reste allumée dans le menu.
    if (v.name === "search" && v.section) return v.section.kind === "seerr" ? name === "discover" : name === "section" && v.section.key === key;
    return v.name === name && (key === undefined || (v.name === "section" && v.key === key));
  }

  // Ordinateur : le bouton ⋮ d'une bibliothèque, au survol (ou au clavier) ; clic droit, menu replié compris.
  const pc = !device.phone && !device.tv && !device.mobile;
  // Ses petites animations : icônes, pastille de la page ouverte, soleil, musique en cours, demandes en attente. La
  // tablette n'a pas de survol, et le téléviseur garde sa puissance pour les pages.
  let glide: ReturnType<typeof glider> | undefined;
  $effect.pre(() => {
    void nav.view;
    glide?.leave();
  });
  $effect(() => {
    void nav.view;
    glide?.arrive();
  });

  /** L'icône de l'entrée où la souris arrive fait son geste, une fois et jusqu'au bout. */
  function wake(e: PointerEvent) {
    const entry = (e.target as Element).closest(".item:not(.edit)");
    if (!entry || e.pointerType === "touch" || entry.contains(e.relatedTarget as Node | null) || reducedMotion()) return;
    const icon = entry.querySelector("svg.live");
    icon?.addEventListener("animationend", () => icon.classList.remove("go"), { once: true });
    icon?.classList.add("go");
  }

  /** Menu, sur ordinateur : la pastille qui glisse, et les icônes. */
  function lively(node: HTMLElement) {
    if (!pc) return;
    glide = glider(node);
    node.addEventListener("pointerover", wake);
    return () => {
      node.removeEventListener("pointerover", wake);
      glide?.stop();
      glide = undefined;
    };
  }

  let rising = $state(false);

  /** La musique joue ou attend : trois barres à côté de sa bibliothèque (la première, s'il y en a plusieurs). */
  const playingIn = $derived(pc && player.active && !player.video ? shown.find((s) => s.kind === "artist")?.key : undefined);

  const waiting = $derived(nav.pendingRequests + nav.openIssues);
  /** La pastille des demandes rebondit quand leur nombre augmente. */
  function bounce(node: HTMLElement) {
    let before = 0;
    $effect(() => {
      const more = waiting > before;
      before = waiting;
      if (pc && more && !reducedMotion())
        node.animate([{ transform: "scale(0.4)" }, { transform: "scale(1.3)", offset: 0.6 }, { transform: "none" }], { duration: 450, easing: "ease-out" });
    });
  }

  function openMenu(e: MouseEvent, section: Section) {
    e.preventDefault();
    const { left, bottom } = (e.currentTarget as HTMLElement).getBoundingClientRect();
    nav.libraryMenu = { section, ...(e.type === "click" ? { x: left, y: bottom + 4 } : { x: e.clientX, y: e.clientY }) };
  }

  /** Page du menu. Téléviseur, sur l'entrée de la page déjà affichée (ouverte au passage, le plus souvent) : OK y entre. */
  function open(view: View) {
    const v = nav.view;
    if (device.tv && v.name === view.name && (v.name !== "section" || (view.name === "section" && v.key === view.key))) moveFocus("ArrowRight");
    else {
      // L'écran de lecture de la musique couvre la page : il se replie, même sur l'entrée de la page déjà ouverte.
      if (!device.tv) player.expanded = false;
      goTop(view);
    }
  }

  /** Téléviseur : la recherche s'ouvre prête à la saisie, clavier compris, sans second appui sur OK. */
  async function search() {
    open({ name: "search", query: "" });
    if (!device.tv) return;
    await tick();
    const field = document.querySelector<HTMLInputElement>('main > header input[type="search"]');
    if (field) openField(field);
  }

  /**
   * Téléviseur : la page s'ouvre dès qu'on s'arrête sur son entrée (`data-auto`), sans appuyer sur OK, comme les onglets
   * d'une bibliothèque ; la sélection reste dans le menu. Le délai évite de charger chaque page traversée. En arrivant
   * de la page, rien ne s'ouvre : on ne quitte pas une fiche en effleurant le menu.
   */
  let autoTimer: ReturnType<typeof setTimeout> | undefined;
  function preview(e: FocusEvent & { currentTarget: HTMLElement }) {
    const entry = (e.target as HTMLElement).closest<HTMLElement>("[data-auto]");
    if (!entry || !e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    autoTimer = setTimeout(() => {
      if (document.activeElement === entry && entry.getAttribute("aria-current") !== "page") entry.click();
    }, 450);
  }

  /** Zone du menu qui défile, sous le bandeau du bouton et du logo. */
  let scroller = $state<HTMLElement>();
  /** Le menu a défilé : le bandeau floute alors ce qui passe dessous. */
  let scrolled = $state(false);

  function toggleCollapsed() {
    sidebar.collapsed = !sidebar.collapsed;
    if (sidebar.collapsed) sidebar.editing = false;
    saveSidebar();
  }

  function toggleHidden(key: string) {
    sidebar.hidden = sidebar.hidden.includes(key) ? sidebar.hidden.filter((k) => k !== key) : [...sidebar.hidden, key];
    saveSidebar();
  }

  // Glisser-déposer : la bibliothèque déplacée prend la place de celle survolée.
  function onDragOver(e: DragEvent, target: string) {
    e.preventDefault();
    if (!dragged || dragged === target) return;
    const keys = list.map((s) => s.key);
    const to = keys.indexOf(target);
    keys.splice(keys.indexOf(dragged), 1);
    keys.splice(to, 0, dragged);
    sidebar.order = keys;
  }

  function onDragEnd() {
    dragged = null;
    saveSidebar();
  }

  function move(key: string, delta: number) {
    const keys = list.map((s) => s.key);
    const i = keys.indexOf(key);
    const j = Math.max(0, Math.min(keys.length - 1, i + delta));
    keys.splice(i, 1);
    keys.splice(j, 0, key);
    sidebar.order = keys;
    saveSidebar();
  }
</script>

{#snippet glyph(name: IconName)}
  {#if pc}<LiveIcon {name} />{:else}<Icon {name} />{/if}
{/snippet}

{#snippet library(s: Section, sub: boolean)}
  <div class="library" class:open={nav.libraryMenu?.section.key === s.key} role="presentation" oncontextmenu={pc ? (e) => openMenu(e, s) : undefined}>
    <button
      class="item"
      class:sub
      class:active={isActive("section", s.key)}
      aria-current={isActive("section", s.key) ? "page" : undefined}
      data-auto onclick={() => open({ name: "section", key: s.key, title: s.title, kind: s.kind })}
      title={s.title}
    >
      {@render glyph(icon(s.kind))}
      <span class="label">{s.title}</span>
      {#if s.key === playingIn}<span class="beat" class:still={player.paused} aria-hidden="true"><i></i><i></i><i></i></span>{/if}
    </button>
    {#if pc && !sidebar.collapsed}
      <button class="dots" onclick={(e) => openMenu(e, s)} aria-haspopup="menu" aria-label={t("libraryMenu.open", { title: s.title })} title={t("libraryMenu.actions")}><Icon name="more" size={16} /></button>
    {/if}
  </div>
{/snippet}

<!-- Sur téléviseur, le menu reste replié et ne se déplie que lorsqu'on y entre (sauf en barre simplifiée). -->
<aside
  class:collapsed={sidebar.collapsed || pill}
  class:desk
  class:pill
  class:scrolled
  data-nav-zone
  onfocusin={(e) => {
    if (!device.tv) return;
    if (!pill) sidebar.collapsed = false;
    preview(e);
  }}
  onfocusout={(e) => {
    if (!device.tv) return;
    clearTimeout(autoTimer);
    if (!e.currentTarget.contains(e.relatedTarget as Node)) sidebar.collapsed = true;
  }}
>
  <!-- Bandeau fixe : il recouvre le haut de la zone qui défile, dont la molette lui parvient aussi. -->
  <div class="brand" onwheel={(e) => scroller?.scrollBy({ top: e.deltaY })}>
    <!-- Téléviseur : le menu se déplie dès qu'on y entre ; le bouton n'y serait qu'un arrêt de plus. -->
    {#if !device.tv}<button class="toggle" onclick={toggleCollapsed} aria-label={sidebar.collapsed ? t("sidebar.expand") : t("sidebar.collapse")} title={sidebar.collapsed ? t("sidebar.expand") : t("sidebar.collapse")}>
      <Icon name="menu" />
    </button>{/if}
    {#if !sidebar.collapsed}
      <span class="sun" role="presentation" onpointerenter={pc ? () => (rising = !reducedMotion()) : undefined}><Logo size={device.tv ? 30 : 34} bare {rising} onrisen={() => (rising = false)} /></span>
      <Wordmark size={32} />
    {:else if device.tv}
      <Logo size={30} bare />
    {/if}
  </div>

  <div class="scroll" bind:this={scroller} onscroll={(e) => (scrolled = e.currentTarget.scrollTop > 2)}>
  <nav {@attach lively}>
    <!-- Téléviseur : la musique en cours, en tête du menu (le lecteur plein écran s'ouvre). -->
    {#if device.tv && player.active && !player.video && current()}
      <button class="item playing" onclick={() => (player.expanded = true)} title={t("common.c1.nowPlaying")}>
        <Icon name="music" /> <span class="label">{t("common.c1.nowPlaying")}</span>
      </button>
    {/if}
    {#if !device.phone}
      <button class="item" class:active={isActive("search")}
            aria-current={isActive("search") ? "page" : undefined} onclick={search} title={t("sidebar.search")}>
        {@render glyph("search")} <span class="label">{t("sidebar.search")}</span>
      </button>
    {/if}
    <button class="item" class:active={isActive("home")}
            aria-current={isActive("home") ? "page" : undefined} data-nav-home data-auto onclick={() => open({ name: "home" })} title={t("sidebar.home")}>
      {@render glyph("home")} <span class="label">{t("sidebar.home")}</span>
    </button>
    <!-- Tablette Android : les téléchargements, lisibles hors ligne. -->
    {#if showDownloads()}
      <button class="item" class:active={isActive("downloads")}
              aria-current={isActive("downloads") ? "page" : undefined} onclick={() => open({ name: "downloads" })} title={t("offline.title")}>
        {@render glyph("download")} <span class="label">{t("offline.title")}</span>
      </button>
    {/if}

    {#if sections.length}
      <div class="group" class:libraries={!sidebar.collapsed && !device.tv}>
        <span>{t("sidebar.libraries")}</span>
        <!-- Ordinateur : « Réorganiser » est dans le menu ⋮ ; seule la coche « Terminer » s'affiche, pendant le rangement.
             Tablette, téléphone et télé : l'ordre se règle dans Réglages › Interface. -->
        {#if pc && !sidebar.collapsed && sidebar.editing}
          <button class="customize on" onclick={() => (sidebar.editing = false)} title={t("sidebar.done")} aria-label={t("sidebar.done")}>
            <Icon name="check" size={13} />
          </button>
        {/if}
      </div>

      {#if sidebar.editing}
        <p class="hint">{t("sidebar.reorderHint")}</p>
        {#each list as s (s.key)}
          <div
            class="item edit"
            class:dragging={dragged === s.key}
            class:off={sidebar.hidden.includes(s.key)}
            draggable="true"
            ondragstart={(e) => {
              dragged = s.key;
              e.dataTransfer?.setData("text/plain", s.key);
            }}
            ondragover={(e) => onDragOver(e, s.key)}
            ondragend={onDragEnd}
            role="listitem"
          >
            <span class="grip"><Icon name="grip" size={16} /></span>
            <Icon name={icon(s.kind)} />
            <span class="label">{s.title}</span>
            <button class="mini" onclick={() => move(s.key, -1)} aria-label={t("sidebar.moveUp", { title: s.title })}><Icon name="chevronDown" size={14} /></button>
            <button class="mini" onclick={() => toggleHidden(s.key)} aria-label={t("sidebar.toggleHidden", { title: s.title })}>
              <Icon name={sidebar.hidden.includes(s.key) ? "eyeOff" : "eye"} size={15} />
            </button>
          </div>
        {/each}
      {:else}
        {#each shown as s (s.key)}{@render library(s, false)}{/each}

        {#if hidden.length}
          <button class="item more" onclick={() => (sidebar.showHidden = !sidebar.showHidden)} title={t("sidebar.more")}>
            {@render glyph(sidebar.showHidden ? "chevronDown" : "chevronRight")}
            <span class="label">{t("sidebar.moreCount", { n: hidden.length })}</span>
          </button>
          {#if sidebar.showHidden}
            {#each hidden as s (s.key)}{@render library(s, true)}{/each}
          {/if}
        {/if}
      {/if}
    {/if}

    <div class="group"><span>{t("sidebar.requests")}</span></div>
    <button class="item" class:active={isActive("discover") || isActive("browse") || isActive("seerr")}
            aria-current={(isActive("discover") || isActive("browse") || isActive("seerr")) ? "page" : undefined} data-auto onclick={() => open({ name: "discover" })} title={t("sidebar.discover")}>
      {@render glyph("compass")} <span class="label">{t("sidebar.discover")}</span>
    </button>
    {#if nav.calendar}
      <button class="item" class:active={isActive("calendar")}
              aria-current={isActive("calendar") ? "page" : undefined} data-auto onclick={() => open({ name: "calendar" })} title={t("sidebar.calendar")}>
        {@render glyph("calendar")} <span class="label">{t("sidebar.calendar")}</span>
      </button>
    {/if}
    <div class="group"><span>{t("sidebar.profile")}</span></div>
    <button class="item" class:active={isActive("stats")}
            aria-current={isActive("stats") ? "page" : undefined} data-auto onclick={() => open({ name: "stats" })} title={t("sidebar.stats")}>
      {@render glyph("stats")} <span class="label">{t("sidebar.stats")}</span>
    </button>
    <!-- Admin : l'administrateur du serveur (Dashboard, Réglages serveur) et celui de Seerr (Demandes), partout sauf
         au téléviseur (le téléphone l'a dans l'onglet Bibliothèques). -->
    {#if (nav.admin || nav.jellyfinAdmin || nav.seerrManager || nav.kavitaAdmin) && !device.tv}
      <div class="group"><span>{t("sidebar.admin")}</span></div>
    {/if}
    {#if (nav.admin || nav.jellyfinAdmin) && !device.tv}
      <button class="item" class:active={onDashboard}
              aria-current={onDashboard ? "page" : undefined} onclick={() => open({ name: "admin", page: "dashboard" })} title={t("admin.dashboard")}>
        {@render glyph("server")} <span class="label">{t("admin.dashboard")}</span>
      </button>
    {/if}
    <!-- Réglages du serveur : ceux de Plex (Jellyfin et Emby gardent les leurs dans leur propre tableau de bord). -->
    {#if nav.admin && !device.tv}
      <button class="item" class:active={nav.view.name === "admin" && nav.view.page === "settings"}
              aria-current={nav.view.name === "admin" && nav.view.page === "settings" ? "page" : undefined} onclick={() => open({ name: "admin", page: "settings" })} title={t("admin.serverSettings")}>
        {@render glyph("sliders")} <span class="label">{t("admin.serverSettings")}</span>
      </button>
    {/if}
    {#if nav.seerrManager && !device.tv}
      <button class="item" class:active={nav.view.name === "admin" && nav.view.page === "requests"}
              aria-current={nav.view.name === "admin" && nav.view.page === "requests" ? "page" : undefined} onclick={() => open({ name: "admin", page: "requests" })} title={t("admin.requests")}>
        {@render glyph("inbox")} <span class="label">{t("admin.requests")}</span>
        {#if waiting}<span class="count" aria-label={pendingLabel()} {@attach bounce}>{waiting}</span>{/if}
      </button>
    {/if}
    <!-- Kavita par Maku Server : qui lit quoi se règle dans le Dashboard, avec les comptes ; à part seulement sans lui. -->
    {#if nav.kavitaAdmin && !nav.admin && !nav.jellyfinAdmin && !device.tv}
      <button class="item" class:active={nav.view.name === "admin" && nav.view.page === "books"}
              aria-current={nav.view.name === "admin" && nav.view.page === "books" ? "page" : undefined} onclick={() => open({ name: "admin", page: "books" })} title={t("admin.books")}>
        {@render glyph("book")} <span class="label">{t("admin.books")}</span>
      </button>
    {/if}
  </nav>

  <div class="spacer"></div>
  {#if desk && nav.homeProfiles > 1 && serverKind === "plex"}
    <!-- Plex Home : la carte ouvre « Qui regarde ? », la roue dentée les Réglages. -->
    <div class="profile-card">
      <button class="profile" onclick={() => (nav.profiles = true)} title={t("sidebar.switchUser")}>
        {#if account?.thumb}<img class="avatar" src={account.thumb} alt="" />{:else}<span class="avatar"><Icon name="user" size={16} /></span>{/if}
        <span class="label">
          {account?.username ?? t("sidebar.switchUser")}
          <small>{t("sidebar.switchUser")}</small>
        </span>
      </button>
      <button class="gear-btn" class:active={isActive("settings")}
              aria-current={isActive("settings") ? "page" : undefined} data-auto onclick={() => open({ name: "settings" })} title={t("sidebar.settings")}>
        <Icon name="settings" size={17} />
      </button>
    </div>
  {:else if desk}
    <button class="profile" class:active={isActive("settings")}
            aria-current={isActive("settings") ? "page" : undefined} data-auto onclick={() => open({ name: "settings" })} title={t("sidebar.settings")}>
      {#if account?.thumb}<img class="avatar" src={account.thumb} alt="" />{:else}<span class="avatar"><Icon name="user" size={16} /></span>{/if}
      <span class="label">
        {account?.username ?? t("sidebar.settings")}
        <small>{nav.unified ? t("settings.unified.title") : `${serverBrand} · ${serverName}`}</small>
      </span>
      <span class="gear"><Icon name="settings" size={17} /></span>
    </button>
  {:else}
    <button class="item settings" class:active={isActive("settings")}
              aria-current={isActive("settings") ? "page" : undefined} data-auto onclick={() => open({ name: "settings" })} title={t("sidebar.settings")}>
      <Icon name="settings" />
      <span class="label">
        {t("sidebar.settings")}
        <small>{nav.unified ? t("settings.unified.title") : serverName}</small>
      </span>
    </button>
  {/if}
  </div>
</aside>

<style>
  aside {
    /* Marges du menu, et hauteur du bandeau fixe (marge du haut, bouton de 40 px, 10 px dessous). */
    --pad-top: 14px;
    --pad-x: 12px;
    --pad-bottom: 16px;
    --brand: calc(var(--pad-top) + 50px);
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--bg-sidebar);
    border-right: 1px solid var(--border);
  }

  /* Le menu défile ici, et passe sous le bandeau, qui recouvre le haut de cette zone. */
  .scroll {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    margin-top: calc(-1 * var(--brand));
    padding: calc(var(--brand) + 6px) var(--pad-x) var(--pad-bottom);
    overflow-x: hidden;
    overflow-y: auto;
    border-radius: inherit;
    /* Fondu : une entrée qui monte sous le bandeau s'efface peu à peu, sans ligne de coupe, et a disparu avant d'arriver derrière le bouton et le logo. Au repos, tout le menu
       est sous le fondu, donc intact. */
    mask-image: linear-gradient(to bottom, transparent calc(var(--brand) - 16px), #000 calc(var(--brand) + 6px));
  }

  /* Bandeau du bouton et du logo : il reste en haut quand le menu défile. Les entrées qui passent dessous sont
     floutées, puis s'effacent. */
  .brand {
    position: relative;
    z-index: 3;
    flex: none;
    display: flex;
    align-items: center;
    gap: 10px;
    height: var(--brand);
    padding: var(--pad-top) calc(var(--pad-x) + 4px) 10px;
    border-radius: inherit;
    border-bottom-left-radius: 0;
    border-bottom-right-radius: 0;
    font-size: 21px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  /* Flou des entrées qui passent dessous, sur un calque derrière le bouton et le logo : il est entier en haut et
     s'éteint vers le bas, un peu plus bas que le bandeau, pour se fondre avec le fondu de la zone qui défile. */
  .brand::before {
    content: "";
    position: absolute;
    inset: 0 0 -10px;
    z-index: -1;
    border-radius: inherit;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
    mask-image: linear-gradient(to bottom, #000 65%, transparent);
    opacity: 0;
    transition: opacity 0.25s var(--ease);
    pointer-events: none;
  }

  .scrolled .brand::before {
    opacity: 1;
  }

  /* Téléviseur : pas de flou d'arrière-plan, coûteux pour son processeur graphique. */
  :global(html.tv) .brand::before {
    display: none;
  }

  /* Le logo dans la colonne des icônes, à la même place menu replié ou déplié ; le nom dans celle des textes. */
  :global(html.tv) .brand,
  :global(html.tv) .collapsed .brand {
    justify-content: flex-start;
    gap: 7px;
    padding-inline: 15px 0;
  }

  .toggle {
    display: grid;
    place-items: center;
    flex: none;
    width: 40px;
    height: 40px;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
  }

  .toggle:hover {
    background: #ffffff12;
    color: var(--text);
  }

  nav {
    /* La pastille en route passe derrière les entrées, sans sortir du menu. */
    position: relative;
    z-index: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .item {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 40px;
    padding: 8px 12px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    text-align: left;
    font-weight: 500;
    white-space: nowrap;
    transition:
      background 0.15s,
      color 0.15s;
  }

  .item :global(svg) {
    flex: none;
  }

  /* Demandes Seerr en attente, en pastille au bout de l'entrée ; menu replié, sur le coin de l'icône. */
  .count {
    margin-left: auto;
    min-width: 20px;
    height: 20px;
    padding: 0 6px;
    border-radius: 10px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 11px;
    font-weight: 800;
    line-height: 20px;
    text-align: center;
  }

  .item:has(.count) {
    position: relative;
  }

  /* Musique en cours : trois barres au bout de l'entrée, où le bouton ⋮ les remplace au survol. */
  .beat {
    display: flex;
    align-items: flex-end;
    gap: 2px;
    flex: none;
    height: 12px;
    transition: opacity 0.15s;
  }

  .beat i {
    width: 3px;
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
    transform: scaleY(0.3);
    transform-origin: bottom;
    animation: beat 0.9s ease-in-out infinite alternate;
  }

  .beat i:nth-child(2) {
    animation-duration: 0.6s;
  }

  .beat i:nth-child(3) {
    animation-duration: 0.75s;
  }

  .beat.still i {
    animation: none;
  }

  @keyframes beat {
    from {
      transform: scaleY(0.25);
    }
    to {
      transform: scaleY(1);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .beat i {
      animation: none;
    }
  }

  .library:has(.dots):is(:hover, .open) .beat,
  .library:has(.dots:focus-visible) .beat {
    opacity: 0;
  }

  /* Menu replié : elles prennent la place de la note, qui revient sous la souris ou au clavier. */
  .collapsed .beat {
    position: absolute;
    top: 50%;
    left: 50%;
    gap: 3px;
    height: 16px;
    transform: translate(-50%, -50%);
  }

  .collapsed .beat i {
    width: 4px;
  }

  .collapsed .item:has(.beat) :global(svg) {
    opacity: 0;
    transition: opacity 0.15s;
  }

  .collapsed .item:is(:hover, :focus-visible) .beat {
    opacity: 0;
  }

  .collapsed .item:has(.beat):is(:hover, :focus-visible) :global(svg) {
    opacity: 1;
  }

  .sun {
    display: grid;
    flex: none;
  }

  .collapsed .count {
    position: absolute;
    top: 2px;
    right: 6px;
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    font-size: 10px;
    line-height: 16px;
  }

  button.item:hover {
    background: #ffffff0d;
    color: var(--text);
  }

  .item.active {
    background: #ffffff12;
    color: var(--text);
    box-shadow: inset 3px 0 0 var(--accent);
  }

  .item.active :global(svg) {
    color: var(--accent);
  }

  .item.playing :global(svg) {
    color: var(--accent);
  }

  .item.sub {
    padding-left: 24px;
  }

  .library {
    position: relative;
  }

  /* Au survol, le bouton ⋮ prend la place de la fin d'un nom trop long, au lieu de le couvrir. */
  .dots {
    position: absolute;
    top: 50%;
    right: 6px;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
    opacity: 0;
    transform: translateY(-50%);
  }

  .library:hover .dots,
  .library.open .dots,
  .dots:focus-visible {
    opacity: 1;
  }

  .dots:hover,
  .library.open .dots {
    background: #ffffff1a;
    color: var(--text);
  }

  .library:has(.dots):hover .item,
  .library.open:has(.dots) .item,
  .library:has(.dots:focus-visible) .item {
    padding-right: 38px;
  }

  .label {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .settings small {
    display: block;
    font-size: 11px;
    color: var(--text-faint);
  }

  .group {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 18px 12px 6px;
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.09em;
    color: var(--text-faint);
  }

  /* La hauteur de la coche « Terminer » : le menu ne bouge pas quand elle apparaît. */
  .libraries > span {
    line-height: 24px;
  }

  .customize {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-faint);
  }

  .customize:hover,
  .customize.on {
    background: #ffffff14;
    color: var(--accent);
  }

  .hint {
    margin: 0 12px 6px;
    color: var(--text-faint);
    font-size: 11px;
    white-space: normal;
  }

  .item.edit {
    gap: 8px;
    padding-left: 6px;
    border: 1px dashed #ffffff1a;
    cursor: grab;
  }

  .item.edit.dragging {
    opacity: 0.4;
  }

  .item.edit.off .label {
    color: var(--text-faint);
    text-decoration: line-through;
  }

  .grip {
    color: var(--text-faint);
  }

  .mini {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
  }

  .mini:first-of-type :global(svg) {
    transform: rotate(180deg);
  }

  .mini:hover {
    background: #ffffff14;
    color: var(--text);
  }

  .spacer {
    flex: 1;
  }

  /* ---------- Menu replié : seulement les icônes ---------- */

  .collapsed {
    --pad-x: 10px;
  }

  .collapsed .brand {
    justify-content: center;
    padding: var(--pad-top) 0 10px;
  }

  .collapsed .item {
    justify-content: center;
    padding: 8px 0;
  }

  .collapsed .label,
  .collapsed .group span,
  .collapsed .hint {
    display: none;
  }

  .collapsed .group {
    padding: 10px 8px;
  }

  .collapsed .group::before {
    content: "";
    flex: 1;
    height: 1px;
    background: var(--border);
  }

  .collapsed .item.sub {
    padding-left: 0;
  }

  /* ---------- Ordinateur : panneau flottant (Apple), page active sur une lueur, sans barre au bord ---------- */

  /* Au-dessus de « En cours de lecture », dont le fond passe derrière le panneau translucide. */
  .desk {
    position: relative;
    z-index: 26;
    --pad-top: 12px;
    --pad-x: 8px;
    --pad-bottom: 10px;
    margin: calc(10px + var(--bar)) 0 10px 10px;
    border: 1px solid #ffffff10;
    border-radius: 18px;
    background: none;
  }

  /* Windows : les boutons de la fenêtre sont à l'autre bout de sa barre transparente, le menu monte jusqu'en haut. */
  :global(html.framed) .desk {
    margin-top: 10px;
  }

  /* Le fond vitré est sur un calque à part, derrière le contenu : posé sur le panneau lui-même, son flou
     d'arrière-plan empêcherait celui du bandeau (deux flous imbriqués ne se cumulent pas). */
  .desk::before {
    content: "";
    position: absolute;
    inset: 0;
    z-index: -1;
    border-radius: inherit;
    background: color-mix(in srgb, var(--bg-sidebar) 82%, transparent);
    -webkit-backdrop-filter: blur(24px) saturate(1.4);
    backdrop-filter: blur(24px) saturate(1.4);
  }

  /* Téléviseur : pas de flou d'arrière-plan, coûteux pour son processeur graphique. */
  :global(html.tv) .desk::before {
    background: color-mix(in srgb, var(--bg-sidebar) 72%, transparent);
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  .desk .item {
    position: relative;
    min-height: 38px;
    border-radius: 999px;
  }

  .desk .item.active {
    background: linear-gradient(90deg, color-mix(in srgb, var(--accent) 20%, transparent), transparent 85%);
    box-shadow: none;
    font-weight: 600;
  }

  .desk .group {
    padding: 16px 12px 4px;
    font-size: 12px;
    text-transform: none;
    letter-spacing: 0;
  }

  .profile {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    margin-top: 10px;
    /* La roue dentée loin de l'arrondi du bord. */
    padding: 8px 16px 8px 8px;
    border: none;
    border-radius: 999px;
    background: #ffffff0a;
    color: var(--text);
    text-align: left;
    font-weight: 600;
    white-space: nowrap;
    transition: background 0.15s;
  }

  .profile:hover,
  .profile.active {
    background: #ffffff14;
  }

  .profile small {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    font-size: 11px;
    font-weight: 500;
    color: var(--text-faint);
  }

  .avatar {
    display: grid;
    place-items: center;
    flex: none;
    width: 32px;
    height: 32px;
    border-radius: 50%;
    object-fit: cover;
    background: #ffffff14;
    color: var(--text-dim);
  }

  .gear {
    display: grid;
    flex: none;
    color: var(--text-faint);
    transition: color 0.15s, transform 0.3s var(--ease);
  }

  .profile:hover .gear,
  .profile.active .gear {
    color: var(--accent);
    transform: rotate(45deg);
  }

  .collapsed.desk {
    --pad-x: 6px;
  }

  .collapsed .profile {
    justify-content: center;
    padding: 6px 0;
    background: none;
  }

  .collapsed .profile .gear {
    display: none;
  }

  /* Plex Home : la carte du profil et la roue dentée des Réglages, côte à côte (l'une sous l'autre,
     menu replié). */
  .profile-card {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-top: 10px;
    border-radius: 14px;
    background: #ffffff0a;
  }

  .profile-card .profile {
    flex: 1;
    min-width: 0;
    margin-top: 0;
    background: none;
  }

  .profile-card .profile:hover {
    background: #ffffff14;
  }

  .profile-card .label {
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .gear-btn {
    display: grid;
    place-items: center;
    flex: none;
    width: 36px;
    height: 36px;
    margin-right: 10px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-faint);
    transition: color 0.15s, background 0.15s, transform 0.3s var(--ease);
  }

  .gear-btn:hover,
  .gear-btn:focus-visible,
  .gear-btn.active {
    background: #ffffff14;
    color: var(--accent);
    transform: rotate(45deg);
  }

  .collapsed .profile-card {
    flex-direction: column;
    background: none;
  }

  .collapsed .profile-card .gear-btn {
    margin: 0;
  }

  /* Téléviseur : sa colonne garde la largeur du menu replié (App.svelte) ; déplié, le menu s'élargit
     par-dessus et la page glisse d'autant vers la droite, comme dans Wholphin. Seul le menu change de
     taille : la page n'est jamais remise en page pendant l'animation (c'est ce qui saccadait). */
  :global(html.tv) aside {
    position: relative;
    z-index: 30;
    width: 226px;
    transition: width 0.25s var(--ease);
  }

  :global(html.tv) aside.collapsed {
    width: 62px;
  }
  /* ---------- Téléviseur, barre simplifiée : pilule flottante, centrée en hauteur (façon tvOS) ---------- */

  :global(html.tv) aside.pill {
    align-self: center;
    width: 58px;
    max-height: calc(100% - 32px);
    margin: 0 0 0 10px;
    padding: 0;
    border-radius: 29px;
  }

  /* Pas de bandeau dans la pilule : sa zone de défilement n'a rien à laisser passer dessous. La marge du haut et du bas
     est dans cette zone, arrondie elle aussi : autour d'elle, ses coins rognaient l'anneau de la première et de la
     dernière icône. */
  .pill .scroll {
    margin-top: 0;
    padding: 12px 0;
    scroll-padding: 12px 0;
    mask-image: none;
  }

  .pill .brand,
  .pill .group,
  .pill .spacer {
    display: none;
  }

  /* Espacées pour que le cadre de sélection (contour décalé de 2 px) ne touche jamais le rond voisin. */
  .pill nav {
    align-items: center;
    gap: 12px;
  }

  .pill .item,
  .pill .profile,
  .pill .gear-btn {
    justify-content: center;
    width: 42px;
    min-height: 42px;
    height: 42px;
    margin: 0 auto;
    padding: 0;
    border-radius: 50%;
  }

  /* La rubrique en cours : un rond plein de la couleur du thème. */
  .pill .item.active {
    background: var(--accent);
    box-shadow: none;
    color: var(--accent-text);
  }

  .pill .item.active :global(svg) {
    color: var(--accent-text);
  }

  .pill .profile-card {
    gap: 12px;
    margin-top: 12px;
  }

  .pill .scroll > .profile,
  .pill .scroll > .item.settings {
    margin-top: 12px;
  }

  :global(html.tv) .pill :focus {
    outline-offset: 2px;
  }

</style>
