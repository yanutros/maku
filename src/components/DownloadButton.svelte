<script lang="ts">
  // Bouton « Télécharger » des fiches (ordinateur, téléphone, tablette) : un film ou un épisode, une saison, une série
  // (qualité au choix), un album ou une playlist. Il montre ensuite l'avancement, puis « Téléchargé ».
  // Film, saison et série : un bouton rond, après les autres ; album et playlist : un bouton avec son texte.
  // Une saison ou une série entamée propose de ne télécharger que les épisodes pas encore vus.
  import { untrack } from "svelte";
  import type { Item } from "../lib/api";
  import { t } from "../lib/i18n";
  import { closeOnBack, toast } from "../lib/nav.svelte";
  import { errorText } from "../lib/api";
  import {
    downloadEpisodes,
    downloadItem,
    downloadMusic,
    offline,
    pauseDownload,
    removeDownload,
    resumeDownload,
    type Quality,
  } from "../lib/offline.svelte";
  import Icon from "./Icon.svelte";
  import QualityChoice from "./QualityChoice.svelte";

  let {
    item,
    episodes = null,
    loadEpisodes = null,
    music = false,
    round = false,
  }: {
    item: Item;
    /** Saison : ses épisodes. */
    episodes?: Item[] | null;
    /** Série : ses épisodes, demandés au serveur à l'ouverture du choix. */
    loadEpisodes?: (() => Promise<Item[]>) | null;
    music?: boolean;
    round?: boolean;
  } = $props();

  let open = $state(false);
  // Retour et Échap ferment le choix de la qualité.
  $effect(() => (open ? closeOnBack(() => (open = false)) : undefined));
  let busy = $state(false);
  // Le choix reste dans la fenêtre, même sous un bouton près d'un bord (téléphone) : décalé d'autant.
  let menuEl = $state<HTMLElement>();
  let shift = $state(0);
  $effect(() => {
    if (!menuEl) return void (shift = 0);
    void known;
    void mine.length;
    const r = menuEl.getBoundingClientRect();
    const s = untrack(() => shift);
    const left = r.left - s;
    const right = r.right - s;
    shift = left < 8 ? 8 - left : right > innerWidth - 8 ? innerWidth - 8 - right : 0;
  });
  let loaded = $state<Item[] | null>(null);
  const series = $derived(!!episodes || !!loadEpisodes);
  const known = $derived(episodes ?? loaded);

  // Téléchargements concernés : le titre lui-même, ou ceux de la saison, de la série, de l'album, de la playlist.
  const mine = $derived(
    episodes
      ? offline.items.filter((d) => episodes!.some((e) => e.ratingKey === d.ratingKey))
      : loadEpisodes
        ? offline.items.filter((d) => d.kind === "episode" && d.groupKey === item.ratingKey)
        : music
          ? offline.items.filter((d) => d.groupKey === item.ratingKey)
          : offline.items.filter((d) => d.ratingKey === item.ratingKey),
  );
  // Épisodes pas encore téléchargés, et parmi eux ceux qui ne sont pas vus (en cours compris).
  const missing = $derived((known ?? []).filter((e) => !mine.some((d) => d.ratingKey === e.ratingKey)));
  const unwatched = $derived(missing.filter((e) => !e.watched));
  // Le choix « non vus / tous » n'a de sens que si les deux diffèrent ; « non vus » d'abord.
  const scoped = $derived(unwatched.length > 0 && unwatched.length < missing.length);
  let onlyUnwatched = $state(true);
  const chosen = $derived(scoped && onlyUnwatched ? unwatched : missing);

  const done = $derived(mine.filter((d) => d.status === "done").length);
  const active = $derived(mine.filter((d) => d.status === "queued" || d.status === "downloading"));
  const failed = $derived(mine.find((d) => d.status === "failed"));
  const paused = $derived(mine.some((d) => d.status === "paused"));
  const percent = $derived.by(() => {
    const size = mine.reduce((s, d) => s + d.size, 0);
    return size ? Math.min(99, Math.floor((mine.reduce((s, d) => s + d.done, 0) / size) * 100)) : 0;
  });
  const phase = $derived(
    mine.length === 0 ? "none" : done === mine.length ? "done" : active.length ? "active" : failed ? "failed" : paused ? "paused" : "partial",
  );

  async function run(f: () => Promise<unknown>) {
    open = false;
    busy = true;
    try {
      await f();
    } catch (e) {
      toast(errorText(e), true);
    } finally {
      busy = false;
    }
  }

  function start(quality: Quality) {
    run(async () => {
      if (music) await downloadMusic(item);
      else if (series) await downloadEpisodes(chosen, quality);
      else await downloadItem(item, quality);
      toast(t("offline.started"));
    });
  }

  const pauseAll = () => run(() => Promise.all(active.map((d) => pauseDownload(d.id))));
  const resumeAll = () => run(() => Promise.all(mine.filter((d) => d.status !== "done").map((d) => resumeDownload(d.id))));
  const removeAll = () => run(() => Promise.all(mine.map((d) => removeDownload(d.id))));

  async function click() {
    // La musique n'a qu'une qualité, celle d'origine : rien à choisir.
    if (phase === "none" && music) return start("original");
    open = !open;
    // Série : ses épisodes, saison par saison, une fois pour toutes.
    if (open && loadEpisodes && !loaded) {
      try {
        loaded = await loadEpisodes();
      } catch (e) {
        open = false;
        toast(errorText(e), true);
      }
    }
  }

  const label = $derived(
    phase === "done"
      ? t("offline.downloaded")
      : phase === "active"
        ? t("offline.downloading", { percent })
        : phase === "paused" || phase === "partial"
          ? t("offline.resume")
          : phase === "failed"
            ? t("offline.failed")
            : loadEpisodes
              ? t("offline.downloadShow")
              : episodes
                ? t("offline.downloadSeason")
                : t("offline.download"),
  );
