<script lang="ts" module>
  import { onBack } from "../lib/nav.svelte";

  /** Menu ouvert (un seul à la fois) : Retour revient d'abord à la liste des filtres, puis le referme. */
  let backOpen: (() => void) | null = null;
  onBack(() => {
    if (!backOpen) return false;
    backOpen();
    return true;
  });
</script>

<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, type FilterValue, type SectionFilters } from "../lib/api";
  import { device } from "../lib/device";
  import { nav } from "../lib/nav.svelte";
  import { reveal } from "../lib/spatial";
  import { holdOk, onTop } from "../lib/tvPanel";
  import { inTopbar } from "../lib/topbar.svelte";
  import { find, t } from "../lib/i18n";
  import { viewSort, type LibraryView, type SmartFilter } from "../lib/libraryView.svelte";
  import Icon from "./Icon.svelte";
  import AdvancedFilters from "./AdvancedFilters.svelte";

  // Barre de l'onglet Bibliothèque (films et séries), comme dans Plex : « Tout » ou un filtre (non vus,
  // en cours, HDR… ou une valeur : genre, année, acteur…), puis l'ordre de tri et son sens.
  let {
    sectionKey,
    kind,
    view = $bindable(),
    onchange,
    editing = null,
    total = 0,
    onbatch = () => {},
  }: {
    sectionKey: string;
    kind: string;
    view: LibraryView;
    onchange: () => void;
    /** Collection intelligente dont on modifie les filtres : les filtres avancés s'ouvrent pour elle. */
    editing?: { ratingKey: string; title: string } | null;
    /** Titres affichés (filtre compris), à ranger d'un coup dans une collection avec `onbatch`. */
    total?: number;
    onbatch?: () => void;
  } = $props();

  // svelte-ignore state_referenced_locally
  let showAdvanced = $state(!!editing);

  let defs = $state<SectionFilters | null>(null);
  onMount(() => {
    api.sectionFilters(sectionKey, kind).then(
      (d) => (defs = d),
      () => (defs = { filters: [], sorts: [], fields: [], operators: [] }),
    );
  });

  /** Filtres qui servent à ranger la bibliothèque : inutiles au téléviseur, où rien ne se corrige. */
  const UPKEEP = ["unmatched", "duplicate"];
  const flags = $derived(defs?.filters.filter((f) => f.boolean && !(device.tv && UPKEEP.includes(f.id))) ?? []);
  const fields = $derived(defs?.filters.filter((f) => !f.boolean) ?? []);
  const sorts = $derived(defs?.sorts ?? []);

  /** Nom traduit d'un filtre ou d'un tri ; celui du serveur pour ce que Maku ne connaît pas. */
  const filterName = (id: string, fallback = id) => find(`library.filters.${id}`) ?? fallback;
  const sortName = (key: string, fallback = key) => find(`library.sorts.${key}`) ?? fallback;
  const fieldTitle = (id: string) => filterName(id, fields.find((f) => f.id === id)?.title ?? id);

  const filterLabel = $derived(
    view.advanced ? t("library.advanced.previewing") : view.flag ? filterName(view.flag, flags.find((f) => f.id === view.flag)?.title) : t("library.filters.all"),
  );
  const currentSort = $derived(view.sort ?? "titleSort");
  const sortLabel = $derived(sortName(currentSort, sorts.find((s) => s.key === currentSort)?.title));

  // --- Menus ---
  let open = $state<"filter" | "sort" | "collection" | null>(null);
  /** Filtre dont on parcourt les valeurs (genre, année…), sinon la liste des filtres. */
  let field = $state<string | null>(null);
  let values = $state<FilterValue[] | null>(null);
  let query = $state("");
  let menu = $state<HTMLElement>();
  let filterBtn = $state<HTMLButtonElement>();
  let sortBtn = $state<HTMLButtonElement>();
  let collBtn = $state<HTMLButtonElement>();

  const shownValues = $derived.by(() => {
    const q = query.trim().toLocaleLowerCase();
    return q ? (values ?? []).filter((v) => v.title.toLocaleLowerCase().includes(q)) : (values ?? []);
  });

  /** Téléviseur : OK encore enfoncé depuis l'ouverture (voir holdOk). */
  let held = () => false;

  async function focusMenu() {
    held = holdOk();
    await tick();
    // Le menu reste dans l'écran (téléphone : le tri, à droite, dépasserait du bord).
    if (menu && !device.tv && !menu.style.left) {
      const over = menu.getBoundingClientRect().right - (window.innerWidth - 12);
      if (over > 0) menu.style.left = `${-over}px`;
    }
    const items = [...(menu?.querySelectorAll<HTMLElement>("[role=menuitemradio], [role=menuitem], input") ?? [])];
    const target = items.find((el) => el.getAttribute("aria-checked") === "true") ?? items[0];
    if (!target) return;
    target.focus({ preventScroll: true });
    reveal(target);
  }

  function show(which: "filter" | "sort" | "collection") {
    if (open === which) return close();
    open = which;
    field = null;
    backOpen = back;
    focusMenu();
  }

  function close() {
    const from = open;
    open = null;
    field = null;
    if (backOpen === back) backOpen = null;
    (from === "sort" ? sortBtn : from === "collection" ? collBtn : filterBtn)?.focus({ preventScroll: true });
  }

  /** Retour : de la liste des valeurs à celle des filtres, puis menu fermé. */
  function back() {
    if (field) {
      field = null;
      focusMenu();
    } else close();
  }

  function apply(next: Partial<LibraryView>) {
    view = { ...view, ...next };
    onchange();
  }

  function pickFlag(id: string | null) {
    apply({ flag: id, advanced: null, ...(id ? {} : { value: null }) });
    close();
  }

  async function openField(id: string) {
    field = id;
    values = null;
    query = "";
    focusMenu();
    try {
      const list = await api.filterValues(sectionKey, kind, id);
      if (field === id) values = list;
    } catch {
      if (field === id) values = [];
    }
    focusMenu();
  }

  function pickValue(v: FilterValue) {
    apply({ value: { field: field!, id: v.id, title: v.title }, advanced: null });
    close();
  }

  /** Le filtre retiré emporte son bouton : au téléviseur, la sélection passe à celui des filtres. */
  function dropValue() {
    apply({ value: null });
    if (device.tv) filterBtn?.focus({ preventScroll: true });
  }

  /** Un ordre de tri ; le même une seconde fois inverse son sens, comme dans Plex. */
  function pickSort(key: string, desc: boolean) {
    if (key === currentSort) apply({ sort: key, desc: !view.desc });
    else apply({ sort: key, desc });
    close();
  }

  /** Téléviseur : le panneau de droite, comme le menu d'un titre ; ailleurs, une liste sous le bouton. */
  const look = device.tv ? "tv-menu" : "menu";

  const creatable = $derived(!!defs?.fields.length && nav.admin && !device.tv && !device.mobile && !device.phone);

  /** Le panneau se ferme : l'aperçu de la collection aussi. */
  function closeAdvanced() {
    showAdvanced = false;
    if (view.advanced) applyAdvanced(null);
  }

  /** Aperçu d'une collection intelligente (ou retrait) : ses règles remplacent le filtre et la valeur. */
  function applyAdvanced(f: SmartFilter | null) {
    apply({ advanced: f, ...(f ? { flag: null, value: null } : {}) });
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter" && held()) e.preventDefault();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }
</script>

<svelte:window onresize={() => open && close()} />

<!-- Ordinateur : la barre va dans celle du haut, après la recherche (voir inTopbar), avec le voile qui ferme ses menus. -->
<div class="bar" class:tv={device.tv} use:inTopbar={"tools"}>
  {#if open}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class={device.tv ? "tv-menu-shade" : "backdrop"} onclick={close} use:onTop={device.tv}></div>
  {/if}
  <div class="drop">
    <button bind:this={filterBtn} class="pick" class:on={!!view.flag} aria-haspopup="menu" aria-expanded={open === "filter"} onclick={() => show("filter")}>
      <Icon name="sliders" size={15} />
      <span>{filterLabel}</span>
      <Icon name="chevronDown" size={14} />
    </button>
    {#if open === "filter"}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class={look} role="menu" tabindex="-1" bind:this={menu} onkeydown={onKey} use:onTop={device.tv}>
        {#if device.tv && !field}<h2>{t("library.filters.filterTitle")}</h2>{/if}
        {#if !field}
          <button role="menuitemradio" aria-checked={!view.flag && !view.value} onclick={() => pickFlag(null)}>
            <span class="text">{t("library.filters.all")}</span>
            {#if !view.flag && !view.value}<Icon name="check" size={15} />{/if}
          </button>
          {#each flags as f (f.id)}
            <button role="menuitemradio" aria-checked={view.flag === f.id} onclick={() => pickFlag(f.id)}>
              <span class="text">{filterName(f.id, f.title)}</span>
              {#if view.flag === f.id}<Icon name="check" size={15} />{/if}
            </button>
          {/each}
          {#if fields.length}<div class="sep"></div>{/if}
          {#each fields as f (f.id)}
            <button role="menuitem" class:on={view.value?.field === f.id} onclick={() => openField(f.id)}>
              <span class="text">{filterName(f.id, f.title)}</span>
              {#if view.value?.field === f.id}<span class="value">{view.value.title}</span>{/if}
              <Icon name="chevronRight" size={15} />
            </button>
          {/each}
          {#if !defs}<p class="muted note">{t("library.loading")}</p>{/if}
        {:else}
          <button role="menuitem" class="head" onclick={back}>
            <Icon name="chevronLeft" size={15} />
            <span class="text">{fieldTitle(field)}</span>
          </button>
          <!-- Une longue liste (acteurs, studios…) se filtre au clavier ; au téléviseur, on la parcourt. -->
          {#if !device.tv && (values?.length ?? 0) > 12}
            <input class="search" type="search" placeholder={t("library.filters.search")} bind:value={query} />
          {/if}
          <div class="values">
            {#if !values}
              <p class="muted note">{t("library.loading")}</p>
            {:else if !shownValues.length}
              <p class="muted note">{t("library.filters.none")}</p>
            {:else}
              {#each shownValues as v (v.id)}
                {@const on = view.value?.field === field && view.value.id === v.id}
                <button role="menuitemradio" aria-checked={on} onclick={() => pickValue(v)}>
                  <span class="text">{v.title}</span>
                  {#if on}<Icon name="check" size={15} />{/if}
                </button>
              {/each}
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>

  {#if sorts.length}
    <div class="drop">
      <button bind:this={sortBtn} class="pick" aria-haspopup="menu" aria-expanded={open === "sort"} onclick={() => show("sort")}>
        <span>{t("library.filters.sortBy", { field: sortLabel })}</span>
        <Icon name={view.desc ? "chevronDown" : "chevronUp"} size={14} />
      </button>
      {#if open === "sort"}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class={look} role="menu" tabindex="-1" bind:this={menu} onkeydown={onKey} use:onTop={device.tv}>
          {#if device.tv}<h2>{t("library.filters.sortTitle")}</h2>{/if}
          {#each sorts as s (s.key)}
            {@const on = s.key === currentSort}
            <button role="menuitemradio" aria-checked={on} onclick={() => pickSort(s.key, s.desc)}>
              <span class="text">{sortName(s.key, s.title)}</span>
              {#if on}
                <span class="value">{view.desc ? t("library.filters.descending") : t("library.filters.ascending")}</span>
                <Icon name={view.desc ? "chevronDown" : "chevronUp"} size={15} />
              {/if}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if view.value}
    <span class="chip">
      <span>{fieldTitle(view.value.field)} : <strong>{view.value.title}</strong></span>
      <button class="chip-x" onclick={dropValue} aria-label={t("library.removeFilter")}><Icon name="x" size={13} /></button>
    </span>
  {/if}
  <!-- Plex, administrateur, sur ordinateur seulement : ranger les titres affichés dans une collection (ordinaire),
       ou créer une collection intelligente. -->
  {#if creatable && !editing}
    <div class="drop">
      <button bind:this={collBtn} class="pick" aria-haspopup="menu" aria-expanded={open === "collection"} onclick={() => show("collection")}>
        <Icon name="library" size={15} />
        <span>{t("library.collectionMenu.title")}</span>
        <Icon name="chevronDown" size={14} />
      </button>
      {#if open === "collection"}
        <!-- svelte-ignore a11y_no_static_element_interactions -->
        <div class="menu" role="menu" tabindex="-1" bind:this={menu} onkeydown={onKey}>
          <button role="menuitem" disabled={!total} onclick={() => (close(), onbatch())}>
            <span class="text">{t("library.collectionMenu.addAll")}</span>
            <span class="value">{t("library.titleCount", { count: total })}</span>
          </button>
          <button role="menuitem" onclick={() => (close(), (showAdvanced = true))}>
            <span class="text">{t("library.advanced.title")}</span>
          </button>
        </div>
      {/if}
    </div>
  {/if}
</div>

{#if showAdvanced && creatable && defs}
  <AdvancedFilters
    {sectionKey}
    {kind}
    {defs}
    {editing}
    filter={view.advanced ?? null}
    sort={viewSort(view)}
    onapply={applyAdvanced}
    onclose={closeAdvanced}
  />
{/if}

<style>
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    margin-bottom: 20px;
  }

  .bar.tv {
    margin-bottom: 0;
  }

  /* Dans la barre du haut : sur une ligne, à la hauteur et sur le fond vitré de la recherche. */
  :global(#topbar-tools) .bar {
    flex-wrap: nowrap;
    gap: 8px;
    margin-bottom: 0;
  }

  :global(#topbar-tools) .pick {
    height: 40px;
    padding: 0 14px;
    background: #0000006b;
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  .drop {
    position: relative;
  }

  .pick {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 7px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: var(--text);
    font: inherit;
    font-weight: 600;
    white-space: nowrap;
  }

  .pick:hover,
  .pick[aria-expanded="true"] {
    border-color: var(--text-faint);
  }

  .pick.on {
    border-color: var(--accent);
    color: var(--accent);
  }

  .pick :global(svg) {
    color: var(--text-dim);
  }

  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }

  .menu {
    position: absolute;
    top: calc(100% + 6px);
    left: 0;
    z-index: 61;
    display: flex;
    flex-direction: column;
    width: min(280px, calc(100vw - 24px));
    max-height: min(480px, 70vh);
    padding: 6px;
    border: 1px solid #ffffff1a;
    border-radius: 20px;
    background: color-mix(in srgb, var(--bg-elev) 95%, transparent);
    backdrop-filter: blur(18px);
    box-shadow: 0 18px 44px #000b;
    overflow-y: auto;
    animation: pop 0.12s var(--ease);
  }

  .values {
    display: flex;
    flex-direction: column;
  }

  @keyframes pop {
    from {
      opacity: 0;
      transform: scale(0.96);
    }
  }

  .menu button {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 13px;
    text-align: left;
  }

  .menu button:hover {
    background: #ffffff14;
  }

  .menu button[aria-checked="true"],
  .menu button.on {
    color: var(--accent);
  }

  .menu button.head {
    color: var(--text-dim);
    font-weight: 600;
  }

  .text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .value {
    max-width: 45%;
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .sep {
    flex-shrink: 0;
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }

  .note {
    margin: 8px 10px;
    font-size: 13px;
  }

  .search {
    flex-shrink: 0;
    margin: 2px 4px 6px;
    padding: 7px 10px;
    font-size: 13px;
  }

  .chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 5px 6px 5px 14px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
  }

  .chip-x {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: #ffffff14;
    color: var(--text);
  }

  .chip-x:hover {
    background: var(--accent);
    color: var(--accent-text);
  }

  /* Téléviseur : la sélection se voit en couleur du thème, comme les autres listes. */
  .tv .pick:focus,
  .tv .chip-x:focus {
    outline: none;
    background: var(--accent);
    color: var(--accent-text);
  }

  .tv .pick:focus :global(svg) {
    color: var(--accent-text);
  }
</style>
