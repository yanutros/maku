<script lang="ts">
  import { onMount, tick } from "svelte";
  import { api, errorText, type Item } from "../lib/api";
  import { nav, toast } from "../lib/nav.svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";

  /**
   * « Ajouter à une playlist », comme dans Plex : un titre, un album ou un artiste (tous ses titres) rangé
   * dans une playlist de musique du compte, ou dans une nouvelle. Chacun range dans ses playlists, ami
   * partagé compris ; les playlists intelligentes, remplies par le serveur, ne sont pas proposées.
   */
  const item = nav.playlistFor!;

  let playlists = $state<Item[] | null>(null);
  let search = $state("");
  let name = $state("");
  let busy = $state(false);
  let box = $state<HTMLElement>();

  const shown = $derived.by(() => {
    const q = search.trim().toLocaleLowerCase();
    return (playlists ?? []).filter((c) => !q || c.title.toLocaleLowerCase().includes(q));
  });

  onMount(async () => {
    try {
      playlists = await api.playlistChoices();
    } catch (e) {
      toast(errorText(e), true);
      playlists = [];
    }
    await tick();
    box?.querySelector<HTMLElement>("input")?.focus();
  });

  function close() {
    nav.playlistFor = null;
  }

  async function addTo(c: Item) {
    busy = true;
    try {
      await api.addToPlaylist(item.ratingKey, c.ratingKey);
      toast(t("playlist.added", { title: item.title, playlist: c.title }));
      close();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  async function create() {
    const title = name.trim();
    if (!title) return;
    busy = true;
    try {
      await api.createPlaylist(item.ratingKey, title);
      toast(t("playlist.created", { playlist: title }));
      close();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }
</script>

<svelte:window onkeydown={(e) => e.key === "Escape" && close()} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-label={t("playlist.title")} bind:this={box}>
  <div class="top">
    <h2>{t("playlist.title")}</h2>
    <button class="close" onclick={close} aria-label={t("playlist.cancel")}><Icon name="x" size={20} /></button>
  </div>
  <input class="search" bind:value={search} placeholder={t("playlist.search")} aria-label={t("playlist.search")} />

  <div class="lists">
    {#if !playlists}
      <p class="muted">{t("common.c1.loading")}</p>
    {:else if !shown.length}
      <p class="muted">{playlists.length ? t("playlist.noMatch") : t("playlist.none")}</p>
    {/if}
    {#each shown as c (c.ratingKey)}
      <button class="list" disabled={busy} onclick={() => addTo(c)}>
        <span class="cover">{#if c.poster}<img src={c.poster} alt="" loading="lazy" decoding="async" />{:else}<Icon name="music" size={20} />{/if}</span>
        <span class="name">{c.title}</span>
        {#if c.subtitle}<span class="muted count">{c.subtitle}</span>{/if}
      </button>
    {/each}
  </div>

  <form class="new" onsubmit={(e) => (e.preventDefault(), create())}>
    <input bind:value={name} maxlength="120" placeholder={t("playlist.newName")} aria-label={t("playlist.newName")} />
    <button class="btn primary" type="submit" disabled={busy || !name.trim()}>{t("playlist.create")}</button>
  </form>
</div>

<style>
  .backdrop {
    position: fixed;
    inset: 0;
    z-index: 70;
    background: #000a;
  }

  .dialog {
    position: fixed;
    top: 50%;
    left: 50%;
    z-index: 71;
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: min(540px, calc(100vw - 32px));
    max-height: min(700px, calc(100vh - 48px));
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  .top {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }

  h2 {
    margin: 0;
    font-size: 21px;
  }

  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    color: var(--text-dim);
  }

  .close:hover,
  .close:focus-visible {
    background: #ffffff1a;
    color: var(--text);
  }

  input {
    min-width: 0;
    padding: 10px 12px;
    border: 1px solid #ffffff26;
    border-radius: 999px;
    background: #0005;
    color: var(--text);
  }

  input:focus {
    outline: none;
    border-color: var(--accent);
  }

  .lists {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-height: 120px;
    overflow-y: auto;
  }

  .list {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 8px;
    border: none;
    border-radius: 10px;
    background: none;
    color: var(--text);
    text-align: left;
  }

  .list:hover:not(:disabled),
  .list:focus-visible {
    outline: none;
    background: #ffffff14;
  }

  .cover {
    display: grid;
    place-items: center;
    flex: none;
    width: 36px;
    height: 54px;
    overflow: hidden;
    border-radius: 6px;
    background: #ffffff10;
    color: var(--text-faint);
  }

  .cover img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .name {
    flex: 1;
    overflow: hidden;
    font-weight: 600;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .count {
    font-size: 13px;
  }

  .new {
    display: flex;
    gap: 8px;
  }

  .new input {
    flex: 1;
  }
</style>
