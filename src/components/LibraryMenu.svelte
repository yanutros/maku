<script lang="ts">
  // Menu « ⋮ » d'une bibliothèque du menu latéral (ordinateur : bouton au survol, ou clic droit). Pour tous : la
  // masquer, réorganiser. Pour l'administrateur du serveur : fichiers, accès, métadonnées, corbeille, suppression.
  import { api, errorText, type LibraryAction } from "../lib/api";
  import { goTop, nav, toast } from "../lib/nav.svelte";
  import { expectChanges } from "../lib/libraryWatch";
  import { administers, libraryActions } from "../lib/libraryAdmin";
  import { player } from "../lib/player.svelte";
  import { saveSidebar, sidebar } from "../lib/sidebar.svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";

  const menu = $derived(nav.libraryMenu!);
  const section = $derived(menu.section);
  const admin = $derived(administers(section));
  const can = $derived(libraryActions());
  const hidden = $derived(sidebar.hidden.includes(section.key));

  let height = $state(0);
  const WIDTH = 292;
  const left = $derived(Math.max(12, Math.min(menu.x, window.innerWidth - WIDTH - 12)));
  const top = $derived(Math.max(12, Math.min(menu.y, window.innerHeight - height - 12)));

  function close() {
    nav.libraryMenu = null;
  }

  function toggleHidden() {
    sidebar.hidden = hidden ? sidebar.hidden.filter((k) => k !== section.key) : [...sidebar.hidden, section.key];
    saveSidebar();
    close();
  }

  function reorder() {
    sidebar.collapsed = false;
    sidebar.editing = true;
    saveSidebar();
    close();
  }

  function access() {
    close();
    // L'écran de lecture de la musique couvre la page : il se replie.
    player.expanded = false;
    goTop({ name: "admin", page: "dashboard", tab: "users" });
  }

  async function run(action: LibraryAction, done: string) {
    const { key } = section;
    close();
    try {
      await api.libraryAction(key, action);
      expectChanges();
      toast(done);
    } catch (e) {
      toast(errorText(e), true);
    }
  }

  /** Longue ou sans retour : une fenêtre demande d'abord confirmation. */
  function ask(action: "metadata" | "emptyTrash" | "delete") {
    nav.libraryConfirm = { section, action };
    close();
  }

  function edit() {
    nav.libraryEditing = section;
    close();
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} onresize={close} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close} oncontextmenu={(e) => (e.preventDefault(), close())}></div>
<div class="menu" bind:offsetHeight={height} style:left="{left}px" style:top="{top}px" style:width="{WIDTH}px" role="menu" aria-label={section.title}>
  <div class="head">{section.title}</div>
  <button role="menuitem" onclick={toggleHidden}><Icon name={hidden ? "eye" : "eyeOff"} size={16} /> {hidden ? t("libraryMenu.show") : t("libraryMenu.hide")}</button>
  <button role="menuitem" onclick={reorder}><Icon name="menu" size={16} /> {t("libraryMenu.reorder")}</button>
  {#if admin}
    <div class="sep"></div>
    <button role="menuitem" onclick={() => run("scan", t("dashboard.scanStarted", { title: section.title }))}><Icon name="search" size={16} /> {t("dashboard.scan")}</button>
    <button role="menuitem" onclick={access}><Icon name="user" size={16} /> {t("libraryMenu.access")}</button>
    <div class="sep"></div>
    {#if can.edit}<button role="menuitem" onclick={edit}><Icon name="edit" size={16} /> {t("libraryMenu.edit")}</button>{/if}
    <button role="menuitem" onclick={() => ask("metadata")}><Icon name="restart" size={16} /> {can.plex ? t("libraryMenu.metadata") : t("libraryMenu.missingMetadata")}</button>
    {#if can.plex}
      <button role="menuitem" onclick={() => ask("emptyTrash")}><Icon name="x" size={16} /> {t("dashboard.emptyTrash")}</button>
      <button role="menuitem" onclick={() => run("analyze", t("libraryMenu.analyzeStarted", { title: section.title }))}><Icon name="stats" size={16} /> {t("libraryMenu.analyze")}</button>
    {/if}
    {#if can.edit}<button role="menuitem" class="danger" onclick={() => ask("delete")}><Icon name="trash" size={16} /> {t("libraryMenu.delete")}</button>{/if}
  {/if}
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
  }

  .menu {
    position: fixed;
    z-index: 61;
    max-height: calc(100vh - 24px);
    overflow-y: auto;
    padding: 6px;
    border: 1px solid #ffffff1a;
    border-radius: 20px;
    background: color-mix(in srgb, var(--bg-elev) 95%, transparent);
    -webkit-backdrop-filter: blur(18px);
    backdrop-filter: blur(18px);
    box-shadow: 0 18px 44px #000b;
  }

  .head {
    padding: 8px 10px 6px;
    overflow: hidden;
    color: var(--text-faint);
    font-size: 12px;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  button {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 8px 10px;
    border: none;
    border-radius: 999px;
    background: none;
    text-align: left;
    font-size: 13px;
  }

  button:hover {
    background: #ffffff14;
  }

  button :global(svg) {
    flex: none;
    color: var(--text-dim);
  }

  .danger,
  .danger :global(svg) {
    color: var(--danger);
  }

  .sep {
    height: 1px;
    margin: 4px 6px;
    background: var(--border);
  }
</style>
