<script lang="ts" module>
  export type Person = {
    id: string;
    name: string;
    thumb: string | null;
    /** Sous le nom, dans la liste. */
    info: string;
    /** Nombre de bibliothèques Kavita ouvertes. */
    books: number;
    pending?: boolean;
  };
</script>

<script lang="ts">
  // Comptes d'un serveur (Dashboard › Utilisateurs), quel qu'il soit : à gauche la liste, sa recherche et ses filtres ;
  // à droite la fiche du compte choisi, sur toute la hauteur de la page. Chacune défile de son côté : la fiche reste en
  // vue quand on parcourt les comptes. Au téléphone : la liste, puis la fiche à sa place. La page donne le contenu de
  // la fiche ; les sections (`section`, `h3`, `.tiles`, `.tile`, `.cards`, `.line`) ont leur allure ici.
  import type { Snippet } from "svelte";
  import { device } from "../lib/device";
  import { fold } from "../lib/fold";
  import { t } from "../lib/i18n";
  import { closeOnBack } from "../lib/nav.svelte";
  import Icon from "./Icon.svelte";

  let {
    people,
    selected = $bindable(null),
    inviting = $bindable(false),
    withBooks = false,
    oninvite,
    subtitle,
    actions,
    detail,
    invitation,
  }: {
    people: Person[];
    selected?: string | null;
    /** La fiche est remplacée par l'invitation. */
    inviting?: boolean;
    withBooks?: boolean;
    oninvite?: () => void;
    subtitle?: string;
    actions?: Snippet;
    detail: Snippet;
    invitation?: Snippet;
  } = $props();

  let query = $state("");
  let filter = $state<"all" | "books" | "pending">("all");

  const person = $derived(people.find((p) => p.id === selected) ?? null);
  const filters = $derived(
    [
      { id: "all" as const, label: t("settings.users.filterAll"), count: people.length },
      ...(withBooks ? [{ id: "books" as const, label: t("settings.users.filterBooks"), count: people.filter((p) => p.books).length }] : []),
      { id: "pending" as const, label: t("settings.users.filterPending"), count: people.filter((p) => p.pending).length },
    ].filter((f) => f.id === "all" || f.count),
  );
  const active = $derived(filters.some((f) => f.id === filter) ? filter : "all");
  const shown = $derived(
    people.filter((p) => (active === "all" || (active === "books" ? p.books > 0 : p.pending)) && fold(p.name).includes(fold(query.trim()))),
  );

  // Ordinateur : toujours une fiche ouverte, la première au départ ou quand le compte choisi n'est plus là.
  $effect(() => {
    if (!device.phone && !inviting && !person && people.length) selected = people[0].id;
  });
  // Téléphone : la fiche remplace la liste ; Retour y ramène.
  const open = $derived(inviting || !!person);
  $effect(() => (device.phone && open ? closeOnBack(close) : undefined));

  function close() {
    selected = null;
    inviting = false;
  }

  function choose(p: Person) {
    inviting = false;
    selected = p.id;
  }
</script>

