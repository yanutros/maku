<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "./Icon.svelte";
  import TrackSelect from "./TrackSelect.svelte";
  import { errorText } from "../lib/api";
  import { t } from "../lib/i18n";
  import { device } from "../lib/device";
  import {
    addSubtitle,
    defaultSubtitleLanguage,
    resultDetail,
    searchSubtitles,
    subtitleLanguageOptions,
    type SubtitleResult,
  } from "../lib/subtitleSearch";

  /**
   * « Rechercher des sous-titres » pendant la lecture, comme dans Plex : une langue, le texte cherché (le nom du
   * fichier chez Plex, modifiable ; Jellyfin et Emby cherchent d'après la fiche, sans texte), et les résultats du
   * fournisseur du serveur, avec leur nombre de téléchargements. Choisir un résultat l'ajoute au titre sur le serveur ;
   * `onadded` reçoit la nouvelle piste. Fenêtre au milieu sur ordinateur et téléphone, panneau à droite sur téléviseur.
   */
  let {
    ratingKey,
    mediaIndex,
    query: initialQuery,
    onclose,
    onadded,
  }: {
    ratingKey: string;
    mediaIndex: number;
    query: string | null;
    onclose: () => void;
    onadded: (stream: number) => void;
  } = $props();

  const first = defaultSubtitleLanguage();
  const options = subtitleLanguageOptions(first);
  let language = $state<string | number | null>(first);
  // Svelte : la valeur de départ seulement, le champ est ensuite libre.
  // svelte-ignore state_referenced_locally
  let query = $state(initialQuery ?? "");
  let results = $state<SubtitleResult[] | null>(null);
  let error = $state<string | null>(null);
  let searching = $state(false);
  /** Résultat en cours d'ajout. */
  let adding = $state<string | null>(null);
  /** Recherche la plus récente : la réponse d'une recherche dépassée est ignorée. */
  let turn = 0;

  async function search() {
    const mine = ++turn;
    searching = true;
    error = null;
    try {
      const found = await searchSubtitles(ratingKey, mediaIndex, String(language), query.trim() || null);
      if (mine !== turn) return;
      results = found;
    } catch (e) {
      if (mine !== turn) return;
      results = null;
      error = errorText(e);
    } finally {
      if (mine === turn) searching = false;
    }
  }

  async function choose(r: SubtitleResult) {
    if (adding) return;
    adding = r.id;
    error = null;
    try {
      const stream = await addSubtitle(ratingKey, mediaIndex, r.id);
      onadded(stream);
    } catch (e) {
      error = errorText(e);
      adding = null;
    }
  }

  function onSubmit(e: SubmitEvent) {
    e.preventDefault();
    search();
  }

  const downloads = (n: number) => new Intl.NumberFormat().format(n);

  // À la télécommande, la sélection se pose d'elle-même sur le premier champ, la langue.
  onMount(search);
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="shade" onclick={onclose}></div>
<div class="sub-search" class:tv={device.tv} role="dialog" aria-label={t("subtitleSearch.title")}>
  <header>
    <h2>{t("subtitleSearch.title")}</h2>
    {#if !device.tv}
      <button class="close" onclick={onclose} aria-label={t("subtitleSearch.close")} title={t("subtitleSearch.close")}><Icon name="x" size={20} /></button>
    {/if}
  </header>
  <form class="fields" onsubmit={onSubmit}>
    <div class="lang">
      <TrackSelect bind:value={language} {options} label={t("subtitleSearch.language")} onchange={search} />
    </div>
    {#if initialQuery !== null}
      <label class="query">
        <Icon name="search" size={18} />
        <input type="search" bind:value={query} enterkeyhint="search" aria-label={t("subtitleSearch.query")} placeholder={t("subtitleSearch.query")} />
      </label>
    {/if}
  </form>
  <div class="results" aria-busy={searching}>
    {#if error}
      <p class="note error" role="alert">{error}</p>
    {/if}
    {#if searching && !results}
      <p class="note">{t("subtitleSearch.searching")}</p>
    {:else if results && results.length === 0 && !searching}
      <p class="note">{t("subtitleSearch.empty")}</p>
    {/if}
    {#if results}
      <div class="list" class:dim={searching}>
        {#each results as r (r.id)}
          <button class="result" disabled={adding !== null && adding !== r.id} onclick={() => choose(r)}>
            <span class="text">
              <span class="name">{r.name}</span>
              <span class="detail">{adding === r.id ? t("subtitleSearch.adding") : resultDetail(r)}</span>
            </span>
            {#if r.downloads !== null}
              <span class="downloads" title={t("subtitleSearch.downloads")}>{downloads(r.downloads)}</span>
            {/if}
          </button>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .shade {
    position: absolute;
    inset: 0;
    z-index: 30;
    background: #0008;
  }

  .sub-search {
    position: absolute;
    top: 50%;
    left: 50%;
    z-index: 31;
    display: flex;
    flex-direction: column;
    width: min(760px, calc(100% - 32px));
    max-height: min(640px, calc(100% - 48px));
    translate: -50% -50%;
    border: 1px solid #ffffff1a;
    border-radius: 18px;
    background: #16181cf2;
    box-shadow: 0 24px 60px #000c;
    color: #fff;
  }

  /* Téléviseur : panneau noir à droite, comme les menus de pistes de Plex. */
  .sub-search.tv {
    top: 24px;
    right: 24px;
    bottom: 24px;
    left: auto;
    width: 560px;
    max-height: none;
    translate: none;
    border-radius: 20px;
    background: #000;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 20px 22px 12px;
  }

  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }

  .tv h2 {
    padding-top: 20px;
    font-size: 24px;
    font-weight: 700;
  }

  .close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    border: none;
    border-radius: 50%;
    background: none;
    color: #fffc;
  }

  .close:hover {
    background: #ffffff1a;
  }

  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    padding: 4px 22px 14px;
  }

  .lang {
    display: flex;
    flex: 0 0 200px;
  }

  .tv .lang,
  .tv .query {
    flex-basis: 100%;
  }

  .query {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 8px;
    min-width: 200px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--bg-elev);
    color: #fffa;
  }

  .query input {
    flex: 1;
    min-width: 0;
    padding: 9px 0;
    border: none;
    border-radius: 0;
    outline: none;
    background: none;
    color: var(--text);
    font: inherit;
  }

  .results {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 14px 16px;
  }

  .note {
    margin: 8px;
    color: #fffb;
  }

  .note.error {
    color: var(--danger, #ff6b6b);
  }

  .list {
    display: grid;
    gap: 2px;
  }

  .list.dim {
    opacity: 0.55;
  }

  .result {
    display: flex;
    align-items: center;
    gap: 16px;
    width: 100%;
    padding: 10px 12px;
    border: none;
    border-radius: 10px;
    background: none;
    color: #fff;
    text-align: left;
  }

  .result:hover:not(:disabled) {
    background: #ffffff14;
  }

  .result:disabled {
    opacity: 0.45;
  }

  .tv .result {
    border-radius: 16px;
  }

  .tv .result:focus {
    outline: none;
    background: #fff;
    color: #000;
  }

  .text {
    display: grid;
    flex: 1;
    min-width: 0;
    gap: 2px;
  }

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .detail {
    color: #fff9;
    font-size: 13px;
  }

  .tv .result:focus .detail {
    color: #0009;
  }

  .downloads {
    flex: none;
    min-width: 48px;
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
</style>