</script>

<div class="download" class:round>
  {#if round}
    <button class="btn round big" class:on={phase === "done"} disabled={busy} onclick={click} aria-expanded={open} title={label} aria-label={label}>
      <Icon name={phase === "done" ? "checkCircle" : "download"} size={19} />
      <!-- Avancement autour du bouton, pendant le téléchargement. -->
      {#if phase === "active"}
        <svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="17" pathLength="100" stroke-dasharray="{percent} 100" /></svg>
      {/if}
    </button>
  {:else}
    <button class="btn big" class:on={phase === "done"} disabled={busy} onclick={click} aria-expanded={open}>
      <Icon name={phase === "done" ? "checkCircle" : "download"} size={18} />
      {label}
    </button>
  {/if}
  {#if open}
    <!-- Choix sous le bouton ; un appui ailleurs le referme. -->
    <button class="scrim" aria-label={t("common.c1.close")} onclick={() => (open = false)}></button>
    <div class="menu" role="menu" bind:this={menuEl} style:translate="{shift}px 0">
      {#if mine.length}
        {#if series}<p class="hint">{t("offline.groupProgress", { done, total: mine.length })}</p>{/if}
        {#if failed?.error}<p class="hint error">{failed.error}</p>{/if}
        {#if phase === "active"}
          <button role="menuitem" class="action" onclick={pauseAll}><strong>{t("offline.pause")}</strong></button>
        {:else if phase !== "done"}
          <button role="menuitem" class="action" onclick={resumeAll}><strong>{t("offline.resume")}</strong></button>
        {/if}
        <button role="menuitem" class="action danger" onclick={removeAll}><strong>{t(series ? "offline.removeThese" : "offline.remove")}</strong></button>
      {/if}
      {#if series && !known}
        <p class="hint">{t("common.c1.loading")}</p>
      {:else if series ? missing.length : !mine.length}
        {#if mine.length}<div class="sep"></div>{/if}
        {#if series}
          <p class="hint">{t(mine.length ? "offline.more" : "offline.episodes", { count: missing.length })}</p>
          {#if scoped}
            <!-- Saison ou série entamée : seulement ce qui reste à voir, ou tout. -->
            <div class="scope" role="radiogroup" aria-label={t("offline.scope")}>
              <button role="radio" aria-checked={onlyUnwatched} class:on={onlyUnwatched} onclick={() => (onlyUnwatched = true)}>{t("offline.scopeUnwatched", { count: unwatched.length })}</button>
              <button role="radio" aria-checked={!onlyUnwatched} class:on={!onlyUnwatched} onclick={() => (onlyUnwatched = false)}>{t("offline.scopeAll", { count: missing.length })}</button>
            </div>
          {/if}
        {/if}
        <QualityChoice onpick={start} />
      {/if}
    </div>
  {/if}
</div>

<style>
  .download {
    position: relative;
    display: flex;
  }

  /* La taille des boutons voisins (« Lire », « Aléatoire »…) : chaque fiche donne la sienne, 44 px à défaut. */
  .download:not(.round) > .btn {
    flex: 1;
    justify-content: center;
    height: var(--action-height, 44px);
    padding: 0 22px;
    white-space: nowrap;
  }

  .round > .btn {
    position: relative;
    width: var(--action-height, 44px);
    height: var(--action-height, 44px);
  }

  .btn.on :global(svg) {
    color: var(--ok);
  }

  .ring {
    position: absolute;
    inset: -3px;
    width: calc(100% + 6px);
    height: calc(100% + 6px);
    transform: rotate(-90deg);
    pointer-events: none;
  }

  .ring circle {
    fill: none;
    stroke: var(--accent);
    stroke-width: 2;
    stroke-linecap: round;
  }

  .scrim {
    position: fixed;
    inset: 0;
    z-index: 40;
    border: none;
    background: transparent;
  }

  .menu {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    z-index: 41;
    display: grid;
    gap: 2px;
    width: max-content;
    min-width: 240px;
    max-width: min(320px, 86vw);
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 20px;
    background: var(--bg-elev);
    box-shadow: 0 16px 40px #000a;
  }

  /* Bouton rond, le dernier de la rangée : le choix s'ouvre vers la gauche, sans sortir de la fenêtre. */
  .round .menu {
    right: 0;
    left: auto;
  }

  .action {
    padding: 10px 12px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }

  .action:hover,
  .action:focus-visible {
    background: #ffffff10;
  }

  .action.danger strong {
    color: var(--danger);
  }

  .sep {
    height: 1px;
    margin: 4px 8px;
    background: var(--border);
  }

  .hint {
    margin: 4px 12px 6px;
    color: var(--text-dim);
    font-size: 12px;
  }

  .hint.error {
    color: var(--danger);
  }

  .scope {
    display: flex;
    gap: 6px;
    margin: 0 8px 6px;
  }

  .scope button {
    flex: 1;
    padding: 7px 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: none;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    white-space: nowrap;
  }

  .scope button.on {
    border-color: var(--accent);
    background: color-mix(in srgb, var(--accent) 18%, transparent);
    color: var(--text);
  }
</style>
