<script lang="ts">
  import { onMount } from "svelte";
  import { SvelteSet } from "svelte/reactivity";
  import { api, errorText, type PlaylistPerson } from "../lib/api";
  import { closeOnBack, nav, toast } from "../lib/nav.svelte";
  import ErrorCard from "./ErrorCard.svelte";
  import Icon from "./Icon.svelte";
  import { t } from "../lib/i18n";

  /**
   * « Accorder l'accès… » d'une playlist Plex : les amis et les membres de Plex Home à cocher, ceux qui l'ont déjà en
   * tête, et une invitation par adresse e-mail ou nom d'utilisateur. Rien n'est envoyé avant « Enregistrer ».
   */
  const item = nav.sharing!;

  let people = $state<PlaylistPerson[] | null>(null);
  let error = $state<string | null>(null);
  let busy = $state(false);
  let who = $state("");
  let top = $state<HTMLButtonElement>();
  /** Ceux dont la case ne correspond plus au partage actuel. */
  const changed = new SvelteSet<string>();

  const id = (p: PlaylistPerson) => (p.userId === null ? `share:${p.shareId}` : `user:${p.userId}`);
  const checked = (p: PlaylistPerson) => (p.shareId !== null) !== changed.has(id(p));

  async function load() {
    try {
      people = await api.playlistPeople(item.ratingKey);
    } catch (e) {
      error = errorText(e);
    }
  }
  onMount(() => {
    top?.focus();
    void load();
  });

  function close() {
    if (!busy) nav.sharing = null;
  }
  $effect(() => closeOnBack(close));

  function toggle(p: PlaylistPerson) {
    if (!changed.delete(id(p))) changed.add(id(p));
  }

  /** En cas de refus, la liste est relue : elle montre ce qui a été fait, et ce qui reste à faire garde sa case. */
  async function send(work: () => Promise<void>, done: string) {
    busy = true;
    error = null;
    try {
      await work();
      toast(done);
      nav.sharing = null;
    } catch (e) {
      const refused = errorText(e);
      await load();
      error = refused;
    } finally {
      busy = false;
    }
  }

  const save = () =>
    send(async () => {
      for (const p of people!.filter((p) => changed.has(id(p)))) {
        if (p.shareId === null) await api.sharePlaylist(item.ratingKey, p.userId, null);
        else await api.unsharePlaylist(item.ratingKey, p.shareId);
        changed.delete(id(p));
      }
    }, t("playlistShare.saved", { title: item.title }));

  function invite() {
    const name = who.trim();
    if (name) void send(() => api.sharePlaylist(item.ratingKey, null, name), t("playlistShare.invited", { who: name }));
  }
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={close}></div>
<div class="dialog" role="dialog" aria-modal="true" aria-labelledby="share-title">
  <div class="top">
    <div class="names">
      <h2 id="share-title">{t("playlistShare.title")}</h2>
      <p class="muted">{item.title}</p>
    </div>
    <button class="close" bind:this={top} onclick={close} aria-label={t("playlistShare.close")}><Icon name="x" size={20} /></button>
  </div>

  <div class="people">
    {#if people}
      {#each people as p (id(p))}
        <button class="person" role="checkbox" aria-checked={checked(p)} disabled={busy} onclick={() => toggle(p)}>
          <span class="face">{#if p.thumb}<img src={p.thumb} alt="" loading="lazy" decoding="async" />{:else}<Icon name="user" size={18} />{/if}</span>
          <span class="who">
            <span class="name">{p.name}</span>
            {#if p.pending || (p.username && p.username !== p.name)}
              <span class="muted sub">{[p.username !== p.name ? p.username : "", p.pending ? t("playlistShare.pending") : ""].filter(Boolean).join(" · ")}</span>
            {/if}
          </span>
          <span class="tick">{#if checked(p)}<Icon name="check" size={15} />{/if}</span>
        </button>
      {:else}
        <p class="muted">{t("playlistShare.none")}</p>
      {/each}
    {:else if !error}
      <p class="muted">{t("common.c1.loading")}</p>
    {/if}
  </div>
  {#if error}<ErrorCard message={error} />{/if}

  <form class="new" onsubmit={(e) => (e.preventDefault(), invite())}>
    <input bind:value={who} placeholder={t("playlistShare.who")} aria-label={t("playlistShare.who")} autocomplete="off" autocapitalize="off" spellcheck="false" />
    <button class="btn" type="submit" disabled={busy || !who.trim()}>{t("playlistShare.invite")}</button>
  </form>
  <div class="actions">
    <button class="btn" disabled={busy} onclick={close}>{t("common.c1.cancel")}</button>
    <button class="btn primary" disabled={busy || !changed.size} onclick={save}>{t("playlistShare.save")}</button>
  </div>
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
    gap: 14px;
    width: min(480px, calc(100vw - 32px));
    max-height: min(640px, calc(100vh - 48px));
    padding: 22px;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: color-mix(in srgb, var(--bg-elev) 97%, transparent);
    box-shadow: 0 24px 60px #000c;
    transform: translate(-50%, -50%);
  }

  .top {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }

  .names {
    min-width: 0;
  }

  h2,
  p {
    margin: 0;
  }

  h2 {
    font-size: 21px;
  }

  .names p,
  .name,
  .sub {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .close {
    display: grid;
    flex: none;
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

  .people {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 2px;
    min-height: 100px;
    margin: 0 -8px;
    overflow-y: auto;
  }

  .people > p {
    padding: 0 8px;
  }

  .person {
    display: flex;
    flex: none;
    align-items: center;
    gap: 12px;
    padding: 7px 14px 7px 8px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    text-align: left;
  }

  .person:hover:not(:disabled),
  .person:focus-visible {
    outline: none;
    background: #ffffff14;
  }

  .face {
    display: grid;
    flex: none;
    place-items: center;
    width: 38px;
    height: 38px;
    overflow: hidden;
    border-radius: 50%;
    background: #ffffff14;
    color: var(--text-dim);
  }

  .face img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .who {
    display: grid;
    flex: 1;
    min-width: 0;
  }

  .name {
    font-weight: 600;
  }

  .sub {
    font-size: 12.5px;
  }

  .tick {
    display: grid;
    flex: none;
    place-items: center;
    width: 24px;
    height: 24px;
    border: 2px solid #ffffff40;
    border-radius: 50%;
  }

  .person[aria-checked="true"] .tick {
    border-color: var(--accent);
    background: var(--accent);
    color: var(--accent-text, #111);
  }

  .new,
  .actions {
    display: flex;
    gap: 8px;
  }

  .new {
    padding-top: 14px;
    border-top: 1px solid var(--border);
  }

  .actions {
    justify-content: flex-end;
  }

  input {
    flex: 1;
    min-width: 0;
    padding: 10px 14px;
    border: 1px solid #ffffff26;
    border-radius: 999px;
    background: #0005;
    color: var(--text);
  }

  input:focus {
    outline: none;
    border-color: var(--accent);
  }
</style>
