<script lang="ts">
  // « Modifier… » une bibliothèque du serveur : son nom, ses dossiers et, avec Plex, ses réglages avancés.
  import { onMount } from "svelte";
  import { api, errorText, type Pref } from "../lib/api";
  import { closeOnBack, nav, toast } from "../lib/nav.svelte";
  import { libraryChanged } from "../lib/libraryAdmin";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";

  const section = nav.libraryEditing!;
  type Folder = { title: string; path: string };

  let title = $state(section.title);
  let folders = $state<string[]>([]);
  let options = $state<Pref[]>([]);
  let edits = $state<Record<string, string>>({});
  let known = $state<{ title: string; folders: string[] } | null>(null);
  let error = $state<string | null>(null);
  let saving = $state(false);

  const changedOptions = $derived(Object.fromEntries(options.filter((o) => edits[o.id] !== undefined && edits[o.id] !== o.value).map((o) => [o.id, edits[o.id]])));
  const removed = $derived(known?.folders.some((f) => !folders.includes(f)) ?? false);
  const dirty = $derived(!!known && (title.trim() !== known.title || folders.join("\n") !== known.folders.join("\n") || Object.keys(changedOptions).length > 0));
  const valid = $derived(!!title.trim() && folders.length > 0);

  async function load() {
    error = null;
    try {
      const s = await api.librarySettings(section.key);
      title = s.title;
      folders = [...s.folders];
      options = s.options;
      known = { title: s.title, folders: s.folders };
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(load);

  function close() {
    if (browsing) browsing = null;
    else if (!saving) nav.libraryEditing = null;
  }
  $effect(() => closeOnBack(close));

  async function save() {
    saving = true;
    error = null;
    try {
      await api.libraryEdit(section.key, title.trim(), $state.snapshot(folders), $state.snapshot(changedOptions));
    } catch (e) {
      error = errorText(e);
      saving = false;
      return;
    }
    toast(t("libraryMenu.saved", { title: title.trim() }));
    nav.libraryEditing = null;
    libraryChanged(section.key);
  }

  // --- Ajouter un dossier : on parcourt ceux du serveur ---
  /** Chemins traversés (vide : les disques et dossiers de départ) et dossiers du dernier. */
  let browsing = $state<{ trail: string[]; list: Folder[] | null } | null>(null);
  const here = $derived(browsing?.trail[browsing.trail.length - 1] ?? null);

  async function browse(trail: string[]) {
    const mine = { trail, list: null as Folder[] | null };
    browsing = mine;
    error = null;
    try {
      const list = await api.serverFolders(trail[trail.length - 1] ?? null);
      if (browsing?.trail === trail || browsing?.trail.join("\n") === trail.join("\n")) browsing = { trail, list };
    } catch (e) {
      error = errorText(e);
      browsing = null;
    }
  }

  function addHere() {
    if (here && !folders.includes(here)) folders.push(here);
    browsing = null;
  }

  const on = (v: string) => v === "true" || v === "1";
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop">
  <div class="dialog" role="dialog" aria-modal="true" aria-label={t("libraryMenu.editTitle", { title: section.title })} tabindex="-1">
    <h2>{t("libraryMenu.editTitle", { title: section.title })}</h2>
    {#if error}<ErrorCard message={error} onretry={known ? undefined : load} />{/if}
    {#if known}
      <label class="label" for="library-name">{t("libraryMenu.name")}</label>
      <input id="library-name" type="text" bind:value={title} />

      <strong class="label">{t("libraryMenu.folders")}</strong>
      <ul class="folders">
        {#each folders as f (f)}
          <li>
            <span class="path">{f}</span>
            <button class="tool" onclick={() => (folders = folders.filter((x) => x !== f))} aria-label={t("libraryMenu.removeFolder", { path: f })} title={t("libraryMenu.removeFolder", { path: f })}><Icon name="x" size={15} /></button>
          </li>
        {/each}
      </ul>
      {#if removed}<p class="note" role="status">{t("libraryMenu.folderRemoved")}</p>{/if}

      {#if browsing}
        <div class="browser" role="group" aria-label={t("libraryMenu.addFolder")}>
          <div class="where">
            <button class="tool" disabled={!browsing.trail.length} onclick={() => browse(browsing!.trail.slice(0, -1))} aria-label={t("common.c1.back")}><Icon name="back" size={16} /></button>
            <span class="path">{here ?? t("libraryMenu.serverFolders")}</span>
          </div>
          <div class="list">
            {#if !browsing.list}
              <p class="muted">{t("common.c1.loading")}</p>
            {:else}
              {#each browsing.list as f (f.path)}
                <button class="folder" onclick={() => browse([...browsing!.trail, f.path])}><Icon name="library" size={15} /> {f.title}</button>
              {:else}
                <p class="muted">{t("libraryMenu.noFolder")}</p>
              {/each}
            {/if}
          </div>
          <div class="actions small">
            <button class="btn" onclick={() => (browsing = null)}>{t("request.cancel")}</button>
            <button class="btn primary" disabled={!here} onclick={addHere}>{t("libraryMenu.chooseFolder")}</button>
          </div>
        </div>
      {:else}
        <button class="btn" onclick={() => browse([])}><Icon name="plus" size={16} /> {t("libraryMenu.addFolder")}</button>
      {/if}

      {#if options.length}
        <details>
          <summary>{t("libraryMenu.advanced")}</summary>
          {#each options as o (o.id)}
            {@const value = edits[o.id] ?? o.value}
            <label class="option">
              <span>
                {o.label}
                {#if o.summary}<small>{o.summary}</small>{/if}
              </span>
              {#if o.kind === "bool"}
                <input type="checkbox" class="switch" checked={on(value)} onchange={(e) => (edits[o.id] = on(o.value) === e.currentTarget.checked ? o.value : String(e.currentTarget.checked))} />
              {:else if o.options.length}
                <select {value} onchange={(e) => (edits[o.id] = e.currentTarget.value)}>
                  {#each o.options as [v, l] (v)}<option value={v}>{l}</option>{/each}
                </select>
              {:else}
                <input type={o.kind === "int" || o.kind === "double" ? "number" : "text"} {value} oninput={(e) => (edits[o.id] = e.currentTarget.value)} />
              {/if}
            </label>
          {/each}
        </details>
      {/if}
    {:else if !error}
      <div class="skeleton" style:height="180px"></div>
    {/if}

    <div class="actions">
      <button class="btn" disabled={saving} onclick={() => (nav.libraryEditing = null)}>{t("request.cancel")}</button>
      <button class="btn primary" disabled={saving || !dirty || !valid} onclick={save}>{saving ? t("serverPrefs.saving") : t("serverPrefs.save")}</button>
    </div>
  </div>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 62;
    display: grid;
    place-items: center;
    background: #000a;
  }

  .dialog {
    width: min(600px, 92vw);
    max-height: 86vh;
    padding: 8px 24px 20px;
    overflow-y: auto;
    scrollbar-width: thin;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: var(--bg-elev);
  }

  h2 {
    margin: 12px 0 4px;
  }

  .label {
    display: block;
    margin: 18px 0 8px;
    font-weight: 600;
  }

  #library-name {
    width: 100%;
  }

  .folders {
    display: grid;
    gap: 6px;
    margin: 0 0 10px;
    padding: 0;
    list-style: none;
  }

  .folders li,
  .where {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 6px 6px 6px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
  }

  .where {
    padding-left: 6px;
  }

  .path {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 13px;
  }

  .tool {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border: none;
    border-radius: 8px;
    background: none;
    color: var(--text-dim);
  }

  .tool:hover:not(:disabled) {
    background: #ffffff14;
    color: var(--text);
  }

  .note {
    margin: 0 0 10px;
    color: var(--accent);
    font-size: 13px;
  }

  .browser {
    display: grid;
    gap: 8px;
    padding: 10px;
    border: 1px solid var(--border);
    border-radius: 12px;
    background: #ffffff05;
  }

  .list {
    display: grid;
    max-height: 220px;
    overflow-y: auto;
    scrollbar-width: thin;
  }

  .folder {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    border: none;
    border-radius: 8px;
    background: none;
    text-align: left;
  }

  .folder:hover {
    background: #ffffff0f;
  }

  .folder :global(svg) {
    flex: none;
    color: var(--text-dim);
  }

  details {
    margin-top: 18px;
  }

  summary {
    font-weight: 600;
    cursor: pointer;
  }

  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 10px 0;
    border-bottom: 1px solid var(--border);
  }

  .option > span {
    min-width: 0;
  }

  .option small {
    display: block;
    color: var(--text-dim);
  }

  .option select,
  .option input:not(.switch) {
    flex: none;
    width: 200px;
  }

  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 20px;
  }

  .actions.small {
    margin-top: 0;
  }
</style>
