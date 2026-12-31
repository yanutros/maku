<script lang="ts">
  // Mon année : un classement entier, par-dessus Maku flouté. Les lignes et leurs images arrivent en descendant.
  import { onMount, untrack } from "svelte";
  import { flip } from "svelte/animate";
  import { cubicOut } from "svelte/easing";
  import { fade } from "svelte/transition";
  import { formatLongDuration } from "../lib/api";
  import { device } from "../lib/device";
  import { closeOnBack, go } from "../lib/nav.svelte";
  import { t } from "../lib/i18n";
  import { span } from "../lib/motion";
  import { onTop } from "../lib/tvPanel";
  import type { Ranked } from "../lib/yearStats";
  import Icon from "./Icon.svelte";

  type Art = { poster: string | null; ratingKey: string | null };
  let {
    eyebrow,
    title,
    list,
    art,
    fetchArt,
    count,
    monthName,
    onclose,
  }: {
    eyebrow: string;
    title: string;
    list: Ranked[];
    art: (r: Ranked) => Art;
    fetchArt: (list: Ranked[]) => void;
    count: (r: Ranked) => string;
    monthName: (month: number) => string;
    onclose: () => void;
  } = $props();

  /** L'autre classement choisi, chaque ligne glisse jusqu'à sa nouvelle place ; au téléviseur, elle y est tout de suite. */
  const glide = device.tv ? 0 : span(420);
  /** Seules glissent les lignes qu'on voit partir ou arriver. */
  function slide(node: HTMLElement, moved: { from: DOMRect; to: DOMRect }) {
    const { top, bottom } = node.parentElement!.getBoundingClientRect();
    const seen = [moved.from, moved.to].some((r) => r.bottom > top && r.top < bottom);
    return flip(node, moved, { duration: seen ? glide : 0, easing: cubicOut });
  }

  const STEP = 24;
  const MOST = 100;
  let close = $state<HTMLButtonElement>();
  let dialog = $state<HTMLElement>();
  // Il s'ouvre dans l'ordre de sa carte : la musique au nombre d'écoutes, les films et séries au temps passé.
  let byTime = $state(untrack(() => list.some((r) => r.kind === "movie" || r.kind === "show")));
  let limit = $state(STEP);
  const ranked = $derived([...list].sort((a, b) => (byTime ? b.ms - a.ms || b.plays - a.plays : b.plays - a.plays || b.ms - a.ms)).slice(0, MOST));
  const rows = $derived(ranked.slice(0, limit));
  $effect(() => fetchArt(rows));

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    close?.focus();
    const forget = closeOnBack(onclose);
    return () => {
      forget();
      before?.focus({ preventScroll: true });
    };
  });

  function more(e: Event) {
    const el = e.currentTarget as HTMLElement;
    if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) limit = Math.min(MOST, limit + STEP);
  }

  function open(key: string | null) {
    if (!key) return;
    onclose();
    go({ name: "item", ratingKey: key });
  }

  /** L'artiste et le mois favori ; au téléphone, l'artiste seul, que le mois ferait couper. */
  function details(r: Ranked): string {
    const mostly = t("stats.year.mostly", { month: monthName(r.months.indexOf(Math.max(...r.months))) });
    if (!r.sub) return mostly;
    return device.phone ? r.sub : `${r.sub} · ${mostly}`;
  }

  /** La sélection ne part pas dans la page, derrière. */
  function onkeydown(e: KeyboardEvent) {
    if (e.key !== "Tab") return;
    const all = [...(dialog?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [])];
    const i = all.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length]?.focus();
  }
</script>