{#snippet avatar(p: Person)}
  {#if p.thumb}<img class="avatar" src={p.thumb} alt="" />{:else}<span class="avatar ph">{p.name.charAt(0).toUpperCase()}</span>{/if}
{/snippet}

<div class="users" class:detail-open={device.phone && open}>
  <div class="side">
    <div class="side-head">
      <label class="find">
        <Icon name="search" size={16} />
        <input type="search" bind:value={query} placeholder={t("settings.users.searchShort")} aria-label={t("settings.users.search")} />
      </label>
      {#if oninvite}
        <button class="btn round" class:primary={inviting} onclick={oninvite} aria-label={t("settings.users.invite")} title={t("settings.users.invite")}><Icon name="plus" size={18} /></button>
      {/if}
    </div>
    {#if filters.length > 1}
      <div class="filters">
        {#each filters as f (f.id)}
          <button class:on={active === f.id} aria-pressed={active === f.id} onclick={() => (filter = f.id)}>{f.label} <span>{f.count}</span></button>
        {/each}
      </div>
    {:else}
      <p class="muted small total">{t("settings.users.count", { count: people.length })}</p>
    {/if}
    <div class="list">
      {#each shown as p (p.id)}
        <button class="user" class:on={!inviting && p.id === selected} aria-current={!inviting && p.id === selected ? "true" : undefined} onclick={() => choose(p)}>
          {@render avatar(p)}
          <span class="who"><strong>{p.name}</strong><small>{p.info}</small></span>
        </button>
      {:else}
        <p class="muted small none">{t(people.length ? "settings.users.noMatch" : "books.access.noUsers")}</p>
      {/each}
    </div>
  </div>

  <div class="detail">
    {#if inviting || person}
      <div class="head">
        {#if device.phone}<button class="btn round" onclick={close} aria-label={t("common.c1.back")}><Icon name="back" size={18} /></button>{/if}
        {#if inviting}
          <h2>{t("settings.users.inviteTitle")}</h2>
        {:else if person}
          {@render avatar(person)}
          <span class="who"><h2>{person.name}</h2>{#if subtitle}<small>{subtitle}</small>{/if}</span>
          {#if actions}<span class="actions">{@render actions()}</span>{/if}
        {/if}
      </div>
      <!-- Une fiche par compte : elle reprend en haut quand on en change. -->
      {#key inviting ? "" : selected}
        <div class="body">
          {#if inviting}{@render invitation?.()}{:else}{@render detail()}{/if}
        </div>
      {/key}
    {/if}
  </div>
</div>

<style>
  .users {
    display: grid;
    flex: 1;
    grid-template-columns: clamp(230px, 24%, 320px) minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 18px;
    min-height: 0;
  }

  .side,
  .detail {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 18px;
    background: #ffffff05;
  }

  .side-head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 12px 8px;
  }

  .find {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 0;
    height: 40px;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #0003;
    color: var(--text-dim);
  }

  .find:focus-within {
    border-color: var(--accent);
  }

  .find input {
    flex: 1;
    min-width: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    outline: none;
    background: none;
  }

  .side-head .btn.round {
    flex: none;
  }

  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    padding: 0 12px 10px;
  }

  .filters button {
    padding: 5px 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
  }

  .filters button.on {
    border-color: transparent;
    background: var(--accent);
    color: var(--accent-text);
  }

  .filters span {
    opacity: 0.75;
  }

  .total {
    margin: 0;
    padding: 0 18px 10px;
  }

  .list {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-height: 0;
    padding: 2px 8px 10px;
    overflow-y: auto;
  }

  .none {
    padding: 8px 10px;
  }

  .user {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    padding: 8px 14px 8px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }

  .user:hover {
    background: #ffffff0a;
  }

  .user.on {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }

  .who {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .who strong,
  .who small,
  .who h2 {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  small {
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 400;
  }

  .avatar {
    display: grid;
    flex: none;
    place-items: center;
    width: 36px;
    height: 36px;
    border-radius: 50%;
    object-fit: cover;
  }

  .avatar.ph {
    background: var(--bg-hover);
    color: var(--text-dim);
    font-weight: 700;
  }

  .head {
    display: flex;
    flex: none;
    align-items: center;
    gap: 14px;
    padding: 18px 22px 8px;
  }

  .head .avatar {
    width: 52px;
    height: 52px;
    font-size: 20px;
  }

  .head h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 700;
  }

  .actions {
    margin-left: auto;
  }

  /* « Retirer l'accès » et « Tout fermer » (BookGrants.svelte), l'un sous l'autre : la même taille. */
  :global(html:not(.phone)) .actions > :global(.btn),
  :global(html:not(.phone)) .body :global(.close-all) {
    min-width: 184px;
  }

  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 24px;
    min-height: 0;
    padding: 14px 22px 22px;
    overflow-y: auto;
    /* Rien ne la sépare de l'en-tête : en défilant, elle s'y fond au lieu d'être coupée net. */
    mask-image: linear-gradient(transparent, #000 14px);
  }

  /* Contenu de la fiche, donné par la page. */
  .body :global(section) {
    flex: none;
  }

  .body :global(h3) {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 2px 12px;
    margin: 0 0 12px;
    font-size: 15px;
    font-weight: 700;
  }

  .body :global(h3 small),
  .body :global(.tile small),
  .body :global(.line small) {
    color: var(--text-dim);
    font-size: 13px;
    font-weight: 400;
  }

  .body :global(.tiles) {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(200px, 100%), 1fr));
    gap: 10px;
  }

  /* Interrupteur un peu plus petit : la place est pour le nom de la bibliothèque. */
  .body :global(.tile input.switch) {
    width: 46px;
    height: 28px;
  }

  .body :global(.tile input.switch::after) {
    width: 20px;
    height: 20px;
  }

  .body :global(.tile input.switch:checked::after) {
    transform: translateX(18px);
  }

  .body :global(.tile) {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    min-height: 58px;
    padding: 8px 16px 8px 20px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #ffffff05;
    color: var(--text-dim);
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
    transition: background 0.15s, border-color 0.15s, color 0.15s;
  }

  .body :global(.tile.on) {
    border-color: color-mix(in srgb, var(--accent) 55%, transparent);
    background: color-mix(in srgb, var(--accent) 12%, transparent);
    color: var(--text);
  }

  .body :global(.tile-text) {
    display: grid;
    flex: 1;
    gap: 1px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  /* Deux cartes côte à côte, qui prennent la hauteur restante de la fiche. */
  .body :global(.cards) {
    display: grid;
    flex: 1 0 auto;
    grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr));
    gap: 14px;
  }

  .body :global(.cards section) {
    padding: 16px 18px;
    border: 1px solid var(--border);
    border-radius: 16px;
    background: #0002;
  }

  .body :global(.cards h3) {
    margin-bottom: 4px;
  }

  .body :global(.line) {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 58px;
    padding: 8px 0;
    border-top: 1px solid var(--border);
    color: var(--text);
    font-size: 14px;
  }

  .body :global(h3 + .line) {
    border-top: none;
  }

  .body :global(.line-text) {
    display: grid;
    gap: 2px;
    min-width: 0;
    font-weight: 600;
  }

  /* Téléphone : la liste, puis la fiche du compte choisi à sa place, à leur hauteur. */
  :global(html.phone) .users {
    display: block;
  }

  :global(html.phone) .side,
  :global(html.phone) .detail {
    overflow: visible;
    border: none;
    border-radius: 0;
    background: none;
  }

  :global(html.phone) .detail,
  :global(html.phone) .users.detail-open .side {
    display: none;
  }

  :global(html.phone) .users.detail-open .detail {
    display: flex;
  }

  :global(html.phone) .side-head {
    padding: 0 0 10px;
  }

  :global(html.phone) .filters {
    padding: 0 0 10px;
  }

  :global(html.phone) .total {
    padding: 0 2px 10px;
  }

  :global(html.phone) .list {
    padding: 0;
  }

  :global(html.phone) .head {
    flex-wrap: wrap;
    padding: 0 0 14px;
  }

  :global(html.phone) .body {
    padding: 16px 0 0;
  }
</style>