<svelte:window {onkeydown} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="veil" use:onTop onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="rank-panel-title" bind:this={dialog}>
    <header>
      <div class="titles">
        <div class="eyebrow">{eyebrow}</div>
        <h2 id="rank-panel-title">{title}</h2>
      </div>
      <div class="seg" role="group" aria-label={t("stats.year.sort")}>
        <button aria-pressed={!byTime} class:on={!byTime} onclick={() => (byTime = false)}>{t("stats.year.byCount")}</button>
        <button aria-pressed={byTime} class:on={byTime} onclick={() => (byTime = true)}>{t("stats.year.byTime")}</button>
      </div>
      <button class="close" bind:this={close} onclick={onclose} aria-label={t("update.close")}><Icon name="x" size={18} /></button>
    </header>
    <div class="rows" onscroll={more}>
      {#each rows as r, i (`${r.kind}\n${r.sub}\n${r.title}`)}
        {@const image = art(r)}
        <!-- Pas « disabled » sans fiche : à la télécommande, la liste doit défiler jusqu'en bas. -->
        <button class="row" animate:slide in:fade={{ duration: glide }} class:still={!image.ratingKey} aria-disabled={!image.ratingKey} onclick={() => open(image.ratingKey)}>
          <span class="rank">{i + 1}</span>
          <span class="pic" class:round={r.kind === "artist"} class:tall={r.kind === "movie" || r.kind === "show"}>{#if image.poster}<img src={image.poster} alt="" loading="lazy" />{/if}</span>
          <span class="words">
            <span class="title">{r.title}</span>
            <span class="dim">{details(r)}</span>
          </span>
          <span class="figures">
            <span class="main">{byTime ? formatLongDuration(r.ms) : count(r)}</span>
            <span class="dim">{byTime ? count(r) : formatLongDuration(r.ms)}</span>
          </span>
        </button>
      {/each}
    </div>
  </div>
</div>

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 1000;
    display: grid;
    place-items: center;
    padding: max(24px, env(safe-area-inset-top)) 24px max(24px, env(safe-area-inset-bottom));
    background: #0a0b0d8c;
    backdrop-filter: blur(18px) saturate(1.2);
    animation: fade 0.25s ease-out;
  }

  @keyframes fade {
    from {
      opacity: 0;
    }
  }

  .dialog {
    display: flex;
    flex-direction: column;
    width: min(720px, 100%);
    max-height: min(820px, 100%);
    overflow: hidden;
    border: 1px solid #ffffff1f;
    border-radius: 28px;
    background: color-mix(in srgb, var(--bg-mid) 95%, transparent);
    box-shadow: 0 30px 80px #000c;
  }

  header {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 18px 22px;
    border-bottom: 1px solid var(--border);
  }

  .titles {
    flex: 1;
    min-width: 0;
  }

  .eyebrow {
    color: var(--accent);
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
  }

  h2 {
    margin: 0;
    font-size: 20px;
  }

  .seg {
    display: inline-flex;
    padding: 3px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: #0000004d;
  }

  .seg button {
    height: 30px;
    padding: 0 14px;
    border: none;
    border-radius: 999px;
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }

  .seg button.on {
    background: var(--accent);
    color: var(--accent-text);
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
    background: #ffffff14;
    color: var(--text);
  }

  .rows {
    min-height: 0;
    padding: 10px 14px 16px;
    overflow-y: auto;
    overscroll-behavior: contain;
    /* Les lignes changent de place : la vue, elle, ne bouge pas. */
    overflow-anchor: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    padding: 7px 18px 7px 8px;
    border: none;
    border-radius: 999px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }

  .row.still {
    cursor: default;
  }

  :global(html:not(.tv)) .row:not(.still):hover {
    background: #ffffff14;
  }

  .rank {
    flex: none;
    width: 28px;
    color: var(--accent);
    font-weight: 700;
    text-align: center;
  }

  .pic {
    flex: none;
    width: 46px;
    height: 46px;
    overflow: hidden;
    border-radius: 12px;
    background: var(--bg-hover);
  }

  .pic.round {
    border-radius: 50%;
  }

  .pic.tall {
    width: 31px;
    margin-inline: 7px 8px;
    border-radius: 8px;
  }

  .pic img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .words,
  .figures {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .words {
    flex: 1;
  }

  .figures {
    flex: none;
    justify-items: end;
  }

  .title,
  .words .dim {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .title,
  .main {
    font-weight: 600;
  }

  .main {
    font-size: 14px;
  }

  .dim {
    color: #ffffffa8;
    font-size: 13px;
  }

  /* Téléviseur : pas de flou (trop lourd), le voile et le panneau sont donc plus sombres. */
  :global(html.tv) .veil {
    background: #0a0b0de0;
  }

  :global(html.tv) .dialog {
    background: var(--bg-mid);
  }

  /* Téléphone : le panneau prend l'écran, le choix du classement passe sous le titre. */
  :global(html.phone) .veil {
    padding-inline: 10px;
  }

  :global(html.phone) header {
    flex-wrap: wrap;
    padding: 16px 18px 14px;
  }

  :global(html.phone) .seg {
    flex: 1 0 100%;
    order: 1;
  }

  :global(html.phone) .seg button {
    flex: 1;
  }

  :global(html.phone) .rows {
    padding-inline: 6px;
  }

  :global(html.phone) .row {
    gap: 10px;
    padding-right: 14px;
  }
</style>
